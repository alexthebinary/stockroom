import { z } from "zod";
import type { Tx } from "../../db";
import type { ChannelConnection, ChannelEvent } from "../../generated/prisma/client";
import { FULFILLMENT_TOPIC, STOCK_TOPIC } from "../outbox";
import { checkMutation, clientFor, shopifyGid } from "./client";
import { ParkChannelEvent } from "./orders";

const stockPayload = z.object({
  itemId: z.number().int(), warehouseId: z.number().int(), locationId: z.string(), revision: z.uuid(),
});
const shipmentPayload = z.object({
  orderId: z.string(), warehouseId: z.number().int(), localOrderId: z.number().int(),
  lines: z.array(z.object({ sku: z.string(), ordered: z.number().int(), shipped: z.number().int(), quantity: z.number().int().positive() })),
  tracking: z.object({ number: z.string(), company: z.string().optional(), url: z.string().optional() }).optional(),
});
type LineItem = { id: string; sku: string | null; remainingQuantity: number };
type Connection<T> = { nodes: T[]; pageInfo: { hasNextPage: boolean } };
type FulfillmentOrder = { id: string; status: string; assignedLocation: { location: { id: string } | null }; lineItems: Connection<LineItem> };
type Client = ReturnType<typeof clientFor>;
type MutationResult = { userErrors: { message: string }[] };

async function pushStock(tx: Tx, connection: ChannelConnection, event: ChannelEvent, client: Client) {
  const { itemId, warehouseId, locationId, revision } = stockPayload.parse(event.payload);
  const location = await tx.channelLocationMap.findUnique({
    where: { connectionId_externalLocationId: { connectionId: connection.id, externalLocationId: locationId } },
  });
  const item = await tx.item.findUnique({ where: { id: itemId }, select: { sku: true, isActive: true } });
  const links = await tx.channelLink.findMany({ where: { connectionId: connection.id, localId: itemId, kind: "ITEM" } });
  if (!item?.isActive || !links.length || location?.warehouseId !== warehouseId) {
    throw new ParkChannelEvent("The stock item's Shopify variant or warehouse mapping is no longer active");
  }
  const { productVariants } = await client.graph<{
    productVariants: Connection<{ id: string; sku: string; inventoryItem: { id: string; inventoryLevel: { id: string } | null } }>;
  }>(
    `query ChannelVariant($query: String!, $location: ID!) {
      productVariants(first: 50, query: $query) {
        nodes { id sku inventoryItem { id inventoryLevel(locationId: $location) { id } } } pageInfo { hasNextPage }
      }
    }`, { query: `sku:${JSON.stringify(item.sku)}`, location: shopifyGid("Location", locationId) },
  );
  const variants = productVariants.nodes.filter((variant) => variant.sku === item.sku);
  if (productVariants.pageInfo.hasNextPage || variants.length !== 1 ||
      !links.some((link) => link.externalId === variants[0]?.id || link.externalId === variants[0]?.inventoryItem.id)) {
    throw new ParkChannelEvent(`Shopify SKU ${item.sku} does not resolve to one linked inventory item`);
  }
  const stock = await tx.stockBalance.findUnique({ where: { itemId_warehouseId: { itemId, warehouseId } } });
  const quantity = stock ? stock.onHand - stock.reserved : 0;
  // Shopify ignores a quantity set at a location where the product is not stocked, without an error.
  // Stock it there first, but only when there is something to sell, so empty warehouses add no levels.
  if (!variants[0]!.inventoryItem.inventoryLevel) {
    if (quantity <= 0) return;
    const activated = await client.graph<{ inventoryActivate: MutationResult }>(
      `mutation ChannelActivate($item: ID!, $location: ID!, $key: String!) {
        inventoryActivate(inventoryItemId: $item, locationId: $location) @idempotent(key: $key) { userErrors { message } }
      }`, { item: variants[0]!.inventoryItem.id, location: shopifyGid("Location", locationId), key: `activate:${revision}` },
    );
    checkMutation(activated.inventoryActivate);
  }
  const data = await client.graph<{ inventorySetQuantities: MutationResult }>(
    `mutation ChannelStock($input: InventorySetQuantitiesInput!, $key: String!) {
      inventorySetQuantities(input: $input) @idempotent(key: $key) { userErrors { message } }
    }`, {
      key: `${revision}:${quantity}`,
      input: {
        name: "available", reason: "correction", referenceDocumentUri: `profitdoctor://stock/${connection.id}/${warehouseId}/${itemId}`,
        quantities: [{ inventoryItemId: variants[0]!.inventoryItem.id, locationId: shopifyGid("Location", locationId), quantity, changeFromQuantity: null }],
      },
    },
  );
  checkMutation(data.inventorySetQuantities);
}

