import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { expectBooksSound, legacyShip, ok, sampleCompany, testDb } from "./helpers";

async function sale({ qty = 4, unitCostCents = 500, shippingCents = 200, taxRatePct = 10, ship = false } = {}) {
  const { admin, ids } = await sampleCompany();
  const db = testDb();
  const item = ok(await admin.post("/api/items", { sku: "RETURN-1", name: "Return item" })).body;
  const customer = ok(await admin.post("/api/customers", { name: "Returns customer" })).body;
  const stock = { itemId: item.id, warehouseId: ids.warehouse };
  ok(await admin.post("/api/adjustments", { ...stock, qty, unitCostCents, reason: "Initial stock" }));
  const order = ok(await admin.post("/api/sales-orders", {
    customerId: customer.id, warehouseId: ids.warehouse, shippingCents, taxRatePct,
    lines: [{ itemId: item.id, qtyOrdered: qty, unitPriceCents: 1200 }],
  })).body;
  const invoice = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
  const route = `/api/customer-invoices/${invoice.id}`;
  const shipOrder = (qty?: number) => admin.post(`/api/sales-orders/${order.id}/ship`, qty ? {
    lines: [{ lineId: order.lines[0].id, qty }],
  } : undefined);
  if (ship) ok(await shipOrder());
  const draft = (qty: number, extra: { warehouseId?: number; refundCharges?: boolean; qtyFromCustody?: number; serials?: string[] } = {}) => {
    const { warehouseId = ids.warehouse, refundCharges, qtyFromCustody, serials } = extra;
    return admin.post(`${route}/returns`, {
      warehouseId, refundCharges, reason: "Customer requested return",
      lines: [{ invoiceLineId: invoice.lines[0].id, qty, qtyFromCustody, serials }],
    });
  };
  const post = (id: number) => admin.post(`/api/sales-returns/${id}/post`);
  const voidReturn = (id: number) => admin.post(`/api/sales-returns/${id}/void`);
  const custody = () => db.systemStockBalance.findUniqueOrThrow({
    where: { itemId_warehouseId_kind: { ...stock, kind: "CUSTODIAL" } },
  });
  return { admin, ids, db, item, customer, stock, order, invoice, route, shipOrder, draft, post, voidReturn, custody };
}

