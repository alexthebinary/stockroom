// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AgingList, AgingSummary, type AgingGroup } from "../src/components/AgingList";
import { InvoiceDetail, NewSalesOrder, SalesOrderDetail, SalesOrders } from "../src/features/sales/Sales";
import { NewSalesReturn, SalesReturnDetail } from "../src/features/sales/Returns";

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

const openGroup: AgingGroup = {
  party: { id: 4, name: "Bayside Outfitters" },
  totalCents: 5000,
  entries: [{ id: 9, number: "INV-00009", dueDate: "2026-10-01T00:00:00Z", openCents: 5000, bucket: "31-60" }],
};

test("invoice aging summary uses KPI cards", () => {
  render(<AgingSummary kind="invoice" groups={[openGroup]} />);
  expect(screen.getByText("Net receivables")).toBeTruthy();
  expect(screen.getByText("Past due").closest(".pi-kpi")?.querySelector(".pi-kpi-value")?.getAttribute("data-tone")).toBe("warn");
  expect(screen.queryByText("Customers")).toBeNull();
  expect(screen.queryByText("Vendors")).toBeNull();
});

test("aging list keeps party groups and phone actions for bills", () => {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: String(query).includes("max-width"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
  mount("/", "/", <AgingList kind="bill" groups={[openGroup]} phoneActions={() => <button type="button">Pay</button>} status={() => "OPEN"} />);
  expect(screen.getByRole("heading", { name: "Bayside Outfitters" })).toBeTruthy();
  expect(screen.getByText("Open")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show actions for INV-00009" }));
  expect(screen.getByRole("button", { name: "Pay" })).toBeTruthy();
});

test("sales orders list puts filters and the table in cards with status pills", () => {
  mount("/sales/orders", "/sales/orders", <SalesOrders />, (client) => {
    client.setQueryData(["sales-orders", "ALL"], [{
      id: 1, number: "SO-00001", customerId: 4, customer: { id: 4, name: "Bayside Outfitters", termsDays: 7 },
      warehouseId: 1, lifecycle: "OPEN", invoicingStatus: "NOT_INVOICED", paymentStatus: "UNPAID", shippingStatus: "PARTIAL",
      notes: null, version: 1, createdAt: "2026-11-01T00:00:00Z", createdBy: "Ada", lines: [],
      subtotalCents: 1000, shippingCents: 0, taxRatePct: 0, taxCents: 0, totalCents: 1000,
    }]);
  });
  expect(screen.getByRole("heading", { name: "Find orders" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1, name: "Sales" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 2, name: "Sales orders" })).toBeTruthy();
  expect(screen.getByRole("status", { name: "1 of 1 order" }).textContent).toBe("1 of 1");
  const pills = Array.from(document.querySelectorAll(".pi-status")).map((node) => node.textContent);
  expect(pills).toEqual(expect.arrayContaining(["Not invoiced", "Unpaid", "Part shipped"]));
});

test("new sales order groups the form into cards", () => {
  mount("/sales/orders/new", "/sales/orders/new", <NewSalesOrder />, (client) => {
    client.setQueryData(["customers"], []);
    client.setQueryData(["warehouses"], [{ id: 1, name: "Main" }]);
    client.setQueryData(["items"], []);
  });
  for (const name of ["Customer and shipping", "Line items", "Shipping and notes", "Order total"]) {
    expect(screen.getByRole("heading", { name })).toBeTruthy();
  }
  expect(screen.getByRole("button", { name: "Create order" })).toBeTruthy();
});

test("sales order detail keeps hold-to-confirm on invoice and shipment cards", () => {
  mount("/sales/orders/1", "/sales/orders/:id", <SalesOrderDetail />, (client) => {
    client.setQueryData(["sales-order", "1"], {
      id: 1, number: "SO-00001", customerId: 4, customer: { id: 4, name: "Bayside Outfitters", termsDays: 7 },
      warehouseId: 1, warehouse: { id: 1, name: "Main" }, lifecycle: "OPEN", invoicingStatus: "NOT_INVOICED",
      paymentStatus: "UNPAID", shippingStatus: "NOT_SHIPPED", billAndHold: true, notes: "Hold for pickup", version: 0,
      createdAt: "2026-11-01T00:00:00Z", createdBy: "Ada",
      lines: [{ id: 3, itemId: 8, qtyOrdered: 2, unitPriceCents: 1000, qtyShipped: 0, qtyInvoiced: 0, qtyAvailableCosted: 2, item: { sku: "W", name: "Widget" } }],
      subtotalCents: 2000, shippingCents: 1500, taxRatePct: 8.25, taxCents: 289, totalCents: 3789, invoices: [],
    });
    client.setQueryData(["items"], []);
  });
  expect(screen.getByRole("heading", { name: "Lines" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Invoices" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Shipment" })).toBeTruthy();
  const invoice = screen.getByRole("button", { name: "Hold to create invoice" });
  expect(invoice.hasAttribute("aria-disabled")).toBe(false);
  expect(screen.getByRole("button", { name: "Hold to ship remaining" })).toBeTruthy();
  expect(screen.getByText("Sales tax (8.25%)")).toBeTruthy();
});

test("a short bill-and-hold order disables invoicing and names the shortage", () => {
  const order = {
    customerId: 4, customer: { id: 4, name: "Bayside Outfitters", termsDays: 7 },
    warehouseId: 1, warehouse: { id: 1, name: "Main" }, lifecycle: "OPEN", invoicingStatus: "NOT_INVOICED",
    paymentStatus: "UNPAID", shippingStatus: "NOT_SHIPPED", notes: null, version: 0,
    createdAt: "2026-11-01T00:00:00Z", createdBy: "Ada",
    lines: [{ id: 3, itemId: 8, qtyOrdered: 1, unitPriceCents: 1000, qtyShipped: 0, qtyInvoiced: 0, qtyAvailableCosted: 0, item: { sku: "G1-edu-U2", name: "Unit 2" } }],
    subtotalCents: 1000, shippingCents: 0, taxRatePct: 0, taxCents: 0, totalCents: 1000, invoices: [],
  };
  mount("/sales/orders/1", "/sales/orders/:id", <SalesOrderDetail />, (client) => {
    client.setQueryData(["sales-order", "1"], { ...order, id: 1, number: "SO-00001", billAndHold: true });
    client.setQueryData(["items"], []);
  });
  expect(screen.getByRole("button", { name: "Hold to create invoice" }).getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByText("G1-edu-U2: 0 on hand and costed, 1 needed. Receive stock before invoicing.")).toBeTruthy();

  cleanup();
  mount("/sales/orders/2", "/sales/orders/:id", <SalesOrderDetail />, (client) => {
    client.setQueryData(["sales-order", "2"], { ...order, id: 2, number: "SO-00002", billAndHold: false });
    client.setQueryData(["items"], []);
  });
  expect(screen.getByRole("button", { name: "Hold to create invoice" }).hasAttribute("aria-disabled")).toBe(false);
  expect(screen.queryByText(/Receive stock before invoicing/)).toBeNull();
});

test("invoice detail uses KPI cards and keeps payment and void holds", () => {
  mount("/sales/invoices/2", "/sales/invoices/:id", <InvoiceDetail />, (client) => {
    client.setQueryData(["customer-invoice", "2"], {
      id: 2, number: "INV-00002", status: "POSTED", totalCents: 4871, paidCents: 0, openCents: 4871,
      dueDate: "2026-12-01T00:00:00Z", invoiceDate: "2026-11-01T00:00:00Z", termsDays: 30,
      subtotalCents: 3000, shippingCents: 1500, taxRatePct: 8.25, taxCents: 371,
      lines: [], payments: [], customer: { id: 4, name: "Bayside Outfitters", termsDays: 30 }, salesOrder: null,
    });
    client.setQueryData(["returnable", "2"], { id: 2, lines: [] });
  });
  expect(screen.getAllByText("Total")[0]?.closest(".pi-kpi")).toBeTruthy();
  expect(screen.getByText("Open").closest(".pi-kpi")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Lines" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Record payment" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Void invoice" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hold to record payment" })).toBeTruthy();
  expect(document.getElementById("record-payment")).toBeTruthy();
  expect(screen.getByText("Sales tax (8.25%)")).toBeTruthy();
  expect(screen.getAllByText("$48.71").length).toBeGreaterThan(0);
});

