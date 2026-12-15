import { z } from "zod";
import type { Tx } from "../../db";
import type { ChannelConnection, ChannelEvent } from "../../generated/prisma/client";
import { enqueueStock } from "../outbox";
import { checkMutation, clientFor, shopifyGid } from "./client";
import { ParkChannelEvent } from "./orders";

type Client = ReturnType<typeof clientFor>;
type MutationResult = { userErrors: { message: string }[] };
export type ShopifyVariantMatch = {
  id: string;
  sku: string | null;
  product?: { id: string };
  inventoryItem?: { id: string };
};

const productUpdatePayload = z.object({ itemId: z.number().int(), revision: z.uuid() });
const productCreatePayload = z.object({ itemId: z.number().int(), unconfirmed: z.boolean().optional() });

const UNCONFIRMED_CREATE_ERROR = "Shopify may have created this product. Check it in Shopify before retrying";

export function formatShopifyPrice(priceCents: number): string {
  return (priceCents / 100).toFixed(2);
}

/** Look up Shopify variants with an exact SKU match. */
export async function findVariantsBySku(client: Client, sku: string): Promise<ShopifyVariantMatch[]> {
  const { productVariants } = await client.graph<{ productVariants: { nodes: ShopifyVariantMatch[] } }>(
    `query ChannelLinkSku($query: String!) {
      productVariants(first: 10, query: $query) {
        nodes { id sku product { id } inventoryItem { id } }
      }
    }`,
    { query: `sku:${JSON.stringify(sku)}` },
  );
  return productVariants.nodes.filter((variant) => variant.sku === sku);
}

/**
 * Batched SKU lookup: one Shopify search per 50 SKUs instead of one per item, so listing candidates for a
 * large catalogue stays fast and inside Shopify's rate limit. Falls back to one query per SKU for a chunk
 * whose results overflow a page.
 */
export async function findVariantsBySkus(client: Client, skus: string[]): Promise<Map<string, ShopifyVariantMatch[]>> {
  const found = new Map<string, ShopifyVariantMatch[]>(skus.map((sku) => [sku, []]));
  for (let start = 0; start < skus.length; start += 50) {
    const chunk = skus.slice(start, start + 50);
    const { productVariants } = await client.graph<{
      productVariants: { nodes: ShopifyVariantMatch[]; pageInfo?: { hasNextPage: boolean } };
    }>(
      `query ChannelLinkSkus($query: String!) {
        productVariants(first: 250, query: $query) {
          nodes { id sku product { id } inventoryItem { id } }
          pageInfo { hasNextPage }
        }
      }`,
      { query: chunk.map((sku) => `sku:${JSON.stringify(sku)}`).join(" OR ") },
    );
    if (productVariants.pageInfo?.hasNextPage) {
      for (const sku of chunk) found.set(sku, await findVariantsBySku(client, sku));
      continue;
    }
    for (const variant of productVariants.nodes) {
      if (variant.sku !== null && found.has(variant.sku)) found.get(variant.sku)!.push(variant);
    }
  }
  return found;
}

async function resolveLinkedVariant(client: Client, externalIds: string[], sku: string): Promise<{ variantId: string; productId: string }> {
  const variantGid = externalIds.find((id) => id.startsWith("gid://shopify/ProductVariant/"));
  if (variantGid) {
    const { productVariant } = await client.graph<{
      productVariant: { id: string; product: { id: string } } | null;
    }>(
      `query ChannelProductVariant($id: ID!) {
        productVariant(id: $id) { id product { id } }
      }`,
      { id: variantGid },
    );
    if (!productVariant) throw new ParkChannelEvent("The linked Shopify variant could not be found");
    return { variantId: productVariant.id, productId: productVariant.product.id };
  }
  const matches = await findVariantsBySku(client, sku);
  const match = matches.length === 1 ? matches[0] : undefined;
  if (!match?.product?.id) throw new ParkChannelEvent(`Shopify SKU ${sku} does not resolve to one linked product`);
  return { variantId: match.id, productId: match.product.id };
}

/** Sync only the Shopify product title and linked variant price from the current Item row. */
export async function pushProductUpdate(tx: Tx, connection: ChannelConnection, event: ChannelEvent, client: Client) {
  const { itemId } = productUpdatePayload.parse(event.payload);
  const item = await tx.item.findUnique({ where: { id: itemId }, select: { id: true, sku: true, name: true, priceCents: true } });
  const links = await tx.channelLink.findMany({
    where: { connectionId: connection.id, localId: itemId, kind: "ITEM" },
    orderBy: { externalId: "asc" },
  });
  if (!item || !links.length) {
    throw new ParkChannelEvent("The item's Shopify product link is no longer active");
  }
  const { variantId, productId } = await resolveLinkedVariant(client, links.map((l) => l.externalId), item.sku);
  if (item.priceCents != null) {
    const data = await client.graph<{
      productUpdate: MutationResult & { product: { id: string } | null };
      productVariantsBulkUpdate: MutationResult & { productVariants: { id: string }[] | null };
    }>(
      `mutation ChannelProductUpdate($product: ProductUpdateInput!, $productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productUpdate(product: $product) { product { id } userErrors { message } }
        productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id } userErrors { message } }
      }`,
      {
        product: { id: productId, title: item.name },
        productId,
        variants: [{ id: variantId, price: formatShopifyPrice(item.priceCents) }],
      },
    );
    checkMutation(data.productUpdate);
    checkMutation(data.productVariantsBulkUpdate);
    return;
  }
  const data = await client.graph<{ productUpdate: MutationResult & { product: { id: string } | null } }>(
    `mutation ChannelProductTitleUpdate($product: ProductUpdateInput!) {
      productUpdate(product: $product) { product { id } userErrors { message } }
    }`,
    { product: { id: productId, title: item.name } },
  );
  checkMutation(data.productUpdate);
}

