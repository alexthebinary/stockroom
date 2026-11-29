import { paymentStatus, receivingStatus, State } from "@pi/domain";
import type { Tx } from "./db";
import { notFound } from "./http";

export const shipTarget = (line: { qtyOrdered: number; qtyReturnedFromCustody: number }) =>
  line.qtyOrdered - line.qtyReturnedFromCustody;

const returnCredits = (returns: { totalCents: number }[]) => returns.reduce((sum, doc) => sum + doc.totalCents, 0);

export function invoiceOpenCents(invoice: { status: string; totalCents: number; paidCents: number }, returns: { totalCents: number }[]) {
  return invoice.status === State.customerInvoice.POSTED ? invoice.totalCents - invoice.paidCents - returnCredits(returns) : 0;
}

function invoicingOf(lines: { qtyOrdered: number; qtyInvoiced: number; qtyReturnedFromCustody: number }[]) {
  const invoiced = lines.reduce((s, l) => s + l.qtyInvoiced + l.qtyReturnedFromCustody, 0);
  if (invoiced === 0) return "NOT_INVOICED";
  return lines.every((l) => l.qtyInvoiced >= shipTarget(l)) ? "INVOICED" : "PARTIAL";
}

function shippingOf(lines: { qtyOrdered: number; qtyShipped: number; qtyReturnedFromCustody: number }[]) {
  const raw = receivingStatus(lines.map((l) => ({ qtyOrdered: shipTarget(l), qtyReceived: l.qtyShipped })));
  if (raw === "NOT_RECEIVED") return "NOT_SHIPPED";
  if (raw === "RECEIVED") return "SHIPPED";
  return "PARTIAL";
}

export async function lockOrder(tx: Tx, id: number) {
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT "id" FROM "SalesOrder" WHERE "id" = ${id} FOR UPDATE`;
  if (rows.length === 0) throw notFound("Sales order");
}

export async function refreshSalesOrder(tx: Tx, id: number) {
  const so = await tx.salesOrder.findUniqueOrThrow({ where: { id }, include: { lines: true, invoices: { include: { salesReturns: { where: { status: State.salesReturn.POSTED }, select: { totalCents: true } } } } } });
  const posted = so.invoices.filter((i) => i.status === State.customerInvoice.POSTED);
  const owed = posted.reduce((s, i) => s + i.totalCents - returnCredits(i.salesReturns), 0);
  const paid = posted.reduce((s, i) => s + i.paidCents, 0);
  return tx.salesOrder.update({
    where: { id },
    data: {
      invoicingStatus: invoicingOf(so.lines),
      paymentStatus: posted.length === 0 ? "UNPAID" : paymentStatus(owed, paid),
      shippingStatus: shippingOf(so.lines),
      version: { increment: 1 },
    },
    include: { lines: true, invoices: true },
  });
}
