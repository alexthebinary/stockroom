// Invariants: onHand, held, reserved, and cost-pool qty/value never go negative; void(x) restores pre-x stock, custody, pool, and debit-minus-credit GL nets when nothing else landed. Invoice-void runs INVOICE_CYCLES random cycles (one company). 1000 cycles would be many minutes.
import { describe, expect, it } from "vitest";
import { checkBooks } from "../../src/books";
import { ok, sampleCompany, testDb } from "../helpers";

const RUNS = Number(process.env.PI_PROPERTY_RUNS ?? 25);
const INVOICE_CYCLES = 8;

type StockRow = { itemId: number; warehouseId: number; onHand: number; held: number; reserved: number };
type PoolRow = { itemId: number; qty: number; valueCents: number };
type SystemRow = { itemId: number; warehouseId: number; kind: string; qty: number; uncostedQty: number };
type GlRow = { accountId: number; netCents: number };
type Nets = { stock: StockRow[]; pools: PoolRow[]; system: SystemRow[]; gl: GlRow[] };
type Doc = { id: number; version: number; lines: { id: number }[] };

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function doc(body: unknown): Doc {
  const row = body as { id?: number; version?: number; lines?: { id?: number }[] };
  if (row.id == null) throw new Error("response has no id");
  return {
    id: row.id,
    version: row.version ?? 0,
    lines: (row.lines ?? []).flatMap((line) => (line.id == null ? [] : [{ id: line.id }])),
  };
}

function onHand(net: Nets, itemId: number, warehouseId: number) {
  return net.stock.find((row) => row.itemId === itemId && row.warehouseId === warehouseId)?.onHand ?? 0;
}

function systemQty(net: Nets, itemId: number, warehouseId: number, kind: string) {
  return net.system.find((row) => row.itemId === itemId && row.warehouseId === warehouseId && row.kind === kind)?.qty ?? 0;
}

async function nets(): Promise<Nets> {
  const db = testDb();
  const [balances, pools, system, lines] = await Promise.all([
    db.stockBalance.findMany(),
    db.costPool.findMany(),
    db.systemStockBalance.findMany(),
    db.journalLine.findMany({ select: { accountId: true, side: true, amountCents: true } }),
  ]);
  const gl = new Map<number, number>();
  for (const line of lines) {
    const signed = line.side === "DEBIT" ? line.amountCents : -line.amountCents;
    gl.set(line.accountId, (gl.get(line.accountId) ?? 0) + signed);
  }
  return {
    stock: balances
      .filter((row) => row.onHand !== 0 || row.held !== 0 || row.reserved !== 0)
      .map((row) => ({ itemId: row.itemId, warehouseId: row.warehouseId, onHand: row.onHand, held: row.held, reserved: row.reserved }))
      .sort((a, b) => a.itemId - b.itemId || a.warehouseId - b.warehouseId),
    pools: pools
      .filter((row) => row.qty !== 0 || row.valueCents !== 0)
      .map((row) => ({ itemId: row.itemId, qty: row.qty, valueCents: row.valueCents }))
      .sort((a, b) => a.itemId - b.itemId),
    system: system
      .filter((row) => row.qty !== 0 || row.uncostedQty !== 0)
      .map((row) => ({ itemId: row.itemId, warehouseId: row.warehouseId, kind: row.kind, qty: row.qty, uncostedQty: row.uncostedQty }))
      .sort((a, b) => a.itemId - b.itemId || a.warehouseId - b.warehouseId || a.kind.localeCompare(b.kind)),
    gl: [...gl.entries()]
      .filter(([, netCents]) => netCents !== 0)
      .map(([accountId, netCents]) => ({ accountId, netCents }))
      .sort((a, b) => a.accountId - b.accountId),
  };
}

async function assertBooks() {
  const report = await checkBooks(testDb());
  expect(report.problems, report.problems.join("; ")).toEqual([]);
}

async function settled() {
  const db = testDb();
  const [balances, pools] = await Promise.all([db.stockBalance.findMany(), db.costPool.findMany()]);
  for (const row of balances) {
    expect(row.onHand, `item ${row.itemId} warehouse ${row.warehouseId} onHand`).toBeGreaterThanOrEqual(0);
    expect(row.held, `item ${row.itemId} warehouse ${row.warehouseId} held`).toBeGreaterThanOrEqual(0);
    expect(row.reserved, `item ${row.itemId} warehouse ${row.warehouseId} reserved`).toBeGreaterThanOrEqual(0);
  }
  for (const pool of pools) {
    expect(pool.qty, `item ${pool.itemId} pool qty`).toBeGreaterThanOrEqual(0);
    expect(pool.valueCents, `item ${pool.itemId} pool value`).toBeGreaterThanOrEqual(0);
  }
  await assertBooks();
  return nets();
}

