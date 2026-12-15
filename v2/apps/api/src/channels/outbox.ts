import { randomUUID } from "node:crypto";
import type { Prisma, Tx } from "../db";

export const STOCK_TOPIC = "stock.push";
export const FULFILLMENT_TOPIC = "order.fulfill";
export const REFUND_TOPIC = "order.refund";
export const PRODUCT_UPDATE_TOPIC = "product.update";
export const PRODUCT_CREATE_TOPIC = "product.create";
export type ShipmentTracking = { number: string; company?: string; url?: string };

export async function enqueueShopifyRefund(tx: Tx, connectionId: string, orderId: string, localOrderId: number) {
  const key = { connectionId, direction: "OUT", externalId: `refund:${orderId}` };
  await tx.channelEvent.upsert({
    where: { connectionId_direction_externalId: key },
    create: { ...key, topic: REFUND_TOPIC, payload: { orderId, localOrderId } },
    update: {},
  });
}

export async function enqueueProductUpdate(tx: Tx, itemId: number) {
  const connections = await tx.channelConnection.findMany({
    where: { enabled: true, kind: "SHOPIFY", links: { some: { kind: "ITEM", localId: itemId } } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  for (const connection of connections) {
    const externalId = `product:${itemId}`;
    const key = { connectionId: connection.id, direction: "OUT", externalId };
    const payload = { itemId, revision: randomUUID() };
    const runAfter = new Date(Date.now() + 750);
    await tx.channelEvent.upsert({
      where: { connectionId_direction_externalId: key },
      create: { ...key, topic: PRODUCT_UPDATE_TOPIC, payload, runAfter },
      update: { payload, status: "RECEIVED", error: null, attempts: 0, runAfter },
    });
  }
}

export async function enqueueProductCreate(tx: Tx, connectionId: string, itemIds: number[]): Promise<{ queued: number }> {
  const uniqueIds = [...new Set(itemIds)];
  if (!uniqueIds.length) return { queued: 0 };
  const [items, links, existingEvents] = await Promise.all([
    tx.item.findMany({
      where: { id: { in: uniqueIds }, isActive: true, isSample: false, isBundle: false, priceCents: { not: null } },
      select: { id: true, sku: true },
      orderBy: { id: "asc" },
    }),
    tx.channelLink.findMany({
      where: { connectionId, kind: "ITEM", localId: { in: uniqueIds } },
      select: { localId: true },
    }),
    tx.channelEvent.findMany({
      where: { connectionId, direction: "OUT", externalId: { in: uniqueIds.map((id) => `product-create:${id}`) } },
      select: { externalId: true, status: true },
    }),
  ]);
  const linkedIds = new Set(links.map((l) => l.localId));
  const eventByExternalId = new Map(existingEvents.map((e) => [e.externalId, e.status]));
  let queued = 0;
  for (const item of items) {
    if (!item.sku.trim() || linkedIds.has(item.id)) continue;
    const externalId = `product-create:${item.id}`;
    const existingStatus = eventByExternalId.get(externalId);
    if (existingStatus && existingStatus !== "DONE") continue;
    const key = { connectionId, direction: "OUT", externalId };
    await tx.channelEvent.upsert({
      where: { connectionId_direction_externalId: key },
      create: { ...key, topic: PRODUCT_CREATE_TOPIC, payload: { itemId: item.id }, runAfter: new Date() },
      update: { topic: PRODUCT_CREATE_TOPIC, payload: { itemId: item.id }, status: "RECEIVED", error: null, attempts: 0, runAfter: new Date() },
    });
    queued += 1;
  }
  return { queued };
}

export async function enqueueStock(tx: Tx, itemId: number, warehouseId: number, connectionId?: string) {
  const locations = await tx.channelLocationMap.findMany({
    where: {
      warehouseId, connectionId,
      connection: { enabled: true, kind: "SHOPIFY", links: { some: { kind: "ITEM", localId: itemId } } },
    },
    orderBy: [{ connectionId: "asc" }, { externalLocationId: "asc" }],
  });
  for (const location of locations) {
    const externalId = `${itemId}:${location.externalLocationId}`;
    const key = { connectionId: location.connectionId, direction: "OUT", externalId };
    const payload = { itemId, warehouseId, locationId: location.externalLocationId, revision: randomUUID() };
    const runAfter = new Date(Date.now() + 750);
    await tx.channelEvent.upsert({
      where: { connectionId_direction_externalId: key },
      create: { ...key, topic: STOCK_TOPIC, payload, runAfter },
      update: { payload, status: "RECEIVED", error: null, attempts: 0, runAfter },
    });
  }
}

export async function enqueueFulfillment(
  tx: Tx,
  order: { id: number; version: number; warehouseId: number },
  docNumber: string,
  plan: { line: { itemId: number }; qty: number }[],
  tracking?: ShipmentTracking,
) {
  const links = await tx.channelLink.findMany({
    where: { kind: "ORDER", localId: order.id, connection: { enabled: true, kind: "SHOPIFY" } },
  });
  if (!links.length) return;
  const items = await tx.item.findMany({ where: { id: { in: plan.map(({ line }) => line.itemId) } }, select: { id: true, sku: true } });
  const lines = plan.map(({ line, qty }) => {
    const sku = items.find(({ id }) => id === line.itemId)!.sku;
    return { sku, quantity: qty };
  });
  await tx.channelEvent.createMany({
    data: links.map((link) => ({
      connectionId: link.connectionId,
      direction: "OUT",
      topic: FULFILLMENT_TOPIC,
      externalId: `shipment:${docNumber}`,
      payload: { orderId: link.externalId, warehouseId: order.warehouseId, lines, localOrderId: order.id, sequence: order.version, ...(tracking && { tracking }) } satisfies Prisma.InputJsonObject,
    })),
  });
}
