import { DomainError, State } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { audit } from "../audit";
import { inTx, type Tx } from "../db";
import { actorOf, idParam, notFound, parse } from "../http";
import { nextNumber } from "../numbering";
import { moveReturnBin, salesReturnPending } from "../stock";

const party = { id: true, name: true } as const;
const customer = { customer: { select: party } } as const;
const issueBody = z.object({
  lines: z.array(z.object({ lineId: z.number().int().positive(), qty: z.number().int() })).min(1),
});

const vendorPending = (line: { received: boolean; qty: number; qtyIssued: number }) =>
  line.received ? line.qty - line.qtyIssued : 0;

async function returnItems(tx: Tx, ids: (number | null)[]) {
  const items = await tx.item.findMany({
    where: { id: { in: ids.filter((id): id is number => id !== null) } },
    select: { id: true, sku: true, name: true, trackingMode: true },
  });
  return new Map(items.map((item) => [item.id, item]));
}

export function registerReturns(app: FastifyInstance, { db }: Deps) {
  app.get("/api/returns/pending", async () => db.$transaction(async (tx) => {
    const [customerDocs, vendorDocs] = await Promise.all([
      tx.salesReturn.findMany({
        where: { status: State.salesReturn.POSTED, lines: { some: { qtyReceived: { lt: tx.salesReturnLine.fields.qty } } } },
        include: {
          invoice: { select: customer },
          lines: { orderBy: { id: "asc" }, include: { invoiceLine: { select: { itemId: true } } } },
        },
        orderBy: { id: "desc" },
      }),
      tx.vendorCredit.findMany({
        where: { kind: "RETURN", lines: { some: { received: true, qtyIssued: { lt: tx.vendorCreditLine.fields.qty } } } },
        include: { lines: { orderBy: { id: "asc" } } },
        orderBy: { id: "desc" },
      }),
    ]);
    const customerLines = customerDocs.flatMap((doc) => doc.lines.filter((line) => salesReturnPending(line).qty > 0));
    const [items, bills, vendors, registeredSerials] = await Promise.all([
      returnItems(tx, [
        ...customerLines.map((line) => line.invoiceLine.itemId),
        ...vendorDocs.flatMap((doc) => doc.lines.map((line) => line.itemId)),
      ]),
      tx.vendorBill.findMany({
        where: { id: { in: vendorDocs.map((doc) => doc.billId) } },
        select: { id: true, po: { select: { warehouseId: true } } },
      }),
      tx.vendor.findMany({ where: { id: { in: vendorDocs.map((doc) => doc.vendorId) } }, select: party }),
      tx.serialUnit.findMany({
        where: { OR: customerLines.filter((line) => line.serials.length && line.invoiceLine.itemId != null)
          .map((line) => ({ itemId: line.invoiceLine.itemId!, serial: { in: line.serials } })) },
        select: { itemId: true, serial: true },
      }),
    ]);
    const registered = new Set(registeredSerials.map(({ itemId, serial }) => `${itemId}:${serial}`));
    const billById = new Map(bills.map((bill) => [bill.id, bill]));
    const vendorById = new Map(vendors.map((vendor) => [vendor.id, vendor]));
    const customerReturns = customerDocs.flatMap((doc) => {
      const lines = doc.lines.flatMap((line) => {
        const item = items.get(line.invoiceLine.itemId ?? 0);
        const pending = salesReturnPending(line).qty;
        if (!item || pending <= 0) return [];
        const serials = line.serials.slice(line.qtyFromCustody).filter((serial) => !registered.has(`${item.id}:${serial}`));
        return [{ lineId: line.id, itemId: item.id, sku: item.sku, name: item.name, pending, serials, trackingMode: item.trackingMode }];
      });
      return lines.length ? [{
        returnId: doc.id, number: doc.number, customer: doc.invoice.customer, warehouseId: doc.warehouseId,
        date: doc.returnDate.toISOString(), lines,
      }] : [];
    });
    const vendorReturns = vendorDocs.flatMap((doc) => {
      const vendor = vendorById.get(doc.vendorId);
      const po = billById.get(doc.billId)?.po;
      const lines = doc.lines.flatMap((line) => {
        const item = items.get(line.itemId);
        const pending = vendorPending(line);
        return item && pending > 0 ? [{ lineId: line.id, itemId: item.id, sku: item.sku, name: item.name, pending }] : [];
      });
      return vendor && po && lines.length ? [{
        creditId: doc.id, number: doc.number, vendor, warehouseId: po.warehouseId, date: doc.date.toISOString(), lines,
      }] : [];
    });
    return { customerReturns, vendorReturns };
  }, { isolationLevel: "RepeatableRead" }));

  const returnReceiptMovements = { register: "WH_IN", counterType: "SALES_RETURN", bucket: "ON_HAND" };

  async function returnReceipts(number?: string) {
    const moves = await db.stockMovement.groupBy({
      by: ["docNumber", "counterId"],
      where: { ...returnReceiptMovements, docNumber: number ?? { startsWith: "WH-IN-" } },
      _sum: { qtyDelta: true }, _min: { createdAt: true, actor: true }, orderBy: { _max: { id: "desc" } },
    });
    const docs = await db.salesReturn.findMany({
      where: { id: { in: moves.map((move) => move.counterId) } },
      select: { id: true, number: true, invoice: { select: customer } },
    });
    const byId = new Map(docs.map((doc) => [doc.id, doc]));
    return moves.flatMap((move) => {
      const doc = byId.get(move.counterId);
      return doc ? [{
        type: "CUSTOMER_RETURN_RECEIPT" as const,
        source: { kind: "SALES_RETURN" as const, id: doc.id, number: doc.number },
        number: move.docNumber, date: move._min.createdAt, actor: move._min.actor, units: move._sum.qtyDelta,
        return: { id: doc.id, number: doc.number }, customer: doc.invoice.customer,
      }] : [];
    });
  }

  app.get("/api/returns/receipts", async () => returnReceipts());

  app.get("/api/returns/receipts/:number", async (request) => {
    const { number } = parse(z.object({ number: z.string().regex(/^WH-IN-\d+$/) }), request.params);
    const [receipts, moves] = await Promise.all([
      returnReceipts(number),
      db.stockMovement.findMany({ where: { ...returnReceiptMovements, docNumber: number }, orderBy: { id: "asc" } }),
    ]);
    const receipt = receipts[0];
    if (!receipt) throw notFound("Warehouse receipt");
    return { ...receipt, lines: moves.map(({ id, itemId, warehouseId, qtyDelta, valueCents }) => ({ id, itemId, warehouseId, qty: qtyDelta, valueCents })) };
  });

  app.post("/api/vendor-credits/:id/issue", async (request) => {
    const { id } = parse(idParam, request.params);
    const { lines } = parse(issueBody, request.body);
    const actor = actorOf(request);
    if (new Set(lines.map((line) => line.lineId)).size !== lines.length) throw new DomainError("Select each credit line once.", 400);
    return inTx(db, async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "VendorCredit" WHERE "id" = ${id} FOR UPDATE`;
      const credit = await tx.vendorCredit.findUnique({ where: { id }, include: { lines: true } });
      if (!credit) throw notFound("Vendor credit");
      const items = await returnItems(tx, credit.lines.map((line) => line.itemId));
      const requested = lines.map(({ lineId, qty }) => {
        const line = credit.lines.find((entry) => entry.id === lineId);
        const item = items.get(line?.itemId ?? 0);
        if (!line || !item) throw new DomainError("That line is not on this vendor credit.", 400);
        const pending = credit.kind === "RETURN" ? vendorPending(line) : 0;
        if (qty < 1 || qty > pending) throw new DomainError(`${item.name}: only ${pending} unit(s) are waiting to ship back`, 400);
        return { lineId, itemId: item.id, qty };
      });
      const bill = await tx.vendorBill.findUniqueOrThrow({
        where: { id: credit.billId }, select: { po: { select: { warehouseId: true } } },
      });
      if (!bill.po) throw new DomainError("This vendor credit is missing its purchase order.", 409);
      const number = await nextNumber(tx, "WH_OUT");
      for (const { lineId, itemId, qty } of requested) {
        await moveReturnBin({ tx, actor }, {
          itemId, warehouseId: bill.po.warehouseId, qty: -qty, valueCents: 0, docNumber: number,
          counter: { type: "VENDOR_CREDIT", id }, bucket: "RETURN_OUTBOUND", register: "WH_OUT",
        });
        await tx.vendorCreditLine.update({ where: { id: lineId }, data: { qtyIssued: { increment: qty } } });
      }
      await audit(tx, actor, "vendorCredit.issued", "VendorCredit", id, { number });
      return { number };
    });
  });
}
