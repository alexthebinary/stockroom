import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sampleCompany, testDb } from "../helpers";

const WIDGET = "012345678905";

describe("12ad52c barcode wins over a stale phone item id", () => {
  it("12ad52c vendor barcode mismatch is saved, not a 409 that jams the outbox", async () => {
    const { clerk, ids } = await sampleCompany();
    const session = (await clerk.post("/api/scan-sessions", {
      clientId: randomUUID(),
      warehouseId: ids.warehouse,
      vendorId: ids.supplier,
    }));
    expect(session.status).toBe(200);
    const posted = await clerk.post(`/api/scan-sessions/${session.body.id}/events`, {
      events: [{
        clientId: randomUUID(),
        code: WIDGET,
        itemId: ids.robot,
        qty: 1,
        source: "BARCODE",
        capturedAt: new Date().toISOString(),
      }],
    });
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    expect(posted.body[0].itemId).toBe(ids.widget);
    const saved = await testDb().scanEvent.findMany({ where: { sessionId: session.body.id } });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.itemId).toBe(ids.widget);
  });
});
