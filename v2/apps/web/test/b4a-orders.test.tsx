// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SavedViews } from "../src/components/SavedViews";
import { NewOrder, OrderDetail, Orders } from "../src/features/orders/Orders";

function stubMedia(matches = false) {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
}

beforeEach(() => {
  stubMedia(false);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "fonts");
  localStorage.clear();
  vi.unstubAllGlobals();
});

function mount(children: ReactNode, initialEntries: string[] = ["/"]) {
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

test("SavedViews saves, activates, and deletes filter presets", async () => {
  const apply = vi.fn();
  const { rerender } = mount(<SavedViews storageKey="test-orders" current={{}} apply={apply} />);
  expect((screen.getByRole("button", { name: "Save view" }) as HTMLButtonElement).disabled).toBe(true);

  rerender(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <SavedViews storageKey="test-orders" current={{ search: "Summit", billingStatus: "NOT_BILLED" }} apply={apply} />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );

  const saveViewBtn = screen.getByRole("button", { name: "Save view" }) as HTMLButtonElement;
  expect(saveViewBtn.disabled).toBe(false);
  fireEvent.click(saveViewBtn);
  const input = await screen.findByRole("textbox", { name: "View name" });
  fireEvent.change(input, { target: { value: "Summit unbilled" } });
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));

  const chip = await screen.findByRole("button", { name: "Summit unbilled" });
  expect(chip.getAttribute("aria-pressed")).toBe("true");
  expect(chip.closest(".view-chip")?.getAttribute("data-active")).toBe("true");

  fireEvent.click(chip);
  expect(apply).toHaveBeenCalledWith({ search: "Summit", billingStatus: "NOT_BILLED" });

  fireEvent.click(screen.getByRole("button", { name: "Delete view Summit unbilled" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Summit unbilled" })).toBeNull());
});

test("Orders list renders card filter bar, card DataTable, and StatusPills on desktop and grouped phone rows on mobile", async () => {
  const ordersPayload = [
    {
      id: 1,
      number: "PO-00001",
      vendorId: 10,
      vendor: { id: 10, name: "Summit Components", kind: "SUPPLIER", email: null, phone: null, paymentTermsDays: 30, isSample: false },
      warehouseId: 1,
      source: "MANUAL",
      lifecycle: "OPEN",
      billingStatus: "NOT_BILLED",
      paymentStatus: "UNPAID",
      receivingStatus: "PARTIAL",
      notes: null,
      version: 1,
      createdAt: "2026-11-20T12:00:00Z",
      createdBy: "Ada",
      lines: [{ id: 1, itemId: 1, qtyOrdered: 10, unitCostCents: 2500, qtyReceived: 4, qtyHeld: 4, qtyLanded: 0, qtyBilled: 0, qtyReturned: 0, inboundCents: 0, addedAtDock: false, item: { id: 1, sku: "SKU-1", name: "Widget" } }],
      heldUnits: 4,
      totalEstimateCents: 25000,
    },
    {
      id: 2,
      number: "PO-00002",
      vendorId: 11,
      vendor: { id: 11, name: "Harbor Industrial", kind: "SUPPLIER", email: null, phone: null, paymentTermsDays: 30, isSample: false },
      warehouseId: 1,
      source: "SCAN",
      lifecycle: "OPEN",
      billingStatus: "BILLED",
      paymentStatus: "PAID",
      receivingStatus: "RECEIVED",
      notes: null,
      version: 1,
      createdAt: "2026-11-21T12:00:00Z",
      createdBy: "Cal",
      lines: [{ id: 2, itemId: 2, qtyOrdered: 5, unitCostCents: 1000, qtyReceived: 5, qtyHeld: 0, qtyLanded: 5, qtyBilled: 5, qtyReturned: 0, inboundCents: 0, addedAtDock: true, item: { id: 2, sku: "SKU-2", name: "Bolt" } }],
      heldUnits: 0,
      totalEstimateCents: 5000,
    },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/purchase-orders")) return Response.json(ordersPayload);
    return Response.json([]);
  }));

  // Desktop: useMediaQuery returns true for min-width: 900px, false for max-width: 640px
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query.includes("min-width: 900px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));

  const { unmount } = mount(<Orders />, ["/orders"]);
  await screen.findByText("PO-00001");
  expect(screen.getByRole("heading", { name: "Purchase orders" })).toBeTruthy();
  expect(screen.getByText("Part received · awaiting bill").className).toContain("pi-status");
  expect(document.querySelector(".data-table-scroll")?.getAttribute("data-variant")).toBe("card");

  fireEvent.change(screen.getByRole("textbox", { name: "Search orders" }), { target: { value: "Harbor" } });
  expect(screen.queryByText("PO-00001")).toBeNull();
  expect(screen.getByText("PO-00002")).toBeTruthy();
  expect(screen.getByRole("status", { name: "1 of 2 orders" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByText("PO-00001")).toBeTruthy();
  unmount();

  // Phone: max-width: 640px matches
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query.includes("max-width: 640px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  mount(<Orders />, ["/orders"]);
  await screen.findByText("PO-00001");
  expect(document.querySelectorAll(".phone-inset").length).toBe(2);
  expect(screen.getByRole("heading", { name: "Summit Components" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Harbor Industrial" })).toBeTruthy();
});

test("NewOrder validates on submit without disabling button and shows AlertBanner on API failure", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/vendors")) return Response.json([{ id: 10, name: "Summit Components", kind: "SUPPLIER", email: null, phone: null, paymentTermsDays: 30, isSample: false }]);
    if (url.includes("/warehouses")) return Response.json([{ id: 1, code: "MAIN", name: "Main Warehouse", isSample: false }]);
    if (url.includes("/items")) return Response.json([{ id: 5, sku: "WDG-1", name: "Sample Widget", trackingMode: "NONE", condition: "NEW", conditionOfId: null, defaultVendorId: null, lastCostCents: 1200, isBundle: false }]);
    if (url.includes("/purchase-orders") && init?.method === "POST") {
      return new Response(JSON.stringify({ error: "Vendor is inactive" }), { status: 400, headers: { "content-type": "application/json" } });
    }
    return Response.json([]);
  }));

  mount(
    <Routes>
      <Route path="/orders/new" element={<NewOrder />} />
    </Routes>,
    ["/orders/new"],
  );

  await screen.findByRole("heading", { name: "New purchase order" });
  const submit = screen.getByRole("button", { name: "Create order" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(false);

  // Submitting empty form shows blur validation messages
  fireEvent.click(submit);
  expect(await screen.findByText("Choose the vendor this order goes to.")).toBeTruthy();
  expect(screen.getByText("Choose the item to order.")).toBeTruthy();

  // Select vendor & item, then submit to trigger API failure AlertBanner
  fireEvent.click(screen.getByRole("combobox", { name: "Vendor" }));
  fireEvent.click(await screen.findByRole("option", { name: "Summit Components" }));
  fireEvent.click(screen.getByRole("combobox", { name: "Item" }));
  fireEvent.click(await screen.findByRole("option", { name: "WDG-1 · Sample Widget" }));

  expect(screen.getByText("Estimated $12.00")).toBeTruthy();
  fireEvent.click(submit);

  const alert = await screen.findByRole("alert");
  expect(alert.className).toContain("pi-banner");
  expect(alert.textContent).toContain("Vendor is inactive");
});

test("OrderDetail renders KPI strip, awaiting-bill AlertBanner, card DataTable lines, and related document cards", async () => {
  const poDetail = {
    id: 42,
    number: "PO-00042",
    vendorId: 10,
    vendor: { id: 10, name: "Summit Components", kind: "SUPPLIER", email: null, phone: null, paymentTermsDays: 30, isSample: false },
    warehouseId: 1,
    warehouse: { id: 1, code: "MAIN", name: "Main Warehouse", isSample: false },
    source: "MANUAL",
    lifecycle: "OPEN",
    billingStatus: "NOT_BILLED",
    paymentStatus: "UNPAID",
    receivingStatus: "PARTIAL",
    notes: "Call dock before 4pm",
    version: 1,
    createdAt: "2026-11-20T12:00:00Z",
    createdBy: "Ada",
    heldUnits: 3,
    totalEstimateCents: 30000,
    lines: [
      { id: 100, itemId: 5, qtyOrdered: 6, unitCostCents: 5000, qtyReceived: 3, qtyHeld: 3, qtyLanded: 0, qtyBilled: 0, qtyReturned: 0, inboundCents: 0, addedAtDock: false, item: { id: 5, sku: "WDG-1", name: "Sample Widget" } },
    ],
    bills: [],
    receipts: [{ id: 7, number: "WH-IN-00007", state: "PARTIAL", receivedAt: "2026-11-22T14:00:00Z", receivedBy: "Cal" }],
    freightBills: [{ id: 9, number: "FRT-00009", status: "POSTED", totalCents: 4500, vendorName: "Midway Freight", shareCents: 2000 }],
  };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/purchase-orders/42")) return Response.json(poDetail);
    if (url.endsWith("/bills") && init?.method === "POST") return Response.json({ id: 88 });
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query.includes("min-width: 900px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));

  mount(
    <Routes>
      <Route path="/orders/:id" element={<OrderDetail />} />
      <Route path="/bills/:id" element={<div>Bill Page</div>} />
    </Routes>,
    ["/orders/42"],
  );

  await screen.findByRole("heading", { name: "PO-00042" });
  expect(screen.getByText("$300.00")).toBeTruthy();
  expect(screen.getByText("3 of 6")).toBeTruthy();
  expect(screen.getByText("3 units")).toBeTruthy();
  expect(screen.getByText("Call dock before 4pm")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("3 units received at the dock and awaiting a vendor bill");
  expect(within(screen.getByRole("region", { name: "Warehouse receipts" })).getByText("Part billed")).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Freight-in bills" })).getByText(/\$20\.00 to this order/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Enter the vendor's bill" }));
  await screen.findByText("Bill Page");
  expect(fetchMock).toHaveBeenCalledWith("/api/bills", expect.objectContaining({ method: "POST" }));
});
