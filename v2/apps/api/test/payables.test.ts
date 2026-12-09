import { describe, expect, it } from "vitest";
import { legacyShip, expectBooksSound, ok, sampleCompany, testDb } from "./helpers";
import { deliver, deliverLegacy } from "./scan";

const WIDGET = "012345678905";
type Company = Awaited<ReturnType<typeof sampleCompany>>;

async function balance(code: string) {
  const a = await testDb().account.findUniqueOrThrow({ where: { code }, include: { lines: true } });
  return a.lines.reduce((s, l) => s + (l.side === a.normalSide ? l.amountCents : -l.amountCents), 0);
}
const pool = (itemId: number) => testDb().costPool.findUniqueOrThrow({ where: { itemId } });

/** PO for `qty` widgets at $500 by default, billed (optionally with freight), nothing received yet. */
async function billedPo(c: Company, qty: number, freightCents = 0, invoice = "INV-1", unitCostCents = 50000) {
  const po = ok(await c.admin.post("/api/purchase-orders", { vendorId: c.ids.supplier, warehouseId: c.ids.warehouse, lines: [{ itemId: c.ids.widget, qtyOrdered: qty, unitCostCents }] })).body;
  const draft = ok(await c.accountant.post("/api/bills", { poId: po.id })).body;
  const edited = ok(await c.accountant.patch(`/api/bills/${draft.id}`, { version: draft.version, vendorInvoiceNumber: invoice, freightCents })).body;
  const bill = ok(await c.accountant.post(`/api/bills/${draft.id}/post`, { version: edited.version })).body;
  return { po, bill };
}

async function freightBill(c: Company, poIds: number[], amountCents: number, invoice = "FR-1") {
  const draft = ok(await c.accountant.post("/api/freight-bills", { kind: "FREIGHT_IN", vendorId: c.ids.carrier, vendorInvoiceNumber: invoice, amountCents, targetPoIds: poIds })).body;
  return ok(await c.accountant.post(`/api/bills/${draft.id}/post`, { version: draft.version })).body;
}

describe("Vendor Bill – Freight-In from a third-party carrier (GAAP guide §II.1)", () => {
  it("posted before the goods arrive: they land at $550 each", async () => {
    const c = await sampleCompany();
    const { po } = await billedPo(c, 2);
    const freight = await freightBill(c, [po.id], 10000);
    expect(freight.allocations[0]).toMatchObject({ amountCents: 10000, inboundCents: 10000, onHandCents: 0, soldCents: 0 });
    expect((await expectBooksSound()).figures.inboundGlCents).toBe(110000);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 2, valueCents: 110000 });
    expect((await expectBooksSound()).figures.inboundGlCents).toBe(0);
    expect(await balance("2000")).toBe(110000);
    await expectBooksSound();
  });

  it("posted after they arrived, none sold: Dr Inventory 100, average becomes $550", async () => {
    const c = await sampleCompany();
    const { po } = await billedPo(c, 2);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    await freightBill(c, [po.id], 10000);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 2, valueCents: 110000 });
    expect(await balance("1200")).toBe(110000);
    await expectBooksSound();
  });

  it("posted after 1 of 2 left stock: $50 to the unit still here, $50 to cost of goods sold", async () => {
    const c = await sampleCompany();
    const { po } = await billedPo(c, 2);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    ok(await c.clerk.post("/api/adjustments", { itemId: c.ids.widget, warehouseId: c.ids.warehouse, qty: -1, reason: "Dropped off the forklift" }));
    const freight = await freightBill(c, [po.id], 10000);
    expect(freight.allocations[0]).toMatchObject({ inboundCents: 0, onHandCents: 5000, soldCents: 5000 });
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 1, valueCents: 55000 });
    expect(await balance("5000")).toBe(5000);
    await expectBooksSound();
  });

  it("keeps freight on pre-invoice shipments in inventory until their sale is invoiced", async () => {
    const c = await sampleCompany();
    const { po } = await billedPo(c, 2);
    ok((await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }])).submitted);
    const customer = ok(await c.admin.post("/api/customers", { name: "Freight customer" })).body;
    const order = ok(await c.admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: c.ids.warehouse,
      lines: [{ itemId: c.ids.widget, qtyOrdered: 2, unitPriceCents: 90000 }],
    })).body;
    ok(await legacyShip(c.admin, order.id));

    const freight = await freightBill(c, [po.id], 10000);
    expect(freight.allocations[0]).toMatchObject({ onHandCents: 10000, soldCents: 0 });
    expect(await balance("5000")).toBe(0);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 2, valueCents: 110000 });
    const invoice = ok(await c.admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    expect(invoice.lines[0]).toMatchObject({ cogsCents: 110000 });

    ok(await c.admin.post(`/api/customer-invoices/${invoice.id}/void`));
    const nextFreight = await freightBill(c, [po.id], 2000, "FR-2");
    expect(nextFreight.allocations[0]).toMatchObject({ onHandCents: 2000, soldCents: 0 });
    const replacement = ok(await c.admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
    expect(replacement.lines[0]).toMatchObject({ cogsCents: 112000 });
    await expectBooksSound();
  });

  it("spreads one freight bill over two orders by value", async () => {
    const c = await sampleCompany();
    const a = await billedPo(c, 1, 0, "A");
    const b = await billedPo(c, 3, 0, "B");
    const freight = await freightBill(c, [a.po.id, b.po.id], 10000);
    expect(freight.allocations.map((x: { amountCents: number }) => x.amountCents)).toEqual([2500, 7500]);
    await expectBooksSound();
  });

  it("voids a freight bill against today's stock and the books stay sound", async () => {
    const c = await sampleCompany();
    const { po } = await billedPo(c, 2);
    const freight = await freightBill(c, [po.id], 10000);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    ok(await c.accountant.post(`/api/bills/${freight.id}/void`));
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 2, valueCents: 100000 });
    expect(await balance("2000")).toBe(100000);
    await expectBooksSound();
  });
});

