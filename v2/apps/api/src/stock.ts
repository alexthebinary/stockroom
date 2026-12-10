import { DomainError, issueCost, State, type SerialState } from "@pi/domain";
import { enqueueStock } from "./channels/outbox";
import type { Tx } from "./db";
import { transition } from "./transition";

/**
 * THE ONLY MODULE THAT CHANGES STOCK. Balances, the average-cost pool, the
 * physical lot trail and the unit registers (WH-IN / WH-OUT / ADJ) move
 * together here or not at all, which is what lets the books-sound check prove
 * them against each other.
 *
 * Concurrency: balance changes are single atomic UPDATEs guarded by their own
 * arithmetic (never a read-then-write); the pool and lots are row-locked
 * (SELECT … FOR UPDATE) for the length of the transaction, so two people
 * issuing the same item queue up instead of averaging stale numbers.
 */
export type StockCtx = { tx: Tx; actor: string };

type Register = "WH_IN" | "WH_OUT" | "ADJ";
type ReturnBucket = "RETURN_INBOUND" | "RETURN_OUTBOUND";
type Bucket = "ON_HAND" | "HELD" | "CUSTODIAL" | ReturnBucket;
export type Counter = { type: "BILL" | "PO" | "VENDOR_CREDIT" | "OPENING" | "ADJUSTMENT" | "RECLASS" | "SALES_ORDER" | "CUSTOMER_INVOICE" | "SALES_RETURN" | "TRANSFER"; id: number };

async function ensureRows(tx: Tx, itemId: number, warehouseId: number) {
  await tx.$executeRaw`INSERT INTO "StockBalance" ("itemId", "warehouseId") VALUES (${itemId}, ${warehouseId}) ON CONFLICT DO NOTHING`;
  await tx.$executeRaw`INSERT INTO "CostPool" ("itemId") VALUES (${itemId}) ON CONFLICT DO NOTHING`;
}

async function bump(tx: Tx, itemId: number, warehouseId: number, onHand: number, held: number) {
  const changed = await tx.$executeRaw`
    UPDATE "StockBalance"
       SET "onHand" = "onHand" + ${onHand}, "held" = "held" + ${held}, "version" = "version" + 1
     WHERE "itemId" = ${itemId} AND "warehouseId" = ${warehouseId}
       AND "onHand" + ${onHand} >= "reserved" AND "held" + ${held} >= 0`;
  if (changed === 0) {
    const what = onHand < 0 ? `${-onHand} unit(s) on hand` : `${-held} held unit(s)`;
    throw new DomainError(`Not enough stock: this needs ${what} of item ${itemId} at warehouse ${warehouseId}`, 400);
  }
  if (onHand !== 0) await enqueueStock(tx, itemId, warehouseId);
}

async function record(
  ctx: StockCtx,
  m: { register: Register; docNumber: string; itemId: number; warehouseId: number; bucket: Bucket; qtyDelta: number; counter: Counter; valueCents?: number },
) {
  await ctx.tx.stockMovement.create({
    data: {
      register: m.register,
      docNumber: m.docNumber,
      itemId: m.itemId,
      warehouseId: m.warehouseId,
      bucket: m.bucket,
      qtyDelta: m.qtyDelta,
      counterType: m.counter.type,
      counterId: m.counter.id,
      valueCents: m.valueCents,
      actor: ctx.actor,
    },
  });
}

/** Units arrived at the dock with no posted bill: counted, not available, not valued. */
export async function holdUnits(ctx: StockCtx, input: { itemId: number; warehouseId: number; qty: number; docNumber: string; poId: number }) {
  await ensureRows(ctx.tx, input.itemId, input.warehouseId);
  await bump(ctx.tx, input.itemId, input.warehouseId, 0, input.qty);
  await record(ctx, { register: "WH_IN", bucket: "HELD", qtyDelta: input.qty, counter: { type: "PO", id: input.poId }, ...input });
}

/** Held units that will not be kept (rejected at the dock, or a voided bill sends landed units back). */
export async function releaseHeld(ctx: StockCtx, input: { itemId: number; warehouseId: number; qty: number; docNumber: string; counter: Counter }) {
  await bump(ctx.tx, input.itemId, input.warehouseId, 0, -input.qty);
  await record(ctx, { register: "WH_IN", bucket: "HELD", qtyDelta: -input.qty, ...input });
}

