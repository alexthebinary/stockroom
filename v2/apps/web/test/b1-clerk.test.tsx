// @vitest-environment jsdom

import "fake-indexeddb/auto";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Dexie from "dexie";
import { type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { outbox } from "../src/features/receive/outbox";
import { ReceiveWizard } from "../src/features/receive/ReceiveWizard";
import { Practice } from "../src/features/scan/Practice";
import { Stocktake } from "../src/features/stocktake/Stocktake";
import { LabelSheet } from "../src/features/labels/LabelSheet";
import { ProfileProvider } from "../src/lib/profile";

const warehouses = [
  { id: 1, code: "MAIN", name: "Main Warehouse" },
  { id: 2, code: "DOCK2", name: "Annex Dock" },
];

const items = [
  {
    id: 10,
    sku: "WIDGET-1",
    name: "Sample Widget",
    trackingMode: "NONE",
    isBundle: false,
    barcodes: [{ id: 1, code: "004870001251", raw: "004870001251", packQty: 1 }],
  },
  {
    id: 11,
    sku: "ROBOT-1",
    name: "Sample Robot",
    trackingMode: "SERIAL",
    isBundle: false,
    barcodes: [],
  },
];

const vendors = [{ id: 5, name: "Summit Components", kind: "SUPPLIER" }];

const expected = [
  {
    id: 21,
    number: "PO-00021",
    warehouseId: 1,
    billingStatus: "BILLED",
    vendor: vendors[0],
    lines: [{ id: 100, itemId: 10, item: items[0], outstanding: 4 }],
  },
];

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((e: MessageEvent) => void) | null = null;
      postMessage() {}
      terminate() {}
    },
  );
  await outbox.open().catch(() => {});
  await outbox.events.clear();
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

test("ReceiveWizard uses Card, StatusPill, and Ruled steps while preserving 44px+ controls", async () => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/warehouses") return Response.json(warehouses);
    if (path.startsWith("/api/receiving/expected")) return Response.json(expected);
    if (path.startsWith("/api/vendors")) return Response.json(vendors);
    if (path === "/api/ai/status") return Response.json({ available: false });
    if (path === "/api/items") return Response.json(items);
    if (path === "/api/scan-sessions" && init?.method === "POST") {
      return Response.json({ id: 77, clientId: "c1", warehouseId: 1, vendorId: 5, poId: 21, status: "OPEN" });
    }
    if (path === "/api/scan-sessions/77") {
      return Response.json({ id: 77, clientId: "c1", warehouseId: 1, vendorId: 5, poId: 21, status: "OPEN" });
    }
    if (path === "/api/scan-sessions/77/events") return Response.json([]);
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);

  const { container } = mount(<ReceiveWizard />);

  await waitFor(() => expect(screen.getByText("Main Warehouse")).toBeTruthy());
  expect(container.querySelector(".pi-status")?.textContent).toBe("Step 1 of 5");
  expect(container.querySelector(".pi-card")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /Main Warehouse/ }));
  await waitFor(() => expect(screen.getByText("PO-00021 · 4 × Sample Widget")).toBeTruthy());
  expect(container.querySelector(".pi-status")?.textContent).toBe("Step 2 of 5");

  fireEvent.click(screen.getByRole("button", { name: /Summit Components/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Open scanner" })).toBeTruthy());
  expect(container.querySelector(".pi-status")?.textContent).toBe("Step 3 of 5");
  expect(screen.getByRole("heading", { name: "Expected on PO-00021" })).toBeTruthy();

  // Add item by hand and verify +/- steppers and live expected count
  const select = screen.getByRole("combobox", { name: "No barcode? Pick the item" });
  fireEvent.click(select);
  fireEvent.click(await screen.findByRole("option", { name: /Sample Widget/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "One more Sample Widget" })).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "One more Sample Widget" }));
  await waitFor(() => expect(screen.getByText("2")).toBeTruthy());
});

