// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { Settings } from "../src/features/settings/Settings";
import { TestCompanyPill } from "../src/features/settings/Companies";

const profiles = [
  { id: 1, name: "Ada Morgan", job: "ADMIN" as const },
  { id: 2, name: "Cal Rivera", job: "CLERK" as const },
];
const warehouses = [{ id: 1, code: "MAIN", name: "Main warehouse", isSample: false }];
const vendors = [
  { id: 1, name: "Summit Components", kind: "SUPPLIER" as const, email: null, phone: null, paymentTermsDays: 30, isSample: false },
  { id: 2, name: "Midway Freight", kind: "CARRIER" as const, email: null, phone: null, paymentTermsDays: 14, isSample: false },
];
const accounts = [
  { id: 1, code: "1100", name: "Accounts Receivable", type: "ASSET", isHeader: false, isActive: true, parentId: null },
  { id: 2, code: "1200", name: "Inventory Asset", type: "ASSET", isHeader: false, isActive: true, parentId: null },
  { id: 3, code: "4000", name: "Sales Revenue", type: "INCOME", isHeader: false, isActive: true, parentId: null },
];
const rules = [
  { role: "receivable", label: "Accounts receivable", account: { id: 1, code: "1100", name: "Accounts Receivable" } },
];
const documents = [
  {
    id: 1,
    name: "Sales Invoice",
    class: "POSTING",
    builtIn: true,
    lines: [
      { id: 1, side: "DEBIT", role: "receivable", label: "Accounts Receivable", accountId: null, account: accounts[0], defaultAccount: accounts[0] },
      { id: 2, side: "CREDIT", role: "revenue", label: "Sales Revenue", accountId: null, account: accounts[2], defaultAccount: accounts[2] },
    ],
  },
  { id: 2, name: "Warehouse Issue", class: "NON_POSTING", builtIn: true, lines: [] },
];

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function setupGlobals({ phone = false, companiesEnabled = true, currentCompany = "main" } = {}) {
  const fetch = vi.fn(async (path: string, request?: RequestInit) => {
    const method = request?.method ?? "GET";
    if (path === "/api/profiles" && method === "GET") return Response.json(profiles);
    if (path.startsWith("/api/profiles/") && method === "PUT") return Response.json({ ok: true });
    if (path === "/api/warehouses" && method === "POST") {
      const body = JSON.parse(String(request?.body));
      const created = { id: 2, ...body, isSample: false };
      warehouses.push(created);
      return Response.json(created, { status: 201 });
    }
    if (path === "/api/warehouses") return Response.json(warehouses);
    if (path === "/api/vendors") return Response.json(vendors);
    if (path === "/api/accounts" && method === "POST") {
      const body = JSON.parse(String(request?.body));
      return Response.json({ id: 9, ...body, isHeader: false, isActive: true, parentId: null }, { status: 201 });
    }
    if (path === "/api/accounts") return Response.json(accounts);
    if (path === "/api/posting-rules") return Response.json(rules);
    if (path === "/api/transaction-map") return Response.json({ accounts, documents });
    if (path === "/api/setup" && method === "GET") {
      return Response.json({
        company: { name: "Northline Supply", address: "100 Mill Rd", homeState: "PA", fiscalYearStartMonth: 1, feedbackEnabled: true },
        sample: { loaded: true, canClear: true },
      });
    }
    if (path === "/api/setup/company" && method === "PUT") return Response.json({ ok: true });
    if (path === "/api/setup/sample-data" && method === "DELETE") return Response.json({ ok: true });
    if (path === "/api/companies") {
      return Response.json({
        enabled: companiesEnabled,
        current: currentCompany,
        companies: [
          { id: "main", name: "Northline Supply", createdAt: "2026-01-01T00:00:00Z", setupDone: true, test: false },
          { id: "co_1", name: "Sandbox Co", createdAt: "2026-11-29T00:00:00Z", setupDone: false, test: true },
        ],
      });
    }
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: phone ? query.includes("640px") : query.includes("900px"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  return fetch;
}

function renderSettings(initialEntry = "/settings") {
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Settings />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

test("Settings Team, Places, Accounts, and Company tabs render card surfaces and actions", async () => {
  const fetch = setupGlobals();
  renderSettings("/settings");

  // Team tab
  const teamTable = within(await screen.findByRole("table", { name: "Team members" }));
  expect(teamTable.getByText("Ada Morgan")).toBeTruthy();
  expect(teamTable.getByText("Admin")).toBeTruthy();
  expect(teamTable.getByText("Cal Rivera")).toBeTruthy();

  // Warehouses & vendors tab
  fireEvent.click(screen.getByRole("tab", { name: "Warehouses & vendors" }));
  const whTable = within(await screen.findByRole("table", { name: "Warehouses" }));
  expect(whTable.getByText("Main warehouse")).toBeTruthy();
  const vendorTable = within(await screen.findByRole("table", { name: "Vendors" }));
  expect(vendorTable.getByText("Summit Components")).toBeTruthy();
  expect(vendorTable.getByText("Carrier")).toBeTruthy();

  const whForm = within(screen.getByRole("form", { name: "Add a warehouse" }));
  fireEvent.change(whForm.getByRole("textbox", { name: /Code/ }), { target: { value: "EAST" } });
  fireEvent.change(whForm.getByRole("textbox", { name: /Name/ }), { target: { value: "East warehouse" } });
  fireEvent.click(whForm.getByRole("button", { name: "Add warehouse" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/warehouses", expect.objectContaining({ method: "POST" })));

  // Vendors are added the same way as warehouses (feedback #73)
  const vendorForm = within(screen.getByRole("form", { name: "Add a vendor" }));
  fireEvent.change(vendorForm.getByRole("textbox", { name: /Name/ }), { target: { value: "Acme Robotics" } });
  fireEvent.click(vendorForm.getByRole("button", { name: "Add vendor" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/vendors", expect.objectContaining({ method: "POST" })));
  const vendorPost = fetch.mock.calls.find(([url, init]) => url === "/api/vendors" && init?.method === "POST");
  expect(JSON.parse(String(vendorPost?.[1]?.body))).toMatchObject({ name: "Acme Robotics", kind: "SUPPLIER", paymentTermsDays: 30 });

  // Accounts tab
  fireEvent.click(screen.getByRole("tab", { name: "Accounts" }));
  expect(await screen.findByRole("combobox", { name: "Accounts receivable" })).toBeTruthy();
  const coaTable = within(await screen.findByRole("table", { name: "Chart of accounts" }));
  expect(coaTable.getByText("Inventory Asset")).toBeTruthy();

  // Company tab
  fireEvent.click(screen.getByRole("tab", { name: "Company" }));
  expect((await screen.findAllByText("Northline Supply")).length).toBeGreaterThanOrEqual(1);
  expect(screen.getByRole("status").textContent).toMatch(/Sample data loaded/i);
  expect(await screen.findByRole("heading", { name: "Test companies" })).toBeTruthy();
  expect(screen.getByText("Sandbox Co")).toBeTruthy();
});

test("TransactionMap renders grouped phone inset rows on phone width and opens editor", async () => {
  setupGlobals({ phone: true });
  renderSettings("/settings?tab=txmap");

  const group = within(await screen.findByRole("group", { name: "Transaction map" }));
  expect(group.getByRole("heading", { name: "Posting" })).toBeTruthy();
  expect(group.getByRole("heading", { name: "Non-posting" })).toBeTruthy();

  fireEvent.click(group.getByRole("button", { name: "Sales Invoice" }));
  expect(await screen.findByRole("dialog", { name: "Edit Sales Invoice" })).toBeTruthy();
});

test("TestCompanyPill renders recovery AlertBanner when test company was removed", async () => {
  setupGlobals({ companiesEnabled: true, currentCompany: "main" });
  sessionStorage.setItem("pi.company-recovery", "yes");

  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <TestCompanyPill />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );

  const banner = await screen.findByRole("status");
  expect(banner.textContent).toMatch(/no longer exists/i);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss company changed notice" }));
  expect(screen.queryByRole("status")).toBeNull();
});
