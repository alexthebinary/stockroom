import { describe, expect, it } from "vitest";
import { ok, sampleCompany, testDb } from "./helpers";

/**
 * Step 2 of the spreadsheet integration plan: GET /api/items/catalog.csv and POST /api/items/batch.
 * CSV text is built or edited by hand here; nothing from @pi/domain's catalog helpers is used.
 */

type Co = Awaited<ReturnType<typeof sampleCompany>>;
type Row = { row: number; status: string; id?: number; sku: string; name: string; flags?: string[]; errors?: string[]; changes?: { field: string; from: unknown; to: unknown }[] };
type Plan = { commit: boolean; batchId: string; company: string; summary: Record<string, number>; notes: string[]; rows: Row[] };

// ── small CSV helpers (RFC 4180, enough for these tests) ──
function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, "");
  const out: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\r") { /* skip */ }
    else if (c === "\n") { row.push(cell); out.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); out.push(row); }
  return out;
}
const esc = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows: string[][]) => rows.map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";

/** The exported catalog as header + records keyed by header. */
async function exportCatalog(admin: Co["admin"], profileId: number) {
  const res = await admin.app.inject({ method: "GET", url: "/api/items/catalog.csv", headers: { "x-profile": String(profileId) } });
  expect(res.statusCode, res.body).toBe(200);
  const grid = parseCsv(res.body);
  const header = grid[0]!;
  const records = grid.slice(1).filter((r) => r.some((c) => c !== "")).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])) as Record<string, string>);
  return { text: res.body, headerLine: header, records, headers: res.headers };
}
const recordsToCsv = (header: string[], records: Record<string, string>[]) => toCsv([header, ...records.map((r) => header.map((h) => r[h] ?? ""))]);

const preview = async (admin: Co["admin"], csv: string, source = "csv") => ok(await admin.post("/api/items/batch", { commit: false, csv, source })).body as Plan;
const byKey = (plan: Plan, sku: string) => {
  const r = plan.rows.find((x) => x.sku.toLowerCase() === sku.toLowerCase());
  expect(r, `row for ${sku} in ${JSON.stringify(plan.rows)}`).toBeDefined();
  return r!;
};

async function mk(sku: string, extra: Record<string, unknown> = {}) {
  return testDb().item.create({ data: { sku, name: `Item ${sku}`, ...extra } });
}
async function stock(co: Co, itemId: number, qty = 5) {
  ok(await co.admin.post("/api/adjustments", { itemId, warehouseId: co.ids.warehouse, qty, unitCostCents: 400, reason: "test stock" }));
}
const count = (where: Record<string, unknown>) => testDb().auditEvent.count({ where });
const priceOf = async (sku: string) => (await testDb().item.findUniqueOrThrow({ where: { sku } })).priceCents;

