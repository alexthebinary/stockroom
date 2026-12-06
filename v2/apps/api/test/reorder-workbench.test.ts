import { describe, expect, it } from "vitest";
import { ok, sampleCompany, testDb } from "./helpers";
import { deliverLegacy } from "./scan";

/** Contract C4, API part: `awaitingBill` on GET /api/reports/reorder and `quantities` on POST. */

type Co = Awaited<ReturnType<typeof sampleCompany>>;
type Row = { item: { id: number; sku: string }; onOrder: number; suggestedQty: number; awaitingBill?: number };

const rowsOf = async (co: Co) => (ok(await co.admin.get("/api/reports/reorder")).body.rows as Row[]);
const rowFor = async (co: Co, sku: string) => (await rowsOf(co)).find((r) => r.item.sku === sku);

async function item(co: Co, sku: string, extra: Record<string, unknown> = {}) {
  return ok(await co.admin.post("/api/items", { sku, name: sku, reorderPoint: 10, reorderQty: 5, defaultVendorId: co.ids.supplier, lastCostCents: 700, ...extra })).body as { id: number };
}
async function po(co: Co, itemId: number, qty: number) {
  return ok(await co.admin.post("/api/purchase-orders", { vendorId: co.ids.supplier, warehouseId: co.ids.warehouse, lines: [{ itemId, qtyOrdered: qty, unitCostCents: 700 }] })).body as { id: number };
}

describe("reorder workbench: awaitingBill", () => {
  it("is 0 with no orders, rises when units are received unbilled, and drops as they are billed", async () => {
    const co = await sampleCompany();
    const it1 = await item(co, "AWAIT-1");
    expect((await rowFor(co, "AWAIT-1"))!.awaitingBill).toBe(0);

    const order = await po(co, it1.id, 10);
    expect((await rowFor(co, "AWAIT-1"))!.awaitingBill).toBe(0);

    const received = await deliverLegacy(co.clerk, { warehouseId: co.ids.warehouse, poId: order.id }, [{ itemId: it1.id, qty: 6 }]);
    expect(received.submitted.status, JSON.stringify(received.submitted.body)).toBe(200);
    expect((await rowFor(co, "AWAIT-1"))!.awaitingBill).toBe(6);

    // Bill 4 of the 6 received and post it: 2 still wait for a bill.
    const draft = await testDb().vendorBill.findFirstOrThrow({ where: { poId: order.id }, include: { lines: true } });
    const edited = ok(await co.accountant.patch(`/api/bills/${draft.id}`, {
      version: draft.version, vendorInvoiceNumber: "AW-1", lines: [{ id: draft.lines[0]!.id, qty: 4, unitCostCents: 700 }],
    })).body;
    ok(await co.accountant.post(`/api/bills/${draft.id}/post`, { version: edited.version }));
    expect((await rowFor(co, "AWAIT-1"))!.awaitingBill).toBe(2);
  });

  it("sums across purchase orders for the same item", async () => {
    const co = await sampleCompany();
    const it1 = await item(co, "AWAIT-2");
    const a = await po(co, it1.id, 3);
    const b = await po(co, it1.id, 4);
    ok((await deliverLegacy(co.clerk, { warehouseId: co.ids.warehouse, poId: a.id }, [{ itemId: it1.id, qty: 3 }])).submitted);
    ok((await deliverLegacy(co.clerk, { warehouseId: co.ids.warehouse, poId: b.id }, [{ itemId: it1.id, qty: 2 }])).submitted);
    expect((await rowFor(co, "AWAIT-2"))!.awaitingBill).toBe(5);
  });

  it("existing fields stay as they were", async () => {
    const co = await sampleCompany();
    const it1 = await item(co, "AWAIT-3");
    const order = await po(co, it1.id, 10);
    ok((await deliverLegacy(co.clerk, { warehouseId: co.ids.warehouse, poId: order.id }, [{ itemId: it1.id, qty: 6 }])).submitted);
    expect(await rowFor(co, "AWAIT-3")).toMatchObject({ onOrder: 4, suggestedQty: expect.any(Number), awaitingBill: 6 });
  });
});

describe("reorder workbench: quantities override", () => {
  async function setup() {
    const co = await sampleCompany();
    const a = await item(co, "Q-A", { reorderQty: 3 });
    const b = await item(co, "Q-B", { reorderQty: 4 });
    const rows = await rowsOf(co);
    const sugg = (sku: string) => rows.find((r) => r.item.sku === sku)!.suggestedQty;
    return { co, a, b, sugg };
  }
  const lines = (poId: number) => testDb().purchaseOrderLine.findMany({ where: { poId }, orderBy: { itemId: "asc" } });

  it("a listed item orders the override qty; unlisted items keep suggestedQty", async () => {
    const { co, a, b, sugg } = await setup();
    const res = ok(await co.admin.post("/api/reports/reorder", {
      itemIds: [a.id, b.id], warehouseId: co.ids.warehouse, quantities: [{ itemId: a.id, qty: 17 }],
    })).body as { orders: { id: number }[] };
    expect(res.orders).toHaveLength(1);
    const got = await lines(res.orders[0]!.id);
    expect(got.map((l) => [l.itemId, l.qtyOrdered])).toEqual([[a.id, 17], [b.id, sugg("Q-B")]]);
  });

  it("an override may be lower than the suggestion", async () => {
    const { co, a } = await setup();
    const res = ok(await co.admin.post("/api/reports/reorder", {
      itemIds: [a.id], warehouseId: co.ids.warehouse, quantities: [{ itemId: a.id, qty: 1 }],
    })).body as { orders: { id: number }[] };
    expect((await lines(res.orders[0]!.id)).map((l) => l.qtyOrdered)).toEqual([1]);
  });

  it("qty 0, negative or fractional is 400 and creates no order", async () => {
    const { co, a } = await setup();
    const before = await testDb().purchaseOrder.count();
    for (const qty of [0, -2, 1.5]) {
      const res = await co.admin.post("/api/reports/reorder", { itemIds: [a.id], warehouseId: co.ids.warehouse, quantities: [{ itemId: a.id, qty }] });
      expect(res.status, `qty ${qty}: ${JSON.stringify(res.body)}`).toBe(400);
    }
    expect(await testDb().purchaseOrder.count()).toBe(before);
  });

  it("works without quantities exactly as before", async () => {
    const { co, a, sugg } = await setup();
    const res = ok(await co.admin.post("/api/reports/reorder", { itemIds: [a.id], warehouseId: co.ids.warehouse })).body as { orders: { id: number }[] };
    expect((await lines(res.orders[0]!.id)).map((l) => l.qtyOrdered)).toEqual([sugg("Q-A")]);
  });
});
