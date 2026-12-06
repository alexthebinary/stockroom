import { describe, expect, it } from "vitest";
import { ok, sampleCompany } from "../helpers";

/** 95bcf6f: expected deliveries name their warehouse so Receive can skip the only dock. */
describe("95bcf6f receiving expected warehouse", () => {
  it("95bcf6f expected orders include warehouseId", async () => {
    const { admin, clerk, accountant, ids } = await sampleCompany();
    const po = ok(await admin.post("/api/purchase-orders", {
      vendorId: ids.supplier,
      warehouseId: ids.warehouse,
      lines: [{ itemId: ids.widget, qtyOrdered: 2, unitCostCents: 100 }],
    })).body;
    const draft = ok(await accountant.post("/api/bills", { poId: po.id })).body;
    const bill = ok(await accountant.patch(`/api/bills/${draft.id}`, { version: draft.version, vendorInvoiceNumber: "EXPECTED-1" })).body;
    ok(await accountant.post(`/api/bills/${bill.id}/post`, { version: bill.version }));
    const expected = ok(await clerk.get("/api/receiving/expected")).body as { id: number; warehouseId: number }[];
    expect(expected).toContainEqual(expect.objectContaining({ id: po.id, warehouseId: ids.warehouse }));
  });
});
