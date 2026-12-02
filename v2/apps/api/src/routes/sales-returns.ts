import { type AmountLine, DomainError, State } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { audit } from "../audit";
import { inTx, type Db, type Tx } from "../db";
import { actorOf, idParam, notFound, parse } from "../http";
import { postEntry, reverseEntry } from "../ledger";
import { nextNumber } from "../numbering";
import { lockOrder, refreshSalesOrder } from "../sales-state";
import { receiveSalesReturn, voidSalesReturnStock } from "../stock";
import { transition } from "../transition";

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
const returnLine = z.object({
  invoiceLineId: z.number().int().positive(),
  qty: z.number().int().positive(),
  qtyFromCustody: z.number().int().nonnegative().optional(),
  serials: z.array(z.string().trim().min(1).max(200)).default([]),
});
const returnBody = z.object({
  warehouseId: z.number().int().positive(),
  returnDate: z.iso.date().default(() => dateOnly(new Date())),
  reason: z.string().trim().min(1).max(2000),
  lines: z.array(returnLine).min(1),
});

const summary = {
  invoice: { select: { id: true, number: true, customer: { select: { id: true, name: true } } } },
  warehouse: { select: { id: true, name: true, code: true } },
} as const;
const returnDetail = {
  ...summary,
  lines: { include: { invoiceLine: { select: { itemId: true, description: true } } }, orderBy: { id: "asc" as const } },
};

async function loadInvoice(db: Db | Tx, id: number) {
  const invoice = await db.customerInvoice.findUnique({
    where: { id },
    include: {
      salesOrder: { select: { id: true, warehouseId: true, billAndHold: true } },
      lines: { include: { custodialStock: { orderBy: { id: "asc" } }, salesOrderLine: true } },
      salesReturns: { where: { status: State.salesReturn.POSTED }, include: { lines: true } },
    },
  });
  if (!invoice) throw notFound("Invoice");
  if (invoice.status !== State.customerInvoice.POSTED) throw new DomainError("Only a posted invoice can be returned.", 409);
  return invoice;
}

async function lockInvoice(tx: Tx, id: number) {
  // Keep the same lock order as payments and invoice voids.
  const [row] = await tx.$queryRaw<{ salesOrderId: number | null }[]>`
    SELECT "salesOrderId" FROM "CustomerInvoice" WHERE "id" = ${id} FOR UPDATE`;
  if (!row) throw notFound("Invoice");
  if (row.salesOrderId) await lockOrder(tx, row.salesOrderId);
}

async function loadItems(db: Db | Tx, ids: (number | null)[]) {
  const items = await db.item.findMany({
    where: { id: { in: ids.filter((id): id is number => id !== null) } },
    select: { id: true, sku: true, name: true, trackingMode: true, isBundle: true },
  });
  return new Map(items.map((item) => [item.id, item]));
}

function prorate(cents: number, quantity: number, total: number) {
  return total === 0 ? 0 : Math.round(cents * (quantity / total));
}

async function availableLines(db: Db | Tx, invoice: Awaited<ReturnType<typeof loadInvoice>>) {
  const items = await loadItems(db, invoice.lines.map((line) => line.itemId));
  const postedLines = invoice.salesReturns.flatMap((doc) => doc.lines);
  const billAndHold = invoice.salesOrder?.billAndHold === true;

  // Older shipments recorded some costing only on the order. Allocate those
  // unattributed units and cents to the oldest uncovered invoice quantities.
  const legacyIds = billAndHold ? [] : invoice.lines.flatMap((line) =>
    line.salesOrderLine && line.qtyCosted < line.qty ? [line.salesOrderLine.id] : []);
  const legacyLines = legacyIds.length ? await db.customerInvoiceLine.findMany({
    where: { salesOrderLineId: { in: legacyIds }, invoice: { status: State.customerInvoice.POSTED } },
    orderBy: [{ invoice: { invoiceDate: "asc" } }, { invoiceId: "asc" }, { id: "asc" }],
  }) : [];

  return invoice.lines.map((line) => {
    const soLine = line.salesOrderLine;
    const legacy = legacyLines.filter((entry) => entry.salesOrderLineId === soLine?.id);
    let qtyCosted = line.qtyCosted;
    let costCents = line.cogsCents;
    if (legacy.length && soLine) {
      const qty = Math.max(0, soLine.qtyCosted - legacy.reduce((sum, entry) => sum + entry.qtyCosted, 0));
      const cents = Math.max(0, soLine.cogsCents - legacy.reduce((sum, entry) => sum + entry.cogsCents, 0));
      let covered = 0;
      for (const entry of legacy) {
        const take = Math.min(qty - covered, entry.qty - entry.qtyCosted);
        if (entry.id === line.id) {
          qtyCosted += take;
          costCents += prorate(cents, covered + take, qty) - prorate(cents, covered, qty);
          break;
        }
        covered += take;
      }
    }
    const returned = postedLines.filter((entry) => entry.invoiceLineId === line.id);
    const returnedQty = returned.reduce((sum, entry) => sum + entry.qty, 0);
    const returnedShipped = returned.reduce((sum, entry) => sum + entry.qty - entry.qtyFromCustody, 0);
    const custodyQty = line.custodialStock.reduce((sum, lot) => sum + lot.qtyRemaining, 0);
    const shippedQty = billAndHold ? line.custodialStock.reduce((sum, lot) => sum + lot.qtyShipped, 0) : qtyCosted;
    const item = items.get(line.itemId ?? 0);
    const reason = item?.isBundle ? "Bundles cannot be returned. Contact accounting."
      : !item ? "This invoice line has no stock item."
      : null;
    return {
      line, item, reason, qtyCosted, costCents, custodyQty, returnedQty,
      returnedCostCents: returned.reduce((sum, entry) => sum + entry.costCents, 0),
      shippedQty: Math.max(0, shippedQty - returnedShipped),
    };
  });
}

