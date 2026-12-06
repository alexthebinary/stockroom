// @vitest-environment jsdom

import "fake-indexeddb/auto";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactNode } from "react";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ReceiveWizard } from "../src/features/receive/ReceiveWizard";
import { outbox } from "../src/features/receive/outbox";
import { Reports } from "../src/features/reports/Reports";
import { Items } from "../src/features/settings/Items";
import { AdjustmentDetail, ReceiptDetail } from "../src/features/stock/Documents";
import { TransferDocument } from "../src/features/stock/Transfers";
import { ProfileProvider } from "../src/lib/profile";

function stubMedia(phone = false) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: phone ? query.includes("max-width: 640px") : query.includes("min-width: 900px"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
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

beforeEach(async () => {
  localStorage.clear();
  stubMedia(false);
  await outbox.open().catch(() => {});
  await outbox.events.clear();
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  await outbox.events.clear();
});

function mount(children: ReactNode, initialEntries = ["/"]) {
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={initialEntries}>
          <ProfileProvider>{children}</ProfileProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

test("Stock (/items) removes filler KPIs and renders a single filter toolbar row inside the sheet", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/items/facets")) return Response.json({ brands: ["Acme"], categories: ["Widgets"] });
      if (url.startsWith("/api/items")) {
        return Response.json([
          { id: 1, sku: "SKU-1", name: "Sample Widget", brand: "Acme", category: "Widgets", trackingMode: "NONE", isBundle: false, priceCents: 2500 },
        ]);
      }
      if (url === "/api/reports/valuation") {
        return Response.json({
          rows: [{ itemId: 1, onHand: 12, held: 3, valueCents: 12000, averageCents: 1000 }],
        });
      }
      return Response.json([]);
    }),
  );

  const { container } = mount(<Items />, ["/items"]);
  await waitFor(() => expect(screen.getByText("Sample Widget")).toBeTruthy());

  // No filler KPI cards and no card-in-card "Filters" heading
  expect(container.querySelector(".pi-kpis")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Filters" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Inventory" })).toBeNull();

  // Header subtitle carries the unit/value summary and AlertBanner warns about units awaiting bill
  expect(screen.getByText(/12 units on hand · \$120\.00/)).toBeTruthy();
  expect(container.querySelector(".pi-banner")?.textContent).toContain("3 units are awaiting a bill");

  // The toolbar row contains the view switch, search, filters, views, count, and Columns
  const toolbar = screen.getByRole("group", { name: "Filter stock" });
  expect(within(toolbar).getByRole("textbox", { name: "Search stock" })).toBeTruthy();
  expect(within(toolbar).getByRole("button", { name: "Filters" })).toBeTruthy();
  expect(within(toolbar).getByRole("tablist", { name: "Stock views" })).toBeTruthy();
  expect(within(toolbar).getByRole("button", { name: "Views" })).toBeTruthy();
  expect(within(toolbar).getByRole("button", { name: "Columns" })).toBeTruthy();
  expect(within(toolbar).getByRole("status").textContent).toBe("1 of 1");

  // Opening Filters reveals Brand and Category below the toolbar
  fireEvent.click(within(toolbar).getByRole("button", { name: "Filters" }));
  expect(await screen.findByRole("combobox", { name: "Brand" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Category" })).toBeTruthy();

  // On hand and Awaiting bill are in separate columns
  const table = screen.getByRole("table", { name: "Inventory" });
  const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent);
  expect(headers).toContain("On hand");
  expect(headers).toContain("Awaiting bill");
});

function QueryProbe() {
  const [params] = useSearchParams();
  return <output aria-label="Query">{params.toString()}</output>;
}

