import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SHOPIFY_API_VERSION = "2026-10";
export const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
export const SECRET_REF = /^SHOPIFY_[A-Z0-9_]+$/;
export const WEBHOOK_TOPICS = ["ORDERS_PAID", "ORDERS_CANCELLED", "REFUNDS_CREATE"] as const;

type Credentials = { shopDomain: string; clientId: string; clientSecret: string; apiVersion: string };
type GraphResult<T> = { data?: T; errors?: { message: string }[] };
type Token = { value: string; expiresAt: number };
const tokens = new Map<string, Promise<Token>>();

export function shopifySecret(secretRef: string): string {
  const secret = SECRET_REF.test(secretRef) ? process.env[secretRef] : undefined;
  if (!secret) throw new Error("The Shopify client secret is missing from the server configuration");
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
