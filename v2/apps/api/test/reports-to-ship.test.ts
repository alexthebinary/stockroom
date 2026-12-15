import { resolve } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ok, sampleCompany } from "./helpers";

vi.mock("../../web/src/features/feedback/FeedbackLayer", () => ({ FeedbackLayer: () => null }));
vi.mock("../../web/src/lib/profile", () => ({
  useProfile: () => ({ profile: { id: 1, name: "Tester", job: "ADMIN" }, choose: () => {} }),
  JOB_LABEL: { ADMIN: "Admin", ACCOUNTING: "Accounting", CLERK: "Clerk" },
}));
vi.mock("@mantine/core", async (importOriginal) => ({
  ...await importOriginal<typeof import("@mantine/core")>(),
  Drawer: ({ children }: { children: ReactNode }) => children,
}));

const { App } = await import(resolve(import.meta.dirname, "../../web/src/App.tsx"));

function renderReports(entry: string, toShip?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["setup"], { required: false });
  client.setQueryData(["help-status"], { configured: true });
  if (toShip) client.setQueryData(["to-ship"], toShip);
  try {
    return renderToStaticMarkup(createElement(MantineProvider, null,
      createElement(QueryClientProvider, { client },
        createElement(MemoryRouter, { initialEntries: [entry] }, createElement(App)))));
  } finally {
    client.clear();
  }
}

describe("feedback #74: Reports To ship", () => {
  it("API lists units on open sales orders not yet shipped, and drops them once shipped", async () => {
    const { admin, ids } = await sampleCompany();
    const item = ok(await admin.post("/api/items", { sku: "TS-1", name: "To ship item", priceCents: 1200 })).body;
    ok(await admin.post("/api/adjustments", { itemId: item.id, warehouseId: ids.warehouse, qty: 10, unitCostCents: 500, reason: "test stock" }));
    const customer = ok(await admin.post("/api/customers", { name: "Northwind" })).body;
    const order = ok(await admin.post("/api/sales-orders", {
      customerId: customer.id, warehouseId: ids.warehouse,
      lines: [{ itemId: item.id, qtyOrdered: 4, unitPriceCents: 1200 }],
    })).body;

    const before = ok(await admin.get("/api/reports/to-ship")).body;
    expect(before).toMatchObject({ totalUnits: 4, totalValueCents: 4800 });
    expect(before.orders[0]).toMatchObject({ soId: order.id, soNumber: order.number, units: 4, customer: { name: "Northwind" } });
    expect(before.orders[0].lines[0]).toMatchObject({ ordered: 4, shipped: 0, outstanding: 4 });

    ok(await admin.post(`/api/sales-orders/${order.id}/invoice`));
    ok(await admin.post(`/api/sales-orders/${order.id}/ship`));
    expect(ok(await admin.get("/api/reports/to-ship")).body).toMatchObject({ orders: [], totalUnits: 0 });
  });

  it("shows a To ship report tab to the right of To receive", async () => {
    await vi.waitFor(() => expect(renderReports("/reports?tab=toReceive")).toContain("To receive"));
    const html = renderReports("/reports?tab=toReceive");
    const receive = html.indexOf("To receive");
    const ship = html.indexOf("To ship");
    expect(receive).toBeGreaterThan(-1);
    expect(ship).toBeGreaterThan(receive);
  });

  it("the To ship report lists pending orders", async () => {
    const data = {
      orders: [{
        soId: 7, soNumber: "SO-00007", invoicingStatus: "NOT_INVOICED", customer: { id: 1, name: "Northwind" },
        warehouse: { id: 1, code: "MAIN", name: "Main" }, days: 2, units: 3, valueCents: 3600,
        lines: [{ lineId: 1, item: { name: "Gadget", sku: "G-1" }, ordered: 3, shipped: 0, outstanding: 3 }],
      }],
      totalUnits: 3, totalValueCents: 3600,
    };
    await vi.waitFor(() => expect(renderReports("/reports?tab=toShip", data)).toContain("SO-00007"));
    const html = renderReports("/reports?tab=toShip", data);
    for (const text of ["Orders to ship", "SO-00007", "Northwind", "3 × Gadget"]) expect(html).toContain(text);
  });
});
