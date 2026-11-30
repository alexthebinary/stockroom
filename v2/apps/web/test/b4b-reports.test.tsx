// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Reports } from "../src/features/reports/Reports";

function stubMedia(phone = false) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: phone ? query.includes("max-width: 640px") : query.includes("min-width: 900px"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
}

beforeEach(() => {
  stubMedia(false);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function mountReports(initialEntry = "/reports") {
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Reports />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

function mockReportsFetch(overrides: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === "/api/books/check") {
      return Response.json(
        overrides.books ?? {
          sound: true,
          problems: [],
          figures: {
            debitsCents: 250000,
            creditsCents: 250000,
            onHandGlCents: 150000,
            onHandPoolCents: 150000,
            inboundGlCents: 20000,
            inboundOpenCents: 20000,
            payableGlCents: 80000,
            payableOpenCents: 80000,
          },
        },
      );
    }
    if (url === "/api/reports/trial-balance") {
      return Response.json(
        overrides.tb ?? {
          rows: [
            { id: 1, code: "1000", name: "Assets", isHeader: true, parentId: null, debitCents: 150000, creditCents: 0 },
            { id: 2, code: "1200", name: "Inventory Asset", isHeader: false, parentId: 1, debitCents: 150000, creditCents: 0 },
            { id: 3, code: "2000", name: "Accounts Payable", isHeader: false, parentId: null, debitCents: 0, creditCents: 150000 },
          ],
          totalDebitCents: 150000,
          totalCreditCents: 150000,
        },
      );
    }
    if (url.startsWith("/api/journal")) {
      return Response.json(
        overrides.journal ?? [
          {
            id: 1,
            number: "JE-0001",
            sourceType: "BILL",
            sourceId: 10,
            event: "bill.posted",
            date: "2026-11-28T00:00:00.000Z",
            memo: "Bill B-1",
            actor: "Ada",
            reverses: null,
            lines: [
              { id: 11, side: "DEBIT", amountCents: 110000, role: "inventoryOnHand", account: { code: "1200", name: "Inventory Asset" } },
              { id: 12, side: "CREDIT", amountCents: 110000, role: "payable", account: { code: "2000", name: "Accounts Payable" } },
            ],
          },
        ],
      );
    }
    if (url === "/api/reports/held") {
      return Response.json(
        overrides.held ?? [
          {
            poId: 5,
            poNumber: "PO-0005",
            vendor: { id: 1, name: "Summit Components" },
            item: { name: "Sample Widget", sku: "SAMPLE-WIDGET" },
            qtyHeld: 12,
            estimateCents: 60000,
            receivedAt: "2026-11-18T00:00:00.000Z",
            days: 10,
          },
          {
            poId: 6,
            poNumber: "PO-0006",
            vendor: { id: 2, name: "Harbor Industrial" },
            item: { name: "Steel Bolt", sku: "BOLT-10" },
            qtyHeld: 4,
            estimateCents: 10000,
            receivedAt: "2026-11-27T00:00:00.000Z",
            days: 2,
          },
        ],
      );
    }
    if (url === "/api/reports/to-receive") {
      return Response.json(
        overrides.toReceive ?? {
          orders: [
            {
              poId: 7,
              poNumber: "PO-0007",
              billingStatus: "BILLED",
              vendor: { id: 1, name: "Summit Components" },
              warehouse: { id: 1, code: "MAIN", name: "Main Warehouse" },
              days: 16,
              units: 10,
              valueCents: 40000,
              lines: [{ lineId: 1, item: { name: "Sample Widget", sku: "SAMPLE-WIDGET" }, ordered: 10, received: 0, outstanding: 10, billed: true }],
            },
            {
              poId: 8,
              poNumber: "PO-0008",
              billingStatus: "NOT_BILLED",
              vendor: { id: 2, name: "Harbor Industrial" },
              warehouse: { id: 1, code: "MAIN", name: "Main Warehouse" },
              days: 3,
              units: 5,
              valueCents: 10000,
              lines: [{ lineId: 2, item: { name: "Steel Bolt", sku: "BOLT-10" }, ordered: 5, received: 0, outstanding: 5, billed: false }],
            },
          ],
          totalUnits: 15,
          totalValueCents: 50000,
        },
      );
    }
    if (url === "/api/reports/reorder") {
      return Response.json(
        overrides.reorder ?? {
          rows: [
            { item: { id: 1, sku: "SAMPLE-WIDGET", name: "Sample Widget" }, onHand: 2, onOrder: 0, reorderPoint: 10, reorderQty: 20, suggestedQty: 20, vendor: { id: 1, name: "Summit Components" } },
            { item: { id: 2, sku: "NO-VEND", name: "Mystery Part" }, onHand: 0, onOrder: 0, reorderPoint: 5, reorderQty: 5, suggestedQty: 5, vendor: null },
          ],
        },
      );
    }
    if (url === "/api/warehouses") {
      return Response.json([{ id: 1, code: "MAIN", name: "Main Warehouse", isSample: false }]);
    }
    if (url === "/api/reports/valuation") {
      return Response.json(
        overrides.valuation ?? {
          rows: [
            { itemId: 1, sku: "SAMPLE-WIDGET", name: "Sample Widget", brand: "Acme", category: "Widgets", onHand: 10, held: 2, valueCents: 100000, averageCents: 10000, glCents: 100000, varianceCents: 0 },
            { itemId: 2, sku: "BOLT-10", name: "Steel Bolt", brand: "Acme", category: "Hardware", onHand: 5, held: 0, valueCents: 25000, averageCents: 5000, glCents: 20000, varianceCents: -5000 },
          ],
          totalValueCents: 125000,
          totalGlCents: 120000,
        },
      );
    }
    if (url === "/api/reports/bundles") {
      return Response.json(
        overrides.bundles ?? {
          rows: [
            {
              itemId: 9,
              sku: "KIT-1",
              name: "Starter Kit",
              onHand: 4,
              averageCents: 15000,
              valueCents: 60000,
              components: [{ itemId: 1, sku: "SAMPLE-WIDGET", name: "Sample Widget", qtyPerBundle: 2, onHand: 10, averageCents: 7500 }],
            },
          ],
        },
      );
    }
    if (url.startsWith("/api/reports/inventory-movement")) {
      return Response.json(
        overrides.movement ?? {
          rows: [
            {
              id: 1,
              itemId: 1,
              transactionDate: "2026-11-28T00:00:00.000Z",
              type: "Warehouse receipt",
              transaction: "WH-IN-0001",
              transactionUrl: "/orders/5",
              sku: "SAMPLE-WIDGET",
              name: "Sample Widget",
              brand: "Acme",
              category: "Widgets",
              inboundQty: 10,
              outboundQty: 0,
              endingBalance: 10,
            },
            {
              id: 2,
              itemId: 1,
              transactionDate: "2026-11-29T00:00:00.000Z",
              type: "Sales shipment",
              transaction: "SHP-0001",
              transactionUrl: null,
              sku: "SAMPLE-WIDGET",
              name: "Sample Widget",
              brand: "Acme",
              category: "Widgets",
              inboundQty: 0,
              outboundQty: 2,
              endingBalance: 8,
            },
          ],
        },
      );
    }
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

test("BooksCheck renders KPI cards, StatusPills, and AlertBanner when out of balance", async () => {
  mockReportsFetch({
    books: {
      sound: false,
      problems: ["Trial balance is off by $10.00"],
      figures: {
        debitsCents: 250000,
        creditsCents: 249000,
        onHandGlCents: 150000,
        onHandPoolCents: 150000,
        inboundGlCents: 20000,
        inboundOpenCents: 20000,
        payableGlCents: 80000,
        payableOpenCents: 80000,
      },
    },
  });
  mountReports("/reports?tab=books");
  expect(await screen.findByText("3 of 4")).toBeTruthy();
  expect(screen.getByText("Does not agree")).toBeTruthy();
  expect(screen.getAllByText("Agrees")).toHaveLength(3);
  expect(screen.getByRole("status").textContent).toContain("Trial balance is off by $10.00");
});

test("TrialBalance and Journal switch via Report selector and render KPIs and tables", async () => {
  mockReportsFetch();
  mountReports("/reports");
  expect(await screen.findByText("4 of 4")).toBeTruthy();

  const reportSelect = screen.getByRole("combobox", { name: "Report" });
  fireEvent.change(reportSelect, { target: { value: "tb" } });
  expect(await screen.findByText("Total debits")).toBeTruthy();
  expect(screen.getByText("Total (posting accounts)")).toBeTruthy();

  fireEvent.change(reportSelect, { target: { value: "journal" } });
  const journalTable = await screen.findByRole("table", { name: "Journal entries" });
  expect(within(journalTable).getByText("JE-0001")).toBeTruthy();
  expect(within(journalTable).getByText(/Total shown/)).toBeTruthy();
});

test("Purchases reports render KPIs, SegmentBars, and StatusPills", async () => {
  mockReportsFetch();
  mountReports("/reports?tab=held");
  expect(await screen.findByText("Units awaiting bill")).toBeTruthy();
  expect(screen.getByRole("group", { name: "16 units waiting" })).toBeTruthy();
  expect(screen.getByText("10 days")).toBeTruthy();

  fireEvent.change(screen.getByRole("combobox", { name: "Report" }), { target: { value: "toReceive" } });
  expect(await screen.findByText("Units to receive")).toBeTruthy();
  expect(screen.getByRole("group", { name: "Total $500.00" })).toBeTruthy();
  expect(screen.getByText("16 days ago")).toBeTruthy();

  fireEvent.change(screen.getByRole("combobox", { name: "Report" }), { target: { value: "reorder" } });
  expect(await screen.findByText("Items at minimum")).toBeTruthy();
  expect(screen.getByRole("group", { name: "2 items below reorder point" })).toBeTruthy();
  expect(screen.getByText("No vendor")).toBeTruthy();
});

test("Inventory reports render KPIs, SegmentBars, AlertBanner, and PeriodSelect updates movement range", async () => {
  const { calls } = mockReportsFetch();
  mountReports("/reports?tab=stock");
  expect(await screen.findByRole("heading", { name: "Stock valuation" })).toBeTruthy();
  expect(screen.getByText(/1 item shows a variance between stock valuation and ledger/)).toBeTruthy();
  expect(screen.getByRole("group", { name: "Total $1,250.00" })).toBeTruthy();

  fireEvent.change(screen.getByRole("combobox", { name: "Report" }), { target: { value: "bundles" } });
  expect(await screen.findByRole("heading", { name: "Bundles" })).toBeTruthy();
  expect(within(screen.getByRole("table", { name: "Bundles" })).getByText("Starter Kit")).toBeTruthy();

  fireEvent.change(screen.getByRole("combobox", { name: "Report" }), { target: { value: "movement" } });
  expect(await screen.findByRole("heading", { name: "Inventory movement" })).toBeTruthy();
  expect(screen.getByRole("group", { name: "12 units moved" })).toBeTruthy();

  const beforeCalls = calls.filter((u) => u.startsWith("/api/reports/inventory-movement")).length;
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.change(await screen.findByRole("combobox", { name: "Overview period" }), { target: { value: "7d" } });
  await waitFor(() => {
    expect(calls.filter((u) => u.startsWith("/api/reports/inventory-movement")).length).toBeGreaterThan(beforeCalls);
  });
});

test("Phone layout renders grouped inset rows on custom reports", async () => {
  stubMedia(true);
  mockReportsFetch();
  mountReports("/reports?tab=stock");
  const group = await screen.findByRole("group", { name: "Stock value" });
  expect(group.classList.contains("phone-inset-groups")).toBe(true);
  expect(within(group).getByText("Widgets")).toBeTruthy();
  expect(within(group).getByText("Hardware")).toBeTruthy();
});
