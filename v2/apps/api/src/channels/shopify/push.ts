import { State } from "@pi/domain";
import { z } from "zod";
import { Prisma, type Db, type Tx } from "../../db";
import type { ChannelConnection, ChannelEvent } from "../../generated/prisma/client";
import { FULFILLMENT_TOPIC, PRODUCT_CREATE_TOPIC, PRODUCT_UPDATE_TOPIC, REFUND_TOPIC, STOCK_TOPIC } from "../outbox";
import { checkMutation, clientFor, shopifyGid } from "./client";
import { getFulfillmentOrders } from "./fulfillment-orders";
import { cancelShopifySale, lockShopifyCancellation, ParkChannelEvent, readShopifyRefund, shopifyCancellationPayment } from "./orders";
import { pushProductCreate, pushProductUpdate } from "./products";

const stockPayload = z.object({
  itemId: z.number().int(), warehouseId: z.number().int(), locationId: z.string(), revision: z.uuid(),
});
const shipmentPayload = z.object({
  orderId: z.string(), warehouseId: z.number().int(), localOrderId: z.number().int(),
  lines: z.array(z.object({ sku: z.string(), quantity: z.number().int().positive() })).min(1),
  tracking: z.object({ number: z.string(), company: z.string().optional(), url: z.string().optional() }).optional(),
});
const refundPayload = z.object({
  orderId: z.string(), localOrderId: z.number().int(),
  send: z.union([z.literal("pending"), z.object({ refundId: z.string() })]).optional(),
});
const unconfirmedRefund = "Shopify may have refunded this order. Check it in Shopify before retrying";
type Connection<T> = { nodes: T[]; pageInfo: { hasNextPage: boolean } };
type Client = ReturnType<typeof clientFor>;
type MutationResult = { userErrors: { message: string }[] };
type InventoryLevel = { quantities: { name: string; quantity: number }[] };