/**
 * Units become owned stock against a bill (or opening balance): on hand goes
 * up, their value joins the item's average, and a lot records where they came
 * from. With fromHeld, they leave the held bucket in the same breath.
 */
export async function landUnits(
  ctx: StockCtx,
  input: {
    itemId: number;
    warehouseId: number;
    qty: number;
    valueCents: number;
    fromHeld: boolean;
    docNumber: string;
    counter: Counter;
    register?: Register;
    poLineId?: number;
    receiptLineId?: number;
    billLineId?: number;
    receiptNonPosting?: boolean;
  },
) {
  const { tx } = ctx;
  if (input.qty <= 0) throw new DomainError("Landing needs a positive quantity", 400);
  if (input.valueCents < 0) throw new DomainError("Landed value cannot be negative", 400);
  await ensureRows(tx, input.itemId, input.warehouseId);
  if (input.fromHeld) {
    await bump(tx, input.itemId, input.warehouseId, 0, -input.qty);
    await record(ctx, { register: "WH_IN", bucket: "HELD", qtyDelta: -input.qty, ...input });
  }
  await bump(tx, input.itemId, input.warehouseId, input.qty, 0);
  await record(ctx, { register: input.register ?? "WH_IN", bucket: "ON_HAND", qtyDelta: input.qty, ...input });
  await tx.$executeRaw`
    UPDATE "CostPool" SET "qty" = "qty" + ${input.qty}, "valueCents" = "valueCents" + ${input.valueCents}, "version" = "version" + 1
     WHERE "itemId" = ${input.itemId}`;
  return tx.inventoryLot.create({
    data: {
      billLineId: input.billLineId,
      itemId: input.itemId,
      warehouseId: input.warehouseId,
      poLineId: input.poLineId,
      receiptLineId: input.receiptLineId,
      receiptNonPosting: input.receiptNonPosting,
      sourceType: input.counter.type,
      sourceId: input.counter.id,
      qtyIn: input.qty,
      qtyRemaining: input.qty,
      valueCents: input.valueCents,
    },
  });
}

async function lockPool(tx: Tx, itemId: number) {
  await tx.$executeRaw`INSERT INTO "CostPool" ("itemId") VALUES (${itemId}) ON CONFLICT DO NOTHING`;
  const [pool] = await tx.$queryRaw<{ qty: number; valueCents: number }[]>`
    SELECT "qty", "valueCents" FROM "CostPool" WHERE "itemId" = ${itemId} FOR UPDATE`;
  return pool!;
}

type PhysicalIssue = {
  itemId: number;
  warehouseId: number;
  qty: number;
  docNumber: string;
  counter: Counter;
  preferPoLineId?: number;
  billLineId?: number;
  lotIds?: number[];
  register?: Register;
};

async function takePhysicalUnits(ctx: StockCtx, input: PhysicalIssue, valueCents: number, qtyByLot?: ReadonlyMap<number, number>) {
  const { tx } = ctx;
  await bump(tx, input.itemId, input.warehouseId, -input.qty, 0);
  const lots = await tx.$queryRaw<{ id: number; qtyRemaining: number }[]>`
    SELECT "id", "qtyRemaining" FROM "InventoryLot"
     WHERE "itemId" = ${input.itemId} AND "warehouseId" = ${input.warehouseId} AND "qtyRemaining" > 0
       AND (${input.billLineId ?? null}::int IS NULL OR "billLineId" = ${input.billLineId ?? null}::int)
       AND (${input.lotIds === undefined} OR "id" = ANY(${input.lotIds ?? []}::int[]))
     ORDER BY ("poLineId" IS NOT DISTINCT FROM ${input.preferPoLineId ?? null}::int) DESC, "id"
     FOR UPDATE`;
  const withdrawn: { lotId: number; qtyRemaining: number }[] = [];
  let left = input.qty;
  for (const lot of lots) {
    if (left === 0) break;
    const take = qtyByLot ? qtyByLot.get(lot.id)! : Math.min(left, lot.qtyRemaining);
    if (take > lot.qtyRemaining) throw new DomainError("Some selected serial numbers have already left stock", 409);
    await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: { decrement: take } } });
    withdrawn.push({ lotId: lot.id, qtyRemaining: take });
    left -= take;
  }
  if (left > 0) throw new DomainError(`The lot trail for item ${input.itemId} is short by ${left}; run the books check`, 409);
  await record(ctx, { bucket: "ON_HAND", qtyDelta: -input.qty, valueCents, ...input, register: input.register ?? "WH_OUT" });
  return withdrawn;
}

