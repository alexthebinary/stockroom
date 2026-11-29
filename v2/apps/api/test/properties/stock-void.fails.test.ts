// Counterexample: void(bill) after a receipt does not restore pre-bill held (post-void onHand 0 held 1; pre-bill held 0, vendor-held 0, pool 0).
import { expect, it } from "vitest";
import { ok, sampleCompany, testDb } from "../helpers";

type Nets = {
  stock: { itemId: number; warehouseId: number; onHand: number; held: number; reserved: number }[];
  pools: { itemId: number; qty: number; valueCents: number }[];
  system: { itemId: number; warehouseId: number; kind: string; qty: number; uncostedQty: number }[];
  gl: { accountId: number; netCents: number }[];
};

function doc(body: unknown) {
  const row = body as { id?: number; version?: number };
  if (row.id == null) throw new Error("response has no id");
  return { id: row.id, version: row.version ?? 0 };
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

it.fails("void(bill) after receipt does not restore pre-bill nets", async () => {
  const { admin, ids } = await sampleCompany();
  const po = doc(ok(await admin.post("/api/purchase-orders", {
    vendorId: ids.supplier, warehouseId: ids.warehouse,
    lines: [{ itemId: ids.widget, qtyOrdered: 1, unitCostCents: 100 }],
  })).body);
  const draft = doc(ok(await admin.post("/api/bills", { poId: po.id })).body);
  const edited = doc(ok(await admin.patch(`/api/bills/${draft.id}`, {
    version: draft.version, vendorInvoiceNumber: "AFTER-RCPT-FAIL",
  })).body);
  const before = await nets();
  ok(await admin.post(`/api/bills/${draft.id}/post`, { version: edited.version }));
  ok(await admin.post(`/api/purchase-orders/${po.id}/receive`, { items: [{ itemId: ids.widget, qty: 1 }] }));
  ok(await admin.post(`/api/bills/${draft.id}/void`));
  const after = await nets();
  const held = (net: Nets) => net.stock.find((row) => row.itemId === ids.widget)?.held ?? 0;
  const onHand = (net: Nets) => net.stock.find((row) => row.itemId === ids.widget)?.onHand ?? 0;
  const vendorHeld = (net: Nets) => net.system.find((row) => row.itemId === ids.widget && row.kind === "VENDOR_HELD")?.qty ?? 0;
  const pool = (net: Nets) => net.pools.find((row) => row.itemId === ids.widget) ?? { qty: 0, valueCents: 0 };
  expect(after, `actual onHand ${onHand(after)} held ${held(after)} vendorHeld ${vendorHeld(after)} poolQty ${pool(after).qty} poolValue ${pool(after).valueCents} expected onHand ${onHand(before)} held ${held(before)} vendorHeld ${vendorHeld(before)} poolQty ${pool(before).qty} poolValue ${pool(before).valueCents}; actual ${JSON.stringify(after)} expected ${JSON.stringify(before)}`).toEqual(before);
});