async function paidOrderWaiting(tx: Tx, connectionId: string, sku: string, variantIds: string[]) {
  const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM "ChannelEvent" e
      WHERE e."connectionId" = ${connectionId} AND e.direction = 'IN' AND e.topic = 'orders/paid'
        AND e.status IN ('RECEIVED', 'FAILED')
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(e.payload->'line_items') = 'array' THEN e.payload->'line_items' ELSE '[]'::jsonb END
          ) line
          WHERE btrim(line->>'sku') = ${sku} OR line->>'variant_id' = ANY(${variantIds}::text[])
        )
    ) AS waiting`;
  return row?.waiting;
}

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
  const shopifyLocation = shopifyGid("Location", locationId);
  const { productVariants } = await client.graph<{
    productVariants: Connection<{ id: string; sku: string; inventoryItem: { id: string; inventoryLevel: InventoryLevel | null } }>;
  }>(
    `query ChannelVariant($query: String!, $location: ID!) {
      productVariants(first: 50, query: $query) {
        nodes { id sku inventoryItem { id inventoryLevel(locationId: $location) { quantities(names: ["available"]) { name quantity } } } }
        pageInfo { hasNextPage }
      }
    }`, { query: `sku:${JSON.stringify(item.sku)}`, location: shopifyLocation },
  );
  const variants = productVariants.nodes.filter((variant) => variant.sku === item.sku);
  if (productVariants.pageInfo.hasNextPage || variants.length !== 1 ||
      !links.some((link) => link.externalId === variants[0]?.id || link.externalId === variants[0]?.inventoryItem.id)) {
    throw new ParkChannelEvent(`Shopify SKU ${item.sku} does not resolve to one linked inventory item`);
  }
  const variant = variants[0]!;
  const inventoryItemId = variant.inventoryItem.id;
  const variantIds = [...new Set([variant.id, ...links.map(({ externalId }) => externalId)]
    .flatMap((id) => id.match(/^gid:\/\/shopify\/ProductVariant\/(\d+)$/)?.[1] ?? []))];
  const waiting = () => paidOrderWaiting(tx, connection.id, item.sku, variantIds);
  const availableLocally = async () => {
    const stock = await tx.stockBalance.findUnique({ where: { itemId_warehouseId: { itemId, warehouseId } } });
    return stock ? stock.onHand - stock.reserved : 0;
  };
  const retryAfterImport = () => new Date(Date.now() + 5_000);
  if (await waiting()) return retryAfterImport();
  let quantity = await availableLocally();
  let level = variant.inventoryItem.inventoryLevel;
  // Shopify ignores a quantity set at a location where the product is not stocked, without an error.
  // Stock it there first, but only when there is something to sell, so empty warehouses add no levels.
  if (!level) {
    if (quantity <= 0) return;
    const { inventoryActivate } = await client.graph<{ inventoryActivate: MutationResult & { inventoryLevel: InventoryLevel | null } }>(
      `mutation ChannelActivate($item: ID!, $location: ID!, $key: String!) {
        inventoryActivate(inventoryItemId: $item, locationId: $location) @idempotent(key: $key) {
          inventoryLevel { quantities(names: ["available"]) { name quantity } }
          userErrors { message }
        }
      }`, { item: inventoryItemId, location: shopifyLocation, key: `activate:${revision}` },
    );
    checkMutation(inventoryActivate);
    level = inventoryActivate.inventoryLevel;
    if (await waiting()) return retryAfterImport();
    quantity = await availableLocally();
  }
  const changeFromQuantity = level?.quantities.find(({ name }) => name === "available")?.quantity;
  if (changeFromQuantity === undefined) throw new Error("Shopify did not return the available stock quantity");
  if (quantity === changeFromQuantity) return;
  const data = await client.graph<{ inventorySetQuantities: { userErrors: { code: string; message: string }[] } }>(
    `mutation ChannelStock($input: InventorySetQuantitiesInput!, $key: String!) {
      inventorySetQuantities(input: $input) @idempotent(key: $key) { userErrors { code message } }
    }`, {
      key: `${revision}:${event.attempts}:${changeFromQuantity}:${quantity}`,
      input: {
        name: "available", reason: "correction", referenceDocumentUri: `profitdoctor://stock/${connection.id}/${warehouseId}/${itemId}`,
        quantities: [{ inventoryItemId, locationId: shopifyLocation, quantity, changeFromQuantity }],
      },
    },
  );
  if (data.inventorySetQuantities.userErrors.some(({ code }) => code === "CHANGE_FROM_QUANTITY_STALE")) {
    throw new Error("Shopify stock changed while this update was running. The update will retry.");
  }
  checkMutation(data.inventorySetQuantities);
}