async function pushFulfillment(tx: Tx, connection: ChannelConnection, event: ChannelEvent, client: Client) {
  const { orderId, warehouseId, localOrderId, lines, tracking } = shipmentPayload.parse(event.payload);
  const locations = await tx.channelLocationMap.findMany({ where: { connectionId: connection.id, warehouseId } });
  const mapped = new Set(locations.map(({ externalLocationId }) => shopifyGid("Location", externalLocationId)));
  const { order } = await client.graph<{ order: { fulfillmentOrders: Connection<FulfillmentOrder> } | null }>(
    `query ChannelFulfillmentOrders($id: ID!) {
      order(id: $id) {
        fulfillmentOrders(first: 50) {
          pageInfo { hasNextPage }
          nodes {
            id status assignedLocation { location { id } }
            lineItems(first: 100) { nodes { id sku remainingQuantity } pageInfo { hasNextPage } }
          }
        }
      }
    }`, { id: shopifyGid("Order", orderId) },
  );
  if (!order) throw new ParkChannelEvent("The linked Shopify order could not be found");
  const orders = order.fulfillmentOrders.nodes.filter((record) => record.status !== "CANCELLED");
  if (order.fulfillmentOrders.pageInfo.hasNextPage || orders.some((record) => record.lineItems.pageInfo.hasNextPage)) {
    throw new ParkChannelEvent("The Shopify fulfillment order exceeds the supported page size");
  }
  if (!orders.length) throw new Error("Shopify has not assigned a fulfillment order yet");
  const open = orders.filter((record) => record.status === "OPEN" || record.status === "IN_PROGRESS");
  const byLocation = new Map<string, { fulfillmentOrderId: string; fulfillmentOrderLineItems: { id: string; quantity: number }[] }[]>();
  for (const line of lines) {
    // Derive the delta from Shopify's current remaining quantity so retrying
    // after a lost response cannot ship the same units a second time.
    const remote = orders.flatMap((record) => record.lineItems.nodes.filter((item) => item.sku === line.sku));
    if (!remote.length) throw new ParkChannelEvent(`Shopify fulfillment has no line for SKU ${line.sku}`);
    const remaining = remote.reduce((sum, item) => sum + item.remainingQuantity, 0);
    let quantity = remaining - (line.ordered - line.shipped);
    if (quantity < 0 || quantity > line.quantity) {
      throw new ParkChannelEvent(`Shopify unfulfilled quantity differs from the local shipment for SKU ${line.sku}`);
    }
    for (const record of open) {
      const locationId = record.assignedLocation.location?.id;
      if (!locationId || !mapped.has(locationId) || quantity === 0) continue;
      for (const item of record.lineItems.nodes) {
        if (item.sku !== line.sku || item.remainingQuantity === 0 || quantity === 0) continue;
        const buckets = byLocation.get(locationId) ?? [];
        const entry = buckets.find((bucket) => bucket.fulfillmentOrderId === record.id)
          ?? { fulfillmentOrderId: record.id, fulfillmentOrderLineItems: [] };
        if (!buckets.includes(entry)) buckets.push(entry);
        const take = Math.min(quantity, item.remainingQuantity);
        entry.fulfillmentOrderLineItems.push({ id: item.id, quantity: take });
        quantity -= take;
        byLocation.set(locationId, buckets);
      }
    }
    if (quantity > 0) throw new ParkChannelEvent(`Shopify has insufficient open units at a mapped location for SKU ${line.sku}`);
  }
  for (const lineItemsByFulfillmentOrder of byLocation.values()) {
    const data = await client.graph<{ fulfillmentCreateV2: MutationResult & { fulfillment: { id: string } | null } }>(
      `mutation ChannelFulfill($fulfillment: FulfillmentV2Input!) {
        fulfillmentCreateV2(fulfillment: $fulfillment) { fulfillment { id } userErrors { message } }
      }`, { fulfillment: { lineItemsByFulfillmentOrder, ...(tracking && { trackingInfo: tracking }), notifyCustomer: false } },
    );
    checkMutation(data.fulfillmentCreateV2);
    const fulfillment = data.fulfillmentCreateV2.fulfillment;
    if (!fulfillment) throw new Error("Shopify did not return a fulfillment");
    const key = { connectionId: connection.id, kind: "FULFILLMENT" as const, externalId: fulfillment.id };
    await tx.channelLink.upsert({ where: { connectionId_kind_externalId: key }, create: { ...key, localId: localOrderId }, update: {} });
  }
}

export function pushShopifyEvent(tx: Tx, connection: ChannelConnection, event: ChannelEvent) {
  const client = clientFor(connection);
  if (event.topic === STOCK_TOPIC) return pushStock(tx, connection, event, client);
  if (event.topic === FULFILLMENT_TOPIC) return pushFulfillment(tx, connection, event, client);
  throw new ParkChannelEvent(`Unsupported Shopify push: ${event.topic}`);
}
