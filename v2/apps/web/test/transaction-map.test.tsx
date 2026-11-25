// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { CHART, DEFAULT_ROLE_ACCOUNTS, EVENTS, ROLES, type Role } from "@pi/domain";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { Settings } from "../src/features/settings/Settings";

const accounts = [
  ...CHART.map(({ code, name, type, header }, index) => ({ id: index + 1, code, name, type, isHeader: Boolean(header), isActive: true, parentId: null })),
  { id: 100, code: "2010", name: "Trade payables", type: "LIABILITY", isHeader: false, isActive: true, parentId: null },
  { id: 101, code: "2020", name: "Liabilities header", type: "LIABILITY", isHeader: true, isActive: true, parentId: null },
  { id: 102, code: "2030", name: "Inactive payables", type: "LIABILITY", isHeader: false, isActive: false, parentId: null },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSettings() {
  const assignments = (Object.keys(ROLES) as Role[]).map((role) => ({
    role,
    ...ROLES[role],
    account: accounts.find((account) => account.code === DEFAULT_ROLE_ACCOUNTS[role])!,
  }));
  const fetch = vi.fn(async (path: string, request?: RequestInit) => {
    if (path === "/api/accounts") return Response.json(accounts);
    if (path === "/api/posting-rules") return Response.json(assignments);
    if (path === "/api/posting-rules/payable" && request?.method === "PUT") {
      const { accountId } = JSON.parse(String(request.body));
      const payable = assignments.find(({ role }) => role === "payable")!;
      payable.account = accounts.find(({ id }) => id === accountId)!;
      return Response.json({ role: payable.role, accountId });
    }
    if (path === "/api/setup") return Response.json({ company: { name: "Test" }, sample: { loaded: false } });
    if (path === "/api/companies") return Response.json({ enabled: false, current: "main", companies: [] });
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();

  render(
    <MantineProvider env="test">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/settings"]}>
          <Settings />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
  return fetch;
}

test("Settings shows each event once and distinguishes debit and credit assignments", async () => {
  renderSettings();
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "Team", "Warehouses & vendors", "Accounts", "Transaction map", "Company",
  ]);
  fireEvent.click(screen.getByRole("tab", { name: "Transaction map" }));
  const map = within(screen.getByRole("tabpanel", { name: "Transaction map" }));

  expect(map.getAllByRole("heading", { level: 2 }).slice(0, 3).map((heading) => heading.textContent)).toEqual([
    "Purchasing", "Sales", "Inventory",
  ]);
  expect(map.getAllByRole("article")).toHaveLength(Object.keys(EVENTS).length);
  expect(map.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent).sort()).toEqual(
    Object.values(EVENTS).map(({ label }) => label).sort(),
  );

  const bill = within(map.getByRole("article", { name: EVENTS.BILL_POSTED.label }));
  await bill.findByText("1200 Inventory Asset · locked");
  expect(bill.getAllByText(/^(Dr|Cr)$/).map((badge) => badge.textContent)).toEqual(["Dr", "Cr"]);
  expect(bill.getByText("Inventory billed, in transit")).toBeTruthy();
  expect(bill.getAllByRole("combobox")).toEqual([bill.getByRole("combobox", { name: "Accounts payable" })]);
  expect(bill.getByDisplayValue("2000 Accounts Payable")).toBeTruthy();
  expect(bill.getByText(/^Also used by: .*Vendor payment/)).toBeTruthy();
});

test("changing a shared role sends one PUT and refreshes the map and Account assignment", async () => {
  const fetch = renderSettings();
  fireEvent.click(screen.getByRole("tab", { name: "Transaction map" }));
  const bill = within(screen.getByRole("article", { name: EVENTS.BILL_POSTED.label }));
  const payable = await bill.findByRole("combobox", { name: "Accounts payable" });
  await bill.findByDisplayValue("2000 Accounts Payable");
  fireEvent.click(payable);
  expect(screen.queryByRole("option", { name: "2020 Liabilities header" })).toBeNull();
  expect(screen.queryByRole("option", { name: "2030 Inactive payables" })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: "2010 Trade payables" }));

  const refund = within(screen.getByRole("article", { name: EVENTS.VENDOR_REFUND.label }));
  await refund.findByDisplayValue("2010 Trade payables");
  expect(bill.getByDisplayValue("2010 Trade payables")).toBe(payable);
  const writes = fetch.mock.calls.filter(([, request]) => request?.method === "PUT");
  expect(writes).toEqual([["/api/posting-rules/payable", expect.objectContaining({ body: '{"accountId":100}' })]]);

  fireEvent.click(screen.getByRole("tab", { name: "Accounts", exact: true }));
  const accountsPanel = within(screen.getByRole("tabpanel", { name: "Accounts" }));
  await waitFor(() => {
    expect(accountsPanel.getByDisplayValue("2010 Trade payables")).toBe(accountsPanel.getByRole("combobox", { name: "Accounts payable" }));
  });
});