test("new return asks for a quantity with an alert banner", () => {
  mount("/sales/invoices/9/return", "/sales/invoices/:id/return", <NewSalesReturn />, (client) => {
    client.setQueryData(["returnable", "9"], {
      id: 9, number: "INV-00009", invoiceDate: "2026-11-01", today: "2026-11-29", warehouseId: 1,
      shippingCents: 200, taxCents: 120,
      lines: [{ id: 3, item: { sku: "W", name: "Widget", trackingMode: "NONE" }, reason: null, shippedQty: 0, custodyQty: 2 }],
    });
    client.setQueryData(["warehouses"], [{ id: 1, name: "Main" }]);
  });
  expect(screen.getByRole("heading", { name: "W · Widget" })).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(screen.getByRole("alert").textContent).toMatch(/Enter a quantity for at least one item/);
});

test("return detail shows the credit KPI and post hold", () => {
  mount("/sales/returns/4", "/sales/returns/:id", <SalesReturnDetail />, (client) => {
    client.setQueryData(["sales-return", "4"], {
      id: 4, number: "SR-00004", status: "DRAFT", returnDate: "2026-11-20T00:00:00Z", totalCents: 1250,
      subtotalCents: 1250, shippingCents: 0, taxCents: 0, reason: "Wrong size delivered",
      invoice: { id: 9, number: "INV-00009", customer: { id: 4, name: "Bayside Outfitters" } },
      warehouse: { name: "Main" },
      lines: [{ id: 1, item: { sku: "W", name: "Widget", trackingMode: "NONE" }, qty: 1, qtyFromCustody: 1, serials: [], amountCents: 1250, costCents: 400 }],
    });
  });
  expect(screen.getByText("Total credit").closest(".pi-kpi")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Source invoice INV-00009" }).getAttribute("href")).toBe("/sales/invoices/9");
  expect(screen.getByRole("heading", { name: "Returned items" })).toBeTruthy();
  expect(screen.getByText("Wrong size delivered")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hold to post return" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hold to void draft" })).toBeTruthy();
  expect(screen.getByText("Draft")).toBeTruthy();
});
