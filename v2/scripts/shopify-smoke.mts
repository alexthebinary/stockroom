// From v2, run: npx tsx scripts/shopify-smoke.mts
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { SHOPIFY_API_VERSION, shopDetails, shopifyClient } from "../apps/api/src/channels/shopify/client";

try {
  const env = parseEnv(await readFile(join(homedir(), ".config/shopify/profitdoctor-dev.env"), "utf8"));
  const clientId = env.SHOPIFY_CLIENT_ID;
  const clientSecret = env.SHOPIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Set SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET in the Shopify dev-store config");
  const { shop, locations } = await shopDetails(shopifyClient({
    shopDomain: env.SHOPIFY_SHOP_DOMAIN || env.SHOPIFY_SHOP || "profitdoctor-dev.myshopify.com",
    apiVersion: SHOPIFY_API_VERSION, clientId, clientSecret,
  }));
  console.log(shop.name);
  for (const { name, id } of locations.nodes) console.log(`${name} (${id})`);
} catch (error) {
  console.error(error instanceof Error && error.message.startsWith("Set SHOPIFY_")
    ? error.message : "Shopify smoke check failed. Check the dev-store config and app permissions.");
  process.exitCode = 1;
}