async function changePool(tx: Tx, itemId: number, qty: number, valueCents: number) {
  await tx.$executeRaw`
    UPDATE "CostPool" SET "qty" = "qty" + ${qty}, "valueCents" = "valueCents" + ${valueCents}, "version" = "version" + 1
     WHERE "itemId" = ${itemId}`;
}

/** Units leave owned stock at AVCO. Physical lots are drawn oldest first. */
export async function issueUnits(ctx: StockCtx, input: PhysicalIssue): Promise<number> {
  const pool = await lockPool(ctx.tx, input.itemId);
  const costCents = issueCost(pool, input.qty);
  await takePhysicalUnits(ctx, input, costCents);
  await changePool(ctx.tx, input.itemId, -input.qty, -costCents);
  return costCents;
}

/** Changes a virtual location without making those units available to physical stock operations. */
export async function changeSystemStock(tx: Tx, input: {
  itemId: number; warehouseId: number; kind: "CUSTODIAL" | "VENDOR_HELD" | "TRANSFER_IN_TRANSIT" | ReturnBucket; qty: number; uncostedQty?: number;
}) {
  const { itemId, warehouseId, kind, qty, uncostedQty = 0 } = input;
  if (qty === 0 && uncostedQty === 0) return;
  await tx.$executeRaw`
    INSERT INTO "SystemStockBalance" ("itemId", "warehouseId", "kind")
    VALUES (${itemId}, ${warehouseId}, ${kind}) ON CONFLICT DO NOTHING`;
  const changed = await tx.$executeRaw`
    UPDATE "SystemStockBalance"
       SET "qty" = "qty" + ${qty}, "uncostedQty" = "uncostedQty" + ${uncostedQty}, "version" = "version" + 1
     WHERE "itemId" = ${itemId} AND "warehouseId" = ${warehouseId} AND "kind" = ${kind}
       AND "uncostedQty" + ${uncostedQty} BETWEEN 0 AND "qty" + ${qty}`;
  if (!changed) throw new DomainError("The system location has insufficient stock. Run the books check.", 409);
}

type TransferLineInput = { itemId: number; qty: number; serials: string[] };
type TransferDoc = { id: number; number: string; fromWarehouseId: number; toWarehouseId: number };
type TransferLine = TransferLineInput & { id: number };

export async function checkTransferStock(tx: Tx, warehouseId: number, line: TransferLineInput) {
  const { itemId, qty, serials } = line;
  const item = await tx.item.findUnique({ where: { id: itemId } });
  if (!item?.isActive) throw new DomainError("Choose an active item for each transfer line", 400);
  if (item.isBundle) throw new DomainError(`Transfer the components of ${item.sku} individually`, 400);
  const balance = await tx.stockBalance.findUnique({ where: { itemId_warehouseId: { itemId, warehouseId } } });
  if (!balance || qty > balance.onHand - balance.reserved) {
    throw new DomainError(`Not enough available stock of ${item.sku} at the source warehouse`, 400);
  }
  const serialQty = item.trackingMode === "SERIAL" ? qty : 0;
  if (serials.length !== serialQty || new Set(serials).size !== serialQty) {
    throw new DomainError(`Select ${serialQty} distinct serial number(s) for ${item.sku}`, 400);
  }
  if (!serialQty) return [];
  const units = await tx.serialUnit.findMany({
    where: { warehouseId, itemId, serial: { in: serials }, state: State.serialUnit.IN_STOCK, lotId: { not: null } },
  });
  if (units.length !== serialQty) throw new DomainError(`Choose serial numbers in stock at the source warehouse for ${item.sku}`, 400);
  return units;
}