describe("Sales Returns", () => {
  it("returns unshipped units from custody at the invoice cost and voids by restoring custody", async () => {
    const { admin, db, stock, order, route, shipOrder, draft, post, voidReturn, custody } = await sale();
    const saved = ok(await draft(2)).body;
    expect(saved).toMatchObject({ number: "RMA-00001", status: "DRAFT", refundCharges: true, subtotalCents: 2400, shippingCents: 100, taxCents: 250, totalCents: 2750 });
    expect(await custody()).toMatchObject({ qty: 4 });
    const posted = ok(await post(saved.id)).body;
    expect(posted).toMatchObject({ status: "POSTED", lines: [{ qty: 2, qtyFromCustody: 2, costCents: 1000 }] });
    expect(await custody()).toMatchObject({ qty: 2, uncostedQty: 0 });
    expect(await db.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: stock } })).toMatchObject({ onHand: 2 });
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: stock.itemId } })).toMatchObject({ qty: 2, valueCents: 1000 });

    const journal = ok(await admin.get(`/api/journal?sourceType=SALES_RETURN&sourceId=${saved.id}`)).body;
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ event: "SALES_RETURN", date: saved.returnDate });
    expect(journal[0].lines.map((l: { account: { code: string }; side: string; amountCents: number }) => [l.account.code, l.side, l.amountCents])).toEqual(expect.arrayContaining([
      ["4050", "DEBIT", 2400], ["4510", "DEBIT", 100], ["2100", "DEBIT", 250], ["1100", "CREDIT", 2750],
      ["1200", "DEBIT", 1000], ["5000", "CREDIT", 1000],
    ]));
    expect(journal[0].lines).toHaveLength(6);
    expect(journal[0].lines.find((l: { role: string }) => l.role === "inventoryOnHand")).toMatchObject({ itemId: stock.itemId, soLineId: order.lines[0].id });
    const map = ok(await admin.get("/api/transaction-map")).body;
    expect(map.documents).toEqual(expect.arrayContaining([expect.objectContaining({
      eventType: "SALES_RETURN", name: "Sales Return", class: "POSTING",
      lines: expect.arrayContaining([expect.objectContaining({ role: "salesReturns", side: "DEBIT", account: expect.objectContaining({ code: "4050" }) })]),
    })]));
    expect((await admin.post(`${route}/void`)).status).toBe(409);
    expect((await draft(3)).status).toBe(409);
    await expectBooksSound();

    const shipped = ok(await shipOrder()).body;
    expect(shipped.lines).toMatchObject([{ qty: 2 }]);
    expect((await shipOrder()).status).toBe(409);
    await expectBooksSound();
    expect(ok(await voidReturn(saved.id)).body.status).toBe("VOID");
    expect(await custody()).toMatchObject({ qty: 2 });
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: stock.itemId } })).toMatchObject({ qty: 0, valueCents: 0 });
    const reversal = await db.journalEntry.findFirstOrThrow({ where: { event: "SALES_RETURN_REVERSAL" } });
    expect(reversal.reversesId).toBe(journal[0].id);
    expect(ok(await admin.get(route)).body.openCents).toBe(5500);
    await expectBooksSound();
  });

  it("lets a person type the shipping & handling credit on a draft and keeps later returns within what is left", async () => {
    const { admin, draft, post } = await sale();
    const shipping = (id: number, shippingCents: number | null) => admin.patch(`/api/sales-returns/${id}/shipping`, { shippingCents });
    const saved = ok(await draft(2)).body;
    expect(saved).toMatchObject({ shippingCents: 100, taxCents: 250, shippingOverride: false });
    expect(ok(await shipping(saved.id, 0)).body).toMatchObject({ shippingCents: 0, taxCents: 240, totalCents: 2640, shippingOverride: true });
    expect((await shipping(saved.id, 201)).status).toBe(409);
    expect(ok(await shipping(saved.id, null)).body).toMatchObject({ shippingCents: 100, taxCents: 250, shippingOverride: false });
    ok(await shipping(saved.id, 150));
    const posted = ok(await post(saved.id)).body;
    expect(posted).toMatchObject({ status: "POSTED", shippingCents: 150, taxCents: 255, totalCents: 2805 });
    expect((await shipping(saved.id, 0)).status).toBe(409);
    const journal = ok(await admin.get(`/api/journal?sourceType=SALES_RETURN&sourceId=${saved.id}`)).body;
    expect(journal[0].lines.map((l: { account: { code: string }; side: string; amountCents: number }) => [l.account.code, l.side, l.amountCents])).toEqual(expect.arrayContaining([
      ["4510", "DEBIT", 150], ["2100", "DEBIT", 255], ["1100", "CREDIT", 2805],
    ]));
    const rest = ok(await post(ok(await draft(2)).body.id)).body;
    expect(rest).toMatchObject({ shippingCents: 50, taxCents: 245, totalCents: 2695 });
    await expectBooksSound();
  });

  it("receives a shipped return into the chosen warehouse and shows the overpayment as credit", async () => {
    const { admin, db, stock, item, customer, invoice, route, draft, post, voidReturn } = await sale({ ship: true });
    const warehouse = ok(await admin.post("/api/warehouses", { code: "RMA", name: "Returns dock" })).body;
    ok(await admin.post(`${route}/payments`, { amountCents: invoice.totalCents }));
    ok(await admin.post("/api/adjustments", { ...stock, qty: 2, unitCostCents: 900, reason: "Current cost differs" }));
    const saved = ok(await draft(1, { warehouseId: warehouse.id })).body;
    const returned = ok(await post(saved.id)).body;
    expect(returned).toMatchObject({ status: "POSTED", totalCents: 1375, shippingCents: 50, taxCents: 125, lines: [{ qtyFromCustody: 0, costCents: 500 }] });
    const receipt = ok(await admin.post(`/api/sales-returns/${saved.id}/receive`, { lines: [{ lineId: returned.lines[0].id, qty: 1 }] })).body;
    expect(await db.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { ...stock, warehouseId: warehouse.id } } })).toMatchObject({ onHand: 1 });
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: item.id } })).toMatchObject({ qty: 3, valueCents: 2300 });
    expect(ok(await admin.get(route)).body.openCents).toBe(-1375);
    expect(ok(await admin.get("/api/customer-invoices")).body[0].openCents).toBe(-1375);
    const aging = ok(await admin.get("/api/reports/ar-aging")).body;
    expect(aging.customers).toMatchObject([{ customer: { id: customer.id }, totalCents: -1375 }]);
    expect((await admin.post(`${route}/payments`, { amountCents: 1 })).status).toBe(409);
    const day = new Date().toISOString().slice(0, 10);
    const movements = ok(await admin.get(`/api/reports/inventory-movement?from=${day}&to=${day}`)).body;
    expect(movements.rows).toEqual(expect.arrayContaining([expect.objectContaining({ transaction: receipt.number, type: "Sales return", transactionUrl: `/sales/returns/${saved.id}` })]));
    await expectBooksSound();

    ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: warehouse.id, qty: -1, reason: "Used returned stock" }));
    expect((await voidReturn(saved.id)).status).toBe(409);
    expect(ok(await admin.get(`/api/sales-returns/${saved.id}`)).body.status).toBe("POSTED");
    await expectBooksSound();
  });

  it("rechecks competing drafts and preserves rounding cents across partial returns", async () => {
    const { admin, db, invoice, stock, order, route, draft, post, voidReturn } = await sale({ qty: 3, shippingCents: 4, taxRatePct: 10.1, ship: true });
    const saved = ok(await draft(1, { refundCharges: false })).body;
    const first = ok(await post(saved.id)).body;
    expect(first).toMatchObject({ refundCharges: true, subtotalCents: 1200, shippingCents: 1, taxCents: 121, totalCents: 1322 });
    const [entry] = ok(await admin.get(`/api/journal?sourceType=SALES_RETURN&sourceId=${first.id}`)).body;
    expect(entry.lines.map((line: { account: { code: string }; side: string; amountCents: number }) =>
      [line.account.code, line.side, line.amountCents])).toEqual(expect.arrayContaining([
      ["4050", "DEBIT", 1200], ["4510", "DEBIT", 1], ["2100", "DEBIT", 121], ["1100", "CREDIT", 1322],
      ["1200", "DEBIT", 500], ["5000", "CREDIT", 500],
    ]));
    await expectBooksSound();

    const a = ok(await draft(2)).body;
    const b = ok(await draft(2)).body;
    const responses = await Promise.all([post(a.id), post(b.id)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const last = responses.find((response) => response.status === 200)!.body;
    for (const field of ["subtotalCents", "shippingCents", "taxCents", "totalCents"]) {
      expect(last[field]).toBe(invoice[field] - first[field]);
    }
    expect((await admin.post(`${route}/payments`, { amountCents: 1 })).status).toBe(409);
    expect((await voidReturn(first.id)).status).toBe(409);
    expect(ok(await admin.get(route)).body.openCents).toBe(0);
    expect(ok(await admin.get(`/api/sales-orders/${order.id}`)).body.paymentStatus).toBe("PAID");
    ok(await admin.post(`/api/sales-returns/${first.id}/receive`, { lines: [{ lineId: first.lines[0].id, qty: 1 }] }));
    ok(await admin.post(`/api/sales-returns/${last.id}/receive`, { lines: [{ lineId: last.lines[0].id, qty: 2 }] }));
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: stock.itemId } })).toMatchObject({ qty: 3, valueCents: 1500 });
    await expectBooksSound();
  });

  it("recalculates a legacy draft when it posts", async () => {
    const { db, draft, post } = await sale();
    const saved = ok(await draft(1)).body;
    await db.salesReturn.update({ where: { id: saved.id }, data: {
      refundCharges: false, shippingCents: 0, taxCents: 0, totalCents: saved.subtotalCents,
    } });
    expect(ok(await post(saved.id)).body).toMatchObject({ refundCharges: true, shippingCents: 50, taxCents: 125, totalCents: 1375 });
    await expectBooksSound();
  });

  it("merges 4500 journal and account assignments and upgrades the existing Transaction Map", async () => {
    const { admin, db, draft, post } = await sale({ shippingCents: 0, taxRatePct: 0 });
    expect(await db.account.findUnique({ where: { code: "4500" } })).toBeNull();
    expect(await db.account.findUnique({ where: { code: "4060" } })).toBeNull();
    const shipping = await db.account.findUniqueOrThrow({ where: { code: "4510" } });
    expect(shipping).toMatchObject({ name: "Sales Returns & Allowances – Shipping/Handling", type: "INCOME", normalSide: "DEBIT" });

    const saved = ok(await draft(1)).body;
    ok(await post(saved.id));
    const duplicate = await db.account.create({ data: { code: "4500", name: "Sales Returns & Allowances", type: "INCOME", normalSide: "DEBIT" } });
    const product = await db.account.findUniqueOrThrow({ where: { code: "4050" } });
    const document = await db.transactionDocument.findUniqueOrThrow({ where: { eventType: "SALES_RETURN" } });
    await db.journalLine.updateMany({ where: { role: "salesReturns" }, data: { accountId: duplicate.id } });
    await db.postingRule.update({ where: { role: "salesReturns" }, data: { accountId: duplicate.id } });
    await db.postingRule.delete({ where: { role: "salesReturnsShipping" } });
    await db.transactionMapLine.updateMany({ where: { documentId: document.id, role: "salesReturns" }, data: { accountId: duplicate.id } });
    await db.transactionMapLine.updateMany({ where: { documentId: document.id, role: "salesReturnsShipping" }, data: {
      role: "shippingRevenue", label: "Shipping & handling revenue",
    } });

    const connection = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await connection.connect();
    try {
      await connection.query(readFileSync(new URL("../prisma/migrations/20261202100000_sales_return_accounts/migration.sql", import.meta.url), "utf8"));
    } finally {
      await connection.end();
    }

    expect(await db.account.findUnique({ where: { code: "4500" } })).toBeNull();
    expect(await db.account.findUnique({ where: { code: "4060" } })).toBeNull();
    expect(await db.journalLine.findFirstOrThrow({ where: { role: "salesReturns" } })).toMatchObject({ accountId: product.id, amountCents: 1200 });
    expect(await db.postingRule.findUniqueOrThrow({ where: { role: "salesReturns" } })).toMatchObject({ accountId: product.id });
    const map = ok(await admin.get("/api/transaction-map")).body;
    const updated = map.documents.find((row: { id: number }) => row.id === document.id);
    expect(updated.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "salesReturns", accountId: product.id }),
      expect.objectContaining({ role: "salesReturnsShipping", side: "DEBIT", account: expect.objectContaining({ id: shipping.id, code: "4510" }) }),
    ]));
    expect(updated.lines.map((line: { role: string }) => line.role)).not.toContain("shippingRevenue");

    const override = await db.account.findUniqueOrThrow({ where: { code: "4100" } });
    const lines = updated.lines.map((line: { side: string; role: string; label: string; accountId: number | null }) => ({
      ...line, accountId: line.role === "salesReturnsShipping" ? override.id : line.accountId,
    }));
    expect(ok(await admin.put(`/api/transaction-map/${document.id}`, { lines })).body.lines).toContainEqual(
      expect.objectContaining({ role: "salesReturnsShipping", accountId: override.id }),
    );
    await expectBooksSound();
  });

  it("requires serials on historical serial-tracked invoice lines and refuses bundles", async () => {
    const { admin, db, item, stock, draft, post, voidReturn } = await sale({ ship: true });
    await db.item.update({ where: { id: item.id }, data: { isBundle: true } });
    const bundled = await draft(1);
    expect(bundled.status).toBe(400);
    expect(JSON.stringify(bundled.body)).toContain("Bundles cannot be returned");
    // The current order flow rejects serial-tracked sales. Model a historical invoice line.
    await db.item.update({ where: { id: item.id }, data: { isBundle: false, trackingMode: "SERIAL" } });
    expect((await draft(1)).status).toBe(400);
    expect((await draft(2, { serials: ["S-1", "S-1"] })).status).toBe(400);
    const saved = ok(await draft(1, { serials: ["S-1"] })).body;
    const waiting = ok(await post(saved.id)).body;
    const posted = ok(await admin.post(`/api/sales-returns/${saved.id}/receive`, {
      lines: [{ lineId: waiting.lines[0].id, qty: 1, serials: ["S-1"] }],
    })).body.return;
    const unit = await db.serialUnit.findUniqueOrThrow({ where: { itemId_serial: { itemId: item.id, serial: "S-1" } } });
    expect(unit).toMatchObject({ warehouseId: stock.warehouseId, lotId: posted.lines[0].receivedLotId, state: "IN_STOCK" });
    const duplicate = ok(await draft(1, { serials: ["S-1"] })).body;
    expect((await post(duplicate.id)).status).toBe(409);
    await expectBooksSound();
    expect((await voidReturn(saved.id)).status).toBe(409);
    expect(await db.serialUnit.count({ where: { itemId: item.id, serial: "S-1", state: "IN_STOCK" } })).toBe(1);
    await expectBooksSound();
  });
});