describe("Vendor Bill – Freight-Out (GAAP guide §II.1)", () => {
  it("Dr Outbound Shipping Expense 45 / Cr AP 45, no stock touched", async () => {
    const c = await sampleCompany();
    const draft = ok(await c.accountant.post("/api/freight-bills", { kind: "FREIGHT_OUT", vendorId: c.ids.carrier, vendorInvoiceNumber: "OUT-1", amountCents: 4500 })).body;
    ok(await c.accountant.post(`/api/bills/${draft.id}/post`, { version: draft.version }));
    expect(await balance("6100")).toBe(4500);
    expect(await balance("2000")).toBe(4500);
    await expectBooksSound();
  });
});

describe("Vendor credits (GAAP guide §II.1 #3, #4, #6, #7, #8)", () => {
  async function landedBill(c: Company) {
    const { po, bill } = await billedPo(c, 2, 10000);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    return ok(await c.accountant.get(`/api/bills/${bill.id}`)).body;
  }

  it("#4 partial return, bill unpaid: Dr AP 550 / Cr Inventory 550", async () => {
    const c = await sampleCompany();
    const bill = await landedBill(c);
    const credit = ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 1 }] })).body;
    expect(credit.totalCents).toBe(55000);
    expect(await balance("2000")).toBe(55000);
    expect(await balance("1200")).toBe(55000);
    expect(await balance("6950"), "no variance when credit = average").toBe(0);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 1, valueCents: 55000 });
    const out = await testDb().stockMovement.findFirstOrThrow({ where: { register: "WH_OUT" } });
    expect(out).toMatchObject({ qtyDelta: -1, counterType: "VENDOR_CREDIT", valueCents: 55000 });
    await expectBooksSound();
  });

  it("#3 full return, bill unpaid: AP and inventory both go to zero and the bill reads settled", async () => {
    const c = await sampleCompany();
    const bill = await landedBill(c);
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 2 }] }));
    expect(await balance("2000")).toBe(0);
    expect(await balance("1200")).toBe(0);
    expect((await testDb().purchaseOrder.findFirstOrThrow()).paymentStatus).toBe("PAID");
    await expectBooksSound();
  });

  it("#6 full return after payment: the return, then the vendor's refund", async () => {
    const c = await sampleCompany();
    const bill = await landedBill(c);
    ok(await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 110000 }));
    expect(await balance("1000")).toBe(-110000);
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 2 }] }));
    expect(await balance("2000"), "the vendor owes us").toBe(-110000);
    expect((await c.accountant.post(`/api/bills/${bill.id}/refunds`, { amountCents: 110001 })).status).toBe(409);
    ok(await c.accountant.post(`/api/bills/${bill.id}/refunds`, { amountCents: 110000 }));
    expect(await balance("2000")).toBe(0);
    expect(await balance("1000")).toBe(0);
    await expectBooksSound();
  });

  it("#7 partial return after payment: 550 and 550", async () => {
    const c = await sampleCompany();
    const bill = await landedBill(c);
    ok(await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 110000 }));
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 1 }] }));
    ok(await c.accountant.post(`/api/bills/${bill.id}/refunds`, { amountCents: 55000 }));
    expect(await balance("1000")).toBe(-55000);
    expect(await balance("1200")).toBe(55000);
    await expectBooksSound();
  });

  it("a credit below average cost leaves the difference in the remaining inventory", async () => {
    const c = await sampleCompany();
    const bill = await landedBill(c);
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 1, amountCents: 50000 }] }));
    expect(await balance("2000")).toBe(60000);
    expect(await balance("5000")).toBe(0);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 1, valueCents: 60000 });
    expect(await balance("1200")).toBe(60000);
    await expectBooksSound();
  });

  it("returns 8 of 20 mixed-cost units at the bill's $100 cost, absorbing the variance into the 12 remaining units", async () => {
    const c = await sampleCompany();
    const expensive = await billedPo(c, 10, 0, "COST-100", 10000);
    const cheaper = await billedPo(c, 10, 0, "COST-80", 8000);
    for (const { po } of [expensive, cheaper]) {
      const delivery = await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 10 }]);
      ok(delivery.submitted);
    }
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 20, valueCents: 180000 });
    const bill = ok(await c.accountant.get(`/api/bills/${expensive.bill.id}`)).body;
    const credit = ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 8 }] })).body;
    expect(credit).toMatchObject({ totalCents: 80000 });
    expect(credit.lines[0]).toMatchObject({ qty: 8, amountCents: 80000, costCents: 72000 });
    const entry = await testDb().journalEntry.findFirstOrThrow({ where: { sourceType: "VENDOR_CREDIT", sourceId: credit.id }, include: { lines: { include: { account: true }, orderBy: { id: "asc" } } } });
    expect(entry.lines.map((l) => [l.side, l.account.code, l.role, l.amountCents])).toEqual([
      ["DEBIT", "2000", "payable", 80000],
      ["CREDIT", "1200", "inventoryOnHand", 80000],
    ]);
    expect(await balance("5000")).toBe(0);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 12, valueCents: 100000 });
    const valuation = ok(await c.accountant.get("/api/reports/valuation")).body;
    expect(valuation.rows.find((r: { itemId: number }) => r.itemId === c.ids.widget)).toMatchObject({ onHand: 12, valueCents: 100000, averageCents: 100000 / 12, varianceCents: 0 });
    expect(ok(await c.admin.get("/api/books/check")).body).toMatchObject({ sound: true, problems: [], figures: { onHandGlCents: 100000, onHandPoolCents: 100000 } });
  });

  it.each([
    { amountCents: 100000, side: "DEBIT" },
    { amountCents: 120000, side: "CREDIT" },
  ])("an empty pool leaves the $side return variance when the full credit is $amountCents cents", async ({ amountCents, side }) => {
    const c = await sampleCompany();
    const bill = await landedBill(c);
    const credit = ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 2, amountCents }] })).body;
    const entry = await testDb().journalEntry.findFirstOrThrow({ where: { sourceType: "VENDOR_CREDIT", sourceId: credit.id }, include: { lines: { include: { account: true }, orderBy: { id: "asc" } } } });
    expect(entry.lines.map((l) => [l.side, l.account.code, l.role, l.amountCents])).toEqual([
      ["DEBIT", "2000", "payable", amountCents],
      ["CREDIT", "1200", "inventoryOnHand", 110000],
      [side, "6950", "returnVariance", 10000],
    ]);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 0, valueCents: 0 });
    expect(await balance("1200")).toBe(0);
    expect(ok(await c.admin.get("/api/books/check")).body).toMatchObject({ sound: true, problems: [] });
  });

  it("billed units that never arrived come off inventory in transit", async () => {
    const c = await sampleCompany();
    const { po, bill } = await billedPo(c, 2, 10000);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET }]);
    const full = ok(await c.accountant.get(`/api/bills/${bill.id}`)).body;
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: full.lines[0].id, qty: 1, received: false }] }));
    expect((await expectBooksSound()).figures.inboundGlCents).toBe(0);
    expect(await balance("2000")).toBe(55000);
    const after = await testDb().purchaseOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(after.receivingStatus).toBe("RECEIVED");
    await expectBooksSound();
  });

  it("#8 price discount on one item: Dr AP 200 / Cr Inventory 200, and the average drops", async () => {
    const c = await sampleCompany();
    const bill = await landedBill(c);
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "PRICE_ALLOWANCE", lines: [{ billLineId: bill.lines[0].id, amountCents: 20000 }] }));
    expect(await balance("2000")).toBe(90000);
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 2, valueCents: 90000 });
    await expectBooksSound();
  });
});