async function moveTransferSerials(tx: Tx, ids: number[], from: SerialState, to: SerialState, warehouseId: number, lotId?: number) {
  if (!ids.length) return;
  await transition({
    machine: "serialUnit", from: [from], to, label: "Selected serial numbers",
    message: "Some selected serial numbers changed. Reload the transfer and check the stock.",
    apply: async (sources, state) => (await tx.serialUnit.updateMany({
      where: { id: { in: ids }, state: { in: sources } },
      data: { state, warehouseId, ...(lotId === undefined ? {} : { lotId }) },
    })).count === ids.length ? 1 : 0,
    current: async () => null,
  });
}

/** Ship owned stock to a virtual location at the destination, keeping the AVCO pool intact. */
export async function shipTransferLine(ctx: StockCtx, doc: TransferDoc, line: TransferLine) {
  const { tx } = ctx;
  await lockPool(tx, line.itemId);
  const serialUnits = await checkTransferStock(tx, doc.fromWarehouseId, line);
  const qtyByLot = new Map<number, number>();
  for (const unit of serialUnits) qtyByLot.set(unit.lotId!, (qtyByLot.get(unit.lotId!) ?? 0) + 1);
  const lots = await takePhysicalUnits(ctx, {
    itemId: line.itemId, warehouseId: doc.fromWarehouseId, qty: line.qty,
    docNumber: doc.number, counter: { type: "TRANSFER", id: doc.id },
    lotIds: serialUnits.length ? [...qtyByLot.keys()] : undefined,
  }, 0, serialUnits.length ? qtyByLot : undefined);
  await tx.inventoryTransferLot.createMany({ data: lots.map((lot) => ({ lineId: line.id, lotId: lot.lotId, qty: lot.qtyRemaining })) });
  await changeSystemStock(tx, { itemId: line.itemId, warehouseId: doc.toWarehouseId, kind: "TRANSFER_IN_TRANSIT", qty: line.qty });
  await moveTransferSerials(tx, serialUnits.map((unit) => unit.id), State.serialUnit.IN_STOCK, State.serialUnit.IN_TRANSIT, doc.fromWarehouseId);
}

/** Put the shipment on the destination shelf, preserving the original purchase lineage. */
export async function receiveTransferLine(ctx: StockCtx, doc: TransferDoc, line: TransferLine) {
  const { tx } = ctx;
  const { itemId, qty } = line;
  const warehouseId = doc.toWarehouseId;
  await lockPool(tx, itemId);
  const allocations = await tx.inventoryTransferLot.findMany({ where: { lineId: line.id }, include: { lot: true }, orderBy: { lotId: "asc" } });
  const units = line.serials.length ? await tx.serialUnit.findMany({
    where: { itemId, warehouseId: doc.fromWarehouseId, serial: { in: line.serials }, state: State.serialUnit.IN_TRANSIT },
  }) : [];
  if (allocations.reduce((total, entry) => total + entry.qty, 0) !== qty || units.length !== line.serials.length) {
    throw new DomainError("The transfer is missing stock or serials. Run the books check.", 409);
  }
  await changeSystemStock(tx, { itemId, warehouseId, kind: "TRANSFER_IN_TRANSIT", qty: -qty });
  await ensureRows(tx, itemId, warehouseId);
  await bump(tx, itemId, warehouseId, qty, 0);
  for (const allocation of allocations) {
    const { poLineId, billLineId, receiptLineId } = allocation.lot;
    // The bill already counted the original landing. This fragment carries only the remaining units.
    const lot = await tx.inventoryLot.create({ data: {
      itemId, warehouseId, poLineId, billLineId, receiptLineId, sourceType: "TRANSFER", sourceId: doc.id,
      qtyIn: 0, transferInQty: allocation.qty, qtyRemaining: allocation.qty,
    } });
    const serialIds = units.filter((unit) => unit.lotId === allocation.lotId).map((unit) => unit.id);
    if (line.serials.length && serialIds.length !== allocation.qty) throw new DomainError("The transfer's serials do not match its lots", 409);
    await moveTransferSerials(tx, serialIds, State.serialUnit.IN_TRANSIT, State.serialUnit.IN_STOCK, warehouseId, lot.id);
  }
  await record(ctx, { itemId, warehouseId, register: "WH_IN", bucket: "ON_HAND", qtyDelta: qty, docNumber: doc.number,
    counter: { type: "TRANSFER", id: doc.id }, valueCents: 0 });
}