test("warehouse filter shows only when two real warehouses exist and scopes on-hand numbers", async () => {
  const warehouses = [
    { id: 1, code: "MAIN", name: "Main", isSample: false },
    { id: 9, code: "SAMP", name: "Sample shed", isSample: true },
  ];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/items/facets")) return Response.json({ brands: ["Acme"], categories: ["Widgets"] });
    if (url.startsWith("/api/warehouses")) return Response.json(warehouses);
    if (url.includes("warehouseId=2")) {
      return Response.json([
        { id: 2, sku: "SKU-2", name: "Dock Gadget", brand: "Acme", category: "Widgets", trackingMode: "NONE", isBundle: false, priceCents: 800, onHand: 4, held: 1 },
      ]);
    }
    if (url.startsWith("/api/items")) {
      return Response.json([
        { id: 1, sku: "SKU-1", name: "Sample Widget", brand: "Acme", category: "Widgets", trackingMode: "NONE", isBundle: false, priceCents: 2500 },
        { id: 2, sku: "SKU-2", name: "Dock Gadget", brand: "Acme", category: "Widgets", trackingMode: "NONE", isBundle: false, priceCents: 800 },
      ]);
    }
    if (url === "/api/reports/valuation") {
      return Response.json({
        rows: [
          { itemId: 1, onHand: 12, held: 3, valueCents: 12000, averageCents: 1000 },
          { itemId: 2, onHand: 7, held: 0, valueCents: 7000, averageCents: 1000 },
        ],
      });
    }
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);

  mount(<><Items /><QueryProbe /></>, ["/items"]);
  await waitFor(() => expect(fetch.mock.calls.some((call) => String(call[0]).includes("/api/warehouses"))).toBe(true));
  await waitFor(() => expect(screen.getByText("Sample Widget")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  expect(await screen.findByRole("combobox", { name: "Brand" })).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Warehouse" })).toBeNull();
  cleanup();

  warehouses.splice(1, 0, { id: 2, code: "ANNEX", name: "Annex", isSample: false });
  mount(<><Items /><QueryProbe /></>, ["/items"]);
  await waitFor(() => expect(screen.getByText("19 units on hand · $190.00")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  const warehouse = await screen.findByRole("combobox", { name: "Warehouse" });
  fireEvent.click(warehouse);
  expect(await screen.findByRole("option", { name: "All warehouses" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "Main" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "Annex" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Sample shed" })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: "Annex" }));
  await waitFor(() => expect(screen.getByLabelText("Query").textContent).toBe("warehouse=2"));
  await waitFor(() => expect(screen.getByText("4 units on hand")).toBeTruthy());
  expect(screen.queryByText("Sample Widget")).toBeNull();
  expect(screen.getByText("Dock Gadget")).toBeTruthy();
  const table = screen.getByRole("table", { name: "Inventory" });
  expect(table.textContent).toContain("4");
  expect(table.textContent).not.toContain("12");
  expect(fetch.mock.calls.some((call) => String(call[0]).includes("warehouseId=2"))).toBe(true);
});

test("Stock documents and transfers render 3-tile strips and unboxed tables inside the sheet", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/receipts/5") {
        return Response.json({
          id: 5,
          number: "WH-IN-00005",
          state: "PARTIAL",
          receivedAt: "2026-11-28T00:00:00.000Z",
          receivedBy: "Cal",
          notes: "Checked at dock",
          po: { id: 2, number: "PO-00002" },
          vendor: { id: 1, name: "Summit Components" },
          warehouse: { id: 1, name: "Main Warehouse", code: "MAIN" },
          lines: [{ id: 1, qty: 4, landedQty: 0, valueCents: 0, item: { id: 10, sku: "W-1", name: "Widget" } }],
        });
      }
      if (url.startsWith("/api/other-transactions/")) {
        return Response.json({
          number: "ADJ-00003",
          type: "Inventory adjustment – loss",
          date: "2026-11-28T00:00:00.000Z",
          actor: "Ada",
          qty: -2,
          lines: [{ id: 1, qty: -2, valueCents: -2000, item: { id: 10, sku: "W-1", name: "Widget" }, warehouse: { id: 1, name: "Main Warehouse", code: "MAIN" } }],
        });
      }
      if (url === "/api/transfers/9") {
        return Response.json({
          id: 9,
          number: "TR-00009",
          status: "SHIPPED",
          date: "2026-11-28T00:00:00.000Z",
          notes: "Restock annex",
          createdBy: "Ada",
          fromWarehouse: { name: "Main Warehouse", code: "MAIN" },
          toWarehouse: { name: "Annex Dock", code: "DOCK2" },
          shippedAt: "2026-11-28T12:00:00.000Z",
          receivedAt: null,
          lines: [{ id: 1, item: { sku: "W-1", name: "Widget" }, qty: 5, serials: [] }],
        });
      }
      return Response.json([]);
    }),
  );

  // ReceiptDetail
  const r1 = mount(
    <Routes>
      <Route path="/receipts/:id" element={<ReceiptDetail />} />
    </Routes>,
    ["/receipts/5"],
  );
  await waitFor(() => expect(screen.getByRole("heading", { name: "WH-IN-00005" })).toBeTruthy());
  expect(r1.container.querySelectorAll(".pi-kpis .pi-kpi").length).toBe(3);
  expect(screen.getByText(/Summit Components/)).toBeTruthy();
  expect(screen.getByRole("table", { name: "Receipt lines" }).closest(".pi-card")).toBeNull();
  cleanup();

  // AdjustmentDetail
  const r2 = mount(
    <Routes>
      <Route path="/adjustments/:number" element={<AdjustmentDetail />} />
    </Routes>,
    ["/adjustments/ADJ-00003"],
  );
  await waitFor(() => expect(screen.getByRole("heading", { name: "ADJ-00003" })).toBeTruthy());
  expect(r2.container.querySelectorAll(".pi-kpis .pi-kpi").length).toBe(3);
  expect(screen.getByRole("table", { name: "Adjustment lines" }).closest(".pi-card")).toBeNull();
  cleanup();

  // TransferDocument
  const r3 = mount(
    <Routes>
      <Route path="/transfers/:id" element={<TransferDocument />} />
    </Routes>,
    ["/transfers/9"],
  );
  await waitFor(() => expect(screen.getByRole("heading", { name: "TR-00009" })).toBeTruthy());
  expect(r3.container.querySelectorAll(".pi-kpis .pi-kpi").length).toBe(3);
  expect(screen.getByRole("button", { name: "Receive" })).toBeTruthy();
  expect(screen.getByRole("table", { name: "Transfer lines" }).closest(".pi-card")).toBeNull();
});

test("Reports use CSS breakpoint containers on first paint and drop Filters cards", async () => {
  stubMedia(true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/reports/trial-balance") {
        return Response.json({
          rows: [{ id: 1, code: "1200", name: "Inventory", isHeader: false, parentId: null, debitCents: 10000, creditCents: 0 }],
          totalDebitCents: 10000,
          totalCreditCents: 10000,
        });
      }
      if (url === "/api/reports/valuation") {
        return Response.json({
          rows: [{ itemId: 1, sku: "W-1", name: "Widget", brand: "Acme", category: "Widgets", onHand: 5, held: 0, valueCents: 5000, averageCents: 1000, glCents: 5000, varianceCents: 0 }],
          totalValueCents: 5000,
          totalGlCents: 5000,
        });
      }
      if (url === "/api/books/check") {
        return Response.json({
          sound: true,
          problems: [],
          figures: { debitsCents: 100, creditsCents: 100, onHandGlCents: 100, onHandPoolCents: 100, inboundGlCents: 0, inboundOpenCents: 0, payableGlCents: 0, payableOpenCents: 0 },
        });
      }
      return Response.json([]);
    }),
  );

  // Even on phone media, both .report-wide and .report-narrow are rendered immediately for CSS first-paint switching
  const { container } = mount(<Reports />, ["/reports?tab=tb"]);
  await waitFor(() => expect(container.querySelector(".report-narrow")).toBeTruthy());
  expect(container.querySelector(".report-wide")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Filters" })).toBeNull();

  // On a phone the long pill row is a native select named after the row.
  fireEvent.change(screen.getByRole("combobox", { name: "Reports" }), { target: { value: "books" } });
  await waitFor(() => expect(screen.getByText("4 of 4")).toBeTruthy());
  expect(container.querySelectorAll(".pi-card-icon[data-tone='ok']").length).toBe(4);
});

