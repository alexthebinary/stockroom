import { describe, expect, it } from "vitest";
import { expectBooksSound, ok, sampleCompany, testDb } from "./helpers";
import { deliver } from "./scan";

async function warehouses() {
  const company = await sampleCompany();
  const destination = ok(await company.admin.post("/api/warehouses", { code: "EAST", name: "East warehouse" })).body;
  const { warehouse, widget } = company.ids;
  ok(await company.admin.post("/api/setup/opening-stock", { lines: [
    { itemId: widget, warehouseId: warehouse, qty: 10, unitCostCents: 500 },
    { itemId: widget, warehouseId: destination.id, qty: 2, unitCostCents: 800 },
    { itemId: company.ids.openBox, warehouseId: warehouse, qty: 3, unitCostCents: 100 },
  ] }));
  return {
    ...company,
    transfer: { fromWarehouseId: warehouse, toWarehouseId: destination.id as number, date: "2026-11-29", notes: "Restock East",
      lines: [{ itemId: widget, qty: 4 }] },
  };
}

async function balances(itemId: number) {
  const rows = await testDb().stockBalance.findMany({ where: { itemId }, orderBy: { warehouseId: "asc" } });
  return rows.map((balance) => balance.onHand);
}

async function transit(itemId: number, warehouseId: number) {
  const balance = await testDb().systemStockBalance.findFirst({ where: { itemId, warehouseId, kind: "TRANSFER_IN_TRANSIT" } });
  return balance?.qty ?? 0;
}

