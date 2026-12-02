import { describe, expect, it } from "vitest";
import { expectBooksSound, ok, sampleCompany, testDb, type Client } from "./helpers";

async function stocked(qty = 10, unitCostCents = 500) {
  const company = await sampleCompany();
  const { admin, ids } = company;
  const item = ok(await admin.post("/api/items", { sku: "LEDGER-1", name: "Ledger item", priceCents: 1200 })).body;
  ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: ids.warehouse, qty, unitCostCents, reason: "test stock" }));
  const customer = ok(await admin.post("/api/customers", { name: "Northwind", termsDays: 15 })).body;
  return { ...company, item, customer };
}

async function legacyOrder(admin: Client, body: unknown) {
  const order = ok(await admin.post("/api/sales-orders", body)).body;
  await testDb().salesOrder.update({ where: { id: order.id }, data: { billAndHold: false } });
  return order;
}

type JournalLine = { role: string; side: string; amountCents: number; itemId: number | null; soLineId: number | null; customerId: number | null; account: { code: string } };

function sumRole(lines: { role: string; side: string; amountCents: number }[], role: string, side: string) {
  return lines.filter((l) => l.role === role && l.side === side).reduce((s, l) => s + l.amountCents, 0);
}

async function entry(event: string) {
  return testDb().journalEntry.findFirstOrThrow({
    where: { event },
    include: { lines: { include: { account: true } } },
    orderBy: { id: "desc" },
  });
}

