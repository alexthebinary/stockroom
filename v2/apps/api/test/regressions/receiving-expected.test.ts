import { describe, expect, it } from "vitest";
import { ok, sampleCompany } from "../helpers";

/** 95bcf6f: expected deliveries name their warehouse so Receive can skip the only dock. */
describe("95bcf6f receiving expected warehouse", () => {
  it("95bcf6f expected orders include warehouseId", async () => {
    const { admin, clerk, ids } = await sampleCompany();
    const po = ok(await admin.post("/api/purchase-orders", {
      vendorId: ids.supplier,
      warehouseId: ids.warehouse,
      lines: [{ itemId: ids.widget, qtyOrdered: 2, unitCostCents: 100 }],
    })).body;
    const expected = ok(await clerk.get("/api/receiving/expected")).body as { id: number; warehouseId: number }[];
    expect(expected).toContainEqual(expect.objectContaining({ id: po.id, warehouseId: ids.warehouse }));
  });
});