describe("Payments (GAAP guide §II.1 #5)", () => {
  it("pays in part then in full, refuses overpaying, and a void puts it back", async () => {
    const c = await sampleCompany();
    const { po, bill } = await billedPo(c, 2, 10000);
    const first = ok(await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 60000, method: "ACH" })).body;
    expect((await testDb().purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).paymentStatus).toBe("PARTIAL");
    expect((await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 50001 })).status).toBe(409);
    ok(await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 50000 }));
    expect((await testDb().purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).paymentStatus).toBe("PAID");
    expect(await balance("2000")).toBe(0);
    ok(await c.accountant.post(`/api/payments/${first.id}/void`));
    expect((await c.accountant.post(`/api/payments/${first.id}/void`)).status).toBe(409);
    expect(await balance("2000")).toBe(60000);
    expect((await testDb().purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).paymentStatus).toBe("PARTIAL");
    await expectBooksSound();
  });
});

describe("Voiding an inventory bill", () => {
  it("sends its landed units back to awaiting a bill, with a fresh draft", async () => {
    const c = await sampleCompany();
    await deliverLegacy(c.clerk, { warehouseId: c.ids.warehouse, vendorId: c.ids.supplier }, [{ code: WIDGET, qty: 2 }]);
    const draft = await testDb().vendorBill.findFirstOrThrow();
    const edited = ok(await c.accountant.patch(`/api/bills/${draft.id}`, { version: draft.version, vendorInvoiceNumber: "WRONG-PRICE", freightCents: 10000 })).body;
    ok(await c.accountant.post(`/api/bills/${draft.id}/post`, { version: edited.version }));
    ok(await c.accountant.post(`/api/bills/${draft.id}/void`));
    const balanceRow = await testDb().stockBalance.findFirstOrThrow();
    expect(balanceRow).toMatchObject({ onHand: 0, held: 2 });
    expect(await pool(c.ids.widget)).toMatchObject({ qty: 0, valueCents: 0 });
    expect(await balance("2000")).toBe(0);
    const drafts = await testDb().vendorBill.findMany({ where: { status: "DRAFT" } });
    expect(drafts).toHaveLength(1);
    expect((await testDb().purchaseOrder.findFirstOrThrow()).billingStatus).toBe("DRAFT");
    expect((await testDb().warehouseReceipt.findFirstOrThrow()).state).toBe("PENDING_BILL");
    // The same invoice number can be booked again once the wrong bill is void.
    const redo = ok(await c.accountant.patch(`/api/bills/${drafts[0]!.id}`, { version: drafts[0]!.version, vendorInvoiceNumber: "WRONG-PRICE" })).body;
    ok(await c.accountant.post(`/api/bills/${drafts[0]!.id}/post`, { version: redo.version }));
    await expectBooksSound();
  });

  it("is refused with a payment on it, or once its units have left stock", async () => {
    const c = await sampleCompany();
    const { po, bill } = await billedPo(c, 2);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    const payment = ok(await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 100 })).body;
    expect((await c.accountant.post(`/api/bills/${bill.id}/void`)).status).toBe(409);
    ok(await c.accountant.post(`/api/payments/${payment.id}/void`));
    ok(await c.clerk.post("/api/adjustments", { itemId: c.ids.widget, warehouseId: c.ids.warehouse, qty: -1, reason: "Damaged in storage" }));
    expect((await c.accountant.post(`/api/bills/${bill.id}/void`)).status).toBe(409);
    await expectBooksSound();
  });
});