describe("inventory transfers", () => {
  it("posts receive-now atomically, preserves average cost, and exposes movements and non-posting events", async () => {
    const { clerk, accountant, ids, transfer } = await warehouses();
    const db = testDb();
    const before = await expectBooksSound();
    const pool = await db.costPool.findUniqueOrThrow({ where: { itemId: ids.widget } });
    const journalCount = await db.journalEntry.count();
    const result = ok(await clerk.post("/api/transfers", { ...transfer, receiveNow: true }), 201).body;
    expect(result).toMatchObject({
      number: "TR-00001", date: "2026-11-29T00:00:00.000Z", notes: "Restock East", status: "POSTED",
      fromWarehouse: { id: ids.warehouse }, toWarehouse: { id: transfer.toWarehouseId },
    });
    expect(result.shippedAt).toBe(result.receivedAt);
    expect(await balances(ids.widget)).toEqual([6, 6]);
    expect(await transit(ids.widget, transfer.toWarehouseId)).toBe(0);
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: ids.widget } })).toEqual(pool);
    expect(await db.journalEntry.count()).toBe(journalCount);
    expect((await expectBooksSound()).figures).toEqual(before.figures);

    const today = new Date().toISOString().slice(0, 10);
    const movement = ok(await accountant.get(`/api/reports/inventory-movement?from=${today}&to=${today}`)).body;
    expect(movement.rows.filter((row: { transaction: string }) => row.transaction === result.number)).toEqual([
      expect.objectContaining({ type: "Transfer out", outboundQty: 4, transactionUrl: `/transfers/${result.id}` }),
      expect.objectContaining({ type: "Transfer in", inboundQty: 4, transactionUrl: `/transfers/${result.id}` }),
    ]);
    const map = ok(await accountant.get("/api/transaction-map")).body;
    expect(map.documents).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventType: "TRANSFER_SHIPPED", class: "NON_POSTING", builtIn: true, lines: [] }),
      expect.objectContaining({ eventType: "TRANSFER_RECEIVED", class: "NON_POSTING", builtIn: true, lines: [] }),
    ]));
    expect(ok(await clerk.get("/api/transfers")).body).toEqual([expect.objectContaining({ id: result.id, units: 4, status: "POSTED" })]);
    expect(ok(await clerk.get(`/api/transfers/${result.id}`)).body).toEqual(result);
  });

  it("keeps shipped units unavailable and valued until receipt, then makes the lots available", async () => {
    const { admin, clerk, ids, transfer } = await warehouses();
    const before = await expectBooksSound();
    const draft = ok(await clerk.post("/api/transfers", transfer), 201).body;
    expect(draft.status).toBe("DRAFT");
    expect(await balances(ids.widget)).toEqual([10, 2]);
    expect((await expectBooksSound()).figures).toEqual(before.figures);
    const url = `/api/transfers/${draft.id}`;
    ok(await clerk.post(`${url}/receive`), 409);
    expect(ok(await clerk.post(`${url}/ship`)).body).toMatchObject({ status: "SHIPPED", receivedAt: null });
    expect(await balances(ids.widget)).toEqual([6, 2]);
    expect(await transit(ids.widget, transfer.toWarehouseId)).toBe(4);
    expect(ok(await clerk.get(`/api/transfers/available/${transfer.toWarehouseId}`)).body).toEqual([
      expect.objectContaining({ id: ids.widget, available: 2 }),
    ]);
    const valuation = ok(await clerk.get("/api/reports/valuation")).body;
    expect(valuation.rows.find((row: { itemId: number }) => row.itemId === ids.widget)).toMatchObject({
      transferInTransit: 4, valueCents: 6600, varianceCents: 0,
    });
    expect((await expectBooksSound()).figures).toEqual(before.figures);
    ok(await clerk.post(`${url}/ship`), 409);
    ok(await clerk.post(`${url}/cancel`), 409);
    expect(ok(await clerk.post(`${url}/receive`)).body.status).toBe("RECEIVED");
    ok(await clerk.post(`${url}/receive`), 409);
    expect(await balances(ids.widget)).toEqual([6, 6]);
    expect(await transit(ids.widget, transfer.toWarehouseId)).toBe(0);
    expect((await expectBooksSound()).figures).toEqual(before.figures);
    ok(await admin.post("/api/adjustments", { warehouseId: transfer.toWarehouseId, itemId: ids.widget, qty: -6, reason: "Issue all destination units" }));
    expect(await balances(ids.widget)).toEqual([6, 0]);
    await expectBooksSound();
  });

  it("refuses invalid warehouses, quantities and bundles, and rechecks drafts under concurrent shipment", async () => {
    const { admin, clerk, ids, transfer } = await warehouses();
    const db = testDb();
    ok(await clerk.post("/api/transfers", { ...transfer, toWarehouseId: transfer.fromWarehouseId }), 400);
    const tooMuch = [{ itemId: ids.widget, qty: 11 }];
    ok(await clerk.post("/api/transfers", { ...transfer, lines: tooMuch }), 400);
    ok(await clerk.post("/api/transfers", { ...transfer, receiveNow: true, lines: [
      ...transfer.lines, { itemId: ids.openBox, qty: 4 },
    ] }), 400);
    const bundle = ok(await admin.post("/api/bundles", { name: "Kit", sku: "KIT", components: [{ itemId: ids.widget, qty: 1 }] })).body;
    ok(await clerk.post("/api/transfers", { ...transfer, lines: [{ itemId: bundle.id, qty: 1 }] }), 400);
    expect(await db.inventoryTransfer.count()).toBe(0);
    expect(await balances(ids.widget)).toEqual([10, 2]);
    const canceled = ok(await clerk.post("/api/transfers", transfer), 201).body;
    expect(ok(await clerk.post(`/api/transfers/${canceled.id}/cancel`)).body.status).toBe("CANCELED");
    ok(await clerk.post(`/api/transfers/${canceled.id}/ship`), 409);

    const request = { ...transfer, lines: [{ itemId: ids.widget, qty: 7 }] };
    const a = ok(await clerk.post("/api/transfers", request), 201).body;
    const b = ok(await clerk.post("/api/transfers", request), 201).body;
    const results = await Promise.all([a, b].map((draft) => clerk.post(`/api/transfers/${draft.id}/ship`)));
    expect(results.map((response) => response.status).sort()).toEqual([200, 400]);
    expect(await balances(ids.widget)).toEqual([3, 2]);
    expect(await transit(ids.widget, transfer.toWarehouseId)).toBe(7);
    expect(await db.inventoryTransfer.count({ where: { status: "DRAFT" } })).toBe(1);
    await expectBooksSound();
  });

  it("moves only the selected serial and keeps its original bill and receipt lineage", async () => {
    const { admin, clerk, accountant, ids, transfer } = await warehouses();
    const db = testDb();
    const po = ok(await admin.post("/api/purchase-orders", { vendorId: ids.supplier, warehouseId: ids.warehouse,
      lines: [{ itemId: ids.robot, qtyOrdered: 2, unitCostCents: 10000 }],
    })).body;
    const draft = ok(await accountant.post("/api/bills", { poId: po.id })).body;
    const line = await db.vendorBillLine.findFirstOrThrow({ where: { billId: draft.id } });
    const edit = ok(await accountant.patch(`/api/bills/${draft.id}`, {
      version: draft.version, vendorInvoiceNumber: "SERIAL-BILL", lines: [{ id: line.id, qty: 2, unitCostCents: 10000 }],
    })).body;
    ok(await accountant.post(`/api/bills/${draft.id}/post`, { version: edit.version }));
    ok((await deliver(clerk, { warehouseId: ids.warehouse, poId: po.id }, [
      { itemId: ids.robot, serial: "A" }, { itemId: ids.robot, serial: "B" },
    ])).submitted);
    const original = await db.inventoryLot.findFirstOrThrow({ where: { billLineId: line.id } });
    ok(await clerk.post("/api/transfers", { ...transfer, lines: [{ itemId: ids.robot, qty: 1 }] }), 400);
    const doc = ok(await clerk.post("/api/transfers", { ...transfer, lines: [{ itemId: ids.robot, qty: 1, serials: ["B"] }] }), 201).body;

    const serials = async (warehouseId: number) => {
      const stock = ok(await clerk.get(`/api/transfers/available/${warehouseId}`)).body;
      return stock.find((item: { id: number }) => item.id === ids.robot)?.serials;
    };
    expect(await serials(ids.warehouse)).toEqual(["A", "B"]);
    ok(await clerk.post(`/api/transfers/${doc.id}/ship`));
    expect(await serials(ids.warehouse)).toEqual(["A"]);
    expect(await serials(transfer.toWarehouseId)).toBeUndefined();
    await expectBooksSound();
    // A later vendor allowance still follows both owned units, including the one in transit.
    ok(await accountant.post(`/api/bills/${draft.id}/credits`, {
      kind: "PRICE_ALLOWANCE", lines: [{ billLineId: line.id, qty: 0, amountCents: 2000 }],
    }));
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: ids.robot } })).toMatchObject({ qty: 2, valueCents: 18000 });
    await expectBooksSound();
    ok(await clerk.post(`/api/transfers/${doc.id}/receive`));
    expect(await serials(transfer.toWarehouseId)).toEqual(["B"]);
    const unit = await db.serialUnit.findUniqueOrThrow({ where: { itemId_serial: { itemId: ids.robot, serial: "B" } } });
    expect(unit).toMatchObject({ warehouseId: transfer.toWarehouseId, state: "IN_STOCK" });
    expect(await db.inventoryLot.findUniqueOrThrow({ where: { id: unit.lotId! } })).toMatchObject({
      billLineId: original.billLineId, receiptLineId: original.receiptLineId, qtyIn: 0, transferInQty: 1, qtyRemaining: 1,
    });
    await expectBooksSound();
  });
});