async function pushFulfillment(db: Db, tx: Tx, connection: ChannelConnection, event: ChannelEvent, client: Client) {
  const { orderId, warehouseId, localOrderId, lines, tracking } = shipmentPayload.parse(event.payload);
  const dispatchKey = { connectionId: connection.id, shipmentId: event.externalId };
  const where = { connectionId_shipmentId: dispatchKey };
  const docNumber = event.externalId.replace(/^shipment:/, "");
  const unconfirmed = `Shopify did not confirm shipment ${docNumber}. Check this order in Shopify before sending it again.`;
  const dispatch = await tx.channelShipmentDispatch.findUnique({ where });
  if (dispatch && !dispatch.fulfillmentId) throw new ParkChannelEvent(unconfirmed);
  let fulfillmentId = dispatch?.fulfillmentId;

  if (!fulfillmentId) {
    const location = await tx.channelLocationMap.findUnique({ where: { connectionId_warehouseId: { connectionId: connection.id, warehouseId } } });
    if (!location) throw new ParkChannelEvent(`No Shopify location is mapped to the warehouse for shipment ${docNumber}`);
    const orders = await getFulfillmentOrders(client, shopifyGid("Order", orderId), "shipment");
    if (!orders) throw new ParkChannelEvent("The linked Shopify order could not be found");
    if (!orders.nodes.length && !orders.pageInfo.hasNextPage) throw new Error("Shopify has not assigned a fulfillment order yet");
    const open = orders.nodes.filter(({ status, assignedLocation }) =>
      (status === "OPEN" || status === "IN_PROGRESS") && assignedLocation.location?.id === location.externalLocationId);
    if (orders.pageInfo.hasNextPage || open.some(({ lineItems }) => lineItems.pageInfo.hasNextPage)) {
      throw new ParkChannelEvent("The Shopify fulfillment order has too many lines to check");
    }

    const needed = new Map<string, number>();
    for (const { sku, quantity } of lines) needed.set(sku, (needed.get(sku) ?? 0) + quantity);
    const remaining = new Map(needed);
    const lineItemsByFulfillmentOrder = open.flatMap((order) => {
      const fulfillmentOrderLineItems = order.lineItems.nodes.flatMap(({ id, sku, remainingQuantity }) => {
        if (!sku || remainingQuantity <= 0) return [];
        const left = remaining.get(sku) ?? 0;
        if (left <= 0) return [];
        const quantity = Math.min(left, remainingQuantity);
        remaining.set(sku, left - quantity);
        return [{ id, quantity }];
      });
      return fulfillmentOrderLineItems.length ? [{ fulfillmentOrderId: order.id, fulfillmentOrderLineItems }] : [];
    });
    for (const [sku, left] of remaining) {
      if (left > 0) {
        const quantity = needed.get(sku)!;
        throw new ParkChannelEvent(`Shipment ${docNumber} has ${quantity} units of ${sku}. Shopify has ${quantity - left} left to ship at this location.`);
      }
    }

    // Commit the marker independently of the worker's transaction. If Shopify
    // receives the request and the worker loses the reply, a retry must not send it again.
    await db.channelShipmentDispatch.create({ data: dispatchKey });
    let result: MutationResult & { fulfillment: { id: string } | null };
    try {
      const data = await client.graph<{ fulfillmentCreateV2: typeof result }>(
        `mutation ChannelFulfill($fulfillment: FulfillmentV2Input!) {
          fulfillmentCreateV2(fulfillment: $fulfillment) { fulfillment { id } userErrors { message } }
        }`, { fulfillment: { lineItemsByFulfillmentOrder, ...(tracking && { trackingInfo: tracking }), notifyCustomer: true } },
      );
      result = data.fulfillmentCreateV2;
    } catch {
      throw new ParkChannelEvent(unconfirmed);
    }
    if (!result?.fulfillment && result?.userErrors.length) {
      // Shopify explicitly rejected the request, so a later attempt can send it.
      await db.channelShipmentDispatch.delete({ where });
      checkMutation(result);
    }
    fulfillmentId = result?.fulfillment?.id;
    if (!fulfillmentId) throw new ParkChannelEvent(unconfirmed);
    await db.channelShipmentDispatch.update({ where, data: { fulfillmentId } });
  }

  const key = { connectionId: connection.id, kind: "FULFILLMENT" as const, externalId: fulfillmentId };
  await tx.channelLink.upsert({ where: { connectionId_kind_externalId: key }, create: { ...key, localId: localOrderId }, update: {} });
}