type CustodyMovement = Pick<PhysicalIssue, "itemId" | "warehouseId" | "docNumber" | "counter">;

export async function moveReturnBin(ctx: StockCtx, input: CustodyMovement & {
  bucket: ReturnBucket; register: Register; qty: number; valueCents: number;
}) {
  if (!input.qty) return;
  await changeSystemStock(ctx.tx, { ...input, kind: input.bucket });
  await record(ctx, { ...input, qtyDelta: input.qty });
}

async function changeCustody(ctx: StockCtx, input: CustodyMovement, qty: number, uncostedQty = 0) {
  await changeSystemStock(ctx.tx, { ...input, kind: "CUSTODIAL", qty, uncostedQty });
  if (qty) await record(ctx, { ...input, register: qty < 0 ? "WH_OUT" : "WH_IN", bucket: "CUSTODIAL", qtyDelta: qty, valueCents: 0 });
}

/** Shipment before invoice takes units off the shelf while keeping their cost in owned inventory. */
export async function stageUninvoicedShipment(ctx: StockCtx, input: CustodyMovement, salesOrderLineId: number, qty: number) {
  await lockPool(ctx.tx, input.itemId);
  const lots = await takePhysicalUnits(ctx, { ...input, qty }, 0);
  await ctx.tx.customerInvoiceStock.createMany({ data: lots.map((lot) => ({ ...lot, salesOrderLineId })) });
  await changeCustody(ctx, input, qty, qty);
}

/** Invoice at today's AVCO, moving the units still on the shelf into customer custody. */
export async function invoiceOwnedUnits(ctx: StockCtx, input: CustodyMovement, salesOrderLineId: number, qty: number, alreadyShipped: number) {
  const { tx } = ctx;
  const pool = await lockPool(tx, input.itemId);
  const costCents = issueCost(pool, qty);
  const onShelf = qty - alreadyShipped;
  const physicalLots = onShelf > 0 ? await takePhysicalUnits(ctx, { ...input, qty: onShelf }, Math.round(costCents * onShelf / qty)) : [];
  const shippedLots: { lotId: number; qtyRemaining: number; qtyShipped: number }[] = [];
  if (alreadyShipped) {
    let remaining = alreadyShipped;
    const pending = await tx.customerInvoiceStock.findMany({ where: { salesOrderLineId, qtyRemaining: { gt: 0 } }, orderBy: { id: "asc" } });
    for (const lot of pending) {
      const take = Math.min(remaining, lot.qtyRemaining);
      await tx.customerInvoiceStock.update({ where: { id: lot.id }, data: { qtyRemaining: { decrement: take } } });
      shippedLots.push({ lotId: lot.lotId, qtyRemaining: 0, qtyShipped: take });
      remaining -= take;
      if (remaining === 0) break;
    }
    if (remaining > 0) throw new DomainError("The shipment is missing its original inventory lots. Run the books check.", 409);
  }
  await changePool(tx, input.itemId, -qty, -costCents);
  await changeCustody(ctx, input, onShelf - alreadyShipped, -alreadyShipped);
  return { costCents, lots: [...physicalLots, ...shippedLots] };
}

/** Warehouse issue physically releases units that already belong to the customer. */
export async function releaseCustodialShipment(ctx: StockCtx, input: CustodyMovement, qty: number) {
  await changeCustody(ctx, input, -qty);
}

type ReturnCustody = { warehouseId: number; allocations: { invoiceStockId: number; qty: number }[] };
type ReturnStock = CustodyMovement & { qty: number; valueCents: number; serials: string[] };
type ReturnCost = { qty: number; qtyFromCustody: number; costCents: number };

export function salesReturnCustodyValue(line: ReturnCost) {
  return Math.round(line.costCents * (line.qtyFromCustody / line.qty));
}

export function salesReturnPending(line: ReturnCost & { qtyReceived: number }) {
  const shipped = line.qty - line.qtyFromCustody;
  const qty = shipped - line.qtyReceived;
  const shippedValue = line.costCents - salesReturnCustodyValue(line);
  // Cumulative rounding leaves any final cent for the last receipt.
  const valueCents = shipped ? shippedValue - Math.round(shippedValue * (line.qtyReceived / shipped)) : 0;
  return { qty, valueCents };
}

