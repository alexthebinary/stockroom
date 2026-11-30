import { DEFAULT_ROLE_ACCOUNTS, type Overview } from "@pi/domain";
import fc from "fast-check";
import { afterEach, expect, it, vi } from "vitest";
import { client, expectBooksSound, ok, resetDb, sampleCompany, testDb, type Client } from "./helpers";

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
    previous: { from: "2026-01-31", through: "2026-03-01", ...zeros }, dueThisWeek: [], dueThisWeekCents: 0, recent: [],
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

function postingFixture({ admin, accountant, ids }: Awaited<ReturnType<typeof sampleCompany>>) {
  const freight = async (billDate: string, termsDays: number, amountCents: number, vendorInvoiceNumber = billDate) => {
    const draft = ok(await accountant.post("/api/freight-bills", {
      kind: "FREIGHT_OUT", vendorId: ids.carrier, vendorInvoiceNumber, billDate, termsDays, amountCents,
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
  return { freight, invoice };
}

const on = (day: string) => vi.setSystemTime(new Date(`${day}T00:00:00Z`));

it("compares posted AP, AR, inventory and cash, including a payment reversal", async () => {
  const company = await sampleCompany();
  const { admin, accountant, ids } = company;
  const { freight, invoice } = postingFixture(company);
  vi.useFakeTimers({ toFake: ["Date"] });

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
  expect(body.dueThisWeekCents).toBe(5000);
  expect(body.recent[0]).toMatchObject({ amountCents: 1000, label: "Reversal · Vendor payment" });
  await expectBooksSound();
});

it("includes backdated vendor payments and customer receipts before their documents post", async () => {
  const company = await sampleCompany();
  const { admin, accountant, ids } = company;
  const { freight, invoice } = postingFixture(company);
  vi.useFakeTimers({ toFake: ["Date"] });
  on("2026-11-29");
  const bill = await freight("2026-11-29", 30, 10000);
  ok(await accountant.post(`/api/bills/${bill.id}/payments`, { amountCents: 2500, paidAt: "2026-11-21" }));

  ok(await admin.post("/api/setup/opening-stock", { lines: [{ itemId: ids.widget, warehouseId: ids.warehouse, qty: 1, unitCostCents: 2500 }] }));
  const sale = await invoice(30, 1);
  ok(await admin.post(`/api/customer-invoices/${sale.id}/payments`, { amountCents: 4000, paidAt: "2026-11-21" }));

  on("2026-11-22");
  const { current, dueThisWeek }: Overview = ok(await admin.get("/api/overview?period=7d")).body;
  expect(current).toMatchObject({
    moneyOutCents: 2500, payableCents: -2500, moneyInCents: 4000, receivableCents: -4000,
    apAging: { current: 0 }, arAging: { current: 0 },
  });
  expect(current.series[6]?.netPositionCents).toBe(-1500);
  expect(dueThisWeek).toEqual([]);
});

it("returns the earliest ten upcoming bills and totals the full eligible balance", async () => {
  const company = await sampleCompany();
  const { freight } = postingFixture(company);
  vi.useFakeTimers({ toFake: ["Date"] });
  on("2026-11-29");

  const upcoming: { id: number; terms: number }[] = [];
  for (let i = 0; i < 13; i++) {
    const terms = 7 - i % 8;
    const bill = await freight("2026-11-29", terms, 1000, `Upcoming ${i}`);
    upcoming.push({ id: bill.id, terms });
  }
  const paid = await freight("2026-11-29", 0, 9000, "Paid");
  ok(await company.accountant.post(`/api/bills/${paid.id}/payments`, { amountCents: 9000 }));
  await freight("2026-11-28", 0, 9000);
  await freight("2026-11-29", 8, 9000, "Outside next seven days");

  const body: Overview = ok(await company.admin.get("/api/overview?period=7d")).body;
  expect(body.dueThisWeek.map(({ id }) => id)).toEqual(
    upcoming.sort((a, b) => a.terms - b.terms || a.id - b.id).slice(0, 10).map(({ id }) => id),
  );
  expect(body.dueThisWeekCents).toBe(13000);
});

it("matches AP and AR journal account balances across generated posting sequences", async () => {
  const transfer = fc.record({ day: fc.integer({ min: 10, max: 30 }), cents: fc.integer({ min: 1, max: 900 }) });
  const scenarios = fc.record({
    billDay: fc.integer({ min: 11, max: 29 }),
    invoiceDay: fc.integer({ min: 11, max: 29 }),
    payments: fc.array(transfer, { minLength: 1, maxLength: 5 }),
    receipts: fc.array(transfer, { minLength: 1, maxLength: 5 }),
    reversalDay: fc.option(fc.integer({ min: 20, max: 30 })),
  });
  const november = (day: number) => `2026-11-${day}`;
  const accounts = DEFAULT_ROLE_ACCOUNTS;

  await fc.assert(fc.asyncProperty(scenarios, async ({ billDay, invoiceDay, payments, receipts, reversalDay }) => {
    vi.useRealTimers();
    const company = await sampleCompany();
    const { admin, accountant, ids } = company;
    const { freight, invoice } = postingFixture(company);
    vi.useFakeTimers({ toFake: ["Date"] });
    on("2026-11-10");
    ok(await admin.post("/api/setup/opening-stock", { lines: [{ itemId: ids.widget, warehouseId: ids.warehouse, qty: 1, unitCostCents: 2500 }] }));
    on(november(invoiceDay));
    const sale = await invoice(0, 1);
    on("2026-11-30");
    const bill = await freight(november(billDay), 0, 10000);
    const postTransfers = async (api: Client, url: string, transfers: typeof payments) => {
      const ids: number[] = [];
      for (const { day, cents } of transfers) {
        ids.push(ok(await api.post(url, { amountCents: cents, paidAt: november(day) })).body.id);
      }
      return ids;
    };
    const paymentIds = await postTransfers(accountant, `/api/bills/${bill.id}/payments`, payments);
    await postTransfers(admin, `/api/customer-invoices/${sale.id}/payments`, receipts);
    if (reversalDay !== null) {
      on(november(Math.max(reversalDay, payments[0]!.day)));
      ok(await accountant.post(`/api/payments/${paymentIds[0]}/void`));
    }

    on("2026-11-29");
    const body: Overview = ok(await admin.get("/api/overview?period=7d")).body;
    const lines = await testDb().journalLine.findMany({
      where: { account: { code: { in: [accounts.payable, accounts.receivable] } } },
      select: { side: true, amountCents: true, account: { select: { code: true } }, entry: { select: { date: true } } },
    });
    function balancesAt(through: string) {
      const cutoff = new Date(`${through}T23:59:59.999Z`);
      let payableCents = 0;
      let receivableCents = 0;
      for (const { entry, account, side, amountCents } of lines) {
        if (entry.date > cutoff) continue;
        const debit = side === "DEBIT" ? amountCents : -amountCents;
        if (account.code === accounts.payable) payableCents -= debit;
        else receivableCents += debit;
      }
      return { payableCents, receivableCents };
    }
    for (const window of [body.previous, body.current]) {
      expect(window).toMatchObject(balancesAt(window.through));
      for (const point of window.series) {
        const { payableCents, receivableCents } = balancesAt(point.through);
        expect(point.netPositionCents).toBe(receivableCents - payableCents);
      }
    }
  }), { numRuns: 16 });
});