async function planReturn(
  tx: Tx,
  invoice: Awaited<ReturnType<typeof loadInvoice>>,
  requested: { invoiceLineId: number; qty: number; qtyFromCustody?: number; serials: string[] }[],
) {
  if (new Set(requested.map((line) => line.invoiceLineId)).size !== requested.length) {
    throw new DomainError("Select each invoice line once.", 400);
  }
  const available = await availableLines(tx, invoice);
  const lines = requested.map((ask) => {
    const source = available.find(({ line }) => line.id === ask.invoiceLineId);
    if (!source) throw new DomainError("That line is not on this invoice.", 400);
    const { line, item, reason, custodyQty, shippedQty, returnedQty, returnedCostCents } = source;
    if (reason || !item) throw new DomainError(reason ?? "This invoice line has no stock item.", 400);
    if (ask.qty > line.qty - returnedQty) {
      throw new DomainError(`Only ${line.qty - returnedQty} of ${item.name} can still be returned.`, 409);
    }
    const qtyFromCustody = ask.qtyFromCustody ?? Math.min(ask.qty, custodyQty);
    if (qtyFromCustody > ask.qty || qtyFromCustody > custodyQty || ask.qty - qtyFromCustody > shippedQty) {
      throw new DomainError(`Choose up to ${custodyQty} of ${item.name} from customer custody and up to ${shippedQty} already shipped.`, 409);
    }
    if (item.trackingMode === "SERIAL") {
      if (ask.serials.length !== ask.qty || new Set(ask.serials).size !== ask.qty) {
        throw new DomainError(`Enter one unique serial number per returned ${item.name}.`, 400);
      }
    } else if (ask.serials.length) {
      throw new DomainError(`${item.name} does not use serial numbers.`, 400);
    }
    const allocations: { invoiceStockId: number; qty: number }[] = [];
    let fromCustody = qtyFromCustody;
    for (const lot of line.custodialStock) {
      if (!fromCustody) break;
      const qty = Math.min(fromCustody, lot.qtyRemaining);
      if (qty) allocations.push({ invoiceStockId: lot.id, qty });
      fromCustody -= qty;
    }
    return {
      invoiceLineId: line.id, itemId: item.id, soLineId: line.salesOrderLineId ?? undefined,
      qty: ask.qty, qtyFromCustody, serials: ask.serials, allocations,
      amountCents: ask.qty * line.unitPriceCents,
      // The invoice's share of the order's recognized cost is frozen at sale.
      // Cumulative rounding gives the last unit the remaining cents.
      costCents: Math.max(0, prorate(source.costCents, returnedQty + ask.qty, source.qtyCosted) - returnedCostCents),
    };
  });
  const subtotalCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  // Older posted returns could omit shipping and tax. Keep those decisions
  // out of the cumulative charge calculation.
  const credited = invoice.salesReturns.filter((doc) => doc.refundCharges);
  const eligibleSubtotal = credited.reduce((sum, doc) => sum + doc.subtotalCents, subtotalCents);
  const shippingCents = prorate(invoice.shippingCents, eligibleSubtotal, invoice.subtotalCents) -
    credited.reduce((sum, doc) => sum + doc.shippingCents, 0);
  const taxCents = prorate(invoice.taxCents, eligibleSubtotal, invoice.subtotalCents) -
    credited.reduce((sum, doc) => sum + doc.taxCents, 0);
  return { lines, totals: { subtotalCents, shippingCents, taxCents, totalCents: subtotalCents + shippingCents + taxCents } };
}

