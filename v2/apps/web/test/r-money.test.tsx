// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BillDesk } from "../src/features/bills/BillDesk";
import { BillPage } from "../src/features/bills/BillPage";
import { Orders } from "../src/features/orders/Orders";
import { InvoiceDetail, SalesOrders } from "../src/features/sales/Sales";

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: String(query).includes("min-width"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { addEventListener: vi.fn(), removeEventListener: vi.fn(), ready: Promise.resolve() },
  });
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  Reflect.deleteProperty(document, "fonts");
  vi.unstubAllGlobals();
});

function mount(path: string, route: string, element: ReactNode, seed?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  seed?.(client);
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={route} element={element} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

const salesOrder = {
  id: 1, number: "SO-00001", customerId: 4, customer: { id: 4, name: "Bayside Outfitters", termsDays: 7 },
  warehouseId: 1, lifecycle: "OPEN", invoicingStatus: "NOT_INVOICED", paymentStatus: "UNPAID", shippingStatus: "PARTIAL",
  notes: null, version: 1, createdAt: "2026-11-01T00:00:00Z", createdBy: "Ada", lines: [],
  subtotalCents: 1000, shippingCents: 0, taxRatePct: 0, taxCents: 0, totalCents: 1000,
};

test("bills desk drops the vendor count and keeps the view switch in the sheet", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/reports/ap-aging")) {
      return Response.json({ vendors: [{ vendor: { id: 1, name: "Summit" }, totalCents: 5000, bills: [{ id: 3, number: "BILL-00003", dueDate: "2026-10-01T00:00:00Z", openCents: 5000, bucket: "31-60" }] }] });
    }
    if (String(url).includes("/bills")) return Response.json([{ id: 3, number: "BILL-00003", status: "POSTED", kind: "INVENTORY", createdAt: "2026-11-01T00:00:00Z", billDate: "2026-11-01T00:00:00Z", dueDate: "2026-12-01T00:00:00Z", vendor: { id: 1, name: "Summit" }, lines: [], totalCents: 5000, openCents: 5000, paidCents: 0 }]);
    if (String(url).includes("/receiving/unknown")) return Response.json([]);
    if (String(url).includes("/items")) return Response.json([]);
    return Response.json([]);
  }));
  mount("/bills", "/bills", <BillDesk />);
  expect(await screen.findByText(/1 vendor · 1 bill/)).toBeTruthy();
  expect(screen.getByText("We owe")).toBeTruthy();
  expect(screen.getByText("Past due").closest(".pi-kpi")?.querySelector(".pi-kpi-value")?.getAttribute("data-tone")).toBe("warn");
  expect(screen.queryByText("Vendors")).toBeNull();
  expect(screen.getByText(/1 vendor · 1 bill/)).toBeTruthy();
  expect(screen.getByRole("tablist", { name: "Bill views" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Vendor bills" })).toBeNull();
});

test("sales orders keep search and filters on one row and saved views in a menu", async () => {
  mount("/sales/orders", "/sales/orders", <SalesOrders />, (client) => {
    client.setQueryData(["sales-orders", "ALL"], [salesOrder]);
  });
  const search = screen.getByRole("textbox", { name: "Search orders" });
  const filters = screen.getByRole("button", { name: "Filters" });
  const sheet = screen.getByRole("heading", { name: "Sales orders", level: 2 }).closest("section");
  expect(sheet?.contains(search)).toBe(true);
  expect(sheet?.contains(filters)).toBe(true);
  const toolbar = screen.getByRole("group", { name: "Filter sales orders" });
  expect(within(toolbar).getByRole("tablist", { name: "Order views" })).toBeTruthy();
  expect(within(toolbar).getByRole("button", { name: "Columns" })).toBeTruthy();
  expect(within(toolbar).getByRole("status").textContent).toBe("1 of 1");
  fireEvent.click(filters);
  expect(filters.getAttribute("aria-expanded")).toBe("true");
  expect(toolbar.contains(await screen.findByRole("combobox", { name: "Customer" }))).toBe(false);
  expect(screen.queryByRole("button", { name: "Save view" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Views" }));
  expect(screen.getByRole("button", { name: "Save view" })).toBeTruthy();
});

test("purchase orders use the same in-sheet toolbar without a filter card", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  mount("/orders", "/orders", <Orders />);
  const search = await screen.findByRole("textbox", { name: "Search orders" });
  const toolbar = search.closest(".pi-bills-list");
  expect(toolbar?.contains(screen.getByRole("tablist", { name: "Order views" }))).toBe(true);
  expect(toolbar?.querySelector(".pi-card")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save view" })).toBeNull();
});

test("invoice detail leads with the summary and lists related documents", () => {
  mount("/sales/invoices/2", "/sales/invoices/:id", <InvoiceDetail />, (client) => {
    client.setQueryData(["customer-invoice", "2"], {
      id: 2, number: "INV-00002", status: "POSTED", totalCents: 4871, paidCents: 0, openCents: 4871,
      dueDate: "2026-12-01T00:00:00Z", invoiceDate: "2026-11-01T00:00:00Z", termsDays: 30,
      subtotalCents: 3000, shippingCents: 1500, taxRatePct: 8.25, taxCents: 371,
      lines: [], payments: [], customer: { id: 4, name: "Bayside Outfitters", termsDays: 30 },
      salesOrder: { id: 1, number: "SO-00001" },
      salesReturns: [{ id: 4, number: "SR-00004", status: "DRAFT", totalCents: 100 }],
    });
    client.setQueryData(["returnable", "2"], { id: 2, lines: [] });
  });
  expect(screen.getAllByText("Total").some((node) => node.closest(".pi-kpi"))).toBe(true);
  expect(screen.getByRole("heading", { name: "Lines" })).toBeTruthy();
  const related = screen.getByRole("region", { name: "Related documents" });
  expect(related.textContent).toContain("SO-00001");
  expect(related.textContent).toContain("SR-00004");
});

test("a posted bill uses summary tiles, lines, and related documents in sentence case", async () => {
  const bill = {
    id: 9, number: "BILL-00009", kind: "INVENTORY", status: "POSTED", source: "MANUAL",
    vendorId: 1, vendor: { id: 1, name: "Summit Components", kind: "SUPPLIER", email: null, phone: null, paymentTermsDays: 30, isSample: false },
    poId: 4, po: { id: 4, number: "PO-00004" }, vendorInvoiceNumber: "V-19",
    billDate: "2026-11-01T00:00:00Z", termsDays: 30, dueDate: "2026-12-01T00:00:00Z",
    freightCents: 0, allocationBasis: "VALUE", subtotalCents: 2500, totalCents: 2500,
    paidCents: 0, creditedCents: 0, openCents: 2500, notes: null, attachment: null,
    targetPoIds: [], version: 1, createdAt: "2026-11-01T00:00:00Z", postedAt: "2026-11-01T00:00:00Z", postedBy: "Ada",
    lines: [{ id: 1, poLineId: null, itemId: 1, description: null, qty: 1, unitCostCents: 2500, discountCents: 0, amountCents: 2500, freightCents: 0, landedCents: 2500, item: { id: 1, sku: "W", name: "Widget" } }],
    payments: [], credits: [], allocations: [], match: null, allocatedTo: null,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/journal")) return Response.json([]);
    if (String(url).includes("/bills/9")) return Response.json(bill);
    return Response.json([]);
  }));
  mount("/bills/9", "/bills/:id", <BillPage />, (client) => {
    client.setQueryData(["bill", "9"], bill);
  });
  expect(await screen.findByRole("heading", { name: "BILL-00009" })).toBeTruthy();
  expect(screen.getByText("Total").closest(".pi-kpi")).toBeTruthy();
  expect(screen.getByText("Open").closest(".pi-kpi")).toBeTruthy();
  expect(screen.queryByText("Vendors")).toBeNull();
  expect(screen.getByRole("heading", { name: "Lines" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Related documents" }).textContent).toContain("PO-00004");
  expect(screen.getByRole("heading", { name: "In the ledger" })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/TOTAL/);
});
