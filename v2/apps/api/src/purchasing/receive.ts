import { DomainError, receiptState, State } from "@pi/domain";
import type { Tx } from "../db";
import { nextNumber } from "../numbering";
import { changeSystemStock, holdUnits, landUnits, type StockCtx } from "../stock";
import { pendingBillLines } from "./adjust";
import { ensureDraftBill } from "./bills";
import { lockPoLinesForOrders } from "./locks";
import { createPo, estimateCost, refreshPoStatus } from "./po";

export type ReceiveOptions = { allowReverseFlow?: boolean };

export type Arrival = { itemId: number; qty: number; serials: string[]; slipPriceCents?: number | null };

export type ReceiveResult = {
  poIds: number[];
  receiptIds: number[];
  /** WH-IN document numbers, for the printed receipt. */
  receiptNumbers: string[];
  draftBillIds: number[];
  landedUnits: number;
  heldUnits: number;
};

/**
 * Value of `n` units landing from a PO line's inbound value when `remaining`
 * billed units have yet to land: telescoping, so the last unit clears exactly
 * what is left (freight-in added later included).
 */
export function inboundShare(inboundCents: number, remaining: number, n: number) {
  if (n >= remaining) return inboundCents;
  return Math.round((inboundCents * n) / remaining);
}

/**
 * Receive billed units from vendor custody into physical stock.
 * The internal legacy option can recreate pending-bill receipts for accounting tests.
 */
