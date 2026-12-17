import { resolve } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

const web = resolve(import.meta.dirname, "../../web/src/features/sales");
const { NewSalesOrder, BundleLine } = await import(resolve(web, "Sales.tsx"));
const { expandBundles, pickableBundles, newBundlePick, changeBundle } = await import(resolve(web, "salesBundle.ts"));

function render(el: ReactElement, setup?: (c: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  setup?.(client);
  try {
    return renderToStaticMarkup(createElement(MantineProvider, null,
      createElement(QueryClientProvider, { client }, createElement(MemoryRouter, { initialEntries: ["/sales/orders/new"] }, el))));
  } finally {
    client.clear();
  }
}

const item = (id: number, sku: string, name: string, priceCents: number | null, extra = {}) =>
  ({ id, sku, name, priceCents, isBundle: false, trackingMode: "NONE", lastCostCents: 0, ...extra });
const widget = item(1, "W-1", "Widget", 1000);
const gadget = item(2, "G-1", "Gadget", 3000);
const kit = item(3, "KIT-1", "Starter kit", 3500, {
  isBundle: true,
  components: [{ id: 1, sku: "W-1", name: "Widget", qty: 2 }, { id: 2, sku: "G-1", name: "Gadget", qty: 1 }],
});
const items = [widget, gadget, kit];

describe("bundles on a sales order (q76)", () => {
  it("shows a Bundle dropdown in the order lines", () => {
    const html = render(createElement(NewSalesOrder), (c) => {
      c.setQueryData(["items"], items);
      c.setQueryData(["customers"], []);
      c.setQueryData(["warehouses"], []);
    });
    expect(html).toContain("Bundle");
    expect(html).toContain("Add a bundle to this order");
  });

  it("lists the included items with quantities and the bundle price", () => {
    const html = render(createElement(BundleLine, {
      pick: { key: "b", bundleId: "3", qty: 2, price: 35 }, bundles: pickableBundles(items), index: 0, onChange() {}, onRemove() {},
    }));
    expect(html).toContain("Bundle price $");
    expect(html).toContain('value="35"');
    expect(html).toContain("4 × W-1 · Widget");
    expect(html).toContain("2 × G-1 · Gadget");
  });

  it("expands to component lines that add up to the bundle price", () => {
    const lines = expandBundles([{ key: "b", bundleId: "3", qty: 1, price: 35 }], items);
    expect(lines.map((l: { itemId: number; qtyOrdered: number }) => [l.itemId, l.qtyOrdered])).toEqual([[1, 2], [2, 1]]);
    const total = lines.reduce((s: number, l: { qtyOrdered: number; unitPriceCents: number }) => s + l.qtyOrdered * l.unitPriceCents, 0);
    expect(total).toBe(3500);
  });

  it("fills in the bundle's own selling price when it is chosen", () => {
    const bundles = pickableBundles(items);
    const added = newBundlePick(kit, "k");
    expect(added).toMatchObject({ bundleId: "3", qty: 1, price: 35 });
    const html = render(createElement(BundleLine, { pick: added, bundles, index: 0, onChange() {}, onRemove() {} }));
    expect(html).toContain('value="35"');
    const other = { ...kit, id: 4, sku: "KIT-2", priceCents: 9900 };
    const switched = changeBundle({ key: "k", bundleId: "3", qty: 2, price: 35 }, [kit, other], "4");
    expect(switched).toMatchObject({ bundleId: "4", qty: 2, price: 99 });
    expect(changeBundle(switched, [kit, other], null).price).toBe(0);
  });

  it("only offers bundles that have a recipe", () => {
    expect(pickableBundles([widget, kit, { ...kit, id: 9, components: [] }]).map((b: { id: number }) => b.id)).toEqual([3]);
  });
});
