import { describe, expect, it } from "vitest";
import { expectBooksSound, legacyShip, ok, sampleCompany, testDb } from "./helpers";
import { deliver, deliverLegacy } from "./scan";

async function purchasing() {
  const c = await sampleCompany();
  const { ids } = c;
  const po = ok(await c.admin.post("/api/purchase-orders", {
    vendorId: ids.supplier, warehouseId: ids.warehouse,
    lines: [{ itemId: ids.widget, qtyOrdered: 4, unitCostCents: 50000 }],
  })).body;
  const item = await testDb().item.findUniqueOrThrow({ where: { id: ids.widget } });
  const receive = (qty: number) => c.clerk.post(`/api/purchase-orders/${po.id}/receive`, {
    allowReverseFlow: true,
    items: [{ itemId: item.id, qty }],
  });
  const draft = ok(await c.accountant.post("/api/bills", { poId: po.id })).body;
  return { ...c, po, item, draft, receive };
}

async function postBill({ accountant, draft }: Pick<Awaited<ReturnType<typeof purchasing>>, "accountant" | "draft">, qty: number) {
  const current = ok(await accountant.get(`/api/bills/${draft.id}`)).body;
  const edited = ok(await accountant.patch(`/api/bills/${draft.id}`, {
    version: current.version, vendorInvoiceNumber: "STRICT-BILL",
    lines: [{ id: current.lines[0].id, qty, unitCostCents: 50000 }],
  })).body;
  ok(await accountant.post(`/api/bills/${draft.id}/post`, { version: edited.version }));
}

async function sales() {
  const c = await sampleCompany();
  const item = ok(await c.admin.post("/api/items", { sku: "STRICT-SALE", name: "Strict sale item" })).body;
  ok(await c.admin.post("/api/adjustments", {
    itemId: item.id, warehouseId: c.ids.warehouse, qty: 4, unitCostCents: 100, reason: "Opening stock",
  }));
  const customer = ok(await c.admin.post("/api/customers", { name: "Strict sale customer" })).body;
  const order = ok(await c.admin.post("/api/sales-orders", {
    customerId: customer.id, warehouseId: c.ids.warehouse,
    lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 200 }],
  })).body;
  const base = `/api/sales-orders/${order.id}`;
  const lines = (qty: number) => [{ lineId: order.lines[0].id, qty }];
  const ship = (qty: number) => c.admin.post(`${base}/ship`, { lines: lines(qty), allowReverseFlow: true });
  const invoice = (qty: number) => c.admin.post(`${base}/invoice`, { lines: lines(qty) });
  return { ...c, item, order, ship, invoice };
}

describe("strict bill-and-hold", () => {
  it("requires a posted bill and refuses a receipt above the billed quantity left", async () => {
    const c = await purchasing();
    const error = (qty: number) => ({ error: `${c.item.name}: only ${qty} unit(s) are billed and waiting to be received. Post the vendor bill first.` });
    const expected = () => c.clerk.get("/api/receiving/expected");
    expect(ok(await c.receive(1), 409).body).toEqual(error(0));
    expect(ok(await expected()).body).toEqual([]);
    await postBill(c, 2);
    expect(ok(await c.receive(3), 409).body).toEqual(error(2));
    expect(await testDb().warehouseReceipt.count()).toBe(0);
    expect(ok(await expected()).body).toMatchObject([{ id: c.po.id, lines: [{ itemId: c.item.id, outstanding: 2 }] }]);

    const first = ok(await c.receive(1)).body;
    expect(first).toMatchObject({ landedUnits: 1, heldUnits: 0 });
    expect(ok(await c.receive(2), 409).body).toEqual(error(1));
    const source = { type: "PO_RECEIPT", source: { kind: "PO", id: c.po.id, number: c.po.number } };
    expect(ok(await c.admin.get("/api/receipts")).body).toMatchObject([source]);
    expect(ok(await c.admin.get(`/api/receipts/${first.receiptIds[0]}`)).body).toMatchObject(source);
    await expectBooksSound();
  });

  it("refuses a Not sure receipt and keeps unknown barcodes available for accounting review", async () => {
    const { clerk, accountant, ids } = await sampleCompany();
    const item = await testDb().item.findUniqueOrThrow({ where: { id: ids.widget } });
    const { submitted } = await deliver(clerk, { warehouseId: ids.warehouse }, [{ itemId: item.id }]);
    expect(ok(submitted, 409).body).toEqual({
      error: `${item.name}: only 0 unit(s) are billed and waiting to be received. Post the vendor bill first.`,
    });
    const unknown = await deliver(clerk, { warehouseId: ids.warehouse }, [{ code: "unknown-strict", qty: 2 }]);
    expect(ok(unknown.submitted).body).toMatchObject({ landedUnits: 0, heldUnits: 0 });
    expect(ok(await accountant.get("/api/receiving/unknown")).body).toMatchObject([{ code: "unknown-strict", qty: 2 }]);
    ok(await accountant.post(`/api/scan-sessions/${unknown.session.id}/resolve`, { code: "unknown-strict", itemId: item.id }), 409);
    expect(await testDb().warehouseReceipt.count()).toBe(0);
    expect(await testDb().stockBalance.count()).toBe(0);
    await expectBooksSound();
  });

  it("requires a posted invoice and refuses shipments above the invoiced quantity left", async () => {
    const { item, ship, invoice } = await sales();
    const error = (qty: number) => ({ error: `${item.name}: only ${qty} unit(s) are invoiced and waiting to ship. Create the invoice first.` });
    expect(ok(await ship(1), 409).body).toEqual(error(0));
    ok(await invoice(2));
    expect(ok(await ship(3), 409).body).toEqual(error(2));
    expect(await testDb().stockMovement.count({ where: { counterType: "SALES_ORDER" } })).toBe(0);
    expect(ok(await ship(1)).body).toMatchObject({ valueCents: 0 });
    expect(ok(await ship(2), 409).body).toEqual(error(1));
    await expectBooksSound();
  });

  it("posts a vendor bill against an existing pending receipt", async () => {
    const c = await purchasing();
    const { submitted } = await deliverLegacy(c.clerk, { warehouseId: c.ids.warehouse, poId: c.po.id }, [{ itemId: c.item.id }]);
    const { receiptIds } = ok(submitted).body;
    const receiptUrl = `/api/receipts/${receiptIds[0]}`;
    expect(ok(await c.admin.get(receiptUrl)).body.state).toBe("PENDING_BILL");
    await expectBooksSound();
    await postBill(c, 1);
    expect(ok(await c.admin.get(receiptUrl)).body).toMatchObject({ state: "POSTED", lines: [{ landedQty: 1, valueCents: 50000 }] });
    await expectBooksSound();
  });

  it("invoices an existing pre-invoice shipment and still requires invoices for further shipments", async () => {
    const { admin, item, order, ship, invoice } = await sales();
    ok(await legacyShip(admin, order.id, [{ lineId: order.lines[0].id, qty: 1 }]));
    await expectBooksSound();
    expect(ok(await ship(1), 409).body.error).toContain(`${item.name}: only 0 unit(s)`);
    expect(ok(await invoice(2)).body.lines[0]).toMatchObject({ qtyCosted: 2, cogsCents: 200 });
    expect(await testDb().salesOrderLine.findUniqueOrThrow({ where: { id: order.lines[0].id } })).toMatchObject({
      qtyShipped: 1, qtyInvoiced: 2, preInvoiceShippedQty: 0,
    });
    ok(await ship(1));
    await expectBooksSound();
  });
});