describe("Reports", () => {
  it("trial balance balances, valuation matches the ledger, AP ages by due date, held stock is listed", async () => {
    const c = await sampleCompany();
    const { po } = await billedPo(c, 2, 10000);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    await deliverLegacy(c.clerk, { warehouseId: c.ids.warehouse, vendorId: c.ids.supplier }, [{ code: WIDGET }]);
    const tb = ok(await c.accountant.get("/api/reports/trial-balance")).body;
    expect(tb.totalDebitCents).toBe(tb.totalCreditCents);
    expect(tb.rows.find((r: { code: string }) => r.code === "1200").debitCents, "header rolls up").toBe(110000);
    const valuation = ok(await c.accountant.get("/api/reports/valuation")).body;
    expect(valuation.rows[0]).toMatchObject({ sku: "SAMPLE-WIDGET", onHand: 2, held: 1, valueCents: 110000, averageCents: 55000, varianceCents: 0 });
    const aging = ok(await c.accountant.get(`/api/reports/ap-aging?asOf=${new Date(Date.now() + 45 * 86_400_000).toISOString()}`)).body;
    expect(aging.vendors[0]).toMatchObject({ totalCents: 110000, "1-30": 110000 });
    const held = ok(await c.accountant.get("/api/reports/held")).body;
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ qtyHeld: 1, estimateCents: 50000 });
    const home = ok(await c.accountant.get("/api/home")).body;
    expect(home.accounting).toMatchObject({ draftBills: 1, heldUnits: 1, payableCents: 110000 });
    expect(home.admin.booksSound).toBe(true);
  });
});

