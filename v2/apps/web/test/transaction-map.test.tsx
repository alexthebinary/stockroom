// @vitest-environment jsdom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { Settings } from "../src/features/settings/Settings";

const accounts = [
  { id: 1, code: "1100", name: "Accounts Receivable", type: "ASSET", isHeader: false, isActive: true },
  { id: 2, code: "1200", name: "Inventory Asset", type: "ASSET", isHeader: false, isActive: true },
  { id: 3, code: "4000", name: "Sales Revenue", type: "INCOME", isHeader: false, isActive: true },
  { id: 4, code: "4010", name: "Product sales", type: "INCOME", isHeader: false, isActive: true },
  { id: 5, code: "4020", name: "Revenue header", type: "INCOME", isHeader: true, isActive: true },
  { id: 6, code: "4030", name: "Inactive revenue", type: "INCOME", isHeader: false, isActive: false },
  { id: 7, code: "1210", name: "Inventory in warehouse", type: "ASSET", isHeader: false, isActive: true },
];

type TestLine = { id: number; role: string; side: string; label: string; accountId: number | null; account: typeof accounts[number] | null; defaultAccount: typeof accounts[number] | null };
type TestDocument = { id: number; name: string; class: string; builtIn: boolean; lines: TestLine[] };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSettings() {
  const documents: TestDocument[] = [
    {
      id: 1, name: "Sales Invoice", class: "POSTING", builtIn: true, lines: [
        { id: 1, side: "DEBIT", role: "receivable", label: "Accounts Receivable", accountId: null, account: accounts[0]!, defaultAccount: accounts[0]! },
        { id: 2, side: "CREDIT", role: "revenue", label: "Sales Revenue", accountId: null, account: accounts[2]!, defaultAccount: accounts[2]! },
        { id: 3, side: "CREDIT", role: "inventoryOnHand", label: "Inventory Asset", accountId: null, account: accounts[1]!, defaultAccount: accounts[1]! },
      ],
    },
    { id: 2, name: "Warehouse Issue", class: "NON_POSTING", builtIn: true, lines: [] },
  ];
  const fetch = vi.fn(async (path: string, request?: RequestInit) => {
    if (path === "/api/transaction-map" && request?.method === "POST") {
      const body = JSON.parse(String(request.body));
      const document = {
        ...body, id: 3, builtIn: false,
        lines: body.lines?.map((line: TestLine, index: number) => ({
          ...line, id: 10 + index, account: accounts.find(({ id }) => id === line.accountId),
        })) ?? [],
      };
      documents.push(document);
      return Response.json(document, { status: 201 });
    }
    if (path === "/api/transaction-map") return Response.json({ accounts, documents });
    if (path === "/api/transaction-map/1" && request?.method === "PUT") {
      const invoice = documents[0]!;
      const body = JSON.parse(String(request.body));
      invoice.class = body.class;
      for (const updated of body.lines ?? []) {
        const line = invoice.lines.find(({ role }) => role === updated.role)!;
        line.accountId = updated.accountId;
        line.account = accounts.find(({ id }) => id === line.accountId) ?? line.defaultAccount;
      }
      return Response.json(invoice);
    }
    if (path === "/api/accounts") return Response.json(accounts);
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
  fireEvent.click(screen.getByRole("tab", { name: "Transaction map" }));
  return fetch;
}

function select(picker: HTMLElement, option: string) {
  fireEvent.click(picker);
  fireEvent.click(screen.getByRole("option", { name: option, exact: true }));
}

test("shows document class badges and filters the debit and credit table", async () => {
  renderSettings();
  const table = within(await screen.findByRole("table", { name: "Transaction map" }));
  expect(table.getAllByRole("columnheader").map((column) => column.textContent)).toEqual(["Document", "Class", "Debit", "Credit"]);
  const invoice = within(table.getByRole("row", { name: /Sales Invoice/ }));
  expect(invoice.getByText("Posting")).toBeTruthy();
  expect(invoice.getByText("1100 Accounts Receivable")).toBeTruthy();
  expect(invoice.getByText("4000 Sales Revenue")).toBeTruthy();
  expect(invoice.getByText("1200 Inventory Asset")).toBeTruthy();
  const issue = within(table.getByRole("row", { name: /Warehouse Issue/ }));
  expect(issue.getByText("Non-posting")).toBeTruthy();
  expect(issue.getByText("No journal entry")).toBeTruthy();

  const filter = screen.getByRole("combobox", { name: "Filter by class" });
  select(filter, "Non-posting");
  expect(table.queryByRole("row", { name: /Sales Invoice/ })).toBeNull();
  expect(table.getByRole("row", { name: /Warehouse Issue/ })).toBeTruthy();
  select(filter, "Posting");
  expect(table.getByRole("row", { name: /Sales Invoice/ })).toBeTruthy();
  expect(table.queryByRole("row", { name: /Warehouse Issue/ })).toBeNull();
});

test("adds a posting document with accounts and shows that it is a definition", async () => {
  const fetch = renderSettings();
  await screen.findByRole("table", { name: "Transaction map" });
  fireEvent.click(screen.getByRole("button", { name: "Add document" }));
  const editor = within(await screen.findByRole("dialog", { name: "Add document" }));
  fireEvent.change(editor.getByRole("textbox", { name: "Document name" }), { target: { value: "Customer deposit" } });
  select(editor.getByRole("combobox", { name: "Debit account 1" }), "1100 Accounts Receivable");
  select(editor.getByRole("combobox", { name: "Credit account 1" }), "4010 Product sales");
  fireEvent.click(editor.getByRole("button", { name: "Save document" }));

  const created = within(await screen.findByRole("row", { name: /Customer deposit/ }));
  expect(created.getByText("Not used by any screen yet")).toBeTruthy();
  expect(created.getByText("4010 Product sales")).toBeTruthy();
  const request = fetch.mock.calls.find(([path, init]) => path === "/api/transaction-map" && init?.method === "POST")?.[1];
  expect(JSON.parse(String(request?.body))).toMatchObject({
    name: "Customer deposit", class: "POSTING", lines: [{ side: "DEBIT", accountId: 1 }, { side: "CREDIT", accountId: 4 }],
  });
});

test("edits a built-in account and class through the document editor", async () => {
  const fetch = renderSettings();
  fireEvent.click(await screen.findByRole("button", { name: "Sales Invoice" }));
  const editor = within(await screen.findByRole("dialog", { name: "Edit Sales Invoice" }));
  expect(editor.getByText("Changing an inventory account affects new entries only.")).toBeTruthy();
  fireEvent.click(editor.getByRole("combobox", { name: "Sales Revenue" }));
  expect(screen.queryByRole("option", { name: "4020 Revenue header" })).toBeNull();
  expect(screen.queryByRole("option", { name: "4030 Inactive revenue" })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: "4010 Product sales" }));
  fireEvent.click(editor.getByRole("combobox", { name: "Inventory Asset" }));
  expect(screen.getByRole("option", { name: "Use role default · 1200 Inventory Asset" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "4010 Product sales" })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: "1210 Inventory in warehouse" }));
  fireEvent.click(editor.getByRole("button", { name: "Save document" }));
  const invoice = within(await screen.findByRole("row", { name: /Sales Invoice/ }));
  await invoice.findByText("4010 Product sales");
  expect(invoice.getByText("1210 Inventory in warehouse")).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const request = fetch.mock.calls.find(([path, init]) => path === "/api/transaction-map/1" && init?.method === "PUT")?.[1];
  expect(JSON.parse(String(request?.body))).toMatchObject({
    lines: [{ role: "receivable", accountId: null }, { role: "revenue", accountId: 4 }, { role: "inventoryOnHand", accountId: 7 }],
  });

  fireEvent.click(screen.getByRole("button", { name: "Sales Invoice" }));
  const classEditor = within(await screen.findByRole("dialog", { name: "Edit Sales Invoice" }));
  select(classEditor.getByRole("combobox", { name: "Document class" }), "Non-posting");
  fireEvent.click(classEditor.getByRole("button", { name: "Save document" }));
  await invoice.findByText("No journal entry");
});
