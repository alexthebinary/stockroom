/** Invariant: mixed bills, invoices, returns, transfers, adjustments, and voids leave every inventory account at glCents === stockCents (problems empty, sound) and every journal entry balanced. */
import { describe, expect, it } from "vitest";
import { checkBooks } from "../../src/books";
import { ok, sampleCompany, testDb, type Client } from "../helpers";

const RUNS = Number(process.env.PI_PROPERTY_RUNS ?? 30);

/** Known counterexample seeds live in books.fails.test.ts and are not searched again. */
const KNOWN_SEEDS = new Set<number>([]);

const KINDS = ["gain", "loss", "purchase", "receive", "voidBill", "sale", "voidInvoice", "salesReturn", "voidReturn", "transfer", "vendorCredit"] as const;

type Kind = (typeof KINDS)[number];

type Planned =
  | { kind: "gain"; qty: number; unitCostCents: number }
  | { kind: "loss"; qty: number }
  | { kind: "purchase"; qty: number; unitCostCents: number; vendorInvoiceNumber: string }
  | { kind: "receive"; qty: number }
  | { kind: "voidBill" }
  | { kind: "sale"; qty: number; priceOverCost: number }
  | { kind: "voidInvoice" }
  | { kind: "salesReturn" }
  | { kind: "voidReturn" }
  | { kind: "transfer" }
  | { kind: "vendorCredit" };

type Step = { label: string; wrote: boolean };

type BooksSnapshot = {
  problems: string[];
  sound: boolean;
  accounts: { code: string; glCents: number; stockCents: number }[];
  unbalanced: { id: number; event: string; debit: number; credit: number }[];
  negative: string[];
};

type Failure = { at: number; trace: string[]; books: BooksSnapshot };

type Ctx = {
  admin: Client;
  accountant: Client;
  clerk: Client;
  widget: number;
  supplier: number;
  main: number;
  east: number;
  customerId: number | null;
};