test("ReceiveWizard offers billed purchase orders only and keeps >= 48px targets", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/warehouses") return Response.json([{ id: 1, code: "MAIN", name: "Main Warehouse" }]);
      if (url.startsWith("/api/receiving/expected")) {
        return Response.json([
          { id: 21, number: "PO-00021", warehouseId: 1, billingStatus: "NOT_BILLED", vendor: { id: 5, name: "Summit Components" }, lines: [{ id: 100, itemId: 10, item: { id: 10, name: "Hidden Widget" }, outstanding: 4 }] },
          { id: 22, number: "PO-00022", warehouseId: 1, billingStatus: "BILLED", vendor: { id: 6, name: "Billed Vendor" }, lines: [{ id: 101, itemId: 11, item: { id: 11, name: "Billed Widget" }, outstanding: 2 }] },
        ]);
      }
      if (url === "/api/ai/status") return Response.json({ available: false });
      return Response.json([]);
    }),
  );

  mount(<ReceiveWizard />);
  const receiptType = await screen.findByRole("radiogroup", { name: "Receipt type" });
  expect(receiptType.style.minHeight).toBe("48px");
  expect(screen.getByRole("radio", { name: "Purchase Order Receipt" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Customer Return Receipt" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Not sure" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Start scanning" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Or pick the supplier" })).toBeNull();

  const order = await screen.findByRole("button", { name: /Billed Vendor/ });
  expect(order.style.minHeight).toBe("64px");
  expect(screen.getByText("PO-00022 · 2 × Billed Widget")).toBeTruthy();
  expect(screen.queryByText("PO-00021")).toBeNull();
  expect(screen.queryByText("Hidden Widget")).toBeNull();

  fireEvent.click(screen.getByRole("radio", { name: "Customer Return Receipt" }));
  expect(await screen.findByRole("region", { name: "Customer Return Receipt" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Customer returns waiting" })).toBeNull();
});