export async function receive(
  ctx: StockCtx,
  input: { warehouseId: number; vendorId: number | null; poId: number | null; arrivals: Arrival[]; scanSessionId?: number; date?: Date },
  options: ReceiveOptions = {},
): Promise<ReceiveResult> {
  const { tx, actor } = ctx;
  const arrivals = input.arrivals.filter((a) => a.qty > 0);
  if (arrivals.length === 0) throw new DomainError("Nothing was counted, so nothing was received", 400);
  const items = await tx.item.findMany({ where: { id: { in: arrivals.map((a) => a.itemId) } } });
  for (const a of arrivals) {
    const item = items.find((i) => i.id === a.itemId)!;
    if (item.isBundle) throw new DomainError(`${item.name} is a bundle; receive its component items instead`, 400);
    if (item.trackingMode === "SERIAL" && a.serials.length !== a.qty) {
      throw new DomainError(`${item.name}: ${a.qty} counted but ${a.serials.length} serial number(s). Scan or type a serial for each unit.`, 400);
    }
    if (new Set(a.serials).size !== a.serials.length) throw new DomainError(`${item.name}: the same serial was scanned twice`, 400);
  }

  if (input.poId) await lockPoLinesForOrders(tx, [input.poId]);
  let po = input.poId ? await tx.purchaseOrder.findUnique({ where: { id: input.poId }, include: { lines: true, bills: true } }) : null;
  if (input.poId && !po) throw new DomainError("That purchase order was not found", 404);
  if (po && po.lifecycle !== State.poLifecycle.OPEN) throw new DomainError(`${po.number} is ${po.lifecycle.toLowerCase()}; receive against an open order`, 409);
  const vendorId = po?.vendorId ?? input.vendorId;

  const strict = !options.allowReverseFlow;
  const billed = new Map<number, number>();
  if (strict && po?.vendorId && po.bills.some((bill) => bill.kind === "INVENTORY" && bill.status === State.bill.POSTED)) {
    for (const line of po.lines) billed.set(line.id, Math.max(0, line.qtyBilled - line.qtyReceived));
  }

  // Allocate each count against the same PO, without reusing a line's remaining quantity.
  type Planned = { itemId: number; poLineId: number | null; qty: number; serials: string[]; slipPriceCents?: number | null };
  const expected: Planned[] = [];
  const extras: Planned[] = [];
  for (const a of arrivals) {
    let left = a.qty;
    let serials = [...a.serials];
    const lines = po?.lines.filter((line) => line.itemId === a.itemId) ?? [];
    const remaining = lines.reduce((sum, line) => sum + (billed.get(line.id) ?? 0), 0);
    if (strict && a.qty > remaining) {
      const item = items.find((row) => row.id === a.itemId)!;
      throw new DomainError(`${item.name}: only ${remaining} unit(s) are billed and waiting to be received. Post the vendor bill first.`, 409);
    }
    for (const line of lines) {
      const outstanding = strict ? (billed.get(line.id) ?? 0) : line.qtyOrdered - line.qtyReceived;
      if (outstanding <= 0 || left === 0) continue;
      const n = Math.min(outstanding, left);
      expected.push({ itemId: a.itemId, poLineId: line.id, qty: n, serials: serials.slice(0, n) });
      serials = serials.slice(n);
      left -= n;
      if (strict) billed.set(line.id, outstanding - n);
    }
    if (left > 0) extras.push({ itemId: a.itemId, poLineId: null, qty: left, serials, slipPriceCents: a.slipPriceCents });
  }

  const touched: { poId: number; planned: Planned[] }[] = [];
  if (po && expected.length) touched.push({ poId: po.id, planned: expected });
  if (extras.length) {
    const poHasPostedBill = po?.bills.some((b) => b.kind === "INVENTORY" && b.status === State.bill.POSTED) ?? false;
    if (po && !poHasPostedBill) {
      // Still unbilled: the order simply grows to what arrived.
      for (const extra of extras) {
        const line = po.lines.find((l) => l.itemId === extra.itemId);
        const poLine = line
          ? await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { qtyOrdered: { increment: extra.qty } } })
          : await tx.purchaseOrderLine.create({
              data: { poId: po.id, itemId: extra.itemId, qtyOrdered: extra.qty, unitCostCents: await estimateCost(tx, extra.itemId, vendorId, extra.slipPriceCents), addedAtDock: true },
            });
        extra.poLineId = poLine.id;
      }
      const existing = touched.find((t) => t.poId === po!.id);
      if (existing) existing.planned.push(...extras);
      else touched.push({ poId: po.id, planned: extras });
    } else {
      const lines = [];
      for (const extra of extras) {
        lines.push({ itemId: extra.itemId, qtyOrdered: extra.qty, unitCostCents: await estimateCost(tx, extra.itemId, vendorId, extra.slipPriceCents), addedAtDock: po != null });
      }
      const created = await createPo(tx, {
        vendorId,
        warehouseId: input.warehouseId,
        source: "SCAN",
        actor,
        notes: po ? `Arrived with ${po.number} but not on it` : "Created at the dock from a scan",
        lines,
      });
      extras.forEach((extra, i) => (extra.poLineId = created.lines[i]!.id));
      touched.push({ poId: created.id, planned: extras });
    }
  }

  const result: ReceiveResult = { poIds: [], receiptIds: [], receiptNumbers: [], draftBillIds: [], landedUnits: 0, heldUnits: 0 };
  for (const { poId, planned } of touched) {
    const docNumber = await nextNumber(tx, "WH_IN");
    const receipt = await tx.warehouseReceipt.create({
      data: { number: docNumber, poId, warehouseId: input.warehouseId, scanSessionId: input.scanSessionId, receivedBy: actor, receivedAt: input.date ?? new Date() },
    });
    const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, select: { warehouseId: true } });
    for (const p of planned) {
      const line = await tx.purchaseOrderLine.findUniqueOrThrow({ where: { id: p.poLineId! } });
      const landable = Math.min(p.qty, Math.max(0, line.qtyBilled - line.qtyLanded));
      const held = p.qty - landable;
      const receiptLine = await tx.receiptLine.create({ data: { receiptId: receipt.id, poLineId: line.id, itemId: p.itemId, qty: p.qty } });
      let valueCents = 0;
      if (landable > 0) {
        let left = landable;
        let serialOffset = 0;
        for (const billLine of await pendingBillLines(tx, line.id)) {
          const qty = Math.min(left, billLine.pending);
          if (qty === 0) break;
          const value = inboundShare(billLine.inboundCents, billLine.pending, qty);
          const lot = await landUnits(ctx, {
            itemId: p.itemId, warehouseId: input.warehouseId, qty, valueCents: value,
            fromHeld: false, docNumber, counter: { type: "BILL", id: billLine.billId },
            poLineId: line.id, receiptLineId: receiptLine.id, billLineId: billLine.id, receiptNonPosting: true,
          });
          if (billLine.vendorHeld) await changeSystemStock(tx, { itemId: p.itemId, warehouseId: order.warehouseId, kind: "VENDOR_HELD", qty: -qty });
          for (const serial of p.serials.slice(serialOffset, serialOffset + qty)) {
            await tx.serialUnit.create({ data: { itemId: p.itemId, serial, warehouseId: input.warehouseId, receiptLineId: receiptLine.id, lotId: lot.id, state: State.serialUnit.IN_STOCK } });
          }
          await tx.vendorBillLine.update({ where: { id: billLine.id }, data: { inboundCents: { decrement: value } } });
          valueCents += value;
          serialOffset += qty;
          left -= qty;
        }
        if (left !== 0) throw new DomainError("The bill line trail does not cover these units; run the books check", 409);
        await tx.receiptLine.update({ where: { id: receiptLine.id }, data: { landedQty: landable, valueCents } });
      }
      if (held > 0) await holdUnits(ctx, { itemId: p.itemId, warehouseId: input.warehouseId, qty: held, docNumber, poId });
      await tx.purchaseOrderLine.update({
        where: { id: line.id },
        data: { qtyReceived: { increment: p.qty }, qtyLanded: { increment: landable }, qtyHeld: { increment: held }, inboundCents: { decrement: valueCents } },
      });
      for (const serial of p.serials.slice(landable)) {
        try {
          await tx.serialUnit.create({ data: { itemId: p.itemId, serial, warehouseId: input.warehouseId, receiptLineId: receiptLine.id, state: State.serialUnit.HELD } });
        } catch {
          throw new DomainError(`Serial ${serial} has already been received`, 409);
        }
      }
      result.landedUnits += landable;
      result.heldUnits += held;
    }
    await refreshReceiptState(tx, receipt.id);
    const poNow = await tx.purchaseOrderLine.findMany({ where: { poId } });
    if (poNow.some((l) => l.qtyReceived > l.qtyBilled)) {
      const draft = await ensureDraftBill(tx, poId, actor);
      if (draft) result.draftBillIds.push(draft.id);
    }
    await refreshPoStatus(tx, poId);
    result.poIds.push(poId);
    result.receiptIds.push(receipt.id);
    result.receiptNumbers.push(docNumber);
  }
  return result;
}

export async function refreshReceiptState(tx: Tx, receiptId: number) {
  const lines = await tx.receiptLine.findMany({ where: { receiptId } });
  await tx.warehouseReceipt.update({ where: { id: receiptId }, data: { state: receiptState(lines) } });
}