describe("stock void invariants", () => {
  it("voids an unpaid bill-and-hold invoice back to the pre-invoice nets", async () => {
    const { admin, ids } = await sampleCompany();
    const item = doc(ok(await admin.post("/api/items", { sku: "VOID-INV", name: "Void invoice item" })).body);
    const customer = doc(ok(await admin.post("/api/customers", { name: "Void customer" })).body);
    await settled();

    const cycle = async (index: number) => {
      const rand = mulberry32(index);
      const qty = 1 + Math.floor(rand() * 4);
      const unitCostCents = 1 + Math.floor(rand() * 900);
      const unitPriceCents = 1 + Math.floor(rand() * 1500);
      ok(await admin.post("/api/adjustments", {
        itemId: item.id, warehouseId: ids.warehouse, qty, unitCostCents, reason: "seed invoice",
      }));
      await settled();
      const order = doc(ok(await admin.post("/api/sales-orders", {
        customerId: customer.id, warehouseId: ids.warehouse,
        lines: [{ itemId: item.id, qtyOrdered: qty, unitPriceCents }],
      })).body);
      await settled();
      const before = await nets();
      const invoice = doc(ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body);
      const during = await settled();
      expect(onHand(during, item.id, ids.warehouse)).toBe(onHand(before, item.id, ids.warehouse) - qty);
      expect(systemQty(during, item.id, ids.warehouse, "CUSTODIAL")).toBe(systemQty(before, item.id, ids.warehouse, "CUSTODIAL") + qty);
      ok(await admin.post(`/api/customer-invoices/${invoice.id}/void`));
      expect(await settled()).toEqual(before);
    };

    for (let index = 0; index < INVOICE_CYCLES; index++) await cycle(index);
  });

  it("voids a posted sales return back to the pre-post nets", async () => {
    const { admin, ids } = await sampleCompany();
    const item = doc(ok(await admin.post("/api/items", { sku: "VOID-RMA", name: "Void return item" })).body);
    const customer = doc(ok(await admin.post("/api/customers", { name: "Return customer" })).body);
    const qty = 3;
    ok(await admin.post("/api/adjustments", {
      itemId: item.id, warehouseId: ids.warehouse, qty, unitCostCents: 500, reason: "seed return",
    }));
    await settled();
    const order = doc(ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: qty, unitPriceCents: 1200 }],
    })).body);
    await settled();
    const invoice = doc(ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body);
    await settled();
    const lineId = invoice.lines[0]?.id;
    expect(lineId).toEqual(expect.any(Number));
    const beforeDraft = await nets();
    const draft = doc(ok(await admin.post(`/api/customer-invoices/${invoice.id}/returns`, {
      warehouseId: ids.warehouse, reason: "Customer requested return",
      lines: [{ invoiceLineId: lineId, qty }],
    })).body);
    expect(await settled()).toEqual(beforeDraft);
    const beforePost = await nets();
    ok(await admin.post(`/api/sales-returns/${draft.id}/post`));
    await settled();
    ok(await admin.post(`/api/sales-returns/${draft.id}/void`));
    expect(await settled()).toEqual(beforePost);
  });

  it("voids an inventory bill with no receipt back to the pre-post nets", async () => {
    const { admin, ids } = await sampleCompany();
    const po = doc(ok(await admin.post("/api/purchase-orders", {
      vendorId: ids.supplier, warehouseId: ids.warehouse,
      lines: [{ itemId: ids.widget, qtyOrdered: 2, unitCostCents: 250 }],
    })).body);
    await settled();
    const draft = doc(ok(await admin.post("/api/bills", { poId: po.id })).body);
    await settled();
    const edited = doc(ok(await admin.patch(`/api/bills/${draft.id}`, {
      version: draft.version, vendorInvoiceNumber: "NO-RCPT",
    })).body);
    const before = await settled();
    ok(await admin.post(`/api/bills/${draft.id}/post`, { version: edited.version }));
    const posted = await settled();
    expect(systemQty(posted, ids.widget, ids.warehouse, "VENDOR_HELD")).toBe(2);
    ok(await admin.post(`/api/bills/${draft.id}/void`));
    expect(await settled()).toEqual(before);
  });

  it("records held units left by voiding an inventory bill after receipt", async () => {
    const { admin, ids } = await sampleCompany();
    const po = doc(ok(await admin.post("/api/purchase-orders", {
      vendorId: ids.supplier, warehouseId: ids.warehouse,
      lines: [{ itemId: ids.widget, qtyOrdered: 1, unitCostCents: 100 }],
    })).body);
    await settled();
    const draft = doc(ok(await admin.post("/api/bills", { poId: po.id })).body);
    await settled();
    const edited = doc(ok(await admin.patch(`/api/bills/${draft.id}`, {
      version: draft.version, vendorInvoiceNumber: "AFTER-RCPT",
    })).body);
    const before = await settled();
    ok(await admin.post(`/api/bills/${draft.id}/post`, { version: edited.version }));
    await settled();
    ok(await admin.post(`/api/purchase-orders/${po.id}/receive`, { items: [{ itemId: ids.widget, qty: 1 }] }));
    await settled();
    ok(await admin.post(`/api/bills/${draft.id}/void`));
    const after = await settled();
    expect(after.stock).toEqual([{ itemId: ids.widget, warehouseId: ids.warehouse, onHand: 0, held: 1, reserved: 0 }]);
    expect(after.pools).toEqual([]);
    expect(after.system.filter((row) => row.kind === "VENDOR_HELD")).toEqual([]);
    expect(after.gl).toEqual(before.gl);
  });

  it("does not void adjustments; oversized losses are refused and stock stays non-negative", async () => {
    const { admin, ids } = await sampleCompany();
    const item = doc(ok(await admin.post("/api/items", { sku: "VOID-ADJ", name: "Adjust item" })).body);
    await settled();
    for (let index = 0; index < RUNS; index++) {
      const rand = mulberry32(index);
      const gain = 1 + Math.floor(rand() * 6);
      const unitCostCents = Math.floor(rand() * 500);
      const beforeGain = await nets();
      ok(await admin.post("/api/adjustments", {
        itemId: item.id, warehouseId: ids.warehouse, qty: gain, unitCostCents, reason: "found units",
      }));
      const afterGain = await settled();
      expect(onHand(afterGain, item.id, ids.warehouse)).toBe(onHand(beforeGain, item.id, ids.warehouse) + gain);
      const have = onHand(afterGain, item.id, ids.warehouse);
      const tooMuch = have + 1 + Math.floor(rand() * 12);
      const refused = await admin.post("/api/adjustments", {
        itemId: item.id, warehouseId: ids.warehouse, qty: -tooMuch, reason: "count short",
      });
      expect(refused.status).toBe(400);
      expect(await nets()).toEqual(afterGain);
      await assertBooks();
      const lose = 1 + Math.floor(rand() * have);
      ok(await admin.post("/api/adjustments", {
        itemId: item.id, warehouseId: ids.warehouse, qty: -lose, reason: "count short",
      }));
      const afterLoss = await settled();
      expect(onHand(afterLoss, item.id, ids.warehouse)).toBe(have - lose);
    }
  });

  it("receive-now transfer keeps the cost pool and non-negative on-hand", async () => {
    const { admin, ids } = await sampleCompany();
    ok(await admin.post("/api/adjustments", {
      itemId: ids.widget, warehouseId: ids.warehouse, qty: 2, unitCostCents: 500, reason: "seed transfer",
    }));
    await settled();
    const east = doc(ok(await admin.post("/api/warehouses", { code: "EAST", name: "East warehouse" })).body);
    const before = await settled();
    const poolBefore = before.pools.find((row) => row.itemId === ids.widget);
    ok(await admin.post("/api/transfers", {
      fromWarehouseId: ids.warehouse, toWarehouseId: east.id, date: "2026-11-29", receiveNow: true,
      lines: [{ itemId: ids.widget, qty: 1 }],
    }), 201);
    const after = await settled();
    expect(after.pools.find((row) => row.itemId === ids.widget)).toEqual(poolBefore);
    expect(onHand(after, ids.widget, ids.warehouse)).toBe(1);
    expect(onHand(after, ids.widget, east.id)).toBe(1);
  });
});
