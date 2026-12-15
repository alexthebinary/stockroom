import { resolve } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

const web = resolve(import.meta.dirname, "../../web/src/features/sales");
const { RefundForm, CustomerCashHistory } = await import(resolve(web, "Sales.tsx"));
const { CustomerRefundDetail } = await import(resolve(web, "Refunds.tsx"));
const { REFUND_METHODS } = await import(resolve(web, "refundMethods.ts"));

function render(el: ReactElement, path = "/", setup?: (c: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  setup?.(client);
  try {
    return renderToStaticMarkup(createElement(MantineProvider, null,
      createElement(QueryClientProvider, { client }, createElement(MemoryRouter, { initialEntries: [path] }, el))));
  } finally {
    client.clear();
  }
}

const refund = {
  id: 7, number: "CR-7", status: "POSTED", version: 1, amountCents: 5000, refundedAt: "2026-12-01T00:00:00.000Z",
  method: "CARD", memo: "Visa ending 4242",
};

describe("customer refund method and memo (q35)", () => {
  it("offers the five methods with no default, and a 300-character memo", () => {
    expect(REFUND_METHODS.map((m: { label: string }) => m.label)).toEqual(["Card", "Digital wallet", "Bank transfer", "Check", "Cash"]);
    const html = render(createElement(RefundForm, { route: "/customers/1/refunds", creditCents: 10000 }));
    expect(html).toContain("Refund method");
    expect(html).toMatch(/<input[^>]*placeholder="Choose how it was paid"[^>]*value=""/);
    expect(html).toContain("Memo");
    expect(html).toContain('maxLength="300"');
    expect(html).toMatch(/disabled/); // hold-to-record stays disabled with no method chosen
  });

  it("keeps record disabled until a method is chosen, and sends method and memo", async () => {
    const { canRecordRefund, refundPayload } = await import(resolve(web, "refundMethods.ts"));
    expect(canRecordRefund(5000, 10000, null)).toBe(false);
    expect(canRecordRefund(5000, 10000, "")).toBe(false);
    expect(canRecordRefund(5000, 10000, "CARD")).toBe(true);
    expect(canRecordRefund(0, 10000, "CARD")).toBe(false);
    expect(canRecordRefund(10001, 10000, "CARD")).toBe(false);
    expect(refundPayload(5000, "CARD", "Visa ending 4242", "a")).toEqual({ amountCents: 5000, method: "CARD", memo: "Visa ending 4242", actionId: "a" });
    expect(refundPayload(5000, "CASH", "  ", "a").memo).toBeNull();
  });

  it("shows the chosen method, not BANK, on the refund line", () => {
    const html = render(createElement(CustomerCashHistory, { payments: [], refunds: [refund] }));
    expect(html).toContain("· Card");
    expect(html).not.toContain("CARD");
  });

  it("shows Method Card and the memo on the refund page", () => {
    const doc = {
      ...refund, customer: { id: 1, name: "Acme" }, actor: "Tester", voidedAt: null, voidedBy: null, entries: [], allocations: [],
    };
    const html = render(
      createElement(Routes, null, createElement(Route, { path: "/sales/refunds/:id", element: createElement(CustomerRefundDetail) })),
      "/sales/refunds/7",
      (c) => c.setQueryData(["customer-refund", "7"], doc),
    );
    expect(html).toMatch(/Method<[^]*?>Card</);
    expect(html).toContain("Memo: Visa ending 4242");
  });
});
