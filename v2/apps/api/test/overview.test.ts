import type { Overview } from "@pi/domain";
import { afterEach, expect, it, vi } from "vitest";
import { client, expectBooksSound, ok, resetDb, sampleCompany } from "./helpers";

afterEach(() => vi.useRealTimers());

it("returns zero figures and UTC comparison windows for empty books", async () => {
  await resetDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-31T20:00:00Z"));
  const api = client();
  const { body } = ok(await api.get("/api/overview"));
  const zeros = {
    payableCents: 0, receivableCents: 0, overduePayableCents: 0, overdueReceivableCents: 0, inventoryCents: 0,
    moneyInCents: 0, moneyOutCents: 0,
    apAging: { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 },
    arAging: { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 },
  };
  expect(body).toMatchObject({
    period: "30d", current: { from: "2026-03-02", through: "2026-03-31", ...zeros },
    previous: { from: "2026-01-31", through: "2026-03-01", ...zeros }, dueThisWeek: [], recent: [],
  });
  expect(body.current.series).toHaveLength(5);
  expect(body.current.series[4]).toEqual({
    from: "2026-03-30", through: "2026-03-31", moneyInCents: 0, moneyOutCents: 0, netPositionCents: 0,
  });
  const month = ok(await api.get("/api/overview?period=month")).body;
  expect(month).toMatchObject({ current: { from: "2026-03-01", through: "2026-03-31" }, previous: { from: "2026-02-01", through: "2026-02-28" } });
  const quarter = ok(await api.get("/api/overview?period=quarter")).body;
  expect(quarter).toMatchObject({ current: { from: "2026-01-01", through: "2026-03-31" }, previous: { from: "2025-10-01", through: "2025-12-29" } });
  expect((await api.get("/api/overview?period=year")).status).toBe(400);
});

it("compares posted AP, AR, inventory and cash, including a payment reversal", async () => {
  const { admin, accountant, ids } = await sampleCompany();
  vi.useFakeTimers({ toFake: ["Date"] });
  const on = (day: string) => vi.setSystemTime(new Date(`${day}T00:00:00Z`));
  const freight = async (billDate: string, termsDays: number, amountCents: number) => {
    const draft = ok(await accountant.post("/api/freight-bills", {
      kind: "FREIGHT_OUT", vendorId: ids.carrier, vendorInvoiceNumber: billDate, billDate, termsDays, amountCents,
    })).body;
    return ok(await accountant.post(`/api/bills/${draft.id}/post`, { version: draft.version })).body;
  };
  const invoice = async (termsDays: number, qtyOrdered: number) => {
    const customer = ok(await admin.post("/api/customers", { name: `Customer ${termsDays}`, termsDays })).body;
    const order = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: ids.widget, qtyOrdered, unitPriceCents: 10000 }],
    })).body;
    return ok(await admin.post(`/api/sales-orders/${order.id}/invoice`)).body;
  };

  on("2026-09-25");
  await freight("2026-09-25", 0, 4000);
  on("2026-11-10");
  ok(await admin.post("/api/setup/opening-stock", { lines: [{ itemId: ids.widget, warehouseId: ids.warehouse, qty: 20, unitCostCents: 2500 }] }));
  on("2026-11-17");
  const oldInvoice = await invoice(0, 3);
  on("2026-11-19");
  const oldBill = await freight("2026-11-19", 0, 12500);
  const payVendor = async (amountCents: number) => ok(await accountant.post(`/api/bills/${oldBill.id}/payments`, { amountCents })).body;
  const receivePayment = async (amountCents: number) => ok(await admin.post(`/api/customer-invoices/${oldInvoice.id}/payments`, { amountCents }));
  on("2026-11-20");
  await payVendor(2500);
  on("2026-11-21");
  await receivePayment(4000);
  on("2026-11-26");
  await payVendor(3000);
  on("2026-11-27");
  const reversed = await payVendor(1000);
  on("2026-11-28");
  await receivePayment(7000);
  await invoice(30, 2);
  const upcoming = await freight("2026-11-28", 4, 5000);
  await freight("2026-12-01", 0, 10000);
  await accountant.post("/api/freight-bills", { kind: "FREIGHT_OUT", vendorId: ids.carrier, amountCents: 30000 });
  on("2026-11-29");
  ok(await accountant.post(`/api/payments/${reversed.id}/void`));

  const body: Overview = ok(await admin.get("/api/overview?period=7d")).body;
  expect(body.previous).toMatchObject({
    from: "2026-11-16", through: "2026-11-22", payableCents: 14000, receivableCents: 26000,
    overduePayableCents: 14000, overdueReceivableCents: 26000, inventoryCents: 42500,
    moneyInCents: 4000, moneyOutCents: 2500,
    apAging: { current: 0, "1-30": 10000, "31-60": 4000, "61-90": 0, "90+": 0 },
    arAging: { current: 0, "1-30": 26000, "31-60": 0, "61-90": 0, "90+": 0 },
  });
  expect(body.current).toMatchObject({
    from: "2026-11-23", through: "2026-11-29", payableCents: 16000, receivableCents: 39000,
    overduePayableCents: 11000, overdueReceivableCents: 19000, inventoryCents: 37500,
    moneyInCents: 8000, moneyOutCents: 4000,
    apAging: { current: 5000, "1-30": 7000, "31-60": 0, "61-90": 4000, "90+": 0 },
    arAging: { current: 20000, "1-30": 19000, "31-60": 0, "61-90": 0, "90+": 0 },
  });
  expect(body.current.series).toHaveLength(7);
  expect(body.current.series[6]).toEqual({
    from: "2026-11-29", through: "2026-11-29", moneyInCents: 1000, moneyOutCents: 0, netPositionCents: 23000,
  });
  expect(body.dueThisWeek).toEqual([{ id: upcoming.id, number: upcoming.number, vendor: "Sample Freight Lines", dueDate: "2026-12-02T00:00:00.000Z", openCents: 5000 }]);
  expect(body.recent[0]).toMatchObject({ amountCents: 1000, label: "Reversal · Vendor payment" });
  await expectBooksSound();
});