describe("the general journal", () => {
  it("lists entries newest first, filters by kind, and shows each entry's debits before its credits", async () => {
    const c = await sampleCompany();
    const { bill } = await billedPo(c, 2);
    await freightBill(c, [bill.poId], 10000);
    const all = ok(await c.accountant.get("/api/journal")).body as { event: string; lines: { side: string }[] }[];
    expect(all.map((e) => e.event)).toEqual(["FREIGHT_IN_POSTED", "BILL_POSTED"]);
    const bills = ok(await c.accountant.get("/api/journal?event=BILL_POSTED")).body as { lines: { side: string; amountCents: number; role: string; account: { code: string } }[] }[];
    expect(bills).toHaveLength(1);
    expect(bills[0]!.lines.map((l) => [l.side, l.account.code, l.role, l.amountCents])).toEqual([
      ["DEBIT", "1200", "inventoryInbound", 100000],
      ["CREDIT", "2000", "payable", 100000],
    ]);
    expect(ok(await c.accountant.get("/api/journal?take=1&skip=1")).body[0].event).toBe("BILL_POSTED");
    // #72: every entry names the document page it came from.
    const urls = (ok(await c.accountant.get("/api/journal")).body as { sourceId: number; sourceUrl: string | null }[]).map((e) => e.sourceUrl);
    expect(urls).toEqual([expect.stringMatching(/^\/bills\/\d+$/), `/bills/${bill.id}`]);
  });
});

describe("freight-in links (feedback #48, #49)", () => {
  it("shows a freight bill on its order and the order and vendor bill on the freight bill", async () => {
    const c = await sampleCompany();
    const a = await billedPo(c, 1, 0, "INV-A");
    const b = await billedPo(c, 3, 0, "INV-B");
    const freight = await freightBill(c, [a.po.id, b.po.id], 10000);
    const detail = ok(await c.accountant.get(`/api/bills/${freight.id}`)).body;
    expect(detail.allocatedTo.orders.map((o: { number: string }) => o.number)).toEqual([a.po.number, b.po.number]);
    expect(detail.allocatedTo.bills.map((x: { number: string }) => x.number)).toEqual([a.bill.number, b.bill.number]);
    const order = ok(await c.admin.get(`/api/purchase-orders/${a.po.id}`)).body;
    expect(order.freightBills).toEqual([expect.objectContaining({ number: freight.number, status: "POSTED", totalCents: 10000, shareCents: 2500 })]);
    expect(ok(await c.accountant.get(`/api/bills/${a.bill.id}`)).body.allocatedTo).toBeNull();
    ok(await c.accountant.post(`/api/bills/${freight.id}/void`));
    expect(ok(await c.admin.get(`/api/purchase-orders/${a.po.id}`)).body.freightBills).toEqual([]);
  });
});