describe("feedback #62: bill-and-hold sales", () => {
  it("posts revenue, shipping, tax and AVCO together, then ships from zero-value custody", async () => {
    const { admin, ids, item, customer } = await stocked(4, 500);
    const orderInput = {
      customerId: customer.id, warehouseId: ids.warehouse, shippingCents: 200, taxRatePct: 10,
      lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 1200 }],
    };
    const order = ok(await admin.post("/api/sales-orders", orderInput)).body;
    const invoice = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    const db = testDb();
    const inventory = { itemId: item.id, warehouseId: ids.warehouse };
    const location = { itemId_warehouseId_kind: { ...inventory, kind: "CUSTODIAL" } };
    const posted = await db.journalEntry.findMany({
      where: { sourceType: "CUSTOMER_INVOICE", sourceId: invoice.id },
      include: { lines: { include: { account: true } } },
    });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ event: "INVOICE_POSTED", date: new Date(invoice.invoiceDate) });
    expect(posted[0]!.lines.map((line) => [line.account.code, line.side, line.amountCents])).toEqual(expect.arrayContaining([
      ["1100", "DEBIT", 5500], ["4000", "CREDIT", 4800], ["4100", "CREDIT", 200],
      ["2100", "CREDIT", 500], ["5000", "DEBIT", 2000], ["1200", "CREDIT", 2000],
    ]));
    expect(posted[0]!.lines).toHaveLength(6);
    expect(await db.systemStockBalance.findUniqueOrThrow({ where: location })).toMatchObject({ qty: 4, uncostedQty: 0 });
    expect(await db.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: inventory } })).toMatchObject({ onHand: 0, reserved: 0 });
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: item.id } })).toMatchObject({ qty: 0, valueCents: 0 });
    const anotherCustomer = ok(await admin.post("/api/customers", { name: "Another customer" })).body;
    const current = ok(await admin.get(`/api/sales-orders/${order.id}`)).body;
    expect((await admin.put(`/api/sales-orders/${order.id}`, { version: current.version, customerId: anotherCustomer.id })).status).toBe(409);
    const other = ok(await admin.post("/api/sales-orders", { ...orderInput, customerId: anotherCustomer.id })).body;
    expect((await admin.post(`/api/sales-orders/${other.id}/ship`)).status).toBe(400);
    expect((await admin.post(`/api/sales-orders/${other.id}/invoice`)).status).toBe(400);
    const before = await db.journalEntry.count();

    const shipped = ok(await admin.post(`/api/sales-orders/${order.id}/ship`)).body;
    expect(shipped).toMatchObject({ valueCents: 0, order: { shippingStatus: "SHIPPED" } });
    expect(await db.systemStockBalance.findUniqueOrThrow({ where: location })).toMatchObject({ qty: 0, uncostedQty: 0 });
    expect(await db.journalEntry.count()).toBe(before);
    const trial = ok(await admin.get("/api/reports/trial-balance")).body;
    expect(trial.totalDebitCents).toBe(trial.totalCreditCents);
    await expectBooksSound();
  });

  it("keeps pre-invoice shipments owned until invoicing, then costs partial invoices at AVCO", async () => {
    const { admin, ids, item, customer } = await stocked(2, 10);
    ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: ids.warehouse, qty: 1, unitCostCents: 11, reason: "odd cost" }));
    const order = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 3, unitPriceCents: 1200 }],
    })).body;
    const db = testDb();
    const before = await db.journalEntry.count();
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`));
    expect(await db.journalEntry.count()).toBe(before);
    const location = { itemId_warehouseId_kind: { itemId: item.id, warehouseId: ids.warehouse, kind: "CUSTODIAL" } };
    expect(await db.systemStockBalance.findUniqueOrThrow({ where: location })).toMatchObject({ qty: 3, uncostedQty: 3 });
    expect(await db.costPool.findUniqueOrThrow({ where: { itemId: item.id } })).toMatchObject({ qty: 3, valueCents: 31 });
    await expectBooksSound();

    const first = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`, { lines: [{ lineId: order.lines[0].id, qty: 2 }] })).body;
    const last = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    expect(first.lines[0]).toMatchObject({ qtyCosted: 2, cogsCents: 21 });
    expect(last.lines[0]).toMatchObject({ qtyCosted: 1, cogsCents: 10 });
    expect(await db.systemStockBalance.findUniqueOrThrow({ where: location })).toMatchObject({ qty: 0, uncostedQty: 0 });
    await expectBooksSound();
  });

  it("voids a partly shipped invoice and restores only the original lots still at the warehouse", async () => {
    const { admin, ids, item, customer } = await stocked(4);
    const order = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 1200 }],
    })).body;
    const invoice = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`, { lines: [{ lineId: order.lines[0].id, qty: 2 }] }));
    ok(await admin.post(`/api/customer-invoices/${invoice.id}/void`));
    const db = testDb();
    expect(await db.inventoryLot.findFirstOrThrow({ where: { itemId: item.id } })).toMatchObject({ qtyRemaining: 2 });
    expect(await db.stockBalance.findFirstOrThrow({ where: { itemId: item.id } })).toMatchObject({ onHand: 2 });
    expect(await db.systemStockBalance.findFirstOrThrow({ where: { itemId: item.id, kind: "CUSTODIAL" } })).toMatchObject({ qty: 2, uncostedQty: 2 });
    expect((await entry("INVOICE_POSTED_REVERSAL")).reversesId).toBe((await entry("INVOICE_POSTED")).id);
    await expectBooksSound();
    const replacement = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    expect(replacement.lines[0]).toMatchObject({ qtyCosted: 4, cogsCents: 2000 });
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`));
    await expectBooksSound();
  });

  it("allocates a partial issue to the oldest custodial invoice and stages only the excess", async () => {
    const { admin, ids, item, customer } = await stocked(4);
    const order = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 1200 }],
    })).body;
    const lineId = order.lines[0].id;
    const units = (qty: number) => ({ lines: [{ lineId, qty }] });
    const first = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`, units(1))).body;
    const second = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`, units(1))).body;
    const db = testDb();
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`, units(1)));
    const custody = await db.customerInvoiceStock.findMany({ orderBy: { id: "asc" }, select: { qtyRemaining: true, invoiceLine: { select: { invoiceId: true } } } });
    expect(custody.map((row) => [row.invoiceLine?.invoiceId, row.qtyRemaining])).toEqual([[first.id, 0], [second.id, 1]]);
    const before = await db.journalEntry.count();
    const shipped = ok(await admin.post(`/api/sales-orders/${order.id}/ship`, units(2))).body;
    expect(ok(await admin.get("/api/sales-shipments")).body.find((doc: { number: string }) => doc.number === shipped.docNumber)).toMatchObject({ units: 2, valueCents: 0 });
    expect(await db.journalEntry.count()).toBe(before);
    expect(await db.systemStockBalance.findFirstOrThrow({ where: { kind: "CUSTODIAL", itemId: item.id } })).toMatchObject({ qty: 1, uncostedQty: 1 });
    const last = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    expect(last.lines[0]).toMatchObject({ qtyCosted: 2, cogsCents: 1000 });
    expect(await db.systemStockBalance.findFirstOrThrow({ where: { kind: "CUSTODIAL", itemId: item.id } })).toMatchObject({ qty: 1, uncostedQty: 0 });
    await expectBooksSound();
  });

  it("splits shipping and tax onto their own credits and omits a zero line", async () => {
    const { admin, ids, item, customer } = await stocked(3, 100);
    const taxed = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse, shippingCents: 1500, taxRatePct: 8.25,
      lines: [{ itemId: item.id, qtyOrdered: 3, unitPriceCents: 1000 }],
    })).body;
    ok(await admin.post(`/api/sales-orders/${taxed.id}/ship`));
    const invoice = ok(await admin.post(`/api/sales-orders/${taxed.id}/invoice`)).body;
    expect(invoice).toMatchObject({ subtotalCents: 3000, shippingCents: 1500, taxCents: 371, totalCents: 4871 });
    const lines = (await entry("INVOICE_POSTED")).lines as JournalLine[];
    expect(sumRole(lines, "receivable", "DEBIT")).toBe(4871);
    expect(lines.find((l) => l.role === "revenue")).toMatchObject({ side: "CREDIT", amountCents: 3000, account: { code: "4000" } });
    expect(lines.find((l) => l.role === "shippingRevenue")).toMatchObject({ side: "CREDIT", amountCents: 1500, account: { code: "4100" } });
    expect(lines.find((l) => l.role === "salesTaxPayable")).toMatchObject({ side: "CREDIT", amountCents: 371, account: { code: "2100" } });
    expect(sumRole(lines, "cogs", "DEBIT")).toBe(300);
    await expectBooksSound();

    const plain = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse, shippingCents: 0, taxRatePct: 0,
      lines: [{ itemId: item.id, qtyOrdered: 1, unitPriceCents: 800 }],
    })).body;
    ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: ids.warehouse, qty: 1, unitCostCents: 100, reason: "one more" }));
    ok(await admin.post(`/api/sales-orders/${plain.id}/ship`));
    const bare = ok(await admin.post(`/api/sales-orders/${plain.id}/invoice`)).body;
    expect(bare.totalCents).toBe(800);
    const bareLines = (await entry("INVOICE_POSTED")).lines as JournalLine[];
    expect(bareLines.some((l) => l.role === "shippingRevenue" || l.role === "salesTaxPayable")).toBe(false);
    expect(sumRole(bareLines, "revenue", "CREDIT")).toBe(800);
    expect(sumRole(bareLines, "receivable", "DEBIT")).toBe(800);
    await expectBooksSound();
  });

  it("void after a legacy invoice-then-ship puts the shipment cost back in in-transit-out", async () => {
    const { admin, ids, item, customer } = await stocked();
    const order = await legacyOrder(admin, {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 1200 }],
    });
    const invoice = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    const shipped = ok(await admin.post(`/api/sales-orders/${order.id}/ship`)).body;
    expect(shipped.valueCents).toBe(2000);
    const shipmentEntry = await entry("SALES_SHIPPED");
    const costingEntry = await entry("INVOICE_COSTED");
    // Old shipments held the COGS lines and left the invoice line uncosted.
    await testDb().$transaction([
      testDb().journalLine.updateMany({ where: { entryId: costingEntry.id }, data: { entryId: shipmentEntry.id } }),
      testDb().journalEntry.delete({ where: { id: costingEntry.id } }),
      testDb().customerInvoiceLine.updateMany({ where: { invoiceId: invoice.id }, data: { qtyCosted: 0, cogsCents: 0 } }),
    ]);
    expect((await expectBooksSound()).figures.outboundOpenCents).toBe(0);

    ok(await admin.post(`/api/customer-invoices/${invoice.id}/void`));
    const line = await testDb().salesOrderLine.findUniqueOrThrow({ where: { id: order.lines[0].id } });
    expect(line).toMatchObject({ qtyShipped: 4, qtyInvoiced: 0, qtyCosted: 0, shippedValueCents: 2000, cogsCents: 0 });
    const correction = await testDb().journalEntry.findFirstOrThrow({
      where: { memo: `${invoice.number} void · ${order.number}` },
      include: { lines: true },
    });
    expect(correction.lines.filter((l) => l.role === "inventoryOutbound" && l.side === "DEBIT")).toEqual([
      expect.objectContaining({ amountCents: 2000, itemId: item.id, soLineId: order.lines[0].id }),
    ]);
    expect(sumRole(correction.lines, "cogs", "CREDIT")).toBe(2000);
    const report = await expectBooksSound();
    expect(report.figures.outboundGlCents).toBe(2000);
    expect(report.figures.outboundOpenCents).toBe(2000);

    ok(await admin.post(`/api/sales-orders/${order.id}/invoice`));
    expect((await expectBooksSound()).figures.outboundOpenCents).toBe(0);
  });

  it("seeds the new roles and lets inventory shipped use another asset account", async () => {
    const { admin } = await stocked();
    const rules = ok(await admin.get("/api/posting-rules")).body as { role: string; account: { code: string } }[];
    expect(rules.find((r) => r.role === "inventoryOutbound")?.account.code).toBe("1200");
    expect(rules.find((r) => r.role === "shippingRevenue")?.account.code).toBe("4100");
    expect(rules.find((r) => r.role === "salesTaxPayable")?.account.code).toBe("2100");
    const operating = ok(await admin.post("/api/accounts", { code: "1011", name: "Operating two", type: "ASSET", normalSide: "DEBIT" })).body;
    ok(await admin.put("/api/posting-rules/inventoryOutbound", { accountId: operating.id }));
    await expectBooksSound();
  });
});

describe("feedback #63: costed stock before a bill-and-hold invoice", () => {
  it("reports qtyAvailableCosted and names the SKU when invoicing is refused", async () => {
    const { admin, ids } = await sampleCompany();
    const item = ok(await admin.post("/api/items", { sku: "G1-edu-U2", name: "Unit 2", priceCents: 100 })).body;
    const customer = ok(await admin.post("/api/customers", { name: "Northwind" })).body;
    const order = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 1, unitPriceCents: 100 }],
    })).body;
    const detail = ok(await admin.get(`/api/sales-orders/${order.id}`)).body;
    expect(detail.lines[0].qtyAvailableCosted).toBe(0);
    expect(detail.version).toBe(order.version);
    const refused = await admin.post(`/api/sales-orders/${order.id}/invoice`);
    expect(refused.status).toBe(400);
    expect(String(refused.body.error)).toContain("G1-edu-U2");
    expect(String(refused.body.error)).toContain("on hand and costed");
    const after = ok(await admin.get(`/api/sales-orders/${order.id}`)).body;
    expect(after).toMatchObject({
      version: detail.version,
      invoicingStatus: "NOT_INVOICED",
      lines: [expect.objectContaining({ qtyInvoiced: 0, qtyOrdered: 1, qtyAvailableCosted: 0 })],
    });

    const legacy = await legacyOrder(admin, {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 1, unitPriceCents: 100 }],
    });
    expect(ok(await admin.get(`/api/sales-orders/${legacy.id}`)).body.lines[0].qtyAvailableCosted).toBe(0);
    ok(await admin.post(`/api/sales-orders/${legacy.id}/invoice`));

    ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: ids.warehouse, qty: 2, unitCostCents: 40, reason: "receive" }));
    const ready = ok(await admin.get(`/api/sales-orders/${order.id}`)).body;
    expect(ready.lines[0].qtyAvailableCosted).toBe(2);
    expect(ready.lines[0].qtyInvoiced).toBe(0);
    await expectBooksSound();
  });
});
