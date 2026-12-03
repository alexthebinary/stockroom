import { describe, expect, it } from "vitest";
import { ok, sampleCompany } from "./helpers";

/** Contract C7: GET /api/reports/margin. */
type Row = {
  item: { id: number; sku: string; name: string; brand: string | null; category: string | null };
  priceCents: number | null;
  avgCostCents: number | null;
  lastCostCents: number;
  marginCents: number | null;
  marginPct: number | null;
  driftCents: number | null;
  driftPct: number | null;
};
type Co = Awaited<ReturnType<typeof sampleCompany>>;

async function seedItem(co: Co, sku: string, fields: { priceCents?: number | null; lastCostCents?: number; brand?: string; category?: string } = {}) {
  const item = ok(await co.admin.post("/api/items", { sku, name: `Margin ${sku}`, ...fields })).body as { id: number };
  return item.id;
}

/** Each call lands `qty` units at `unitCostCents` (opening stock), so the item's pool grows and lastCost becomes this cost. */
async function land(co: Co, itemId: number, qty: number, unitCostCents: number) {
  ok(await co.admin.post("/api/setup/opening-stock", { lines: [{ itemId, warehouseId: co.ids.warehouse, qty, unitCostCents }] }));
}

async function margin(co: Co) {
  const rows = (ok(await co.admin.get("/api/reports/margin")).body as { rows: Row[] }).rows;
  const mine = rows.filter((r) => r.item.sku.startsWith("MG-"));
  const by = (sku: string) => mine.find((r) => r.item.sku === sku);
  return { rows, mine, by };
}

describe("GET /api/reports/margin (C7)", () => {
  it("averages the cost pool, rounds, and reports margin and drift against it", async () => {
    const co = await sampleCompany();
    const a = await seedItem(co, "MG-A", { priceCents: 2500, brand: "Acme", category: "Gadgets" });
    await land(co, a, 2, 1000);
    await land(co, a, 1, 1100); // pool 3 units / $31.00 -> avg 1033.33 -> 1033; last cost 1100
    const { by } = await margin(co);
    const row = by("MG-A")!;
    expect(row.item).toEqual({ id: a, sku: "MG-A", name: "Margin MG-A", brand: "Acme", category: "Gadgets" });
    expect(row.priceCents).toBe(2500);
    expect(row.lastCostCents).toBe(1100);
    expect(row.avgCostCents).toBe(1033);
    expect(row.avgCostCents).not.toBe(row.lastCostCents);
    expect(row.marginCents).toBe(2500 - 1033);
    expect(row.marginPct).toBe(58.7); // 1467 / 2500 = 58.68 -> 1 dp
    expect(row.driftCents).toBe(1100 - 1033);
    expect(row.driftPct).toBe(6.5); // 67 / 1033 = 6.486 -> 1 dp
  });

  it("reports negative drift when the last cost is below the average", async () => {
    const co = await sampleCompany();
    const e = await seedItem(co, "MG-E", { priceCents: 3000 });
    await land(co, e, 1, 2000);
    await land(co, e, 1, 1000); // avg 1500, last 1000
    const row = (await margin(co)).by("MG-E")!;
    expect(row).toMatchObject({ avgCostCents: 1500, lastCostCents: 1000, marginCents: 1500, marginPct: 50, driftCents: -500, driftPct: -33.3 });
  });

  it("falls back to the last cost when there is no cost pool, and has no drift", async () => {
    const co = await sampleCompany();
    await seedItem(co, "MG-B", { priceCents: 1000, lastCostCents: 400 });
    const row = (await margin(co)).by("MG-B")!;
    expect(row).toMatchObject({ priceCents: 1000, avgCostCents: null, lastCostCents: 400, marginCents: 600, marginPct: 60, driftCents: null, driftPct: null });
  });

  it("has no margin when the price is not set, but still has drift", async () => {
    const co = await sampleCompany();
    const c = await seedItem(co, "MG-C"); // no price
    await land(co, c, 1, 500);
    const row = (await margin(co)).by("MG-C")!;
    expect(row).toMatchObject({ priceCents: null, avgCostCents: 500, lastCostCents: 500, marginCents: null, marginPct: null, driftCents: 0, driftPct: 0 });
  });

  it("has a margin in cents but no percentage when the price is zero", async () => {
    const co = await sampleCompany();
    await seedItem(co, "MG-D", { priceCents: 0, lastCostCents: 300 });
    const row = (await margin(co)).by("MG-D")!;
    expect(row).toMatchObject({ priceCents: 0, marginCents: -300, marginPct: null });
  });

  it("leaves out bundles and inactive items, and sorts by sku", async () => {
    const co = await sampleCompany();
    const z = await seedItem(co, "MG-Z", { priceCents: 500, lastCostCents: 100 });
    const a = await seedItem(co, "MG-A", { priceCents: 500, lastCostCents: 100 });
    const off = await seedItem(co, "MG-OFF", { priceCents: 500, lastCostCents: 100 });
    ok(await co.admin.post("/api/bundles", { sku: "MG-KIT", name: "Kit", priceCents: 9900, components: [{ itemId: a, qty: 1 }] }));
    ok(await co.admin.put(`/api/items/${off}`, { isActive: false }));
    const { rows, mine } = await margin(co);
    expect(mine.map((r) => r.item.sku)).toEqual(["MG-A", "MG-Z"]);
    expect(rows.some((r) => r.item.id === z)).toBe(true);
    const skus = rows.map((r) => r.item.sku);
    expect(skus).toEqual([...skus].sort());
    expect(skus).not.toContain("MG-KIT");
    expect(skus).not.toContain("MG-OFF");
  });
});
