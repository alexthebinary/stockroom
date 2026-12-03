import { describe, expect, it } from "vitest";
import { expectBooksSound, ok, sampleCompany, testDb } from "./helpers";

async function setup() {
  const company = await sampleCompany();
  const { admin, ids } = company;
  const stocked = ok(await admin.post("/api/items", { sku: "GUARD-STOCK", name: "Stocked" })).body;
  const empty = ok(await admin.post("/api/items", { sku: "GUARD-EMPTY", name: "Empty" })).body;
  ok(await admin.post("/api/adjustments", { itemId: stocked.id, warehouseId: ids.warehouse, qty: 5, unitCostCents: 400, reason: "test stock" }));
  return { ...company, stocked, empty };
}

const itemAudits = (id: number) =>
  testDb().auditEvent.findMany({ where: { subjectType: "Item", subjectId: id, action: "item.updated" }, orderBy: { id: "asc" } });
const getItem = async (admin: Awaited<ReturnType<typeof setup>>["admin"], id: number) => ok(await admin.get(`/api/items/${id}`)).body;

describe("item field guard", () => {
  it("1. refuses a tracking change on an item with stock (409) and leaves it unchanged", async () => {
    const { admin, stocked } = await setup();
    const res = await admin.put(`/api/items/${stocked.id}`, { trackingMode: "SERIAL" });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect((await getItem(admin, stocked.id)).trackingMode).toBe("NONE");
    expect(await itemAudits(stocked.id)).toHaveLength(0);
    await expectBooksSound();
  });

  it("2. allows a tracking change on an item with no stock and audits it", async () => {
    const { admin, empty } = await setup();
    ok(await admin.put(`/api/items/${empty.id}`, { trackingMode: "SERIAL" }));
    expect((await getItem(admin, empty.id)).trackingMode).toBe("SERIAL");
    const rows = await itemAudits(empty.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.subjectType).toBe("Item");
    expect((rows[0]!.detail as { changes: Record<string, unknown> }).changes.trackingMode).toEqual(["NONE", "SERIAL"]);
    await expectBooksSound();
  });

  it("3. refuses lastCostCents and condition changes (400), accepts the same condition", async () => {
    const { admin, empty } = await setup();
    ok(await admin.put(`/api/items/${empty.id}`, { lastCostCents: 999 }), 400);
    ok(await admin.put(`/api/items/${empty.id}`, { condition: "DAMAGED" }), 400);
    ok(await admin.put(`/api/items/${empty.id}`, { condition: "NEW" }), 200);
    const item = await getItem(admin, empty.id);
    expect(item.condition).toBe("NEW");
    expect(item.lastCostCents).toBe(0);
    await expectBooksSound();
  });

  it("3b. ignores protected fields sent with their current value (full-row clients)", async () => {
    const { admin, empty } = await setup();
    ok(await admin.put(`/api/items/${empty.id}`, { condition: "NEW", lastCostCents: 0, trackingMode: "NONE", isBundle: false, conditionOfId: null, name: "Renamed" }));
    expect((await getItem(admin, empty.id)).name).toBe("Renamed");
    expect(await itemAudits(empty.id)).toHaveLength(1);
    await expectBooksSound();
  });

  it("4. saves priceCents, returns a new rowHash, and writes exactly one audit row", async () => {
    const { admin, empty } = await setup();
    const before = await getItem(admin, empty.id);
    expect(before.rowHash).toMatch(/^[0-9a-f]{12}$/);
    const put = ok(await admin.put(`/api/items/${empty.id}`, { priceCents: 1299 })).body;
    expect(put.rowHash).toMatch(/^[0-9a-f]{12}$/);
    const after = await getItem(admin, empty.id);
    expect(after.priceCents).toBe(1299);
    expect(after.rowHash).toMatch(/^[0-9a-f]{12}$/);
    expect(after.rowHash).not.toBe(before.rowHash);
    expect(put.rowHash).toBe(after.rowHash);
    const rows = await itemAudits(empty.id);
    expect(rows).toHaveLength(1);
    expect((rows[0]!.detail as { changes: Record<string, unknown> }).changes.priceCents).toEqual([null, 1299]);
    await expectBooksSound();
  });

  it("4b. allows priceCents on a bundle", async () => {
    const { admin, empty } = await setup();
    const bundle = ok(await admin.post("/api/bundles", { sku: "KIT-G", name: "Kit", priceCents: 5000, components: [{ itemId: empty.id, qty: 1 }] })).body;
    ok(await admin.put(`/api/items/${bundle.id}`, { priceCents: 6100 }));
    expect((await getItem(admin, bundle.id)).priceCents).toBe(6100);
    await expectBooksSound();
  });

  it("5. refuses deactivating a stocked item (409), allows it for an empty item", async () => {
    const { admin, stocked, empty } = await setup();
    const res = await admin.put(`/api/items/${stocked.id}`, { isActive: false });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect((await getItem(admin, stocked.id)).isActive).toBe(true);
    ok(await admin.put(`/api/items/${empty.id}`, { isActive: false }));
    expect((await getItem(admin, empty.id)).isActive).toBe(false);
    await expectBooksSound();
  });

  it("5b. refuses deactivating a component of an active bundle (409)", async () => {
    const { admin, empty } = await setup();
    ok(await admin.post("/api/bundles", { sku: "KIT-1", name: "Kit", components: [{ itemId: empty.id, qty: 1 }] }));
    const res = await admin.put(`/api/items/${empty.id}`, { isActive: false });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error).toContain("KIT-1");
    expect((await getItem(admin, empty.id)).isActive).toBe(true);
    await expectBooksSound();
  });

  it("6. refuses a SKU that differs from another item's only by case (409)", async () => {
    const { admin, empty } = await setup();
    ok(await admin.post("/api/items", { sku: "ABC-1", name: "Taken" }));
    const res = await admin.put(`/api/items/${empty.id}`, { sku: "abc-1" });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect((await getItem(admin, empty.id)).sku).toBe("GUARD-EMPTY");
    await expectBooksSound();
  });

  it("6b. refuses a defaultVendorId that is not a vendor (400)", async () => {
    const { admin, empty } = await setup();
    const res = await admin.put(`/api/items/${empty.id}`, { defaultVendorId: 999999 });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect((await getItem(admin, empty.id)).defaultVendorId).toBeNull();
  });

  it("7. a PUT with no actual changes returns 200 and writes no audit row", async () => {
    const { admin, empty } = await setup();
    const before = await getItem(admin, empty.id);
    const put = ok(await admin.put(`/api/items/${empty.id}`, { sku: "GUARD-EMPTY", name: "Empty", isActive: true })).body;
    expect(put.rowHash).toMatch(/^[0-9a-f]{12}$/);
    expect(put.rowHash).toBe(before.rowHash);
    expect(await itemAudits(empty.id)).toHaveLength(0);
    await expectBooksSound();
  });
});