async function moveReturnCustody(ctx: StockCtx, input: CustodyMovement & { custody: ReturnCustody }, direction: 1 | -1) {
  let qty = 0;
  for (const allocation of input.custody.allocations) {
    await ctx.tx.customerInvoiceStock.update({
      where: { id: allocation.invoiceStockId },
      data: { qtyRemaining: { increment: direction * allocation.qty } },
    });
    qty += allocation.qty;
  }
  await changeCustody(ctx, { ...input, warehouseId: input.custody.warehouseId }, direction * qty);
}

export async function receiveSalesReturn(ctx: StockCtx, input: ReturnStock & { custody?: ReturnCustody }) {
  const { tx } = ctx;
  const lot = await landUnits(ctx, { ...input, fromHeld: false });
  if (input.serials.length) {
    const created = await tx.serialUnit.createMany({
      data: input.serials.map((serial) => ({
        itemId: input.itemId, warehouseId: input.warehouseId, serial, lotId: lot.id, state: State.serialUnit.IN_STOCK,
      })),
      skipDuplicates: true,
    });
    if (created.count !== input.serials.length) throw new DomainError("A returned serial is already registered for this item.", 409);
  }
  if (input.custody) await moveReturnCustody(ctx, { ...input, custody: input.custody }, -1);
  else await moveReturnBin(ctx, { ...input, bucket: "RETURN_INBOUND", register: "WH_IN", qty: -input.qty });
  return lot.id;
}

export async function voidSalesReturnStock(ctx: StockCtx, input: ReturnStock & { lotId: number; custody: ReturnCustody }) {
  const { tx } = ctx;
  const pool = await lockPool(tx, input.itemId);
  const lot = await tx.inventoryLot.findUniqueOrThrow({ where: { id: input.lotId } });
  const balance = await tx.stockBalance.findUniqueOrThrow({
    where: { itemId_warehouseId: { itemId: input.itemId, warehouseId: input.warehouseId } },
  });
  if (lot.qtyRemaining !== input.qty || balance.onHand - balance.reserved < input.qty ||
      pool.qty < input.qty || pool.valueCents < input.valueCents ||
      (pool.qty === input.qty && pool.valueCents !== input.valueCents)) {
    throw new DomainError("Later stock activity depends on this return. It can't be voided.", 409);
  }
  if (input.serials.length) {
    const deleted = await tx.serialUnit.deleteMany({
      where: { lotId: lot.id, state: State.serialUnit.IN_STOCK, serial: { in: input.serials } },
    });
    if (deleted.count !== input.serials.length) throw new DomainError("A returned serial has moved. This return can't be voided.", 409);
  }
  await takePhysicalUnits(ctx, { ...input, lotIds: [lot.id] }, input.valueCents);
  await changePool(tx, input.itemId, -input.qty, -input.valueCents);
  await moveReturnCustody(ctx, input, 1);
}

export async function undoOwnedInvoice(
  ctx: StockCtx, input: CustodyMovement, salesOrderLineId: number, qty: number, costCents: number,
  lots: { lotId: number; qtyRemaining: number; qtyShipped: number }[],
) {
  const { tx } = ctx;
  await lockPool(tx, input.itemId);
  const onShelf = lots.reduce((total, lot) => total + lot.qtyRemaining, 0);
  const alreadyShipped = lots.reduce((total, lot) => total + lot.qtyShipped, 0);
  if (onShelf + alreadyShipped !== qty) throw new DomainError("The invoice is missing its original inventory lots. Run the books check.", 409);
  if (onShelf) {
    await bump(tx, input.itemId, input.warehouseId, onShelf, 0);
    for (const lot of lots.filter((lot) => lot.qtyRemaining > 0)) {
      await tx.inventoryLot.update({ where: { id: lot.lotId }, data: { qtyRemaining: { increment: lot.qtyRemaining } } });
    }
    await record(ctx, { ...input, register: "WH_IN", bucket: "ON_HAND", qtyDelta: onShelf, valueCents: Math.round(costCents * onShelf / qty) });
  }
  if (alreadyShipped) {
    await tx.customerInvoiceStock.createMany({
      data: lots.filter((lot) => lot.qtyShipped > 0).map((lot) => ({ lotId: lot.lotId, qtyRemaining: lot.qtyShipped, salesOrderLineId })),
    });
  }
  await changePool(tx, input.itemId, qty, costCents);
  await changeCustody(ctx, input, alreadyShipped - onShelf, alreadyShipped);
  return alreadyShipped;
}