async function paidSaleWithCredit() {
  const transaction = await sale({ shippingCents: 0, taxRatePct: 0 });
  const { admin, invoice, route, draft, post } = transaction;
  ok(await admin.post(`${route}/payments`, { amountCents: invoice.totalCents }));
  ok(await post(ok(await draft(1)).body.id));
  return transaction;
}

describe("Customer refunds", () => {
  it("posts a refund once, lists it alongside the payment and updates current and historical aging", async () => {
    const { admin, customer, invoice, route, order } = await paidSaleWithCredit();
    const action = { amountCents: 1200, actionId: randomUUID() };
    const responses = await Promise.all([admin.post(`${route}/refunds`, action), admin.post(`${route}/refunds`, action)]);
    const refund = ok(responses[0]!).body;
    expect(ok(responses[1]!).body).toEqual(refund);
    expect(refund).toMatchObject({ number: "CR-00001", status: "POSTED", customerId: customer.id, amountCents: 1200, version: 0 });
    const journal = ok(await admin.get(`/api/journal?sourceType=CUSTOMER_REFUND&sourceId=${refund.id}`)).body;
    expect(journal).toHaveLength(1);
    expect(journal[0].lines).toHaveLength(2);
    expect(journal[0].lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ account: expect.objectContaining({ code: "1100" }), side: "DEBIT", amountCents: 1200, customerId: customer.id }),
      expect.objectContaining({ account: expect.objectContaining({ code: "1000" }), side: "CREDIT", amountCents: 1200 }),
    ]));
    expect(ok(await admin.get(route)).body).toMatchObject({
      openCents: 0, payments: [{ number: "CP-00001", amountCents: invoice.totalCents }], refunds: [{ id: refund.id, appliedCents: 1200 }],
    });
    expect(ok(await admin.get(`/api/customers/${customer.id}`)).body).toMatchObject({
      creditCents: 0, payments: [{ number: "CP-00001" }], refunds: [{ id: refund.id, allocations: [{ invoiceId: invoice.id, amountCents: 1200 }] }],
    });
    expect(ok(await admin.get("/api/customer-invoices")).body).toMatchObject([{ id: invoice.id, openCents: 0 }]);
    expect(ok(await admin.get(`/api/sales-orders/${order.id}`)).body.paymentStatus).toBe("PAID");
    expect(ok(await admin.get("/api/reports/ar-aging")).body.customers).toEqual([]);
    const asOf = new Date(Date.parse(refund.refundedAt) - 1).toISOString();
    expect(ok(await admin.get(`/api/reports/ar-aging?asOf=${asOf}`)).body.customers).toMatchObject([{ totalCents: -1200 }]);
    expect((await admin.post(`${route}/refunds`, { ...action, amountCents: 1 })).status).toBe(409);
    expect(ok(await admin.get("/api/books/check")).body).toMatchObject({ sound: true, problems: [] });
  });

  it("caps a refund at net customer credit across invoices and serializes competing refunds", async () => {
    const { admin, customer, item, ids, route } = await paidSaleWithCredit();
    const otherOrder = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 1, unitPriceCents: 700 }],
    })).body;
    ok(await admin.post(`/api/sales-orders/${otherOrder.id}/invoice`));
    const overCap = await admin.post(`${route}/refunds`, { amountCents: 501 });
    expect(overCap).toMatchObject({ status: 409, body: { error: "Only $5.00 is available to refund" } });
    const responses = await Promise.all([
      admin.post(`${route}/refunds`, { amountCents: 500 }),
      admin.post(`/api/customers/${customer.id}/refunds`, { amountCents: 500 }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const aging = ok(await admin.get("/api/reports/ar-aging")).body;
    expect(aging.customers).toMatchObject([{ customer: { id: customer.id }, totalCents: 0, invoices: [{ openCents: -700 }, { openCents: 700 }] }]);
    expect(await testDb().customerRefund.count()).toBe(1);
    await expectBooksSound();
  });

  it("saves the method and memo the refund form sends, and no memo when none is typed (q35)", async () => {
    const { refundPayload } = await import("../../web/src/features/sales/refundMethods.ts");
    const { admin, customer, route } = await paidSaleWithCredit();
    const withMemo = ok(await admin.post(`${route}/refunds`, refundPayload(300, "CARD", "  Visa ending 4242 ", randomUUID()))).body;
    const page = ok(await admin.get(`/api/customer-refunds/${withMemo.id}`)).body;
    expect(page).toMatchObject({ method: "CARD", memo: "Visa ending 4242" });
    const noMemo = ok(await admin.post(`/api/customers/${customer.id}/refunds`, refundPayload(200, "WALLET", "   ", randomUUID()))).body;
    expect(ok(await admin.get(`/api/customer-refunds/${noMemo.id}`)).body).toMatchObject({ method: "WALLET", memo: null });
    const history = ok(await admin.get(route)).body.refunds;
    expect(history).toEqual(expect.arrayContaining([expect.objectContaining({ id: withMemo.id, method: "CARD" })]));
  });

  it("lists all customer refunds newest first with customer and allocation invoices (q36)", async () => {
    const { admin, customer, invoice, route } = await paidSaleWithCredit();
    const first = ok(await admin.post(`${route}/refunds`, { amountCents: 300 })).body;
    const second = ok(await admin.post(`${route}/refunds`, { amountCents: 200 })).body;
    const list = ok(await admin.get("/api/customer-refunds")).body;
    expect(list.map((r: { id: number }) => r.id)).toEqual([second.id, first.id]);
    expect(list[0]).toMatchObject({
      number: second.number, status: "POSTED", amountCents: 200, method: expect.any(String),
      customer: { id: customer.id, name: "Returns customer" },
      allocations: [{ invoiceId: invoice.id, invoice: { number: invoice.number } }],
    });
  });

  it("gives a refund its own document and links journal refunds and shipments to their documents (Q21, Q22)", async () => {
    const { admin, customer, invoice, route } = await paidSaleWithCredit();
    const refund = ok(await admin.post(`${route}/refunds`, { amountCents: 500, memo: "Cheque 12" })).body;
    const page = ok(await admin.get(`/api/customer-refunds/${refund.id}`)).body;
    expect(page).toMatchObject({
      number: refund.number, status: "POSTED", amountCents: 500, memo: "Cheque 12",
      customer: { id: customer.id, name: "Returns customer" },
      requestedInvoice: { id: invoice.id, number: invoice.number },
      allocations: [{ invoiceId: invoice.id, amountCents: 500, invoice: { number: invoice.number } }],
      entries: [{ number: expect.any(String), reversesId: null }],
    });
    const refunds = ok(await admin.get(`/api/journal?sourceType=CUSTOMER_REFUND&sourceId=${refund.id}`)).body;
    expect(refunds.map((e: { sourceUrl: string }) => e.sourceUrl)).toEqual([`/sales/refunds/${refund.id}`]);
    expect((await admin.get("/api/customer-refunds/999999")).status).toBe(404);

    // Orders from before strict bill-and-hold (#68) posted a shipment entry; live books still hold them.
    const c = await sampleCompany();
    const item = ok(await c.admin.post("/api/items", { sku: "SHIP-1", name: "Ship item" })).body;
    const buyer = ok(await c.admin.post("/api/customers", { name: "Ship customer" })).body;
    ok(await c.admin.post("/api/adjustments", { itemId: item.id, warehouseId: c.ids.warehouse, qty: 2, unitCostCents: 500, reason: "Initial stock" }));
    const order = ok(await c.admin.post("/api/sales-orders", {
      customerId: buyer.id, warehouseId: c.ids.warehouse, lines: [{ itemId: item.id, qtyOrdered: 2, unitPriceCents: 1200 }],
    })).body;
    await testDb().salesOrder.update({ where: { id: order.id }, data: { billAndHold: false } });
    ok(await legacyShip(c.admin, order.id));
    const shipments = ok(await c.admin.get("/api/journal?event=SALES_SHIPPED")).body as { memo: string; sourceUrl: string }[];
    expect(shipments).toHaveLength(1);
    const issue = shipments[0]!.memo.split(" · ")[0]!;
    expect(issue).toMatch(/^WH-OUT-\d+$/);
    expect(shipments[0]!.sourceUrl).toBe(`/items?tab=shipments&issue=${issue}`);
  });

  it("can consume credit from more than one invoice on a single refund", async () => {
    const { admin, customer, item, ids, invoice, route } = await paidSaleWithCredit();
    const otherOrder = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 1, unitPriceCents: 800 }],
    })).body;
    const otherInvoice = ok(await admin.post(`/api/sales-orders/${otherOrder.id}/invoice`)).body;
    const otherRoute = `/api/customer-invoices/${otherInvoice.id}`;
    ok(await admin.post(`${otherRoute}/payments`, { amountCents: 800 }));
    const returned = ok(await admin.post(`${otherRoute}/returns`, {
      warehouseId: ids.warehouse, reason: "Customer requested return",
      lines: [{ invoiceLineId: otherInvoice.lines[0].id, qty: 1 }],
    })).body;
    ok(await admin.post(`/api/sales-returns/${returned.id}/post`));

    const refund = ok(await admin.post(`${otherRoute}/refunds`, { amountCents: 1600 })).body;
    expect(refund.allocations).toMatchObject([{ invoiceId: invoice.id, amountCents: 800 }, { invoiceId: otherInvoice.id, amountCents: 800 }]);
    expect(ok(await admin.get(route)).body).toMatchObject({ openCents: -400, refunds: [{ id: refund.id, appliedCents: 800 }] });
    expect(ok(await admin.get(otherRoute)).body).toMatchObject({ openCents: 0, refunds: [{ id: refund.id, appliedCents: 800 }] });
    expect(ok(await admin.get("/api/reports/ar-aging")).body.customers).toMatchObject([{ totalCents: -400, invoices: [{ id: invoice.id }] }]);
    await expectBooksSound();
  });

  it("uses the refund document’s bank override and voids back to the original accounts and invoice credit", async () => {
    const { admin, invoice, route } = await paidSaleWithCredit();
    const operating = ok(await admin.post("/api/accounts", { code: "1010", name: "Operating bank", type: "ASSET", normalSide: "DEBIT" })).body;
    const map = ok(await admin.get("/api/transaction-map")).body;
    const document = map.documents.find((row: { eventType: string }) => row.eventType === "CUSTOMER_REFUND");
    expect(document).toMatchObject({ name: "Customer refund", class: "POSTING" });
    const mapPath = `/api/transaction-map/${document.id}`;
    ok(await admin.put(mapPath, { lines: document.lines.map((line: { role: string; side: string; label: string }) => ({
      role: line.role, side: line.side, label: line.label, accountId: line.role === "bank" ? operating.id : null,
    })) }));
    const refund = ok(await admin.post(`${route}/refunds`, { amountCents: 900 })).body;
    ok(await admin.put(mapPath, { lines: document.lines.map((line: { role: string; side: string; label: string }) => ({
      role: line.role, side: line.side, label: line.label, accountId: null,
    })) }));
    expect(ok(await admin.get(route)).body.openCents).toBe(-300);
    const voidRoute = `/api/customer-refunds/${refund.id}/void`;
    expect((await admin.post(voidRoute, { version: 99 })).status).toBe(409);
    expect(ok(await admin.post(voidRoute, { version: refund.version })).body).toMatchObject({ status: "VOID", version: 1 });
    expect((await admin.post(voidRoute, { version: refund.version })).status).toBe(409);
    const entries = await testDb().journalEntry.findMany({
      where: { sourceType: "CUSTOMER_REFUND", sourceId: refund.id }, orderBy: { id: "asc" }, include: { lines: true },
    });
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ reversesId: entries[0]!.id });
    expect(entries[0]!.lines).toContainEqual(expect.objectContaining({ accountId: operating.id, side: "CREDIT", amountCents: 900 }));
    expect(entries[1]!.lines).toContainEqual(expect.objectContaining({ accountId: operating.id, side: "DEBIT", amountCents: 900 }));
    expect(ok(await admin.get(route)).body).toMatchObject({ openCents: -1200, refunds: [{ id: refund.id, status: "VOID" }] });
    expect(ok(await admin.get("/api/reports/ar-aging")).body.customers).toMatchObject([{ totalCents: -1200, invoices: [{ id: invoice.id }] }]);
    expect(ok(await admin.get(`/api/reports/ar-aging?asOf=${refund.refundedAt}`)).body.customers).toMatchObject([{ totalCents: -300 }]);
    await expectBooksSound();
  });
});
