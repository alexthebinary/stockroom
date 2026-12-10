import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DomainError } from "@pi/domain";

export const SHOPIFY_API_VERSION = "2026-10";
export const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
export const WEBHOOK_TOPICS = ["ORDERS_PAID", "ORDERS_CANCELLED", "REFUNDS_CREATE"] as const;

type Credentials = { shopDomain: string; clientId: string; clientSecret: string; apiVersion: string };
type GraphResult<T> = { data?: T; errors?: { message: string }[] };
type Token = { value: string; expiresAt: number };
const tokens = new Map<string, Promise<Token>>();

const PREFIX = "encrypted:v1:";

function key() {
  const value = process.env.CHANNEL_SECRET_KEY;
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new DomainError("Ask your administrator to set CHANNEL_SECRET_KEY before saving Shopify credentials.", 409);
  }
  return Buffer.from(value, "hex");
}

export function encryptShopifySecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function shopifySecret(secretRef: string): string {
  if (secretRef.startsWith(PREFIX)) {
    const encryptionKey = key();
    try {
      const encrypted = Buffer.from(secretRef.slice(PREFIX.length), "base64url");
      const decipher = createDecipheriv("aes-256-gcm", encryptionKey, encrypted.subarray(0, 12));
      decipher.setAuthTag(encrypted.subarray(12, 28));
      return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString("utf8");
    } catch {
      throw new DomainError("The Shopify secret could not be read. Check the server key or enter the secret again.", 409);
    }
  }
  const secret = /^SHOPIFY_[A-Z0-9_]+$/.test(secretRef) ? process.env[secretRef] : undefined;
  if (!secret) throw new DomainError("The Shopify client secret is missing from the server configuration.", 409);
  return secret;
}

export function verifyShopifyHmac(raw: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "base64"));
}

export function shopifyGid(type: string, id: string | number): string {
  return String(id).startsWith("gid://") ? String(id) : `gid://shopify/${type}/${id}`;
}

export function shopifyClient(credentials: Credentials, send = fetch) {
  const { shopDomain, clientId, clientSecret, apiVersion } = credentials;
  if (!SHOP_DOMAIN.test(shopDomain) || !/^20\d{2}-(01|04|07|10)$/.test(apiVersion)) {
    throw new Error("Invalid Shopify domain or API version");
  }
  const key = createHash("sha256").update(JSON.stringify([shopDomain, clientId, clientSecret])).digest("hex");
  const base = `https://${shopDomain}`;
  const post = (path: string, headers: Record<string, string>, body: string | URLSearchParams) =>
    send(base + path, { method: "POST", headers, body, signal: AbortSignal.timeout(7_000), redirect: "error" });

  async function token(rejected?: Token): Promise<Token> {
    const cached = tokens.get(key);
    const saved = await cached;
    if (saved && saved !== rejected && saved.expiresAt > Date.now()) return saved;
    const pending = tokens.get(key);
    if (pending && pending !== cached) return pending;
    const renewed = (async () => {
      const response = await post("/admin/oauth/access_token", { "Content-Type": "application/x-www-form-urlencoded" },
        new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }));
      if (!response.ok) throw new Error(`Shopify token request failed (HTTP ${response.status})`);
      const { access_token, expires_in } = await response.json() as { access_token?: string; expires_in?: number };
      if (!access_token || !expires_in || expires_in <= 0) throw new Error("Shopify returned an invalid access token response");
      return { value: access_token, expiresAt: Date.now() + Math.max(0, expires_in * 1000 - 60_000) };
    })();
    tokens.set(key, renewed);
    try {
      return await renewed;
    } catch (error) {
      if (tokens.get(key) === renewed) tokens.delete(key);
      throw error;
    }
  }

  return {
    async graph<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      const execute = ({ value }: Token) => post(`/admin/api/${apiVersion}/graphql.json`, {
        "Content-Type": "application/json", "X-Shopify-Access-Token": value,
      }, JSON.stringify({ query, variables }));
      const access = await token();
      let response = await execute(access);
      if (response.status === 401) response = await execute(await token(access));
      if (!response.ok) throw new Error(`Shopify GraphQL request failed (HTTP ${response.status})`);
      const { data, errors } = await response.json() as GraphResult<T>;
      if (errors?.length || !data) throw new Error(errors?.map(({ message }) => message).join("; ") || "Shopify returned no data");
      return data;
    },
  };
}

export function clientFor(connection: { shopDomain: string; clientId: string; apiVersion: string; secretRef: string }) {
  return shopifyClient({ ...connection, clientSecret: shopifySecret(connection.secretRef) });
}

export function checkMutation(result: { userErrors: { message: string }[] }) {
  if (result.userErrors.length) throw new Error(result.userErrors.map(({ message }) => message).join("; "));
}

export function shopDetails(client: ReturnType<typeof shopifyClient>) {
  return client.graph<{ shop: { name: string }; locations: { nodes: { id: string; name: string }[] } }>(
    `query ChannelShop { shop { name } locations(first: 100) { nodes { id name } } }`,
  );
}

export function shopName(client: ReturnType<typeof shopifyClient>) {
  return client.graph<{ shop: { name: string } }>("query ChannelShopName { shop { name } }");
}

export async function shopLocations(client: ReturnType<typeof shopifyClient>) {
  type Location = { id: string; name: string };
  const locations: Location[] = [];
  let after: string | null = null;
  do {
    const page: { locations: { nodes: Location[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } =
      await client.graph(`query ChannelLocations($after: String) {
        locations(first: 100, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } }
      }`, { after });
    locations.push(...page.locations.nodes);
    const { endCursor, hasNextPage } = page.locations.pageInfo;
    if (hasNextPage && (!endCursor || endCursor === after)) throw new Error("Shopify did not return the next locations page");
    after = hasNextPage ? endCursor : null;
  } while (after);
  return locations;
}

export async function subscribeShopify(client: ReturnType<typeof shopifyClient>, uri: string) {
  const { webhookSubscriptions } = await client.graph<{ webhookSubscriptions: { nodes: { topic: string }[] } }>(
    `query ChannelSubscriptions($topics: [WebhookSubscriptionTopic!]!, $uri: String!) {
      webhookSubscriptions(first: 100, topics: $topics, uri: $uri) { nodes { topic } }
    }`, { topics: WEBHOOK_TOPICS, uri });
  for (const topic of WEBHOOK_TOPICS) {
    if (webhookSubscriptions.nodes.some((sub) => sub.topic === topic)) continue;
    const data = await client.graph<{ webhookSubscriptionCreate: { userErrors: { message: string }[] } }>(
      `mutation ChannelSubscribe($topic: WebhookSubscriptionTopic!, $subscription: WebhookSubscriptionInput!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: $subscription) { userErrors { message } }
      }`, { topic, subscription: { uri, format: "JSON" } });
    checkMutation(data.webhookSubscriptionCreate);
  }
}
