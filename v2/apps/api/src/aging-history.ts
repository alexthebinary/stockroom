import type { AgingBucket, Overview } from "@pi/domain";
import { DAY } from "./aging";
import { Prisma, type Tx } from "./db";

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
  const ordinaryEffects = await agingEffects(tx, "receivable", asOf, [
    { type: "CUSTOMER_INVOICE", ids },
    { type: "CUSTOMER_PAYMENT", ids: payments.map(({ id }) => id), parent: new Map(payments.map(({ id, invoiceId }) => [id, invoiceId])) },
    { type: "SALES_RETURN", ids: returns.map(({ id }) => id), parent: new Map(returns.map(({ id, invoiceId }) => [id, invoiceId])) },
  ]);
  const refundEffects = ids.length ? await tx.$queryRaw<Effect[]>`
    SELECT a."invoiceId" AS "documentId", e.date,
      CASE WHEN e."reversesId" IS NULL THEN a."amountCents" ELSE -a."amountCents" END AS cents
    FROM "CustomerRefundAllocation" a
    JOIN "JournalEntry" e ON e."sourceType" = 'CUSTOMER_REFUND' AND e."sourceId" = a."refundId"
    WHERE a."invoiceId" IN (${Prisma.join(ids)}) AND e.date <= ${asOf}`
    : [];
  return { invoices, customers, effects: [...ordinaryEffects, ...refundEffects] };
}

type OverviewAging = {
  aging: { role: "payable" | "receivable"; isCurrent: boolean; bucket: AgingBucket; cents: number }[];
  dueThisWeek: Overview["dueThisWeek"];
  dueThisWeekCents: bigint;
};

export async function overviewAging(tx: Tx, previousAsOf: Date, currentAsOf: Date) {
  // Attribute journal effects to documents for aging. The journal date controls
  // inclusion, and the due date controls the bucket. Reversals keep the source.
  const [summary] = await tx.$queryRaw<OverviewAging[]>`
    WITH effects AS (
      SELECT l.role, e.date, e."sourceType", e."sourceId",
        CASE WHEN (l.role = 'payable' AND l.side = 'CREDIT') OR (l.role = 'receivable' AND l.side = 'DEBIT')
          THEN l."amountCents" ELSE -l."amountCents" END AS cents
      FROM "JournalEntry" e JOIN "JournalLine" l ON l."entryId" = e.id
      WHERE e.date <= ${currentAsOf} AND l.role IN ('payable', 'receivable')
    ), attributed AS (
      SELECT e.role, e.date,
        CASE WHEN ra."invoiceId" IS NOT NULL THEN SIGN(e.cents) * ra."amountCents" ELSE e.cents END AS cents,
        CASE WHEN e.role = 'payable' THEN
          CASE e."sourceType"
            WHEN 'BILL' THEN e."sourceId"
            WHEN 'BILL_VOID' THEN e."sourceId"
            WHEN 'PAYMENT' THEN p."billId"
            WHEN 'VENDOR_CREDIT' THEN vc."billId"
          END
        ELSE
          CASE e."sourceType"
            WHEN 'CUSTOMER_INVOICE' THEN e."sourceId"
            WHEN 'CUSTOMER_PAYMENT' THEN cp."invoiceId"
            WHEN 'CUSTOMER_REFUND' THEN ra."invoiceId"
            WHEN 'SALES_RETURN' THEN sr."invoiceId"
          END
        END AS document_id
      FROM effects e
      LEFT JOIN "Payment" p ON e."sourceType" = 'PAYMENT' AND p.id = e."sourceId"
      LEFT JOIN "VendorCredit" vc ON e."sourceType" = 'VENDOR_CREDIT' AND vc.id = e."sourceId"
      LEFT JOIN "CustomerPayment" cp ON e."sourceType" = 'CUSTOMER_PAYMENT' AND cp.id = e."sourceId"
      LEFT JOIN "CustomerRefundAllocation" ra ON e."sourceType" = 'CUSTOMER_REFUND' AND ra."refundId" = e."sourceId"
      LEFT JOIN "SalesReturn" sr ON e."sourceType" = 'SALES_RETURN' AND sr.id = e."sourceId"
    ), balances AS (
      SELECT role, document_id, SUM(cents) AS current_cents,
        SUM(cents) FILTER (WHERE date <= ${previousAsOf}) AS previous_cents
      FROM attributed
      WHERE document_id IS NOT NULL
      GROUP BY role, document_id
      HAVING SUM(cents) > 0 OR SUM(cents) FILTER (WHERE date <= ${previousAsOf}) > 0
    ), documents AS (
      SELECT b.*, COALESCE(bill."dueDate", invoice."dueDate") AS due_date,
        bill.number, bill."vendorId"
      FROM balances b
      LEFT JOIN "VendorBill" bill ON b.role = 'payable' AND bill.id = b.document_id
      LEFT JOIN "CustomerInvoice" invoice ON b.role = 'receivable' AND invoice.id = b.document_id
      WHERE COALESCE(bill."dueDate", invoice."dueDate") IS NOT NULL
    ), aging AS (
      SELECT role, is_current AS "isCurrent", SUM(open_cents) AS cents,
        CASE
          WHEN due_date > as_of - INTERVAL '1 day' THEN 'current'
          WHEN due_date > as_of - INTERVAL '31 days' THEN '1-30'
          WHEN due_date > as_of - INTERVAL '61 days' THEN '31-60'
          WHEN due_date > as_of - INTERVAL '91 days' THEN '61-90'
          ELSE '90+'
        END AS bucket
      FROM documents
      CROSS JOIN LATERAL (VALUES
        (false, previous_cents, ${previousAsOf}::timestamp),
        (true, current_cents, ${currentAsOf}::timestamp)
      ) AS periods(is_current, open_cents, as_of)
      WHERE open_cents > 0
      GROUP BY role, is_current, bucket
    ), upcoming AS (
      SELECT *, SUM(current_cents) OVER () AS total_cents
      FROM documents
      WHERE role = 'payable' AND current_cents > 0
        AND due_date > ${new Date(+currentAsOf - DAY)} AND due_date <= ${new Date(+currentAsOf + 7 * DAY)}
      ORDER BY due_date, document_id
      LIMIT 10
    )
    SELECT COALESCE((SELECT jsonb_agg(aging) FROM aging), '[]') AS aging,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', u.document_id, 'number', u.number, 'vendor', v.name,
          'dueDate', u.due_date AT TIME ZONE 'UTC', 'openCents', u.current_cents
        ) ORDER BY u.due_date, u.document_id)
        FROM upcoming u LEFT JOIN "Vendor" v ON v.id = u."vendorId"
      ), '[]') AS "dueThisWeek",
      COALESCE((SELECT total_cents FROM upcoming LIMIT 1), 0)::bigint AS "dueThisWeekCents"`;

  return {
    aging: summary!.aging,
    dueThisWeek: summary!.dueThisWeek.map((bill) => ({ ...bill, dueDate: new Date(bill.dueDate).toISOString() })),
    dueThisWeekCents: Number(summary!.dueThisWeekCents),
  };
}
