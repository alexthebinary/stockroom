import { describe, expect, it } from "vitest";
import { ok, sampleCompany, testDb } from "./helpers";

/** POST /api/vendors/batch (contract C5). */

type Co = Awaited<ReturnType<typeof sampleCompany>>;
type InRow = { row: number; id?: number; fields: Record<string, unknown> };
type OutRow = { row: number; status: string; id?: number; name: string; changes?: { field: string; from: unknown; to: unknown }[]; errors?: string[] };
type Plan = { commit: boolean; summary: { create: number; update: number; unchanged: number; error: number }; rows: OutRow[] };

const preview = async (co: Co, rows: InRow[]) => ok(await co.admin.post("/api/vendors/batch", { rows, commit: false })).body as Plan;
const commit = (co: Co, rows: InRow[], expect?: { create: number; update: number }) =>
  co.admin.post("/api/vendors/batch", { rows, commit: true, ...(expect ? { expect } : {}) });
const names = async () => (await testDb().vendor.findMany({ orderBy: { id: "asc" } })).map((v) => v.name);
const audits = (action: string) => testDb().auditEvent.count({ where: { action } });
const mk = (name: string, extra: Record<string, unknown> = {}) => testDb().vendor.create({ data: { name, ...extra } });

describe("POST /api/vendors/batch", () => {
  it("a row without id is a create; name is required", async () => {
    const co = await sampleCompany();
    const plan = await preview(co, [
      { row: 1, fields: { name: "Fresh Supply", kind: "CARRIER", email: "a@b.co", paymentTermsDays: 45 } },
      { row: 2, fields: { email: "x@y.com" } },
      { row: 3, fields: { name: "   " } },
    ]);
    expect(plan.commit).toBe(false);
    expect(plan.summary).toEqual({ create: 1, update: 0, unchanged: 0, error: 2 });
    expect(plan.rows[0]).toMatchObject({ row: 1, status: "create", name: "Fresh Supply" });
    expect(plan.rows[1]).toMatchObject({ row: 2, status: "error" });
    expect(plan.rows[1]!.errors).toContain("Name is required");
    expect(plan.rows[2]).toMatchObject({ row: 3, status: "error" });
    expect(plan.rows[2]!.errors).toContain("Name is required");
  });

  it("an update lists each changed field with from and to; fields not sent stay as they were", async () => {
    const co = await sampleCompany();
    const v = await mk("Old Name", { email: "old@x.com", phone: "555", paymentTermsDays: 30, kind: "SUPPLIER" });
    const plan = await preview(co, [{ row: 1, id: v.id, fields: { name: "New Name", paymentTermsDays: 60 } }]);
    expect(plan.summary).toMatchObject({ update: 1, create: 0, unchanged: 0, error: 0 });
    const row = plan.rows[0]!;
    expect(row).toMatchObject({ status: "update", id: v.id });
    expect(row.changes).toHaveLength(2);
    expect(row.changes).toEqual(expect.arrayContaining([
      { field: "name", from: "Old Name", to: "New Name" },
      { field: "paymentTermsDays", from: 30, to: 60 },
    ]));
    ok(await commit(co, [{ row: 1, id: v.id, fields: { name: "New Name", paymentTermsDays: 60 } }], { create: 0, update: 1 }));
    expect(await testDb().vendor.findUniqueOrThrow({ where: { id: v.id } })).toMatchObject({ name: "New Name", paymentTermsDays: 60, email: "old@x.com", phone: "555", kind: "SUPPLIER" });
  });

  it("the same value is unchanged, not an update", async () => {
    const co = await sampleCompany();
    const v = await mk("Same Co", { paymentTermsDays: 15, email: "s@c.com" });
    const plan = await preview(co, [{ row: 1, id: v.id, fields: { name: "Same Co", paymentTermsDays: 15, email: "s@c.com" } }, { row: 2, id: v.id, fields: {} }]);
    expect(plan.summary).toMatchObject({ update: 0, unchanged: 2, error: 0 });
    expect(plan.rows.map((r) => r.status)).toEqual(["unchanged", "unchanged"]);
  });

  it("an unknown id is an error", async () => {
    const co = await sampleCompany();
    const plan = await preview(co, [{ row: 1, id: 999999, fields: { name: "Ghost" } }]);
    expect(plan.rows[0]).toMatchObject({ status: "error" });
    expect(plan.rows[0]!.errors).toContain("Unknown vendor");
    expect(plan.summary.error).toBe(1);
  });

  it("a name clash with an existing active vendor is an error, case-insensitive and trimmed", async () => {
    const co = await sampleCompany();
    await mk("Acme Parts");
    const other = await mk("Other One");
    const plan = await preview(co, [
      { row: 1, fields: { name: "  ACME parts " } },
      { row: 2, id: other.id, fields: { name: "acme PARTS" } },
    ]);
    expect(plan.rows[0]).toMatchObject({ status: "error" });
    expect(plan.rows[0]!.errors!.join(" ")).toMatch(/Another vendor is named /);
    expect(plan.rows[1]).toMatchObject({ status: "error" });
    expect(plan.rows[1]!.errors!.join(" ")).toMatch(/Another vendor is named /);
  });

  it("renaming a vendor to its own name in another case is not a clash", async () => {
    const co = await sampleCompany();
    const v = await mk("Casey Co");
    const plan = await preview(co, [{ row: 1, id: v.id, fields: { name: "CASEY CO" } }]);
    expect(plan.rows[0]).toMatchObject({ status: "update" });
    expect(plan.summary.error).toBe(0);
  });

  it("an inactive vendor does not block its name", async () => {
    const co = await sampleCompany();
    await mk("Retired Co", { isActive: false });
    const plan = await preview(co, [{ row: 1, fields: { name: "Retired Co" } }]);
    expect(plan.rows[0]).toMatchObject({ status: "create" });
  });

  it("two rows in the batch with the same name clash (case-insensitive)", async () => {
    const co = await sampleCompany();
    const plan = await preview(co, [{ row: 1, fields: { name: "Twin Co" } }, { row: 2, fields: { name: "twin co " } }]);
    expect(plan.summary.error).toBeGreaterThanOrEqual(1);
    const errs = plan.rows.flatMap((r) => r.errors ?? []).join(" ");
    expect(errs).toMatch(/Another vendor is named /);
  });

  it("validates kind, email and paymentTermsDays", async () => {
    const co = await sampleCompany();
    const bad = (fields: Record<string, unknown>, i: number): InRow => ({ row: i, fields: { name: `V${i}`, ...fields } });
    const plan = await preview(co, [
      bad({ kind: "BANK" }, 1),
      bad({ email: "nope" }, 2),
      bad({ email: "a@b" }, 3),
      bad({ paymentTermsDays: -1 }, 4),
      bad({ paymentTermsDays: 366 }, 5),
      bad({ paymentTermsDays: 12.5 }, 6),
      bad({ kind: "CARRIER", email: "ok@ok.com", paymentTermsDays: 0 }, 7),
      bad({ paymentTermsDays: 365 }, 8),
    ]);
    expect(plan.rows.map((r) => r.status)).toEqual(["error", "error", "error", "error", "error", "error", "create", "create"]);
    for (const r of plan.rows.slice(0, 6)) expect(r.errors!.length).toBeGreaterThan(0);
  });

  it("preview writes nothing", async () => {
    const co = await sampleCompany();
    const v = await mk("Preview Target", { paymentTermsDays: 30 });
    const namesBefore = await names();
    const auditsBefore = await testDb().auditEvent.count();
    const plan = await preview(co, [{ row: 1, fields: { name: "Brand New" } }, { row: 2, id: v.id, fields: { paymentTermsDays: 90 } }]);
    expect(plan.summary).toMatchObject({ create: 1, update: 1 });
    expect(await names()).toEqual(namesBefore);
    expect((ok(await co.admin.get("/api/vendors")).body as { name: string }[]).map((x) => x.name)).not.toContain("Brand New");
    expect((await testDb().vendor.findUniqueOrThrow({ where: { id: v.id } })).paymentTermsDays).toBe(30);
    expect(await testDb().auditEvent.count()).toBe(auditsBefore);
  });

  it("commit without expect is 400 and writes nothing", async () => {
    const co = await sampleCompany();
    const before = await names();
    const res = await commit(co, [{ row: 1, fields: { name: "No Expect" } }]);
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(await names()).toEqual(before);
  });

  it("commit with an error row writes nothing and answers commit false", async () => {
    const co = await sampleCompany();
    const before = await names();
    const auditsBefore = await testDb().auditEvent.count();
    const res = await commit(co, [{ row: 1, fields: { name: "Good One" } }, { row: 2, fields: { name: "Bad", email: "nope" } }], { create: 1, update: 0 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.commit).toBe(false);
    expect(res.body.summary.error).toBe(1);
    expect(await names()).toEqual(before);
    expect(await testDb().auditEvent.count()).toBe(auditsBefore);
  });

  it("an expect that does not match is 409 with the fresh plan as the body, and writes nothing", async () => {
    const co = await sampleCompany();
    const v = await mk("Mismatch Co");
    const before = await names();
    const rows: InRow[] = [{ row: 1, fields: { name: "Mm New" } }, { row: 2, id: v.id, fields: { paymentTermsDays: 99 } }];
    const res = await commit(co, rows, { create: 2, update: 0 });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.summary).toMatchObject({ create: 1, update: 1 });
    expect(res.body.rows).toHaveLength(2);
    expect(res.body.commit).toBe(false);
    expect(await names()).toEqual(before);
  });

  it("a good commit writes the rows and audit events vendor.created / vendor.updated", async () => {
    const co = await sampleCompany();
    const v = await mk("Update Me", { paymentTermsDays: 30 });
    const created0 = await audits("vendor.created");
    const updated0 = await audits("vendor.updated");
    const rows: InRow[] = [
      { row: 1, fields: { name: "Made Fresh", kind: "CARRIER", email: "m@f.co", phone: "123", address: "1 Main", paymentTermsDays: 10 } },
      { row: 2, id: v.id, fields: { paymentTermsDays: 75, isActive: false } },
      { row: 3, fields: { name: "Second New" } },
    ];
    const res = ok(await commit(co, rows, { create: 2, update: 1 }));
    expect(res.body.commit).toBe(true);
    expect(res.body.summary).toMatchObject({ create: 2, update: 1, error: 0 });
    const made = await testDb().vendor.findFirstOrThrow({ where: { name: "Made Fresh" } });
    expect(made).toMatchObject({ kind: "CARRIER", email: "m@f.co", phone: "123", address: "1 Main", paymentTermsDays: 10, isActive: true });
    expect(await testDb().vendor.findFirst({ where: { name: "Second New" } })).not.toBeNull();
    expect(await testDb().vendor.findUniqueOrThrow({ where: { id: v.id } })).toMatchObject({ paymentTermsDays: 75, isActive: false });
    expect(await audits("vendor.created")).toBe(created0 + 2);
    expect(await audits("vendor.updated")).toBe(updated0 + 1);
    // the committed rows come back with ids
    expect(res.body.rows.filter((r: OutRow) => r.status === "create").every((r: OutRow) => typeof r.id === "number")).toBe(true);
  });

  it("unchanged rows write nothing even on commit", async () => {
    const co = await sampleCompany();
    const v = await mk("Still Co", { paymentTermsDays: 20 });
    const auditsBefore = await testDb().auditEvent.count();
    const res = ok(await commit(co, [{ row: 1, id: v.id, fields: { name: "Still Co", paymentTermsDays: 20 } }], { create: 0, update: 0 }));
    expect(res.body.summary).toMatchObject({ unchanged: 1, create: 0, update: 0 });
    expect(await testDb().auditEvent.count()).toBe(auditsBefore);
  });

  it("more than 2,000 rows is 400", async () => {
    const co = await sampleCompany();
    const rows = Array.from({ length: 2001 }, (_, i) => ({ row: i + 1, fields: { name: `Bulk ${i}` } }));
    const res = await co.admin.post("/api/vendors/batch", { rows, commit: false });
    expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(400);
  });

  it("exactly 2,000 rows is accepted as a preview", async () => {
    const co = await sampleCompany();
    const rows = Array.from({ length: 2000 }, (_, i) => ({ row: i + 1, fields: { name: `Bulk ${i}` } }));
    const plan = ok(await co.admin.post("/api/vendors/batch", { rows, commit: false })).body as Plan;
    expect(plan.summary.create).toBe(2000);
  });
});