const TAG: Record<Kind, string> = {
  gain: "a",
  loss: "b",
  purchase: "c",
  receive: "d",
  voidBill: "e",
  sale: "f",
  voidInvoice: "g",
  salesReturn: "h",
  voidReturn: "i",
  transfer: "j",
  vendorCredit: "k",
};

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function int(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function plan(seed: number): Planned[] {
  const rng = mulberry32(seed);
  const count = int(rng, 6, 12);
  const ops: Planned[] = [];
  for (let n = 0; n < count; n++) {
    const kind = KINDS[int(rng, 0, KINDS.length - 1)]!;
    if (kind === "gain") ops.push({ kind, qty: int(rng, 1, 5), unitCostCents: int(rng, 100, 5000) });
    else if (kind === "loss") ops.push({ kind, qty: int(rng, 1, 3) });
    else if (kind === "purchase") ops.push({ kind, qty: int(rng, 1, 4), unitCostCents: int(rng, 100, 4000), vendorInvoiceNumber: `P${seed}-${n}` });
    else if (kind === "receive") ops.push({ kind, qty: int(rng, 1, 4) });
    else if (kind === "sale") ops.push({ kind, qty: int(rng, 1, 3), priceOverCost: int(rng, 1, 500) });
    else ops.push({ kind });
  }
  return ops;
}

function httpOk(status: number): boolean {
  return status >= 200 && status < 300;
}

function stamp(res: { status: number; body: unknown }): string {
  if (httpOk(res.status)) return String(res.status);
  const error = res.body && typeof res.body === "object" && "error" in res.body ? String((res.body as { error: unknown }).error) : "";
  return error ? `${res.status}:${error.slice(0, 100)}` : String(res.status);
}

function readNum(body: unknown, key: string): number {
  if (!body || typeof body !== "object" || !(key in body)) throw new Error(`response missing ${key}`);
  const value = (body as Record<string, unknown>)[key];
  if (typeof value !== "number") throw new Error(`response ${key} is not a number`);
  return value;
}

async function onHand(itemId: number, warehouseId: number): Promise<number> {
  const row = await testDb().stockBalance.findUnique({ where: { itemId_warehouseId: { itemId, warehouseId } } });
  return row?.onHand ?? 0;
}

async function readBooks(): Promise<BooksSnapshot | null> {
  const report = await checkBooks(testDb());
  const entries = await testDb().journalEntry.findMany({
    orderBy: { id: "asc" },
    include: { lines: { select: { side: true, amountCents: true } } },
  });
  const unbalanced: BooksSnapshot["unbalanced"] = [];
  for (const entry of entries) {
    let debit = 0;
    let credit = 0;
    let other = 0;
    for (const line of entry.lines) {
      if (line.side === "DEBIT") debit += line.amountCents;
      else if (line.side === "CREDIT") credit += line.amountCents;
      else other += line.amountCents;
    }
    if (debit !== credit || other !== 0) unbalanced.push({ id: entry.id, event: entry.event, debit, credit });
  }
  const accounts = report.inventoryAccounts.map((account) => ({ code: account.code, glCents: account.glCents, stockCents: account.stockCents }));
  const variance = accounts.some((account) => account.glCents !== account.stockCents);
  const balances = await testDb().stockBalance.findMany({ select: { itemId: true, warehouseId: true, onHand: true, held: true, reserved: true } });
  const negative = balances.flatMap((row) => {
    const bits: string[] = [];
    if (row.onHand < 0) bits.push(`item ${row.itemId} warehouse ${row.warehouseId} onHand ${row.onHand}`);
    if (row.held < 0) bits.push(`item ${row.itemId} warehouse ${row.warehouseId} held ${row.held}`);
    if (row.reserved < 0) bits.push(`item ${row.itemId} warehouse ${row.warehouseId} reserved ${row.reserved}`);
    return bits;
  });
  if (report.problems.length === 0 && report.sound && !variance && unbalanced.length === 0 && negative.length === 0) return null;
  return { problems: report.problems, sound: report.sound, accounts, unbalanced, negative };
}

function skip(kind: Kind, detail: string): Step {
  return { label: `${TAG[kind]}:${kind} ${detail} skip`, wrote: false };
}

function done(kind: Kind, detail: string, wrote: boolean): Step {
  return { label: `${TAG[kind]}:${detail}`, wrote };
}

async function apply(op: Planned, ctx: Ctx): Promise<Step> {
  if (op.kind === "gain") {
    const res = await ctx.admin.post("/api/adjustments", {
      itemId: ctx.widget, warehouseId: ctx.main, qty: op.qty, unitCostCents: op.unitCostCents, reason: "property gain",
    });
    return done("gain", `gain qty=${op.qty} unitCostCents=${op.unitCostCents} ${stamp(res)}`, httpOk(res.status));
  }
  if (op.kind === "loss") {
    const res = await ctx.admin.post("/api/adjustments", {
      itemId: ctx.widget, warehouseId: ctx.main, qty: -op.qty, reason: "property loss",
    });
    return done("loss", `loss qty=${-op.qty} ${stamp(res)}`, httpOk(res.status));
  }
  if (op.kind === "purchase") {
    const po = await ctx.admin.post("/api/purchase-orders", {
      vendorId: ctx.supplier, warehouseId: ctx.main,
      lines: [{ itemId: ctx.widget, qtyOrdered: op.qty, unitCostCents: op.unitCostCents }],
    });
    const bits = [`purchase qty=${op.qty} unitCostCents=${op.unitCostCents} invoice=${op.vendorInvoiceNumber}`, `po=${stamp(po)}`];
    if (!httpOk(po.status)) return done("purchase", bits.join(" "), false);
    const draft = await ctx.accountant.post("/api/bills", { poId: readNum(po.body, "id") });
    bits.push(`bill=${stamp(draft)}`);
    if (!httpOk(draft.status)) return done("purchase", bits.join(" "), true);
    const edited = await ctx.accountant.patch(`/api/bills/${readNum(draft.body, "id")}`, {
      version: readNum(draft.body, "version"), vendorInvoiceNumber: op.vendorInvoiceNumber,
    });
    bits.push(`patch=${stamp(edited)}`);
    if (!httpOk(edited.status)) return done("purchase", bits.join(" "), true);
    const posted = await ctx.accountant.post(`/api/bills/${readNum(draft.body, "id")}/post`, { version: readNum(edited.body, "version") });
    bits.push(`post=${stamp(posted)}`);
    return done("purchase", bits.join(" "), true);
  }
  if (op.kind === "receive") {
    const po = await testDb().purchaseOrder.findFirst({
      where: { lifecycle: "OPEN" }, include: { lines: true }, orderBy: { id: "desc" },
    });
    const line = po?.lines.find((entry) => entry.itemId === ctx.widget && entry.qtyOrdered > entry.qtyReceived);
    if (!po || !line) return skip("receive", `qty<=${op.qty}`);
    const qty = Math.min(line.qtyOrdered - line.qtyReceived, op.qty);
    const res = await ctx.admin.post(`/api/purchase-orders/${po.id}/receive`, { items: [{ itemId: ctx.widget, qty }] });
    return done("receive", `receive po=${po.id} qty=${qty} ${stamp(res)}`, httpOk(res.status));
  }
  if (op.kind === "voidBill") {
    const bill = await testDb().vendorBill.findFirst({
      where: { status: "POSTED", kind: "INVENTORY", paidCents: 0 }, orderBy: { id: "desc" },
    });
    if (!bill) return skip("voidBill", "no unpaid posted bill");
    const res = await ctx.accountant.post(`/api/bills/${bill.id}/void`);
    return done("voidBill", `voidBill id=${bill.id} ${stamp(res)}`, httpOk(res.status));
  }
  if (op.kind === "sale") {
    const have = await onHand(ctx.widget, ctx.main);
    if (have <= 0) return skip("sale", `qty<=${op.qty}`);
    let wrote = false;
    const bits = [`sale qty<=${op.qty} over=${op.priceOverCost}`];
    if (ctx.customerId == null) {
      const created = await ctx.admin.post("/api/customers", { name: "Property customer" });
      bits.push(`customer=${stamp(created)}`);
      if (!httpOk(created.status)) return done("sale", bits.join(" "), false);
      ctx.customerId = readNum(created.body, "id");
      wrote = true;
    }
    const pool = await testDb().costPool.findUnique({ where: { itemId: ctx.widget } });
    const unit = pool && pool.qty > 0 ? Math.ceil(pool.valueCents / pool.qty) : 0;
    const qty = Math.min(have, op.qty);
    const unitPriceCents = unit + op.priceOverCost;
    const order = await ctx.admin.post("/api/sales-orders", {
      customerId: ctx.customerId, warehouseId: ctx.main, shippingCents: 0, taxRatePct: 0,
      lines: [{ itemId: ctx.widget, qtyOrdered: qty, unitPriceCents }],
    });
    bits.push(`order=${stamp(order)} qty=${qty} price=${unitPriceCents}`);
    if (!httpOk(order.status)) return done("sale", bits.join(" "), wrote);
    const invoice = await ctx.admin.post(`/api/sales-orders/${readNum(order.body, "id")}/invoice`);
    bits.push(`invoice=${stamp(invoice)}`);
    return done("sale", bits.join(" "), true);
  }
  if (op.kind === "voidInvoice") {
    const invoices = await testDb().customerInvoice.findMany({
      where: { status: "POSTED", paidCents: 0 },
      include: { salesReturns: { where: { status: "POSTED" }, select: { id: true } } },
      orderBy: { id: "desc" },
    });
    const invoice = invoices.find((row) => row.salesReturns.length === 0);
    if (!invoice) return skip("voidInvoice", "no unpaid invoice without a posted return");
    const res = await ctx.admin.post(`/api/customer-invoices/${invoice.id}/void`);
    return done("voidInvoice", `voidInvoice id=${invoice.id} ${stamp(res)}`, httpOk(res.status));
  }
  if (op.kind === "salesReturn") {
    const invoices = await testDb().customerInvoice.findMany({
      where: { status: "POSTED" },
      orderBy: { id: "desc" },
      include: {
        lines: {
          include: {
            custodialStock: true,
            salesReturnLines: { select: { qty: true, salesReturn: { select: { status: true } } } },
          },
        },
      },
    });
    let target: { invoiceId: number; lineId: number } | null = null;
    for (const invoice of invoices) {
      for (const line of invoice.lines) {
        const returned = line.salesReturnLines.filter((entry) => entry.salesReturn.status === "POSTED").reduce((sum, entry) => sum + entry.qty, 0);
        const custody = line.custodialStock.reduce((sum, lot) => sum + lot.qtyRemaining, 0);
        if (line.qty - returned >= 1 && custody >= 1) {
          target = { invoiceId: invoice.id, lineId: line.id };
          break;
        }
      }
      if (target) break;
    }
    if (!target) return skip("salesReturn", "no returnable posted invoice");
    const draft = await ctx.admin.post(`/api/customer-invoices/${target.invoiceId}/returns`, {
      warehouseId: ctx.main, refundCharges: false, reason: "Customer requested return",
      lines: [{ invoiceLineId: target.lineId, qty: 1 }],
    });
    if (!httpOk(draft.status)) return done("salesReturn", `salesReturn invoice=${target.invoiceId} draft=${stamp(draft)}`, false);
    const posted = await ctx.admin.post(`/api/sales-returns/${readNum(draft.body, "id")}/post`);
    return done("salesReturn", `salesReturn invoice=${target.invoiceId} id=${readNum(draft.body, "id")} post=${stamp(posted)}`, true);
  }
  if (op.kind === "voidReturn") {
    const doc = await testDb().salesReturn.findFirst({ where: { status: "POSTED" }, orderBy: { id: "desc" } });
    if (!doc) return skip("voidReturn", "no posted return");
    const res = await ctx.admin.post(`/api/sales-returns/${doc.id}/void`);
    return done("voidReturn", `voidReturn id=${doc.id} ${stamp(res)}`, httpOk(res.status));
  }
  if (op.kind === "transfer") {
    if (await onHand(ctx.widget, ctx.main) < 1) return skip("transfer", "main empty");
    const res = await ctx.clerk.post("/api/transfers", {
      fromWarehouseId: ctx.main, toWarehouseId: ctx.east, date: "2026-11-29", receiveNow: true, notes: "property transfer",
      lines: [{ itemId: ctx.widget, qty: 1 }],
    });
    return done("transfer", `transfer qty=1 ${stamp(res)}`, httpOk(res.status));
  }
  const lot = await testDb().inventoryLot.findFirst({
    where: { itemId: ctx.widget, warehouseId: ctx.main, qtyRemaining: { gt: 0 }, billLineId: { not: null } },
    orderBy: { id: "desc" },
  });
  if (!lot?.billLineId) return skip("vendorCredit", "no owned bill-line qty");
  const line = await testDb().vendorBillLine.findUnique({
    where: { id: lot.billLineId }, include: { bill: { select: { id: true, status: true, kind: true } } },
  });
  if (!line || line.bill.status !== "POSTED" || line.bill.kind !== "INVENTORY") return skip("vendorCredit", "bill line not posted");
  const res = await ctx.accountant.post(`/api/bills/${line.bill.id}/credits`, {
    kind: "RETURN", lines: [{ billLineId: line.id, qty: 1, received: true }],
  });
  return done("vendorCredit", `vendorCredit bill=${line.bill.id} line=${line.id} ${stamp(res)}`, httpOk(res.status));
}

async function run(seed: number, limit?: number): Promise<Failure | null> {
  const planned = plan(seed);
  const ops = planned.slice(0, limit ?? planned.length);
  const trace: string[] = [];
  try {
    const { admin, accountant, clerk, ids } = await sampleCompany();
    const east = ok(await admin.post("/api/warehouses", { code: "EAST", name: "East warehouse" })).body as { id: number };
    const ctx: Ctx = { admin, accountant, clerk, widget: ids.widget, supplier: ids.supplier, main: ids.warehouse, east: east.id, customerId: null };
    for (let i = 0; i < ops.length; i++) {
      const step = await apply(ops[i]!, ctx);
      trace.push(step.label);
      const books = await readBooks();
      if (books) return { at: i + 1, trace, books };
    }
    const books = await readBooks();
    if (books) return { at: trace.length, books, trace };
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`seed=${seed} prefix=${trace.length} ops=${JSON.stringify(trace)} threw: ${message}`, { cause: error });
  }
}

async function shrink(seed: number, failure: Failure): Promise<Failure> {
  for (let k = 1; k < failure.at; k++) {
    const earlier = await run(seed, k);
    if (earlier) return earlier;
  }
  return failure;
}

describe("books properties", () => {
  it("reports zero inventory variance and balanced journals after mixed documents", async () => {
    for (let seed = 0; seed < RUNS; seed++) {
      if (KNOWN_SEEDS.has(seed)) continue;
      const found = await run(seed);
      if (!found) continue;
      const failure = await shrink(seed, found);
      const detail = `seed=${seed} prefix=${failure.at} ops=${JSON.stringify(failure.trace)} problems=${JSON.stringify(failure.books.problems)} unbalanced=${JSON.stringify(failure.books.unbalanced)} negative=${JSON.stringify(failure.books.negative)} accounts=${JSON.stringify(failure.books.accounts)}`;
      expect(failure.books.problems, detail).toEqual([]);
      for (const account of failure.books.accounts) {
        expect(account.glCents, detail).toBe(account.stockCents);
      }
      expect(failure.books.sound, detail).toBe(true);
      expect(failure.books.unbalanced, detail).toEqual([]);
      expect(failure.books.negative, detail).toEqual([]);
    }
  }, 300_000);
});