describe("POST /api/items/batch and GET /api/items/catalog.csv", () => {
  it("1. export then re-import unchanged: all unchanged, nothing written, no audit rows (lb/in and a guarded SKU)", async () => {
    const co = await sampleCompany();
    await mk("-X1", { weightKg: 2.5, lengthCm: 25.4, widthCm: 12.7, heightCm: 5.08, priceCents: 1299, brand: "ACME" });
    await mk("PLAIN-1", { priceCents: 500, category: "Parts" });
    const before = await testDb().item.findMany({ orderBy: { id: "asc" } });
    const auditsBefore = await testDb().auditEvent.count();

    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    expect(exp.text.charCodeAt(0)).toBe(0xfeff); // BOM
    expect(exp.text).toContain("\r\n");
    expect(exp.headerLine).toEqual(["id", "sku", "name", "brand", "category", "model_number", "serial_number", "weight_lb", "length_in", "width_in", "height_in", "vendor", "reorder_point", "reorder_qty", "price", "active", "tracking", "condition", "avg_cost", "on_hand", "row_hash", "company"]);
    const guarded = exp.records.find((r) => r.name === "Item -X1")!;
    expect(guarded.sku).toBe("'-X1");
    expect(guarded.weight_lb).toBe("5.512");
    expect(guarded.length_in).toBe("10");
    expect(guarded.price).toBe("12.99");
    expect(exp.records.every((r) => r.company === "main")).toBe(true);

    const plan = await preview(co.admin, exp.text);
    expect(plan.commit).toBe(false);
    expect(plan.company).toBe("main");
    expect(plan.summary).toMatchObject({ create: 0, update: 0, conflict: 0, error: 0 });
    expect(plan.summary.unchanged).toBe(exp.records.length);
    expect(plan.rows.every((r) => r.status === "unchanged")).toBe(true);
    expect(await testDb().item.findMany({ orderBy: { id: "asc" } })).toEqual(before);
    expect(await testDb().auditEvent.count()).toBe(auditsBefore);
  });

  it("2. three price edits plus one new row: preview {update:3, create:1}; commit writes values and 4 item audit rows + 1 batch row", async () => {
    const co = await sampleCompany();
    for (const s of ["P-1", "P-2", "P-3"]) await mk(s, { priceCents: 1000 });
    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    const edited = exp.records.filter((r) => ["P-1", "P-2", "P-3"].includes(r.sku ?? ""));
    edited[0]!.price = "13.50"; edited[1]!.price = "14.00"; edited[2]!.price = "15.25";
    const fresh = { id: "", sku: "NEW-ROW", name: "Brand new", price: "7.00", company: "main" } as Record<string, string>;
    const csv = recordsToCsv(exp.headerLine, [...exp.records.map((r) => edited.find((e) => e.id === r.id) ?? r), fresh]);

    const plan = await preview(co.admin, csv);
    expect(plan.summary).toMatchObject({ update: 3, create: 1, conflict: 0, error: 0 });
    expect(byKey(plan, "NEW-ROW").status).toBe("create");
    expect(byKey(plan, "P-1").changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: "price", from: "$10.00", to: "$13.50" })]));
    expect(await priceOf("P-1")).toBe(1000); // preview wrote nothing

    const updatedBefore = await count({ action: "item.updated" });
    const createdBefore = await count({ action: "item.created" });
    const batchBefore = await count({ action: "items.batch" });
    const done = ok(await co.admin.post("/api/items/batch", { commit: true, csv, source: "csv", expect: { create: 1, update: 3 } })).body as Plan;
    expect(done.commit).toBe(true);
    expect(done.batchId).toBeTruthy();
    expect([await priceOf("P-1"), await priceOf("P-2"), await priceOf("P-3"), await priceOf("NEW-ROW")]).toEqual([1350, 1400, 1525, 700]);
    expect(await count({ action: "item.updated" })).toBe(updatedBefore + 3);
    expect(await count({ action: "item.created" })).toBe(createdBefore + 1);
    expect(await count({ action: "items.batch" })).toBe(batchBefore + 1);
    const evt = await testDb().auditEvent.findFirstOrThrow({ where: { action: "item.updated" }, orderBy: { id: "desc" } });
    expect(JSON.stringify(evt.detail)).toContain(done.batchId);
  });

  it("3. in-file duplicate SKU (abc / ABC): both rows error, carrying their row numbers", async () => {
    const co = await sampleCompany();
    const csv = "sku,name,price\r\nabc,First,1.00\r\nABC,Second,2.00\r\nother,Other,3.00\r\n";
    const plan = await preview(co.admin, csv);
    const dupes = plan.rows.filter((r) => r.sku.toLowerCase() === "abc");
    expect(dupes.map((r) => r.status)).toEqual(["error", "error"]);
    // `row` = spreadsheet row number: header is row 1, so the data rows are 2 and 3.
    expect(dupes.map((r) => r.row)).toEqual([2, 3]);
    expect(dupes.every((r) => (r.errors ?? []).length > 0)).toBe(true);
    expect(byKey(plan, "other").status).toBe("create");
    expect(plan.summary.error).toBe(2);
    // an erroring plan cannot be committed
    const res = ok(await co.admin.post("/api/items/batch", { commit: true, csv, source: "csv", expect: { create: 1, update: 0 } })).body as Plan;
    expect(res.commit).toBe(false);
    expect(await testDb().item.count({ where: { sku: { in: ["abc", "ABC", "other"] } } })).toBe(0);
  });

  it("4. a create row whose barcode already belongs to an item in the database is an error", async () => {
    const co = await sampleCompany();
    ok(await co.admin.post("/api/items", { sku: "HAS-CODE", name: "Has code", barcodes: [{ raw: "7770001112223" }] }));
    const csv = "sku,name,barcode\r\nFRESH-1,Fresh,7770001112223\r\nFRESH-2,Fresh two,999000111\r\n";
    const plan = await preview(co.admin, csv);
    expect(byKey(plan, "FRESH-1").status).toBe("error");
    expect((byKey(plan, "FRESH-1").errors ?? []).join(" ")).toMatch(/barcode/i);
    expect(byKey(plan, "FRESH-2").status).toBe("create");
  });

  it("5. a tracking change on a stocked item is an error; a changed on_hand column is ignored with a note", async () => {
    const co = await sampleCompany();
    const stocked = await mk("STOCKED-1", { priceCents: 100 });
    await mk("OTHER-5", { priceCents: 100 });
    await stock(co, stocked.id);
    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    const rec = exp.records.find((r) => r.sku === "STOCKED-1")!;
    expect(rec.on_hand).toBe("5");
    const tracking = { ...rec, tracking: "SERIAL" };
    const plan = await preview(co.admin, recordsToCsv(exp.headerLine, [tracking]));
    expect(byKey(plan, "STOCKED-1").status).toBe("error");
    expect((byKey(plan, "STOCKED-1").errors ?? []).join(" ")).toMatch(/5 units/);

    const other = exp.records.find((r) => r.sku === "OTHER-5")!;
    const plan2 = await preview(co.admin, recordsToCsv(exp.headerLine, [{ ...other, on_hand: "999", avg_cost: "123.00" }]));
    expect(byKey(plan2, "OTHER-5").status).toBe("unchanged");
    expect(plan2.summary.error).toBe(0);
    expect(plan2.notes.join("\n")).toContain("On hand and average cost are read-only here; use Adjustments");
    expect((await testDb().item.findUniqueOrThrow({ where: { sku: "STOCKED-1" } })).trackingMode).toBe("NONE");
  });

  it("6. a stale hash (item changed after the export) with a real edit is a conflict; no edit is unchanged", async () => {
    const co = await sampleCompany();
    await mk("STALE-1", { priceCents: 1000 });
    await mk("STALE-2", { priceCents: 1000 });
    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    await testDb().item.updateMany({ where: { sku: { in: ["STALE-1", "STALE-2"] } }, data: { priceCents: 1100 } });
    const a = { ...exp.records.find((r) => r.sku === "STALE-1")!, name: "Edited name" };
    const b = exp.records.find((r) => r.sku === "STALE-2")!; // untouched, stale hash
    const plan = await preview(co.admin, recordsToCsv(exp.headerLine, [a, b]));
    expect(byKey(plan, "STALE-1").status).toBe("conflict");
    expect(byKey(plan, "STALE-2").status).toBe("unchanged");
    expect(plan.summary).toMatchObject({ conflict: 1 });
    const res = ok(await co.admin.post("/api/items/batch", { commit: true, csv: recordsToCsv(exp.headerLine, [a]), source: "csv", expect: { create: 0, update: 1 } })).body as Plan;
    expect(res.commit).toBe(false);
    expect((await testDb().item.findUniqueOrThrow({ where: { sku: "STALE-1" } })).name).toBe("Item STALE-1");
  });

  it("7. rename swap A<->B is an error; a rename to a free SKU is an update flagged sku_rename", async () => {
    const co = await sampleCompany();
    await mk("SWAP-A");
    await mk("SWAP-B");
    await mk("RENAME-ME");
    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    const rec = (s: string) => exp.records.find((r) => r.sku === s)!;
    const swap = await preview(co.admin, recordsToCsv(exp.headerLine, [{ ...rec("SWAP-A"), sku: "SWAP-B" }, { ...rec("SWAP-B"), sku: "SWAP-A" }]));
    expect(swap.rows.map((r) => r.status)).toEqual(["error", "error"]);
    expect(swap.rows.flatMap((r) => r.errors ?? []).join(" ")).toMatch(/swap/i);

    const free = await preview(co.admin, recordsToCsv(exp.headerLine, [{ ...rec("RENAME-ME"), sku: "RENAMED-OK" }]));
    expect(free.rows).toHaveLength(1);
    expect(free.rows[0]).toMatchObject({ status: "update", sku: "RENAMED-OK" });
    expect(free.rows[0]!.flags).toContain("sku_rename");
  });

  it("8. a file from another company is a whole-file error and writes nothing", async () => {
    const co = await sampleCompany();
    await mk("CO-1", { priceCents: 100 });
    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    const rec = { ...exp.records.find((r) => r.sku === "CO-1")!, company: "co_7", price: "9.99" };
    const csv = recordsToCsv(exp.headerLine, [rec]);
    const res = await co.admin.post("/api/items/batch", { commit: true, csv, source: "csv", expect: { create: 0, update: 1 } });
    // Whole-file error: either a 4xx, or a 200 that did not commit and flags every row/the notes with the company.
    if (res.status === 200) {
      expect(res.body.commit).toBe(false);
      expect(JSON.stringify(res.body)).toContain("This file is from company co_7");
    } else {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(JSON.stringify(res.body)).toContain("co_7");
    }
    expect(await priceOf("CO-1")).toBe(100);
  });

  it("9. atomic: an expect mismatch is a 409 with no changes; a failure on the last row rolls everything back", async () => {
    const co = await sampleCompany();
    for (const s of ["AT-1", "AT-2", "AT-3"]) await mk(s, { priceCents: 1000 });
    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    const edits = ["AT-1", "AT-2"].map((s) => ({ ...exp.records.find((r) => r.sku === s)!, price: "20.00" }));
    const csv = recordsToCsv(exp.headerLine, edits);
    const mismatch = await co.admin.post("/api/items/batch", { commit: true, csv, source: "csv", expect: { create: 0, update: 5 } });
    expect(mismatch.status, JSON.stringify(mismatch.body)).toBe(409);
    expect(await priceOf("AT-1")).toBe(1000);
    expect(await priceOf("AT-2")).toBe(1000);

    // Inject a failure: updating the last row (renamed to BOOM) raises inside Postgres.
    const d = testDb();
    await d.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION pi_test_boom() RETURNS trigger AS $$ BEGIN IF NEW.sku = 'BOOM' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await d.$executeRawUnsafe(`CREATE TRIGGER pi_test_boom BEFORE UPDATE ON "Item" FOR EACH ROW EXECUTE FUNCTION pi_test_boom()`);
    try {
      const last = { ...exp.records.find((r) => r.sku === "AT-3")!, sku: "BOOM", price: "20.00" };
      const failing = recordsToCsv(exp.headerLine, [...edits, last]);
      const before = await d.item.findMany({ orderBy: { id: "asc" } });
      const auditsBefore = await d.auditEvent.count();
      const res = await co.admin.post("/api/items/batch", { commit: true, csv: failing, source: "csv", expect: { create: 0, update: 3 } });
      expect(res.status, JSON.stringify(res.body)).toBeGreaterThanOrEqual(400);
      expect(await d.item.findMany({ orderBy: { id: "asc" } })).toEqual(before);
      expect(await d.auditEvent.count()).toBe(auditsBefore);
    } finally {
      await d.$executeRawUnsafe(`DROP TRIGGER IF EXISTS pi_test_boom ON "Item"`);
      await d.$executeRawUnsafe(`DROP FUNCTION IF EXISTS pi_test_boom()`);
    }
  });

  it("10. headers `SKU`, ` Name ` and `Weight (lb)` are accepted (normalizeHeader)", async () => {
    const co = await sampleCompany();
    const csv = "SKU, Name ,Weight (lb)\r\nHDR-1,Header item,2.2\r\n";
    const plan = await preview(co.admin, csv);
    expect(plan.summary).toMatchObject({ create: 1, error: 0 });
    expect(plan.rows[0]).toMatchObject({ status: "create", sku: "HDR-1", name: "Header item" });
    ok(await co.admin.post("/api/items/batch", { commit: true, csv, source: "csv", expect: { create: 1, update: 0 } }));
    const item = await testDb().item.findUniqueOrThrow({ where: { sku: "HDR-1" } });
    expect(item.name).toBe("Header item");
    expect(item.weightKg).toBeCloseTo(0.998, 2); // 2.2 lb
  });

  it("11. a 1,000-row commit completes in under 60 s", async () => {
    const co = await sampleCompany();
    await testDb().item.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ sku: `BULK-${String(i).padStart(4, "0")}`, name: `Bulk ${i}`, priceCents: 1000 })) });
    const exp = await exportCatalog(co.admin, co.profiles.admin.id);
    const bulk = exp.records.filter((r) => (r.sku ?? "").startsWith("BULK-")).map((r) => ({ ...r, price: "12.34" }));
    expect(bulk).toHaveLength(1000);
    const csv = recordsToCsv(exp.headerLine, bulk);
    const started = Date.now();
    const done = ok(await co.admin.post("/api/items/batch", { commit: true, csv, source: "csv", expect: { create: 0, update: 1000 } })).body as Plan;
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(done.commit).toBe(true);
    expect(await testDb().item.count({ where: { sku: { startsWith: "BULK-" }, priceCents: 1234 } })).toBe(1000);
  }, 180_000);

  it("12. Board decision 1: rows without an id are matched to existing items by SKU, case-insensitively", async () => {
    const co = await sampleCompany();
    const a = await mk("Vend-A", { priceCents: 1000 });
    await mk("VEND-B", { priceCents: 2000 });
    const stocked = await mk("Vend-Stocked", { priceCents: 300 });
    await mk("Dup-Me", { priceCents: 300 });
    await stock(co, stocked.id);

    const csv = "sku,price\r\nvend-a,11.00\r\nvend-b,20.00\r\n";
    const plan = await preview(co.admin, csv);
    expect(plan.summary).toMatchObject({ update: 1, unchanged: 1, create: 0, error: 0, conflict: 0 });
    const ra = byKey(plan, "vend-a");
    expect(ra).toMatchObject({ status: "update", id: a.id });
    expect(ra.flags).toContain("matched_by_sku");
    expect(byKey(plan, "vend-b").status).toBe("unchanged");
    expect(byKey(plan, "vend-b").flags).toContain("matched_by_sku");

    const updatedBefore = await count({ action: "item.updated" });
    ok(await co.admin.post("/api/items/batch", { commit: true, csv, source: "csv", expect: { create: 0, update: 1 } }));
    expect(await priceOf("Vend-A")).toBe(1100);
    expect(await priceOf("VEND-B")).toBe(2000);
    expect(await count({ action: "item.updated" })).toBe(updatedBefore + 1); // one audit row, not two

    // The SKU keeps its stored case; a tracking change on a stocked item is an error.
    expect((await testDb().item.findUniqueOrThrow({ where: { id: a.id } })).sku).toBe("Vend-A");
    const trk = await preview(co.admin, "sku,tracking\r\nvend-stocked,SERIAL\r\n");
    expect(byKey(trk, "vend-stocked").status).toBe("error");

    // Same SKU twice in different case: both rows error.
    const dup = await preview(co.admin, "sku,price\r\ndup-me,1.00\r\nDUP-ME,2.00\r\n");
    expect(dup.rows.map((r) => r.status)).toEqual(["error", "error"]);
    expect(await priceOf("Dup-Me")).toBe(300);
  });
});