async function presentReturn(db: Db | Tx, id: number) {
  const doc = await db.salesReturn.findUnique({ where: { id }, include: returnDetail });
  if (!doc) throw notFound("Sales return");
  const items = await loadItems(db, doc.lines.map((line) => line.invoiceLine.itemId));
  return { ...doc, lines: doc.lines.map((line) => ({ ...line, item: items.get(line.invoiceLine.itemId ?? 0) })) };
}

async function moveReturn(tx: Tx, doc: { id: number; number: string }, to: "POSTED" | "VOID", data: { postedAt?: Date; postedBy?: string; voidedAt?: Date; voidedBy?: string }) {
  await transition({
    machine: "salesReturn", to, label: doc.number,
    apply: async (sources, status) => (await tx.salesReturn.updateMany({
      where: { id: doc.id, status: { in: sources } }, data: { status, ...data },
    })).count,
    current: async () => (await tx.salesReturn.findUnique({ where: { id: doc.id }, select: { status: true } }))?.status ?? null,
  });
}

async function lockReturn(tx: Tx, id: number) {
  const doc = await tx.salesReturn.findUnique({ where: { id }, select: { invoiceId: true } });
  if (!doc) throw notFound("Sales return");
  await lockInvoice(tx, doc.invoiceId);
  return tx.salesReturn.findUniqueOrThrow({
    where: { id },
    include: { lines: { orderBy: { invoiceLineId: "asc" }, include: { custody: true, invoiceLine: true } } },
  });
}

async function assertWarehouse(tx: Tx, id: number) {
  const warehouse = await tx.warehouse.findUnique({ where: { id }, select: { isActive: true } });
  if (!warehouse?.isActive) throw new DomainError("Choose an active warehouse for the return.", 400);
}