/** Create a DRAFT single-variant Shopify product, activate mapped locations, link it, and queue stock. */
export async function pushProductCreate(
  tx: Tx,
  connection: ChannelConnection,
  event: ChannelEvent,
  client: Client,
): Promise<{ park: string } | void> {
  // `unconfirmed` marks a create whose outcome was lost. Only a person's Retry (after checking Shopify, as the
  // park reason asks) runs it again: the SKU lookup below links the product if Shopify made it, else creates it.
  const { itemId } = productCreatePayload.parse(event.payload);

  const item = await tx.item.findUnique({
    where: { id: itemId },
    select: { id: true, sku: true, name: true, priceCents: true, isActive: true, isSample: true, isBundle: true },
  });
  if (!item || !item.isActive || item.isSample || item.isBundle || item.priceCents == null || !item.sku.trim()) {
    throw new ParkChannelEvent("This item is no longer eligible to create in Shopify");
  }
  const existingLink = await tx.channelLink.findFirst({
    where: { connectionId: connection.id, kind: "ITEM", localId: item.id },
  });
  if (existingLink) return;

  const matches = await findVariantsBySku(client, item.sku);
  if (matches.length > 1) {
    throw new ParkChannelEvent(`Shopify SKU ${item.sku} matches more than one variant`);
  }
  const locations = await tx.channelLocationMap.findMany({
    where: { connectionId: connection.id },
    orderBy: { externalLocationId: "asc" },
  });

  if (matches.length === 1) {
    const existing = matches[0]!;
    const linkKey = { connectionId: connection.id, kind: "ITEM" as const, externalId: existing.id };
    await tx.channelLink.upsert({
      where: { connectionId_kind_externalId: linkKey },
      create: { ...linkKey, localId: item.id },
      update: { localId: item.id },
    });
    for (const loc of locations) await enqueueStock(tx, item.id, loc.warehouseId, connection.id);
    return;
  }

  let result: MutationResult & {
    product: { id: string; variants: { nodes: { id: string; sku: string | null; inventoryItem: { id: string } }[] } } | null;
  };
  try {
    const data = await client.graph<{ productSet: typeof result }>(
      `mutation ChannelProductCreate($input: ProductSetInput!) {
        productSet(synchronous: true, input: $input) {
          product {
            id
            variants(first: 5) { nodes { id sku inventoryItem { id } } }
          }
          userErrors { message }
        }
      }`,
      {
        input: {
          title: item.name,
          status: "DRAFT",
          productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
          variants: [{
            sku: item.sku,
            price: formatShopifyPrice(item.priceCents),
            optionValues: [{ optionName: "Title", name: "Default Title" }],
            inventoryItem: { tracked: true },
          }],
        },
      },
    );
    result = data.productSet;
  } catch {
    await tx.channelEvent.update({ where: { id: event.id }, data: { payload: { itemId, unconfirmed: true } } });
    return { park: UNCONFIRMED_CREATE_ERROR };
  }

  if (!result?.product && result?.userErrors.length) {
    checkMutation(result);
  }
  const variant = result?.product?.variants.nodes.find((v) => v.sku === item.sku) ?? result?.product?.variants.nodes[0];
  if (!result?.product || !variant?.id || !variant?.inventoryItem?.id) {
    await tx.channelEvent.update({ where: { id: event.id }, data: { payload: { itemId, unconfirmed: true } } });
    return { park: UNCONFIRMED_CREATE_ERROR };
  }
  if (result.userErrors.length) checkMutation(result);

  for (const loc of locations) {
    const { inventoryActivate } = await client.graph<{ inventoryActivate: MutationResult }>(
      `mutation ChannelActivate($item: ID!, $location: ID!, $key: String!) {
        inventoryActivate(inventoryItemId: $item, locationId: $location) @idempotent(key: $key) {
          userErrors { message }
        }
      }`,
      {
        item: variant.inventoryItem.id,
        location: shopifyGid("Location", loc.externalLocationId),
        key: `product-create:${connection.id}:${item.id}:${loc.externalLocationId}`,
      },
    );
    checkMutation(inventoryActivate);
  }

  const linkKey = { connectionId: connection.id, kind: "ITEM" as const, externalId: variant.id };
  await tx.channelLink.upsert({
    where: { connectionId_kind_externalId: linkKey },
    create: { ...linkKey, localId: item.id },
    update: { localId: item.id },
  });
  for (const loc of locations) {
    await enqueueStock(tx, item.id, loc.warehouseId, connection.id);
  }
}
