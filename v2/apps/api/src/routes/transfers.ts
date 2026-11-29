import { DomainError, MACHINES, State, type InventoryTransferState } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { audit } from "../audit";
import { inTx, type Tx } from "../db";
import { actorOf, idParam, notFound, parse, positiveQty } from "../http";
import { nextNumber } from "../numbering";
import { checkTransferStock, receiveTransferLine, shipTransferLine } from "../stock";
import { transition } from "../transition";

const transferBody = z.object({
  fromWarehouseId: positiveQty,
  toWarehouseId: positiveQty,
  date: z.iso.date().transform((value) => new Date(`${value}T00:00:00.000Z`)),
  notes: z.string().trim().max(2000).optional(),
  receiveNow: z.boolean().default(false),
  lines: z.array(z.object({
    itemId: positiveQty,
    qty: positiveQty.max(2147483647),
    serials: z.array(z.string().trim().min(1)).default([]),
  })).min(1),
});

const warehouses = {
  fromWarehouse: { select: { id: true, name: true, code: true } },
  toWarehouse: { select: { id: true, name: true, code: true } },
} as const;

const detail = {
  ...warehouses,
  lines: { orderBy: { id: "asc" }, include: { item: { select: { id: true, sku: true, name: true } } } },
} as const;

const status = State.inventoryTransfer;

async function applyTransfer(tx: Tx, id: number, actor: string, to: InventoryTransferState) {
  const transfer = await tx.inventoryTransfer.findUnique({ where: { id }, include: { lines: { orderBy: { itemId: "asc" } } } });
  if (!transfer) throw notFound("That inventory transfer");
  const shipping = to === status.SHIPPED || to === status.POSTED;
  const receiving = to === status.RECEIVED || to === status.POSTED;
  const now = new Date();
  await transition({
    machine: "inventoryTransfer", to, label: transfer.number,
    apply: async (sources, state) => (await tx.inventoryTransfer.updateMany({
      where: { id, status: { in: sources } },
      data: { status: state, ...(shipping ? { shippedAt: now } : {}), ...(receiving ? { receivedAt: now } : {}) },
    })).count,
    current: async () => (await tx.inventoryTransfer.findUnique({ where: { id }, select: { status: true } }))?.status ?? null,
  });
  const ctx = { tx, actor };
  // Lock cost pools in item order for transfers with overlapping lines.
  for (const line of transfer.lines) {
    if (shipping) await shipTransferLine(ctx, transfer, line);
    if (receiving) await receiveTransferLine(ctx, transfer, line);
  }
  if (shipping) await audit(tx, actor, "inventoryTransfer.shipped", "InventoryTransfer", id);
  if (receiving) await audit(tx, actor, "inventoryTransfer.received", "InventoryTransfer", id);
  if (to === status.CANCELED) await audit(tx, actor, "inventoryTransfer.canceled", "InventoryTransfer", id);
}

export function registerTransfers(app: FastifyInstance, { db }: Deps) {
  app.get("/api/transfers", async () => {
    const rows = await db.inventoryTransfer.findMany({
      include: { ...warehouses, lines: { select: { qty: true } } },
      orderBy: [{ date: "desc" }, { id: "desc" }],
    });
    return rows.map(({ lines, ...transfer }) => ({ ...transfer, units: lines.reduce((total, line) => total + line.qty, 0) }));
  });

  app.get("/api/transfers/available/:id", async (request) => {
    const { id: warehouseId } = parse(idParam, request.params);
    const balances = await db.stockBalance.findMany({ where: { warehouseId, onHand: { gt: 0 } } });
    const items = await db.item.findMany({
      where: { id: { in: balances.map((b) => b.itemId) }, isBundle: false, isActive: true },
      select: { id: true, sku: true, name: true, trackingMode: true },
      orderBy: { sku: "asc" },
    });
    const units = await db.serialUnit.findMany({
      where: { warehouseId, itemId: { in: items.filter((item) => item.trackingMode === "SERIAL").map((item) => item.id) },
        state: State.serialUnit.IN_STOCK, lotId: { not: null } },
      select: { itemId: true, serial: true },
      orderBy: { serial: "asc" },
    });
    const available = new Map(balances.map((b) => [b.itemId, b.onHand - b.reserved]));
    return items.filter((item) => available.get(item.id)! > 0).map((item) => ({
      ...item, available: available.get(item.id)!, serials: units.filter((unit) => unit.itemId === item.id).map((unit) => unit.serial),
    }));
  });

  app.get("/api/transfers/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    const transfer = await db.inventoryTransfer.findUnique({ where: { id }, include: detail });
    if (!transfer) throw notFound("That inventory transfer");
    return transfer;
  });

  app.post("/api/transfers", async (request, reply) => {
    const { lines, receiveNow, ...fields } = parse(transferBody, request.body);
    const { fromWarehouseId, toWarehouseId } = fields;
    if (fromWarehouseId === toWarehouseId) throw new DomainError("Choose a different destination warehouse", 400);
    if (new Set(lines.map((line) => line.itemId)).size !== lines.length) throw new DomainError("Use one line per item", 400);
    const actor = actorOf(request);
    const result = await inTx(db, async (tx) => {
      const count = await tx.warehouse.count({ where: { id: { in: [fromWarehouseId, toWarehouseId] }, isActive: true } });
      if (count !== 2) throw new DomainError("Choose two active warehouses", 400);
      if (!receiveNow) for (const line of lines) await checkTransferStock(tx, fromWarehouseId, line);
      const { id } = await tx.inventoryTransfer.create({
        data: { ...fields, number: await nextNumber(tx, "TR"), createdBy: actor, status: MACHINES.inventoryTransfer.initial, lines: { create: lines } },
      });
      await audit(tx, actor, "inventoryTransfer.created", "InventoryTransfer", id);
      if (receiveNow) await applyTransfer(tx, id, actor, status.POSTED);
      return tx.inventoryTransfer.findUniqueOrThrow({ where: { id }, include: detail });
    });
    return reply.code(201).send(result);
  });

  for (const [action, to] of [["ship", status.SHIPPED], ["receive", status.RECEIVED], ["cancel", status.CANCELED]] as const) {
    app.post(`/api/transfers/:id/${action}`, async (request) => {
      const { id } = parse(idParam, request.params);
      return inTx(db, async (tx) => {
        await applyTransfer(tx, id, actorOf(request), to);
        return tx.inventoryTransfer.findUniqueOrThrow({ where: { id }, include: detail });
      });
    });
  }
}
