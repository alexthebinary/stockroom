import { describe, expect, it } from "vitest";
import { ok, sampleCompany, testDb } from "./helpers";
import { deliver } from "./scan";

type Row = { type: string; transaction: string; inboundQty: number; outboundQty: number; endingBalance: number; itemId: number };
const WIDGET = "012345678905";
const today = () => new Date().toISOString().slice(0, 10);
const report = async (client: Awaited<ReturnType<typeof sampleCompany>>["accountant"], from = today(), to = today()) =>
  ok(await client.get(`/api/reports/inventory-movement?from=${from}&to=${to}`)).body.rows as Row[];
const summary = (rows: Row[], itemId: number) => rows.filter((r) => r.itemId === itemId)
  .map((r) => [r.type, r.transaction.replace(/\d+$/, "#"), r.inboundQty - r.outboundQty, r.endingBalance]);

describe("feedback #77: outgoing stock shows as its Warehouse Issue", () => {
  it("a bill-and-hold sale leaves the shelf on the warehouse issue, not the invoice", async () => {
    const { admin, accountant, ids } = await sampleCompany();
    const item = ok(await admin.post("/api/items", { sku: "MOVE-77", name: "Movement item" })).body;
    const customer = ok(await admin.post("/api/customers", { name: "Movement customer" })).body;
    ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: ids.warehouse, qty: 4, unitCostCents: 500, reason: "Initial stock" }));
    const order = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse, shippingCents: 0, taxRatePct: 0,
      lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 1200 }],
    })).body;
    ok(await admin.post(`/api/sales-orders/${order.id}/invoice`));

    // Invoiced but still on the warehouse floor: no outgoing movement yet.
    expect(summary(await report(accountant), item.id)).toEqual([["Inventory adjustment – gain", "ADJ-#", 4, 4]]);

    const line = (ok(await admin.get(`/api/sales-orders/${order.id}`)).body as { lines: { id: number }[] }).lines[0]!;
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`, { lines: [{ lineId: line.id, qty: 3 }] }));
    const rows = await report(accountant);
    expect(summary(rows, item.id)).toEqual([
      ["Inventory adjustment – gain", "ADJ-#", 4, 4],
      ["Warehouse issue", "WH-OUT-#", -3, 1],
    ]);
    expect(rows.some((r) => r.type.startsWith("Sales invoice") || r.transaction.startsWith("INV-"))).toBe(false);

    // The unshipped unit is still counted in the opening balance of a later period.
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await testDb().stockMovement.updateMany({ where: { itemId: item.id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`));
    expect(summary(await report(accountant, today(), tomorrow), item.id)).toEqual([["Warehouse issue", "WH-OUT-#", -1, 0]]);
  });

  it("a vendor return leaves the shelf on its warehouse issue, not the vendor credit", async () => {
    const c = await sampleCompany();
    const po = ok(await c.admin.post("/api/purchase-orders", { vendorId: c.ids.supplier, warehouseId: c.ids.warehouse, lines: [{ itemId: c.ids.widget, qtyOrdered: 2, unitCostCents: 50000 }] })).body;
    const draft = ok(await c.accountant.post("/api/bills", { poId: po.id })).body;
    const edited = ok(await c.accountant.patch(`/api/bills/${draft.id}`, { version: draft.version, vendorInvoiceNumber: "INV-77" })).body;
    const posted = ok(await c.accountant.post(`/api/bills/${draft.id}/post`, { version: edited.version })).body;
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    const bill = ok(await c.accountant.get(`/api/bills/${posted.id}`)).body;
    const credit = ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 2 }] })).body;

    const beforeIssue = summary(await report(c.accountant), c.ids.widget);
    expect(beforeIssue.map(([type]) => type)).not.toContain("Purchase return");
    const shelf = beforeIssue.at(-1)![3] as number;

    ok(await c.admin.post(`/api/vendor-credits/${credit.id}/issue`, { lines: [{ lineId: credit.lines[0].id, qty: 2 }] }));
    const after = summary(await report(c.accountant), c.ids.widget);
    expect(after.at(-1)).toEqual(["Warehouse issue – vendor return", "WH-OUT-#", -2, shelf - 2]);
    expect(after.map(([type]) => type)).not.toContain("Purchase return");
  });
});
