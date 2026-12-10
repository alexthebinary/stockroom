// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { Settings } from "../src/features/settings/Settings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("connects Shopify, maps a warehouse and retries an event that needs review", async () => {
  const channel = { id: "shop-1", kind: "SHOPIFY", shopDomain: "demo.myshopify.com", clientId: "shop-app", enabled: true, defaultWarehouseId: null };
  const locationId = "gid://shopify/Location/7";
  const event = { id: "event-1", status: "PARKED", topic: "orders/paid", error: "Unknown SKU: WIDGET-7", createdAt: "2026-01-20T10:00:00Z", updatedAt: "2026-01-20T10:00:00Z" };
  const path = "/api/channels/shop-1";
  let retried = false;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method;
    if (url === "/api/transaction-map") return Response.json({ accounts: [], documents: [] });
    if (url === "/api/companies") return Response.json({ enabled: false, current: "main", companies: [] });
    if (url === "/api/setup") return Response.json({ company: { name: "Demo" }, sample: { loaded: false, canClear: false } });
    if (url === "/api/warehouses") return Response.json([{ id: 2, code: "MAIN", name: "Main warehouse", isSample: false }]);
    if (url === "/api/channels") return method === "POST" ? Response.json(channel, { status: 201 }) : Response.json([]);
    if (url === `${path}/locations`) return Response.json([{ id: locationId, name: "Retail shop", warehouseId: null }]);
    if (url === `${path}/location-map` && method === "PUT") return Response.json({ id: locationId, warehouseId: 2 });
    if (url === `${path}/events`) return Response.json([retried ? { ...event, status: "RECEIVED", error: null } : event]);
    if (url === `${path}/events/event-1/retry` && method === "POST") {
      retried = true;
      return Response.json({ ok: true });
    }
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query.includes("900px"), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/settings"]}><Settings /></MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
  expect(fetch.mock.calls.some(([url]) => url === "/api/channels")).toBe(false);
  fireEvent.click(screen.getByRole("tab", { name: "Sales channels" }));
  const form = within(await screen.findByRole("form", { name: "Connect Shopify" }));
  fireEvent.change(form.getByLabelText(/Shop domain/), { target: { value: channel.shopDomain } });
  fireEvent.change(form.getByLabelText(/Client ID/), { target: { value: channel.clientId } });
  const secret = form.getByLabelText(/Client secret/);
  expect(secret.getAttribute("type")).toBe("password");
  fireEvent.change(secret, { target: { value: "fixture-credential" } });
  fireEvent.click(form.getByRole("button", { name: "Connect Shopify" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/channels", expect.objectContaining({ method: "POST" })));
  const settings = within(await screen.findByRole("form", { name: "Shopify settings" }));
  expect((settings.getByLabelText(/Client secret/) as HTMLInputElement).value).toBe("");

  fireEvent.click(await screen.findByRole("combobox", { name: "Warehouse for Retail shop" }));
  const locationOptions = within(await screen.findByRole("listbox", { name: "Warehouse for Retail shop" }));
  fireEvent.click(locationOptions.getByRole("option", { name: "Main warehouse" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(`${path}/location-map`, expect.objectContaining({
    method: "PUT", body: JSON.stringify({ locationId, warehouseId: 2 }),
  })));
  const table = within(await screen.findByRole("table", { name: "Shopify events" }));
  expect(table.getByText("Needs review")).toBeTruthy();
  expect(table.getByText("Unknown SKU: WIDGET-7")).toBeTruthy();
  const retry = table.getByRole("button", { name: "Retry" });
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(`${path}/events/event-1/retry`, expect.objectContaining({ method: "POST" })));
  expect(await table.findByText("Waiting")).toBeTruthy();
});
