import { resolve } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

const web = resolve(import.meta.dirname, "../../web/src");
const { CustomerRefunds, filterCustomerRefunds } = await import(resolve(web, "features/sales/Refunds.tsx"));
const { NAV, RAIL, primaryNav, phoneMore } = await import(resolve(web, "components/nav/model.ts"));

function render(el: ReactElement, path: string, setup: (c: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  setup(client);
  try {
    return renderToStaticMarkup(createElement(MantineProvider, null,
      createElement(QueryClientProvider, { client }, createElement(MemoryRouter, { initialEntries: [path] }, el))));
  } finally {
    client.clear();
  }
}

const row = (id: number, status: string, customer: string, invoice: string) => ({
  id, number: `CR-${id}`, status, amountCents: 1000 * id, method: "CARD", refundedAt: "2026-12-01T00:00:00.000Z",
  customer: { id, name: customer }, allocations: [{ invoiceId: id, amountCents: 1000 * id, invoice: { id, number: invoice } }],
});
const data = [row(2, "VOID", "Beta Co", "INV-2"), row(1, "POSTED", "Acme Ltd", "INV-1")];
const list = (path = "/sales/refunds") => render(createElement(CustomerRefunds), path, (c) => c.setQueryData(["customer-refunds"], data));

describe("customer refunds list (q36)", () => {
  it("puts Refunds directly after Returns for the roles that see Returns", () => {
    for (const job of ["ACCOUNTING", "ADMIN"]) {
      expect(RAIL[job].indexOf("salesRefunds")).toBe(RAIL[job].indexOf("salesReturns") + 1);
      const sales = primaryNav(job).find((p: { id: string }) => p.id === "sales");
      expect(sales.pages.map((p: { label: string }) => p.label).slice(-2)).toEqual(["Returns", "Refunds"]);
      expect(phoneMore(job).map((p: { key: string }) => p.key)).toContain("salesRefunds");
    }
    expect(RAIL.CLERK).not.toContain("salesRefunds");
    expect(NAV.salesRefunds).toMatchObject({ label: "Refunds", to: "/sales/refunds" });
  });

  it("lists every refund with number, date, customer, method, amount and status, linking to its page", () => {
    const html = list();
    expect(html).toContain("CR-1");
    expect(html).toContain("CR-2");
    expect(html).toContain("Acme Ltd");
    expect(html).toContain("Beta Co");
    expect(html).toContain("Card");
    expect(html).toContain("/sales/refunds/1");
    expect(html).toContain("/sales/refunds/2");
    // date, amount and status cells (not just the tab labels)
    expect(html).toContain("Dec");
    expect(html).toMatch(/10\.00/);
    expect(html).toMatch(/20\.00/);
    expect(html).toMatch(/class="pi-status" data-tone="done">Posted</);
    expect(html).toMatch(/class="pi-status" data-tone="void">Void</);
  });

  it("searches by refund number, customer or invoice number", () => {
    const docs = data as never[];
    const ids = (tab: string, q: string) => filterCustomerRefunds(docs, tab, q).map((d: { id: number }) => d.id);
    expect(ids("all", "")).toEqual([2, 1]);
    expect(ids("all", "cr-1")).toEqual([1]);
    expect(ids("all", "beta")).toEqual([2]);
    expect(ids("all", "INV-1")).toEqual([1]);
    expect(ids("all", "nothing")).toEqual([]);
    expect(ids("posted", "INV-2")).toEqual([]);
    expect(ids("void", "inv-2")).toEqual([2]);
  });

  it("filters by the Posted and Void tabs", () => {
    const posted = list("/sales/refunds?tab=posted");
    expect(posted).toContain("CR-1");
    expect(posted).not.toContain("CR-2");
    const voided = list("/sales/refunds?tab=void");
    expect(voided).toContain("CR-2");
    expect(voided).not.toContain("CR-1");
  });
});
