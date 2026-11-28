import { type AllocationBasis, DomainError, State } from "@pi/domain";
import { postEntry, reverseEntry } from "../ledger";
import { changeSystemStock, type StockCtx, unlandLot } from "../stock";
import { transition } from "../transition";
import { applyLineAdjustment, billLineStock } from "./adjust";
import { ensureDraftBill } from "./bills";
import { refreshPoStatus } from "./po";
import { lockBill } from "./locks";
import { refreshReceiptState } from "./receive";

/**
 * Void a posted bill. Refused while a payment or credit sits on it — undo
 * those first, or correct with a vendor credit instead.
 *
 * Inventory bill: units it landed go back to held (exactly the value they
 * brought leaves the pool), the bill's entry is reversed, and the PO gets a
 * fresh draft bill for those units. Refused once any of them has left stock,
 * or once a freight bill has been spread over the order (void that first).
 *
 * Freight-in bill: the same split is posted with the opposite sign, worked out
 * from where the units are TODAY — some may have sold since, so the reversal
 * can differ from the original by design.
 */
export async function voidBill(ctx: StockCtx, billId: number) {
  const { tx, actor } = ctx;
  await lockBill(tx, billId);
  const bill = await tx.vendorBill.findUniqueOrThrow({ where: { id: billId }, include: { lines: true, allocations: true } });
  if (bill.status !== State.bill.POSTED) throw new DomainError(`${bill.number} is ${bill.status.toLowerCase()}, not posted`, 409);
  const livePayments = await tx.payment.count({ where: { billId, status: State.payment.POSTED } });
  if (livePayments > 0 || bill.paidCents !== 0) throw new DomainError(`${bill.number} has payments on it; void those first`, 409);
  if (bill.creditedCents !== 0 || await tx.vendorCredit.count({ where: { billId } }) > 0) throw new DomainError(`${bill.number} has vendor credits on it and can't be voided`, 409);

  const billEntry = await tx.journalEntry.findFirstOrThrow({ where: { sourceType: "BILL", sourceId: billId, reversesId: null } });

  if (bill.kind === "INVENTORY") {
    const poLineIds = bill.lines.map((l) => l.poLineId!).filter(Boolean);
    const freight = await tx.landedCostAllocation.count({ where: { poLineId: { in: poLineIds }, freightBill: { status: State.bill.POSTED } } });
    if (freight > 0) throw new DomainError("A freight bill is spread over this order; void the freight bill first", 409);
    const lots = await tx.inventoryLot.findMany({ where: { sourceType: "BILL", sourceId: billId } });
    for (const line of bill.lines.filter(l => l.poLineId)) {
      const landedValue = lots.filter(l => l.billLineId === line.id).reduce((n,l) => n + l.valueCents, 0);
      if (landedValue + line.inboundCents !== line.landedCents) {
        throw new DomainError("Historical receipts pooled this bill's costs with other bills; use a vendor credit instead of voiding it", 409);
      }
    }
    const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: bill.poId! } });
    for (const line of bill.lines) {
      if (!line.vendorHeld || !line.itemId) continue;
      const { pending } = await billLineStock(tx, line.id);
      await changeSystemStock(tx, { itemId: line.itemId, warehouseId: po.warehouseId, kind: "VENDOR_HELD", qty: -pending });
    }
    const unlanded = [];
    for (const lot of lots) {
      const receiptLine = await tx.receiptLine.findUniqueOrThrow({ where: { id: lot.receiptLineId! }, include: { receipt: true } });
      await unlandLot(ctx, lot.id, { docNumber: receiptLine.receipt.number, poId: po.id, billId });
      await tx.receiptLine.update({ where: { id: receiptLine.id }, data: { landedQty: { decrement: lot.qtyIn }, valueCents: { decrement: lot.valueCents } } });
      const serials = await tx.serialUnit.findMany({ where: { lotId: lot.id, state: State.serialUnit.IN_STOCK }, take: lot.qtyIn, orderBy: { id: "desc" } });
      if (serials.length > 0) {
        await transition({
          machine: "serialUnit",
          to: State.serialUnit.HELD,
          from: [State.serialUnit.IN_STOCK],
          label: "Serial",
          apply: async (sources, to) => (await tx.serialUnit.updateMany({
            where: { id: { in: serials.map((s) => s.id) }, state: { in: sources } },
            data: { state: to, lotId: null },
          })).count,
          current: async () => State.serialUnit.IN_STOCK,
        });
      }
      await tx.purchaseOrderLine.update({
        where: { id: lot.poLineId! },
        data: { qtyLanded: { decrement: lot.qtyIn }, qtyHeld: { increment: lot.qtyIn }, inboundCents: { increment: lot.valueCents } },
      });
      await refreshReceiptState(tx, receiptLine.receiptId);
      if (!lot.receiptNonPosting) unlanded.push({ itemId: lot.itemId, poLineId: lot.poLineId!, valueCents: lot.valueCents });
    }
    if (unlanded.length) {
      await postEntry(tx, {
        event: "RECEIPT_LANDED",
        date: new Date(),
        sourceType: "BILL_VOID",
        sourceId: billId,
        actor,
        memo: `Units landed by ${bill.number} go back to awaiting a bill`,
        lines: unlanded.flatMap((u) => [
          { role: "inventoryOnHand" as const, amountCents: -u.valueCents, itemId: u.itemId, poLineId: u.poLineId },
          { role: "inventoryInbound" as const, amountCents: -u.valueCents, itemId: u.itemId, poLineId: u.poLineId },
        ]),
      });
    }
    for (const line of bill.lines.filter((l) => l.poLineId)) {
      await tx.purchaseOrderLine.update({
        where: { id: line.poLineId! },
        data: { qtyBilled: { decrement: line.qty }, billedCents: { decrement: line.landedCents }, inboundCents: { decrement: line.landedCents } },
      });
    }
    await tx.vendorBillLine.updateMany({ where: { billId }, data: { inboundCents: 0 } });
    await reverseEntry(tx, billEntry.id, actor);
    await voidPosted(tx, billId, actor);
    await ensureDraftBill(tx, po.id, actor);
    await refreshPoStatus(tx, po.id);
    return tx.vendorBill.findUniqueOrThrow({ where: { id: billId } });
  }

  if (bill.kind === "FREIGHT_IN") {
    const effects = [];
    for (const allocation of bill.allocations) {
      effects.push(await applyLineAdjustment(tx, allocation.poLineId, -allocation.amountCents));
    }
    await postEntry(tx, {
      event: "FREIGHT_IN_POSTED",
      date: new Date(),
      sourceType: "BILL_VOID",
      sourceId: billId,
      actor,
      memo: `Void ${bill.number} (${bill.allocationBasis as AllocationBasis} allocation reversed at today's stock)`,
      lines: [
        ...effects.flatMap((e) => [
          { role: "inventoryInbound" as const, amountCents: e.inbound, itemId: e.itemId, poLineId: e.poLineId },
          { role: "inventoryOnHand" as const, amountCents: e.onHand, itemId: e.itemId, poLineId: e.poLineId },
          { role: "cogs" as const, amountCents: e.cogs, itemId: e.itemId, poLineId: e.poLineId },
        ]),
        { role: "payable", amountCents: -bill.totalCents, vendorId: bill.vendorId! },
      ],
    });
    await voidPosted(tx, billId, actor);
    for (const poId of bill.targetPoIds) await refreshPoStatus(tx, poId);
    return tx.vendorBill.findUniqueOrThrow({ where: { id: billId } });
  }

  await reverseEntry(tx, billEntry.id, actor);
  await voidPosted(tx, billId, actor);
  return tx.vendorBill.findUniqueOrThrow({ where: { id: billId } });
}

/** POSTED → VOID. The caller already refused any other status with its own sentence. */
async function voidPosted(tx: StockCtx["tx"], billId: number, actor: string) {
  await transition({
    machine: "bill",
    to: State.bill.VOID,
    from: [State.bill.POSTED],
    label: "Bill",
    apply: async (sources, to) => (await tx.vendorBill.updateMany({
      where: { id: billId, status: { in: sources } },
      data: { status: to, voidedAt: new Date(), voidedBy: actor },
    })).count,
    current: async () => (await tx.vendorBill.findUnique({ where: { id: billId }, select: { status: true } }))?.status ?? null,
  });
}
