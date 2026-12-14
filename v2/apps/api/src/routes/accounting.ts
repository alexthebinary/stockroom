import { ROLES } from "@pi/domain";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Deps } from "../app";
import { checkBooks } from "../books";
import { inTx } from "../db";
import { actorOf, idParam, parse } from "../http";
import { repointRole } from "../ledger";

export function registerAccounting(app: FastifyInstance, { db }: Deps) {
  /** The chart with each account's balance (normal side positive). */
  app.get("/api/accounts", async () => {
    const [accounts, sums] = await Promise.all([
      db.account.findMany({ orderBy: { code: "asc" } }),
      db.journalLine.groupBy({ by: ["accountId", "side"], _sum: { amountCents: true } }),
    ]);
    return accounts.map((a) => {
      const debit = sums.find((s) => s.accountId === a.id && s.side === "DEBIT")?._sum.amountCents ?? 0;
      const credit = sums.find((s) => s.accountId === a.id && s.side === "CREDIT")?._sum.amountCents ?? 0;
      return { ...a, balanceCents: a.normalSide === "DEBIT" ? debit - credit : credit - debit };
    });
  });

  app.post("/api/accounts", async (request) => {
    const body = parse(
      z.object({
        code: z.string().trim().regex(/^\d{4}$/, "Use a four-digit code"),
        name: z.string().trim().min(1),
        type: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]),
        normalSide: z.enum(["DEBIT", "CREDIT"]),
        parentId: z.number().int().positive().nullish(),
        purpose: z.string().trim().optional(),
      }),
      request.body,
    );
    return db.account.create({ data: body });
  });

  app.put("/api/accounts/:id", async (request) => {
    const { id } = parse(idParam, request.params);
    const body = parse(z.object({ name: z.string().trim().min(1).optional(), purpose: z.string().trim().optional(), isActive: z.boolean().optional() }), request.body);
    return db.account.update({ where: { id }, data: body });
  });

  app.get("/api/posting-rules", async () => {
    const rules = await db.postingRule.findMany({ include: { account: true, changes: { orderBy: { at: "desc" }, take: 5 } } });
    return rules.map((r) => ({ ...r, ...ROLES[r.role as keyof typeof ROLES] }));
  });

  app.put("/api/posting-rules/:role", async (request) => {
    const { role } = parse(z.object({ role: z.string() }), request.params);
    const { accountId } = parse(z.object({ accountId: z.number().int().positive() }), request.body);
    return inTx(db, (tx) => repointRole(tx, role, accountId, actorOf(request)));
  });

  app.get("/api/books/check", async () => checkBooks(db));

  /** The general journal, newest first; filter by kind of transaction, page with skip. */
  app.get("/api/journal", async (request) => {
    const q = parse(
      z.object({
        sourceType: z.string().optional(),
        sourceId: z.coerce.number().int().optional(),
        event: z.string().optional(),
        q: z.string().trim().optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        take: z.coerce.number().int().min(1).max(500).default(50),
        skip: z.coerce.number().int().min(0).default(0),
      }).refine(({ from, to }) => !from || !to || from <= to, {
        path: ["to"], message: "End date must be on or after start date",
      }),
      request.query,
    );
    const entries = await db.journalEntry.findMany({
      where: {
        ...(q.sourceType ? { sourceType: q.sourceType } : {}),
        ...(q.sourceId != null ? { sourceId: q.sourceId } : {}),
        ...(q.event ? { event: q.event } : {}),
        ...((q.from || q.to) ? { date: {
          ...(q.from ? { gte: new Date(`${q.from}T00:00:00.000Z`) } : {}),
          ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + 86_400_000) } : {}),
        } } : {}),
        ...(q.q ? { OR: [
          { number: { contains: q.q, mode: "insensitive" as const } },
          { memo: { contains: q.q, mode: "insensitive" as const } },
          { actor: { contains: q.q, mode: "insensitive" as const } },
          { lines: { some: { account: { OR: [
            { code: { contains: q.q, mode: "insensitive" as const } },
            { name: { contains: q.q, mode: "insensitive" as const } },
          ] } } } },
        ] } : {}),
      },
      // Debits first, as a journal reads.
      include: { lines: { include: { account: true }, orderBy: [{ side: "desc" }, { id: "asc" }] }, reverses: { select: { number: true } } },
      orderBy: { id: "desc" },
      take: q.take,
      skip: q.skip,
    });
    // Each entry links to the document behind it (#72). Payments open their bill or invoice;
    // adjustments, opening stock, sales shipments and bundle shipments carry their document number in the memo.
    const idsOf = (type: string) => entries.filter((entry) => entry.sourceType === type).map((entry) => entry.sourceId);
    const [payments, customerPayments, credits] = await Promise.all([
      db.payment.findMany({ where: { id: { in: idsOf("PAYMENT") } }, select: { id: true, billId: true } }),
      db.customerPayment.findMany({ where: { id: { in: idsOf("CUSTOMER_PAYMENT") } }, select: { id: true, invoiceId: true } }),
      db.vendorCredit.findMany({ where: { id: { in: idsOf("VENDOR_CREDIT") } }, select: { id: true, billId: true } }),
    ]);
    const billByPayment = new Map(payments.map((payment) => [payment.id, payment.billId]));
    const invoiceByPayment = new Map(customerPayments.map((payment) => [payment.id, payment.invoiceId]));
    const billByCredit = new Map(credits.map((credit) => [credit.id, credit.billId]));
    const docInMemo = (memo: string | null) => memo?.match(/^(?:Opening stock )?([A-Z]+(?:-[A-Z]+)*-\d+)\b/)?.[1];
    const sourceUrl = (entry: (typeof entries)[number]): string | null => {
      const id = entry.sourceId;
      const or = <T,>(value: T | null | undefined, url: (value: T) => string) => (value == null ? null : url(value));
      switch (entry.sourceType) {
        case "BILL": case "BILL_VOID": return `/bills/${id}`;
        case "PAYMENT": return or(billByPayment.get(id), (bill) => `/bills/${bill}`);
        case "VENDOR_CREDIT": return or(billByCredit.get(id), (bill) => `/bills/${bill}`);
        case "RECEIPT": return `/receipts/${id}`;
        case "CUSTOMER_INVOICE": return `/sales/invoices/${id}`;
        case "CUSTOMER_PAYMENT": return or(invoiceByPayment.get(id), (invoice) => `/sales/invoices/${invoice}`);
        // Q22: a customer refund has its own document page.
        case "CUSTOMER_REFUND": return `/sales/refunds/${id}`;
        case "SALES_RETURN": return `/sales/returns/${id}`;
        // Q21: a sales shipment opens its warehouse issue (WH-OUT), as Inventory Movement does.
        case "SALES_SHIP": {
          const doc = docInMemo(entry.memo);
          return doc?.startsWith("WH-OUT-") ? `/items?tab=shipments&issue=${encodeURIComponent(doc)}` : `/sales/orders/${id}`;
        }
        case "TRANSFER": return `/transfers/${id}`;
        case "ADJUSTMENT": case "OPENING": {
          const doc = docInMemo(entry.memo);
          return doc?.startsWith("ADJ-") ? `/adjustments/${encodeURIComponent(doc)}` : null;
        }
        default: return null;
      }
    };
    return entries.map((entry) => ({
      ...entry,
      ...(entry.sourceType === "PAYMENT" ? { billId: billByPayment.get(entry.sourceId) ?? null } : {}),
      sourceUrl: sourceUrl(entry),
    }));
  });
}
