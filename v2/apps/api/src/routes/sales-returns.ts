import { type AmountLine, DomainError, State } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { audit } from "../audit";
import { inTx, Prisma, type Db, type Tx } from "../db";
import { actorOf, idParam, notFound, parse } from "../http";
import { postEntry, reverseEntry } from "../ledger";
import { nextNumber } from "../numbering";
import { lockOrder, refreshSalesOrder } from "../sales-state";
import { moveReturnBin, receiveSalesReturn, salesReturnCustodyValue, salesReturnPending, voidSalesReturnStock } from "../stock";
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
  /** Shipping & handling credit typed by a person. Left out, the return takes its prorated share. */
  shippingCents: z.number().int().min(0).max(100_000_000).optional(),
});
const shippingBody = z.object({ shippingCents: z.number().int().min(0).max(100_000_000).nullable() });
const receiptBody = z.object({
  lines: z.array(z.object({
    lineId: z.number().int().positive(),
    qty: z.number().int(),
    serials: returnLine.shape.serials,
  })).min(1),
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
  shippingOverride?: number | null,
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
  const shippingLeft = Math.max(0, invoice.shippingCents - credited.reduce((sum, doc) => sum + doc.shippingCents, 0));
  const taxLeft = Math.max(0, invoice.taxCents - credited.reduce((sum, doc) => sum + doc.taxCents, 0));
  const clamp = (cents: number, max: number) => Math.min(max, Math.max(0, cents));
  let shippingCents: number;
  let taxCents: number;
  if (shippingOverride == null) {
    shippingCents = clamp(prorate(invoice.shippingCents, eligibleSubtotal, invoice.subtotalCents) -
      credited.reduce((sum, doc) => sum + doc.shippingCents, 0), shippingLeft);
    taxCents = clamp(prorate(invoice.taxCents, eligibleSubtotal, invoice.subtotalCents) -
      credited.reduce((sum, doc) => sum + doc.taxCents, 0), taxLeft);
  } else {
    if (shippingOverride > shippingLeft) {
      throw new DomainError(`Shipping & handling credit can be at most $${(shippingLeft / 100).toFixed(2)} on this invoice.`, 409);
    }
    shippingCents = shippingOverride;
    // Invoice tax is charged on goods plus shipping, so the credit follows the typed shipping.
    taxCents = clamp(Math.round(((subtotalCents + shippingCents) * invoice.taxRateBps) / 10000), taxLeft);
  }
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

async function checkReturnSerials(tx: Tx, id: number, lines: { itemId: number; serials: string[] }[]) {
  const serialLines = lines.filter((line) => line.serials.length);
  if (!serialLines.length) return;
  // Serial names must be unique across pending returns for the same item, even across invoices.
  const itemIds = [...new Set(serialLines.map((line) => line.itemId))];
  await tx.$queryRaw`SELECT "id" FROM "Item" WHERE "id" IN (${Prisma.join(itemIds)}) ORDER BY "id" FOR UPDATE`;
  const seen = new Set<string>();
  for (const { itemId, serials } of serialLines) {
    const registered = await tx.serialUnit.count({ where: { itemId, serial: { in: serials } } });
    const pending = await tx.salesReturnLine.count({ where: {
      salesReturnId: { not: id }, salesReturn: { status: State.salesReturn.POSTED },
      invoiceLine: { itemId }, serials: { hasSome: serials },
      qtyReceived: { lt: tx.salesReturnLine.fields.qty },
    } });
    if (registered || pending || serials.some((serial) => seen.has(`${itemId}:${serial}`))) {
      throw new DomainError("A returned serial is already registered for this item.", 409);
    }
    for (const serial of serials) seen.add(`${itemId}:${serial}`);
  }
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
      const { totals, lines } = await planReturn(tx, invoice, body.lines, body.shippingCents);
      const number = await nextNumber(tx, "RMA");
      const doc = await tx.salesReturn.create({
        data: {
          number, invoiceId: id, reason: body.reason, returnDate: new Date(body.returnDate), warehouseId: body.warehouseId,
          refundCharges: true, shippingOverride: body.shippingCents != null, createdBy: actor, ...totals,
          lines: { create: lines.map(({ invoiceLineId, qty, qtyFromCustody, serials, amountCents, costCents }) =>
            ({ invoiceLineId, qty, qtyFromCustody, serials, amountCents, costCents })) },
        },
      });
      await audit(tx, actor, "salesReturn.created", "SalesReturn", doc.id, { number, invoiceId: id });
      return presentReturn(tx, doc.id);
    });
  });

  app.patch("/api/sales-returns/:id/shipping", async (request) => {
    const { id } = parse(idParam, request.params);
    const { shippingCents } = parse(shippingBody, request.body);
    const actor = actorOf(request);
    return inTx(db, async (tx) => {
      const doc = await lockReturn(tx, id);
      if (doc.status !== State.salesReturn.DRAFT) throw new DomainError("Only a draft return can change its shipping credit.", 409);
      const invoice = await loadInvoice(tx, doc.invoiceId);
      const { totals } = await planReturn(tx, invoice, doc.lines, shippingCents);
      await tx.salesReturn.update({ where: { id }, data: { ...totals, shippingOverride: shippingCents != null } });
      await audit(tx, actor, "salesReturn.shippingChanged", "SalesReturn", id, { shippingCents });
      return presentReturn(tx, id);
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
      const { totals, lines } = await planReturn(tx, invoice, doc.lines, doc.shippingOverride ? doc.shippingCents : null);
      await checkReturnSerials(tx, id, lines);
      const amounts: AmountLine[] = [
        { role: "salesReturns", amountCents: totals.subtotalCents },
        { role: "salesReturnsShipping", amountCents: totals.shippingCents },
        { role: "salesTaxPayable", amountCents: totals.taxCents },
        { role: "receivable", amountCents: totals.totalCents, customerId: invoice.customerId },
      ];
      for (const [index, line] of lines.entries()) {
        const ctx = { tx, actor };
        const movement = {
          itemId: line.itemId, warehouseId: doc.warehouseId, docNumber: doc.number, counter: { type: "SALES_RETURN", id } as const,
        };
        const pending = salesReturnPending({ ...line, qtyReceived: 0 });
        const custodyLotId = line.qtyFromCustody ? await receiveSalesReturn(ctx, {
          ...movement, qty: line.qtyFromCustody, valueCents: salesReturnCustodyValue(line),
          serials: line.serials.slice(0, line.qtyFromCustody),
          custody: { warehouseId: invoice.salesOrder?.warehouseId ?? doc.warehouseId, allocations: line.allocations },
        }) : null;
        await moveReturnBin(ctx, { ...movement, ...pending, bucket: "RETURN_INBOUND", register: "WH_IN" });
        await tx.salesReturnLine.update({
          where: { id: doc.lines[index]!.id },
          data: {
            qtyFromCustody: line.qtyFromCustody, costCents: line.costCents, custody: { create: line.allocations },
            receivedLotId: pending.qty ? null : custodyLotId,
            custodyLotId: pending.qty ? custodyLotId : null,
          },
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

  app.post("/api/sales-returns/:id/receive", async (request) => {
    const { id } = parse(idParam, request.params);
    const { lines } = parse(receiptBody, request.body);
    const actor = actorOf(request);
    if (new Set(lines.map((line) => line.lineId)).size !== lines.length) throw new DomainError("Select each return line once.", 400);
    return inTx(db, async (tx) => {
      const doc = await lockReturn(tx, id);
      if (doc.status !== State.salesReturn.POSTED) throw new DomainError("Only a posted sales return can be received.", 409);
      const items = await loadItems(tx, doc.lines.map((line) => line.invoiceLine.itemId));
      const requested = lines.map(({ lineId, qty, serials }) => {
        const line = doc.lines.find((entry) => entry.id === lineId);
        const item = items.get(line?.invoiceLine.itemId ?? 0);
        if (!line || !item) throw new DomainError("That line is not on this sales return.", 400);
        const pending = salesReturnPending(line);
        if (qty < 1 || qty > pending.qty) throw new DomainError(`${item.name}: only ${pending.qty} unit(s) are waiting to be received`, 400);
        const eligibleSerials = line.serials.slice(line.qtyFromCustody);
        const serialQty = item.trackingMode === "SERIAL" || eligibleSerials.length ? qty : 0;
        if (serials.length !== serialQty || new Set(serials).size !== serialQty ||
            serials.some((serial) => !eligibleSerials.includes(serial))) {
          throw new DomainError(`${item.name}: select the serial numbers for the units being received`, 400);
        }
        const qtyReceived = line.qtyReceived + qty;
        const valueCents = pending.valueCents - salesReturnPending({ ...line, qtyReceived }).valueCents;
        return { line, item, qty, serials, valueCents };
      });
      const number = await nextNumber(tx, "WH_IN");
      for (const { line, item, qty, serials, valueCents } of requested) {
        if (serials.length && await tx.serialUnit.count({ where: { itemId: item.id, serial: { in: serials } } })) {
          throw new DomainError(`${item.name}: a selected serial is already registered`, 400);
        }
        const receivedLotId = await receiveSalesReturn({ tx, actor }, {
          itemId: item.id, warehouseId: doc.warehouseId, docNumber: number, counter: { type: "SALES_RETURN", id },
          qty, valueCents, serials,
        });
        await tx.salesReturnLine.update({
          where: { id: line.id }, data: { qtyReceived: { increment: qty }, receivedLotId: line.receivedLotId ?? receivedLotId },
        });
      }
      await audit(tx, actor, "salesReturn.received", "SalesReturn", id, { number });
      return { number, return: await presentReturn(tx, id) };
    });
  });

  app.post("/api/sales-returns/:id/void", async (request) => {
    const { id } = parse(idParam, request.params);
    const actor = actorOf(request);
    return inTx(db, async (tx) => {
      const doc = await lockReturn(tx, id);
      if (doc.status === State.salesReturn.POSTED && doc.lines.some((line) => line.qtyReceived > 0)) {
        throw new DomainError("Units from this return were already received. It can't be voided.", 409);
      }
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
          if (itemId == null) throw new DomainError("This return is missing its stock item.", 409);
          const ctx = { tx, actor };
          const movement = {
            itemId, warehouseId: doc.warehouseId, docNumber: doc.number, counter: { type: "SALES_RETURN", id } as const,
          };
          if (line.qtyFromCustody) {
            const lotId = line.custodyLotId ?? line.receivedLotId;
            if (lotId == null) throw new DomainError("This return is missing its received stock lot.", 409);
            await voidSalesReturnStock(ctx, {
              ...movement, qty: line.qtyFromCustody, valueCents: salesReturnCustodyValue(line),
              lotId, serials: line.serials.slice(0, line.qtyFromCustody),
              custody: { warehouseId: invoice.salesOrder?.warehouseId ?? doc.warehouseId, allocations: line.custody },
            });
          }
          const pending = salesReturnPending(line);
          await moveReturnBin(ctx, { ...movement, ...pending, qty: -pending.qty, bucket: "RETURN_INBOUND", register: "WH_OUT" });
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
