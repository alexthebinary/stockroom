import { describe, expect, it } from "vitest";
import { expectBooksSound, ok, sampleCompany, testDb } from "./helpers";
import { deliver } from "./scan";

type Company = Awaited<ReturnType<typeof sampleCompany>>;
const WIDGET = "012345678905";
type Line = { lineId: number; pending: number; serials?: string[] };
type Pending = {
  customerReturns: { returnId: number; number: string; lines: Line[] }[];
  vendorReturns: { creditId: number; number: string; vendor: { id: number; name: string }; lines: Line[] }[];
};

const onHand = async (itemId: number, warehouseId: number) =>
  (await testDb().stockBalance.findUnique({ where: { itemId_warehouseId: { itemId, warehouseId } } }))?.onHand ?? 0;
const bin = async (itemId: number, warehouseId: number, kind: string) =>
  (await testDb().systemStockBalance.findFirst({ where: { itemId, warehouseId, kind } }))?.qty ?? 0;
const entries = () => testDb().journalEntry.count();
const pending = async (c: Company) => ok(await c.admin.get("/api/returns/pending")).body as Pending;

/** SO -> invoice -> (ship) with `qty` units of a fresh item; returns helpers to draft/post returns. */
async function sale({ qty = 4, ship = true } = {}) {
  const c = await sampleCompany();
  const { admin, ids } = c;
  const item = ok(await admin.post("/api/items", { sku: "RETURN-1", name: "Return item" })).body;
  const customer = ok(await admin.post("/api/customers", { name: "Returns customer" })).body;
  ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: ids.warehouse, qty, unitCostCents: 500, reason: "Initial stock" }));
  const order = ok(await admin.post("/api/sales-orders", {
    customerId: customer.id, warehouseId: ids.warehouse, shippingCents: 0, taxRatePct: 0,
    lines: [{ itemId: item.id, qtyOrdered: qty, unitPriceCents: 1200 }],
  })).body;
  const invoice = ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
  if (ship) ok(await admin.post(`/api/sales-orders/${order.id}/ship`));
  const draft = (n: number, extra: { qtyFromCustody?: number; serials?: string[] } = {}) =>
    admin.post(`/api/customer-invoices/${invoice.id}/returns`, {
      warehouseId: ids.warehouse, reason: "Customer requested return",
      lines: [{ invoiceLineId: invoice.lines[0].id, qty: n, ...extra }],
    });
  const post = async (n: number, extra: { qtyFromCustody?: number; serials?: string[] } = {}) => {
    const saved = ok(await draft(n, extra)).body;
    return ok(await admin.post(`/api/sales-returns/${saved.id}/post`)).body;
  };
  const receive = (id: number, lines: { lineId: number; qty: number; serials?: string[] }[]) =>
    admin.post(`/api/sales-returns/${id}/receive`, { lines });
  const wh = ids.warehouse;
  return { c, admin, ids, item, customer, order, invoice, draft, post, receive, wh };
}

/** PO of 2 widgets billed and received; returns the full bill. */
async function landedBill(c: Company, qtyOrdered = 2, deliverQty = 2) {
  const po = ok(await c.admin.post("/api/purchase-orders", { vendorId: c.ids.supplier, warehouseId: c.ids.warehouse, lines: [{ itemId: c.ids.widget, qtyOrdered, unitCostCents: 50000 }] })).body;
  const draft = ok(await c.accountant.post("/api/bills", { poId: po.id })).body;
  const edited = ok(await c.accountant.patch(`/api/bills/${draft.id}`, { version: draft.version, vendorInvoiceNumber: "INV-1" })).body;
  const bill = ok(await c.accountant.post(`/api/bills/${draft.id}/post`, { version: edited.version })).body;
  if (deliverQty) await deliver(c.clerk, { warehouseId: c.ids.warehouse, poId: po.id }, [{ code: WIDGET, qty: deliverQty }]);
  return { po, bill: ok(await c.accountant.get(`/api/bills/${bill.id}`)).body };
}

