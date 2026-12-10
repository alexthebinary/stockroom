import { randomUUID } from "node:crypto";
import type { Prisma, Tx } from "../db";

export const STOCK_TOPIC = "stock.push";
export const FULFILLMENT_TOPIC = "order.fulfill";
export type ShipmentTracking = { number: string; company?: string; url?: string };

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
  order: { id: number; version: number; warehouseId: number; lines: { id: number; itemId: number; qtyOrdered: number; qtyShipped: number }[] },
  docNumber: string,
  plan: { line: { id: number }; qty: number }[],
  tracking?: ShipmentTracking,
) {
  const links = await tx.channelLink.findMany({
    where: { kind: "ORDER", localId: order.id, connection: { enabled: true, kind: "SHOPIFY" } },
  });
  if (!links.length) return;
  const items = await tx.item.findMany({ where: { id: { in: order.lines.map((line) => line.itemId) } }, select: { id: true, sku: true } });
  const lines = plan.map(({ line, qty }) => {
    const shipped = order.lines.find(({ id }) => id === line.id)!;
    const sku = items.find(({ id }) => id === shipped.itemId)!.sku;
    return { sku, ordered: shipped.qtyOrdered, shipped: shipped.qtyShipped, quantity: qty };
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