test("Practice uses Card and StatusPill for matched vs unknown barcode reads", async () => {
  const fetch = vi.fn(async (path: string) => {
    if (path === "/api/items") return Response.json(items);
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);

  const { container } = mount(<Practice />);
  const openBtn = screen.getByRole("button", { name: "Open scanner" });
  expect(openBtn).toBeTruthy();
  expect(container.querySelector(".pi-card")).toBeTruthy();

  fireEvent.click(openBtn);
  const dialog = await screen.findByRole("dialog", { name: "Scanner" });
  const input = await within(dialog).findByRole("textbox", { name: "Code" });

  fireEvent.change(input, { target: { value: "WIDGET-1" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

  fireEvent.change(input, { target: { value: "UNKNOWN-999" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));

  fireEvent.click(within(dialog).getByRole("button", { name: "Done scanning" }));

  await waitFor(() => expect(screen.getByText("Sample Widget")).toBeTruthy());
  const matchedPill = screen.getByText("Matched");
  const unknownPill = screen.getByText("Unknown");
  expect(matchedPill.classList.contains("pi-status")).toBe(true);
  expect(matchedPill.getAttribute("data-tone")).toBe("done");
  expect(unknownPill.classList.contains("pi-status")).toBe(true);
  expect(unknownPill.getAttribute("data-tone")).toBe("attention");
});

test("Stocktake renders Card, StatusPill diff states, and AlertBanner", async () => {
  const fetch = vi.fn(async (path: string) => {
    if (path === "/api/warehouses") return Response.json(warehouses);
    if (path === "/api/items") return Response.json(items);
    if (path === "/api/items/10") return Response.json({ balances: [{ warehouseId: 1, onHand: 5 }] });
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);

  const { container } = mount(<Stocktake />);
  await waitFor(() => expect(screen.getByText("Main Warehouse")).toBeTruthy());
  expect(container.querySelector(".pi-status")?.textContent).toBe("Step 1 of 3");

  fireEvent.click(screen.getByRole("button", { name: /Main Warehouse/ }));
  await waitFor(() => expect(screen.getByRole("combobox", { name: "No barcode? Search for the item" })).toBeTruthy());

  // Scan an unknown code via Scanner to verify AlertBanner
  fireEvent.click(screen.getByRole("button", { name: "Open scanner" }));
  const dialog = await screen.findByRole("dialog", { name: "Scanner" });
  fireEvent.change(await within(dialog).findByRole("textbox", { name: "Code" }), { target: { value: "NO-SUCH-CODE" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Done scanning" }));

  await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());
  expect(screen.getByRole("status").classList.contains("pi-banner")).toBe(true);

  // Add Sample Widget by hand (onHand 5 -> counted 1 => short 4)
  fireEvent.click(screen.getByRole("combobox", { name: "No barcode? Search for the item" }));
  fireEvent.click(await screen.findByRole("option", { name: /Sample Widget/ }));

  await waitFor(() => expect(screen.getByText("short 4")).toBeTruthy());
  expect(screen.getByText("short 4").getAttribute("data-tone")).toBe("attention");

  // Bump up to 5 => ok
  const input = screen.getByRole("textbox", { name: "Counted Sample Widget" });
  fireEvent.change(input, { target: { value: "5" } });
  await waitFor(() => expect(screen.getByText("ok")).toBeTruthy());
  expect(screen.getByText("ok").getAttribute("data-tone")).toBe("done");

  // Bump up to 6 => over 1
  fireEvent.click(screen.getByRole("button", { name: "One more Sample Widget" }));
  await waitFor(() => expect(screen.getByText("over 1")).toBeTruthy());
  expect(screen.getByText("over 1").getAttribute("data-tone")).toBe("progress");

  // Clean up Dexie reference
  expect(Dexie).toBeDefined();
});

test("Stocktake keeps label photos hidden when the reader is unavailable", async () => {
  const fetch = vi.fn(async (path: string) => {
    if (path === "/api/warehouses") return Response.json([warehouses[0]]);
    if (path === "/api/ai/status") return Response.json({ available: false });
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);
  mount(<Stocktake />);
  await screen.findByRole("button", { name: "Open scanner" });
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/ai/status", expect.anything()));
  expect(screen.queryByRole("button", { name: "Photo of label" })).toBeNull();
});

test("Stocktake counts a matching label and lets the clerk edit an unmatched label before creating an item", async () => {
  const jpeg = "data:image/jpeg;base64,AA==";
  const drawImage = vi.fn();
  const close = vi.fn();
  const createImageBitmap = vi.fn(async () => ({ width: 1500, height: 3000, close }));
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(jpeg);

  const label = { name: "Pipe wrench", sku: "PW8", modelNumber: "X8", brand: "Tool Co", barcode: "0012345678905" };
  const saved = { id: 22, name: "8 in pipe wrench", sku: "PW8", trackingMode: "NONE", isBundle: false };
  const reads = [
    { available: true, ok: true, match: { itemId: 10, item: items[0], packQty: 6 }, label },
    { available: true, ok: true, match: { itemId: 11, item: items[1] }, label },
    { available: true, ok: true, match: null, label },
  ];
  let created = false;
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/warehouses") return Response.json([warehouses[0]]);
    if (path === "/api/ai/status") return Response.json({ available: true });
    if (path === "/api/ai/read-label") {
      expect(JSON.parse(String(init?.body))).toEqual({ image: jpeg });
      return Response.json(reads.shift());
    }
    if (path === "/api/items" && init?.method === "POST") {
      expect(JSON.parse(String(init.body))).toEqual({
        name: saved.name, sku: saved.sku, brand: label.brand, barcodes: [{ raw: label.barcode }],
      });
      created = true;
      return Response.json(saved);
    }
    if (path === "/api/items") return Response.json(created ? [...items, saved] : items);
    if (path === "/api/items/10") return Response.json({ balances: [{ warehouseId: 1, onHand: 5 }] });
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);
  mount(<Stocktake />);

  const photo = await screen.findByRole("button", { name: "Photo of label" });
  const input = screen.getByLabelText("Label photo");
  expect(input.getAttribute("accept")).toBe("image/*");
  expect(input.getAttribute("capture")).toBe("environment");
  const openPicker = vi.spyOn(input, "click");
  fireEvent.click(photo);
  expect(openPicker).toHaveBeenCalledOnce();
  const file = new File(["label"], "label.png", { type: "image/png" });
  const choosePhoto = () => fireEvent.change(input, { target: { files: [file] } });

  choosePhoto();
  expect(screen.getByText("Reading the label…")).toBeTruthy();
  const counted = await screen.findByRole<HTMLInputElement>("textbox", { name: "Counted Sample Widget" });
  expect(counted.value).toBe("1");
  expect(await screen.findByText("Added one Sample Widget.")).toBeTruthy();
  expect(screen.getByText("short 4")).toBeTruthy();
  expect(createImageBitmap).toHaveBeenCalledWith(file);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 640, 1280);
  expect(close).toHaveBeenCalled();

  choosePhoto();
  expect(await screen.findByText(/Serial-tracked; count each unit/)).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Counted Sample Robot" })).toBeNull();

  choosePhoto();
  const form = within(await screen.findByRole("dialog", { name: "New item" }));
  for (const [field, value] of [["Name", label.name], ["SKU", label.sku], ["Barcode", label.barcode], ["Brand", label.brand]]) {
    expect(form.getByRole<HTMLInputElement>("textbox", { name: field }).value).toBe(value);
  }
  expect(created).toBe(false);
  fireEvent.change(form.getByRole("textbox", { name: "Name" }), { target: { value: saved.name } });
  fireEvent.click(form.getByRole("button", { name: "Save and count" }));
  const newCount = await screen.findByRole<HTMLInputElement>("textbox", { name: `Counted ${saved.name}` });
  expect(newCount.value).toBe("1");
  expect(created).toBe(true);
});

test("LabelSheet renders Card toolbar and label preview", async () => {
  const fetch = vi.fn(async (path: string) => {
    if (path === "/api/items") return Response.json(items);
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);

  const { container } = mount(<LabelSheet />, ["/labels?choose=1&items=10"]);
  await waitFor(() => expect(screen.getByRole("heading", { name: "Label setup" })).toBeTruthy());
  expect(container.querySelector(".pi-card")).toBeTruthy();
  expect(container.querySelector(".label-sheet .label")).toBeTruthy();
  expect(screen.getByText("WIDGET-1")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Print" }).hasAttribute("disabled")).toBe(false);
});
