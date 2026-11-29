import type { Tx } from "./db";

type Effect = { documentId: number; date: Date; cents: number };
type DocumentSource = { type: string; ids: number[]; parent?: Map<number, number> };

async function agingEffects(tx: Tx, role: "payable" | "receivable", asOf: Date, sources: DocumentSource[]): Promise<Effect[]> {
  const parents = new Map(sources.map(({ type, parent }) => [type, parent]));
  const lines = await tx.journalLine.findMany({
    where: {
      role,
      entry: { date: { lte: asOf }, OR: sources.map(({ type, ids }) => ({ sourceType: type, sourceId: { in: ids } })) },
    },
    select: { side: true, amountCents: true, entry: { select: { sourceType: true, sourceId: true, date: true } } },
  });
  return lines.map(({ side, amountCents, entry }) => ({
    documentId: parents.get(entry.sourceType)?.get(entry.sourceId) ?? entry.sourceId,
    date: entry.date,
    cents: side === (role === "payable" ? "CREDIT" : "DEBIT") ? amountCents : -amountCents,
  }));
}

export function outstandingAt(effects: Effect[], asOf: Date) {
  const balances = new Map<number, number>();
  for (const { documentId, date, cents } of effects) {
    if (date <= asOf) balances.set(documentId, (balances.get(documentId) ?? 0) + cents);
  }
  return balances;
}

export async function payableHistory(tx: Tx, asOf: Date) {
  const bills = await tx.vendorBill.findMany({ where: { billDate: { lte: asOf } }, orderBy: { dueDate: "asc" } });
  const ids = bills.map(({ id }) => id);
  const [vendors, payments, credits] = await Promise.all([
    tx.vendor.findMany({ where: { id: { in: bills.flatMap(({ vendorId }) => vendorId == null ? [] : [vendorId]) } } }),
    tx.payment.findMany({ where: { billId: { in: ids } }, select: { id: true, billId: true } }),
    tx.vendorCredit.findMany({ where: { billId: { in: ids } }, select: { id: true, billId: true } }),
  ]);
  const effects = await agingEffects(tx, "payable", asOf, [
    { type: "BILL", ids },
    { type: "BILL_VOID", ids },
    { type: "PAYMENT", ids: payments.map(({ id }) => id), parent: new Map(payments.map(({ id, billId }) => [id, billId])) },
    { type: "VENDOR_CREDIT", ids: credits.map(({ id }) => id), parent: new Map(credits.map(({ id, billId }) => [id, billId])) },
  ]);
  return { bills, vendors, effects };
}

export async function receivableHistory(tx: Tx, asOf: Date) {
  const invoices = await tx.customerInvoice.findMany({ where: { invoiceDate: { lte: asOf } }, orderBy: { dueDate: "asc" } });
  const ids = invoices.map(({ id }) => id);
  const [customers, payments, returns] = await Promise.all([
    tx.customer.findMany({ where: { id: { in: invoices.map(({ customerId }) => customerId) } } }),
    tx.customerPayment.findMany({ where: { invoiceId: { in: ids } }, select: { id: true, invoiceId: true } }),
    tx.salesReturn.findMany({ where: { invoiceId: { in: ids } }, select: { id: true, invoiceId: true } }),
  ]);
  const effects = await agingEffects(tx, "receivable", asOf, [
    { type: "CUSTOMER_INVOICE", ids },
    { type: "CUSTOMER_PAYMENT", ids: payments.map(({ id }) => id), parent: new Map(payments.map(({ id, invoiceId }) => [id, invoiceId])) },
    { type: "SALES_RETURN", ids: returns.map(({ id }) => id), parent: new Map(returns.map(({ id, invoiceId }) => [id, invoiceId])) },
  ]);
  return { invoices, customers, effects };
}