export function registerSalesReturns(app: FastifyInstance, { db }: Deps) {
  app.get("/api/sales-returns", async () =>
    db.salesReturn.findMany({ include: summary, orderBy: { id: "desc" }, take: 200 }));

  app.get("/api/sales-returns/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    return presentReturn(db, id);
  });

  app.get("/api/customer-invoices/:id/returnable", async (request) => {
    const { id } = parse(idParam, request.params);
    return db.$transaction(async (tx) => {
      const invoice = await loadInvoice(tx, id);
      const available = await availableLines(tx, invoice);
      return {
        id, number: invoice.number, invoiceDate: dateOnly(invoice.invoiceDate), today: dateOnly(new Date()),
        warehouseId: invoice.salesOrder?.warehouseId, shippingCents: invoice.shippingCents, taxCents: invoice.taxCents,
        lines: available.map(({ line, item, reason, custodyQty, shippedQty, returnedQty }) => ({
          id: line.id, qty: line.qty, unitPriceCents: line.unitPriceCents, item, reason, custodyQty, shippedQty, returnedQty,
        })),
      };
    }, { isolationLevel: "RepeatableRead" });
  });

  app.post("/api/customer-invoices/:id/returns", async (request) => {
    const { id } = parse(idParam, request.params);
    const body = parse(returnBody, request.body);
    const actor = actorOf(request);
    return inTx(db, async (tx) => {
      await lockInvoice(tx, id);
      const invoice = await loadInvoice(tx, id);
      await assertWarehouse(tx, body.warehouseId);
      if (body.returnDate < dateOnly(invoice.invoiceDate) || body.returnDate > dateOnly(new Date())) {
        throw new DomainError("Choose a return date between the invoice date and today.", 400);
      }
      const { totals, lines } = await planReturn(tx, invoice, body.lines);
      const number = await nextNumber(tx, "RMA");
      const doc = await tx.salesReturn.create({
        data: {
          number, invoiceId: id, reason: body.reason, returnDate: new Date(body.returnDate), warehouseId: body.warehouseId,
          refundCharges: true, createdBy: actor, ...totals,
          lines: { create: lines.map(({ invoiceLineId, qty, qtyFromCustody, serials, amountCents, costCents }) =>
            ({ invoiceLineId, qty, qtyFromCustody, serials, amountCents, costCents })) },
        },
      });
      await audit(tx, actor, "salesReturn.created", "SalesReturn", doc.id, { number, invoiceId: id });
      return presentReturn(tx, doc.id);
    });
  });

  app.post("/api/sales-returns/:id/post", async (request) => {
    const { id } = parse(idParam, request.params);
    const actor = actorOf(request);
    return inTx(db, async (tx) => {
      const doc = await lockReturn(tx, id);
      const invoice = await loadInvoice(tx, doc.invoiceId);
      const postedAt = new Date(Math.max(Date.now(), ...invoice.salesReturns.map((prior) => (prior.postedAt?.getTime() ?? 0) + 1)));
      await moveReturn(tx, doc, State.salesReturn.POSTED, { postedAt, postedBy: actor });
      await assertWarehouse(tx, doc.warehouseId);
      const { totals, lines } = await planReturn(tx, invoice, doc.lines);
      const amounts: AmountLine[] = [
        { role: "salesReturns", amountCents: totals.subtotalCents },
        { role: "salesReturnsShipping", amountCents: totals.shippingCents },
        { role: "salesTaxPayable", amountCents: totals.taxCents },
        { role: "receivable", amountCents: totals.totalCents, customerId: invoice.customerId },
      ];
      for (const [index, line] of lines.entries()) {
        const receivedLotId = await receiveSalesReturn({ tx, actor }, {
          itemId: line.itemId, warehouseId: doc.warehouseId, docNumber: doc.number, counter: { type: "SALES_RETURN", id },
          qty: line.qty, valueCents: line.costCents, serials: line.serials,
          custody: { warehouseId: invoice.salesOrder?.warehouseId ?? doc.warehouseId, allocations: line.allocations },
        });
        await tx.salesReturnLine.update({
          where: { id: doc.lines[index]!.id },
          data: { receivedLotId, costCents: line.costCents, custody: { create: line.allocations } },
        });
        if (line.qtyFromCustody && line.soLineId) await tx.salesOrderLine.update({
          where: { id: line.soLineId },
          data: { qtyInvoiced: { decrement: line.qtyFromCustody }, qtyReturnedFromCustody: { increment: line.qtyFromCustody } },
        });
        const dimensions = { amountCents: line.costCents, itemId: line.itemId, soLineId: line.soLineId };
        amounts.push({ role: "inventoryOnHand", ...dimensions }, { role: "cogs", ...dimensions });
      }
      await tx.salesReturn.update({ where: { id }, data: { ...totals, refundCharges: true } });
      await postEntry(tx, {
        event: "SALES_RETURN", date: doc.returnDate, sourceType: "SALES_RETURN", sourceId: id, actor,
        memo: `${doc.number} · ${invoice.number}`, lines: amounts,
      });
      if (invoice.salesOrder) await refreshSalesOrder(tx, invoice.salesOrder.id);
      await audit(tx, actor, "salesReturn.posted", "SalesReturn", id, totals);
      return presentReturn(tx, id);
    });
  });

  app.post("/api/sales-returns/:id/void", async (request) => {
    const { id } = parse(idParam, request.params);
    const actor = actorOf(request);
    return inTx(db, async (tx) => {
      const doc = await lockReturn(tx, id);
      await moveReturn(tx, doc, State.salesReturn.VOID, { voidedAt: new Date(), voidedBy: actor });
      if (doc.status === State.salesReturn.POSTED) {
        const invoice = await loadInvoice(tx, doc.invoiceId);
        const lineIds = new Set(doc.lines.map((line) => line.invoiceLineId));
        const sharesCharges = doc.refundCharges && (invoice.shippingCents !== 0 || invoice.taxCents !== 0);
        const dependent = invoice.salesReturns.find((later) => later.postedAt && doc.postedAt && later.postedAt > doc.postedAt &&
          ((sharesCharges && later.refundCharges) || later.lines.some((line) => lineIds.has(line.invoiceLineId))));
        if (dependent) throw new DomainError(`${dependent.number} depends on this return. Void it first.`, 409);
        for (const line of doc.lines) {
          const { itemId, salesOrderLineId } = line.invoiceLine;
          if (itemId == null || line.receivedLotId == null) throw new DomainError("This return is missing its received stock lot.", 409);
          await voidSalesReturnStock({ tx, actor }, {
            itemId, warehouseId: doc.warehouseId, docNumber: doc.number, counter: { type: "SALES_RETURN", id },
            qty: line.qty, valueCents: line.costCents, lotId: line.receivedLotId, serials: line.serials,
            custody: { warehouseId: invoice.salesOrder?.warehouseId ?? doc.warehouseId, allocations: line.custody },
          });
          if (line.qtyFromCustody && salesOrderLineId) await tx.salesOrderLine.update({
            where: { id: salesOrderLineId },
            data: { qtyInvoiced: { increment: line.qtyFromCustody }, qtyReturnedFromCustody: { decrement: line.qtyFromCustody } },
          });
        }
        const entry = await tx.journalEntry.findFirst({ where: { sourceType: "SALES_RETURN", sourceId: id, event: "SALES_RETURN", reversesId: null } });
        if (entry) await reverseEntry(tx, entry.id, actor);
        else if (doc.totalCents || doc.lines.some((line) => line.costCents)) throw new DomainError("This return is missing its journal entry.", 409);
        if (invoice.salesOrder) await refreshSalesOrder(tx, invoice.salesOrder.id);
      }
      await audit(tx, actor, "salesReturn.voided", "SalesReturn", id);
      return presentReturn(tx, id);
    });
  });
}