async function pushRefund(db: Db, tx: Tx, event: ChannelEvent, client: Client) {
  const { orderId, localOrderId, send } = refundPayload.parse(event.payload);
  const order = await lockShopifyCancellation(tx, localOrderId);
  if (order.lifecycle === State.soLifecycle.CANCELED) return;
  const payment = shopifyCancellationPayment(order, orderId);
  if (!payment) throw new ParkChannelEvent("The linked Shopify invoice is no longer posted");
  const finish = (reason: string) => cancelShopifySale(tx, localOrderId, { payment, reason });
  if (send && send !== "pending") return finish(send.refundId);

  let shopify: Awaited<ReturnType<typeof readShopifyRefund>>;
  try {
    shopify = await readShopifyRefund(client, orderId);
  } catch (error) {
    if (send === "pending") throw new ParkChannelEvent(unconfirmedRefund);
    throw error;
  }
  const { netPayment, currency, sales, refunds } = shopify;
  if (netPayment.isZero()) return finish("refunded in Shopify");
  if (send === "pending") throw new ParkChannelEvent(unconfirmedRefund);

  // A cancelled line can disappear from the suggested refund. Use the
  // remaining balance on each original charge and reconcile it to net payment.
  const money = ({ amountSet }: (typeof sales)[number]) => {
    const { amount, currencyCode } = amountSet.presentmentMoney;
    if (currencyCode !== currency) throw new ParkChannelEvent("Shopify payment transactions have different currencies");
    return new Prisma.Decimal(amount);
  };
  const transactions = sales.flatMap((sale) => {
    const remaining = refunds.filter(({ parentTransaction }) => parentTransaction?.id === sale.id)
      .reduce((amount, refunded) => amount.minus(money(refunded)), money(sale));
    if (remaining.lt(0)) throw new ParkChannelEvent("Shopify has refunded more than the original transaction amount");
    return remaining.isZero() ? [] : [{
      orderId, parentId: sale.id, kind: "REFUND", gateway: sale.gateway!, amount: remaining.toFixed(),
    }];
  });
  const total = transactions.reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0));
  if (!transactions.length || !total.equals(netPayment)) {
    throw new ParkChannelEvent("Shopify's original payment transactions do not match the amount still paid");
  }

  const saveSend = (state?: z.infer<typeof refundPayload>["send"]) => db.channelEvent.update({
    where: { id: event.id },
    data: { payload: { orderId, localOrderId, ...(state && { send: state }) } },
  });
  // Keep the send record even if the worker loses its transaction or Shopify's reply.
  await saveSend("pending");
  type RefundResult = MutationResult & { refund: {
    id: string;
    transactions: { nodes: { status: string }[]; pageInfo: { hasNextPage: boolean } };
  } | null };
  let result: RefundResult;
  try {
    const { refundCreate } = await client.graph<{ refundCreate: RefundResult }>(
      `mutation ChannelRefund($input: RefundInput!, $key: String!) {
        refundCreate(input: $input) @idempotent(key: $key) {
          refund { id transactions(first: 100) { nodes { status } pageInfo { hasNextPage } } }
          userErrors { message }
        }
      }`, {
        key: event.id,
        input: { orderId, currency, notify: true, shipping: { fullRefund: true }, transactions },
      },
    );
    result = refundCreate;
  } catch {
    throw new ParkChannelEvent(unconfirmedRefund);
  }
  if (!result?.refund && result?.userErrors.length) {
    await saveSend();
    throw new ParkChannelEvent(result.userErrors.map(({ message }) => message).join("; "));
  }
  const refund = result?.refund;
  if (!refund?.id || result.userErrors.length || refund.transactions.pageInfo.hasNextPage ||
      refund.transactions.nodes.length !== transactions.length || refund.transactions.nodes.some(({ status }) => status !== "SUCCESS")) {
    throw new ParkChannelEvent(unconfirmedRefund);
  }
  await saveSend({ refundId: refund.id });
  await finish(refund.id);
}

export function pushShopifyEvent(db: Db, tx: Tx, connection: ChannelConnection, event: ChannelEvent): Promise<Date | { park: string } | void> {
  const client = clientFor(connection);
  if (event.topic === STOCK_TOPIC) return pushStock(tx, connection, event, client);
  if (event.topic === FULFILLMENT_TOPIC) return pushFulfillment(db, tx, connection, event, client);
  if (event.topic === PRODUCT_UPDATE_TOPIC) return pushProductUpdate(tx, connection, event, client);
  if (event.topic === PRODUCT_CREATE_TOPIC) return pushProductCreate(tx, connection, event, client);
  if (event.topic === REFUND_TOPIC) return pushRefund(db, tx, event, client);
  throw new ParkChannelEvent(`Unsupported Shopify push: ${event.topic}`);
}