describe("review findings on money, dates, and waiting units", () => {
  it("#4 home nets a vendor credit into what we owe, the same figure as aging", async () => {
    const c = await sampleCompany();
    const { po, bill } = await billedPo(c, 2, 10000);
    await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }]);
    const full = ok(await c.accountant.get(`/api/bills/${bill.id}`)).body;
    ok(await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 110000 }));
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "PRICE_ALLOWANCE", lines: [{ billLineId: full.lines[0].id, amountCents: 4000 }] }));
    const home = ok(await c.accountant.get("/api/home")).body;
    const aging = ok(await c.accountant.get("/api/reports/ap-aging")).body;
    const net = aging.vendors.reduce((sum: number, vendor: { totalCents: number }) => sum + vendor.totalCents, 0);
    expect(net).toBe(-4000);
    expect(home.accounting.payableCents).toBe(net);
    await expectBooksSound();
  });

  it("#5 cash past the net owed reads refund due, not paid", async () => {
    const c = await sampleCompany();
    const { po, bill } = await billedPo(c, 2, 10000);
    ok(await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 110000 }));
    const full = ok(await c.accountant.get(`/api/bills/${bill.id}`)).body;
    ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "PRICE_ALLOWANCE", lines: [{ billLineId: full.lines[0].id, amountCents: 3000 }] }));
    expect((await testDb().purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).paymentStatus).toBe("REFUND_DUE");
    await expectBooksSound();
  });

  it("#6 a date-only payment is accepted when that UTC midnight is still ahead", async () => {
    const c = await sampleCompany();
    const { bill } = await billedPo(c, 1, 0, "INV-DATE");
    const now = new Date();
    const nextMidnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    const delta = nextMidnight.getTime() - Date.now();
    if (delta > 60_000 && delta < 86_400_000) {
      const paid = await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 100, paidAt: nextMidnight.toISOString(), method: "ACH" });
      expect(paid.status, JSON.stringify(paid.body)).toBe(200);
      expect(new Date(paid.body.paidAt).toISOString()).toBe(nextMidnight.toISOString());
    }
    const tooFar = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 3));
    expect((await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 100, paidAt: tooFar.toISOString() })).status).toBe(400);
    expect((await c.accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 100, paidAt: new Date(Date.now() + 5 * 60_000).toISOString() })).status).toBe(400);
    await expectBooksSound();
  });

  it("#7 a dock draft stores the bill date and due date as UTC midnights", async () => {
    const c = await sampleCompany();
    await deliverLegacy(c.clerk, { warehouseId: c.ids.warehouse, vendorId: c.ids.supplier }, [{ code: WIDGET }]);
    const bill = await testDb().vendorBill.findFirstOrThrow();
    expect(bill.billDate.toISOString()).toMatch(/T00:00:00\.000Z$/);
    expect(bill.dueDate.toISOString()).toMatch(/T00:00:00\.000Z$/);
    expect(bill.dueDate.getTime() - bill.billDate.getTime()).toBe(bill.termsDays * 86_400_000);
  });

  it("#8 a bill's waiting units are only the unbilled lines on that bill", async () => {
    const c = await sampleCompany();
    const po = ok(await c.admin.post("/api/purchase-orders", {
      vendorId: c.ids.supplier, warehouseId: c.ids.warehouse,
      lines: [
        { itemId: c.ids.widget, qtyOrdered: 2, unitCostCents: 50000 },
        { itemId: c.ids.openBox, qtyOrdered: 3, unitCostCents: 1000 },
      ],
    })).body;
    await deliverLegacy(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: 2 }, { code: "SAMPLE-WIDGET-OB", qty: 3 }]);
    const [draft] = ok(await c.accountant.get("/api/bills")).body;
    expect(draft.heldUnits).toBe(5);
    const openBox = draft.lines.find((line: { itemId: number }) => line.itemId === c.ids.openBox);
    ok(await c.accountant.patch(`/api/bills/${draft.id}`, { version: draft.version, lines: [{ id: openBox.id, qty: 0, unitCostCents: 1000 }] }));
    const [listed] = ok(await c.accountant.get("/api/bills")).body;
    expect(listed.heldUnits).toBe(2);
    await expectBooksSound();
  });
});