describe("Returns wait in bins until WR / WI (#68)", () => {
  it("1. customer return of shipped goods parks in RETURN_INBOUND, the WR lands it with no journal entry", async () => {
    const { c, admin, item, wh, post, receive } = await sale();
    expect(await onHand(item.id, wh)).toBe(0);
    const posted = await post(3);
    const line = posted.lines[0]!;
    expect(await onHand(item.id, wh)).toBe(0);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(3);
    const je = ok(await admin.get(`/api/journal?sourceType=SALES_RETURN&sourceId=${posted.id}`)).body;
    expect(je).toHaveLength(1);
    const roles = je[0].lines.map((l: { account: { code: string }; side: string }) => [l.account.code, l.side]);
    expect(roles).toEqual(expect.arrayContaining([["1200", "DEBIT"], ["5000", "CREDIT"], ["1100", "CREDIT"]]));
    await expectBooksSound();

    const list = await pending(c);
    const entry = list.customerReturns.find((r) => r.returnId === posted.id);
    expect(entry, "return listed in /api/returns/pending").toBeDefined();
    expect(entry!.lines).toMatchObject([{ lineId: line.id, pending: 3 }]);

    const before = await entries();
    const first = ok(await receive(posted.id, [{ lineId: line.id, qty: 2 }])).body;
    expect(first.number).toMatch(/^WH-IN-\d+$/);
    const receipt = { number: first.number, units: 2, type: "CUSTOMER_RETURN_RECEIPT", source: { kind: "SALES_RETURN", id: posted.id, number: posted.number } };
    expect(ok(await admin.get("/api/returns/receipts")).body).toContainEqual(expect.objectContaining(receipt));
    expect(ok(await admin.get(`/api/returns/receipts/${first.number}`)).body).toMatchObject(receipt);
    expect(await entries()).toBe(before);
    expect(await onHand(item.id, wh)).toBe(2);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(1);
    await expectBooksSound();
    expect((await pending(c)).customerReturns.find((r) => r.returnId === posted.id)!.lines[0]!.pending).toBe(1);

    const over = await receive(posted.id, [{ lineId: line.id, qty: 2 }]);
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.body)).toContain("waiting to be received");

    const second = ok(await receive(posted.id, [{ lineId: line.id, qty: 1 }])).body;
    expect(second.number).toMatch(/^WH-IN-\d+$/);
    expect(second.number).not.toBe(first.number);
    expect(await entries()).toBe(before);
    expect(await onHand(item.id, wh)).toBe(3);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(0);
    expect((await pending(c)).customerReturns.find((r) => r.returnId === posted.id)).toBeUndefined();
    await expectBooksSound();
  });

  it("2. a return from custody goes straight to On Hand and is never pending", async () => {
    const { c, item, wh, post } = await sale({ ship: false });
    const posted = await post(2);
    expect(posted.lines[0]).toMatchObject({ qtyFromCustody: 2 });
    expect(await onHand(item.id, wh)).toBe(2);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(0);
    expect((await pending(c)).customerReturns.find((r) => r.returnId === posted.id)).toBeUndefined();
    await expectBooksSound();
  });

  it("3. a mixed return only waits for its shipped part", async () => {
    const { c, admin, item, wh, order, post, receive } = await sale({ ship: false });
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`, { lines: [{ lineId: order.lines[0].id, qty: 2 }] }));
    const posted = await post(4, { qtyFromCustody: 2 });
    expect(posted.lines[0]).toMatchObject({ qty: 4, qtyFromCustody: 2 });
    expect(await onHand(item.id, wh)).toBe(2);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(2);
    const entry = (await pending(c)).customerReturns.find((r) => r.returnId === posted.id);
    expect(entry!.lines[0]!.pending).toBe(2);
    await expectBooksSound();
    ok(await receive(posted.id, [{ lineId: posted.lines[0].id, qty: 2 }]));
    expect(await onHand(item.id, wh)).toBe(4);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(0);
    await expectBooksSound();
  });

  it("4. void clears the bin while nothing was received, and is refused (409) after a partial receive", async () => {
    const { admin, item, wh, post, receive } = await sale();
    const a = await post(2);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(2);
    expect(ok(await admin.post(`/api/sales-returns/${a.id}/void`)).body.status).toBe("VOID");
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(0);
    expect(await onHand(item.id, wh)).toBe(0);
    await expectBooksSound();

    const b = await post(2);
    ok(await receive(b.id, [{ lineId: b.lines[0].id, qty: 1 }]));
    const voided = await admin.post(`/api/sales-returns/${b.id}/void`);
    expect(voided.status).toBe(409);
    expect(JSON.stringify(voided.body)).toContain("already received");
    expect(await onHand(item.id, wh)).toBe(1);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(1);
    await expectBooksSound();
  });

  it("5. vendor return of received units parks in RETURN_OUTBOUND, the WI ships it back with no journal entry", async () => {
    const c = await sampleCompany();
    const { bill } = await landedBill(c);
    const { widget: itemId, warehouse: wh } = c.ids;
    const startOnHand = await onHand(itemId, wh);
    expect(startOnHand).toBeGreaterThanOrEqual(2);
    const credit = ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 2 }] })).body;
    expect(await onHand(itemId, wh)).toBe(startOnHand - 2);
    expect(await bin(itemId, wh, "RETURN_OUTBOUND")).toBe(2);
    expect(await testDb().journalEntry.count({ where: { sourceType: "VENDOR_CREDIT", sourceId: credit.id } })).toBe(1);
    await expectBooksSound();

    const entry = (await pending(c)).vendorReturns.find((r) => r.creditId === credit.id);
    expect(entry, "credit listed in /api/returns/pending").toBeDefined();
    expect(entry!.lines).toMatchObject([{ lineId: credit.lines[0].id, pending: 2 }]);

    const before = await entries();
    const over = await c.admin.post(`/api/vendor-credits/${credit.id}/issue`, { lines: [{ lineId: credit.lines[0].id, qty: 3 }] });
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.body)).toContain("waiting to ship back");

    const issued = ok(await c.admin.post(`/api/vendor-credits/${credit.id}/issue`, { lines: [{ lineId: credit.lines[0].id, qty: 2 }] })).body;
    expect(issued.number).toMatch(/^WH-OUT-\d+$/);
    expect(await entries()).toBe(before);
    expect(await bin(itemId, wh, "RETURN_OUTBOUND")).toBe(0);
    expect(await onHand(itemId, wh)).toBe(startOnHand - 2);
    expect((await pending(c)).vendorReturns.find((r) => r.creditId === credit.id)).toBeUndefined();
    await expectBooksSound();

    const vendor = await testDb().vendor.findUniqueOrThrow({ where: { id: c.ids.supplier } });
    const shipments = ok(await c.admin.get("/api/sales-shipments")).body as { number: string; units: number; customer: unknown; vendor: { name: string } | null }[];
    const issue = {
      number: issued.number, units: 2, customer: null, vendor: { name: vendor.name },
      type: "VENDOR_RETURN_ISSUE", source: { kind: "VENDOR_CREDIT", id: credit.id, number: credit.number },
    };
    expect(shipments.find((s) => s.number === issued.number)).toMatchObject(issue);
    expect(ok(await c.admin.get(`/api/sales-shipments/${issued.number}`)).body).toMatchObject(issue);
  });

  it("6. a vendor return of units that never arrived is unchanged and cuts what is left to receive", async () => {
    const c = await sampleCompany();
    const { po, bill } = await landedBill(c, 3, 1);
    const outstanding = async () => {
      const expected = ok(await c.clerk.get("/api/receiving/expected")).body as { id: number; lines: { outstanding: number }[] }[];
      return expected.find((o) => o.id === po.id)?.lines[0]!.outstanding ?? 0;
    };
    expect(await outstanding()).toBe(2);
    const credit = ok(await c.accountant.post(`/api/bills/${bill.id}/credits`, { kind: "RETURN", lines: [{ billLineId: bill.lines[0].id, qty: 1, received: false }] })).body;
    expect(await bin(c.ids.widget, c.ids.warehouse, "RETURN_OUTBOUND")).toBe(0);
    expect((await pending(c)).vendorReturns.find((r) => r.creditId === credit.id)).toBeUndefined();
    expect(await outstanding()).toBe(1);
    const issue = await c.admin.post(`/api/vendor-credits/${credit.id}/issue`, { lines: [{ lineId: credit.lines[0].id, qty: 1 }] });
    expect(issue.status).toBe(400);
    await expectBooksSound();
  });

  it("7. a serial item return needs the named serials at receipt; they are IN_STOCK afterwards", async () => {
    const { c, item, wh, post, receive } = await sale({ qty: 2 });
    await testDb().item.update({ where: { id: item.id }, data: { trackingMode: "SERIAL" } });
    const posted = await post(2, { serials: ["S-1", "S-2"] });
    const lineId = posted.lines[0].id;
    expect(await testDb().serialUnit.count({ where: { itemId: item.id, state: "IN_STOCK" } })).toBe(0);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(2);
    const entry = (await pending(c)).customerReturns.find((r) => r.returnId === posted.id);
    expect(entry!.lines[0]).toMatchObject({ pending: 2, serials: ["S-1", "S-2"] });
    await expectBooksSound();

    expect((await receive(posted.id, [{ lineId, qty: 1 }])).status).toBe(400);
    expect((await receive(posted.id, [{ lineId, qty: 1, serials: ["S-9"] }])).status).toBe(400);
    ok(await receive(posted.id, [{ lineId, qty: 1, serials: ["S-1"] }]));
    expect(await testDb().serialUnit.findMany({ where: { itemId: item.id, state: "IN_STOCK" }, select: { serial: true } })).toEqual([{ serial: "S-1" }]);
    expect((await receive(posted.id, [{ lineId, qty: 1, serials: ["S-1"] }])).status).toBe(400);
    ok(await receive(posted.id, [{ lineId, qty: 1, serials: ["S-2"] }]));
    const units = await testDb().serialUnit.findMany({ where: { itemId: item.id }, orderBy: { serial: "asc" } });
    expect(units.map((u) => [u.serial, u.state])).toEqual([["S-1", "IN_STOCK"], ["S-2", "IN_STOCK"]]);
    expect(await onHand(item.id, wh)).toBe(2);
    expect(await bin(item.id, wh, "RETURN_INBOUND")).toBe(0);
    await expectBooksSound();
  });
});