/**
 * Change the value of an item's units on hand (late freight or a discount).
 * Returns what could not be absorbed: if the pool is empty, or a decrease
 * would take it below zero, the caller books the remainder to COGS.
 */
export async function revaluePool(tx: Tx, itemId: number, deltaCents: number): Promise<number> {
  if (deltaCents === 0) return 0;
  const pool = await lockPool(tx, itemId);
  if (pool.qty === 0) return deltaCents;
  const applied = Math.max(deltaCents, -pool.valueCents);
  await tx.$executeRaw`
    UPDATE "CostPool" SET "valueCents" = "valueCents" + ${applied}, "version" = "version" + 1 WHERE "itemId" = ${itemId}`;
  return deltaCents - applied;
}

/** For landed-cost adjustments, shipped units remain owned until invoiced. */
export async function ownedLandedUnits(tx: Tx, itemId: number, poLineId: number, billLineId?: number): Promise<number> {
  await lockPool(tx, itemId);
  const [result] = await tx.$queryRaw<{ qty: number }[]>`
    SELECT COALESCE(SUM(lot."qtyRemaining" + COALESCE(pending.qty, 0) + COALESCE(transit.qty, 0)), 0)::float8 AS qty
    FROM "InventoryLot" lot
    LEFT JOIN LATERAL (
      SELECT SUM("qtyRemaining") AS qty
      FROM "CustomerInvoiceStock"
      WHERE "lotId" = lot."id" AND "salesOrderLineId" IS NOT NULL
    ) pending ON true
    LEFT JOIN LATERAL (
      SELECT SUM(allocation."qty") AS qty
      FROM "InventoryTransferLot" allocation
      JOIN "InventoryTransferLine" line ON line."id" = allocation."lineId"
      JOIN "InventoryTransfer" transfer ON transfer."id" = line."transferId"
      WHERE allocation."lotId" = lot."id" AND transfer."status" = ${State.inventoryTransfer.SHIPPED}
    ) transit ON true
    WHERE lot."poLineId" = ${poLineId}
      AND (${billLineId ?? null}::integer IS NULL OR lot."billLineId" = ${billLineId ?? null}::integer)`;
  return result!.qty;
}

/**
 * Undo a landing whose units are all still on the shelf (a voided bill): they
 * go back to held, and exactly the value they brought leaves the pool.
 */
export async function unlandLot(ctx: StockCtx, lotId: number, input: { docNumber: string; poId: number; billId: number }) {
  const { tx } = ctx;
  const lot = await tx.inventoryLot.findUniqueOrThrow({ where: { id: lotId } });
  if (lot.qtyRemaining !== lot.qtyIn) throw new DomainError("Some of these units have already left stock", 409);
  const pool = await lockPool(tx, lot.itemId);
  if (pool.qty < lot.qtyIn || pool.valueCents < lot.valueCents) throw new DomainError("The average cost has moved on since these units landed", 409);
  await bump(tx, lot.itemId, lot.warehouseId, -lot.qtyIn, lot.qtyIn);
  await tx.$executeRaw`
    UPDATE "CostPool" SET "qty" = "qty" - ${lot.qtyIn}, "valueCents" = "valueCents" - ${lot.valueCents}, "version" = "version" + 1
     WHERE "itemId" = ${lot.itemId}`;
  await tx.inventoryLot.update({ where: { id: lot.id }, data: { qtyRemaining: 0 } });
  const base = { itemId: lot.itemId, warehouseId: lot.warehouseId, docNumber: input.docNumber };
  await record(ctx, { ...base, register: "WH_IN", bucket: "ON_HAND", qtyDelta: -lot.qtyIn, counter: { type: "BILL", id: input.billId }, valueCents: -lot.valueCents });
  await record(ctx, { ...base, register: "WH_IN", bucket: "HELD", qtyDelta: lot.qtyIn, counter: { type: "PO", id: input.poId } });
  return lot;
}
