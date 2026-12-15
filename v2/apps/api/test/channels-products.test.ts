import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import { drainChannelEvents } from "../src/channels/worker";
import { ok, sampleCompany, testDb } from "./helpers";

const graph = vi.hoisted(() => vi.fn());
vi.mock("../src/channels/shopify/client", async (original) => ({
  ...await original<typeof import("../src/channels/shopify/client")>(),
  clientFor: () => ({ graph }),
}));

const web = resolve(import.meta.dirname, "../../web/src");
const { SalesChannels } = await import(resolve(web, "features/settings/SalesChannels.tsx"));
const help = (name: string) => readFileSync(join(import.meta.dirname, "../../../docs/help", name), "utf8");

function renderUi(el: ReactElement, setup: (client: QueryClient) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  setup(qc);
  try {
    return renderToStaticMarkup(createElement(MantineProvider, null,
      createElement(QueryClientProvider, { client: qc }, createElement(MemoryRouter, { initialEntries: ["/settings/channels"] }, el))));
  } finally {
    qc.clear();
  }
}

describe("Shopify products sync and creation", () => {
  let app: ReturnType<typeof buildApp>;
  let sample: Awaited<ReturnType<typeof sampleCompany>>;
  let connectionId: string;
  const locationId = "gid://shopify/Location/555";
  const showLocationId = "gid://shopify/Location/556";

  beforeEach(async () => {
    graph.mockReset();
    vi.stubEnv("SHOPIFY_CHANNEL_TEST_SECRET", "fake-channel-webhook-secret");
    sample = await sampleCompany();
    const db = testDb();
    const connection = await db.channelConnection.create({
      data: {
        kind: "SHOPIFY",
        shopDomain: "test-store.myshopify.com",
        clientId: "fake",
        secretRef: "SHOPIFY_CHANNEL_TEST_SECRET",
        defaultWarehouseId: sample.ids.warehouse,
        locations: { create: { warehouseId: sample.ids.warehouse, externalLocationId: locationId } },
      },
    });
    connectionId = connection.id;
    app = buildApp({ db, reader: null });
  });

  afterEach(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it("queues one debounced product.update on name/price changes and sends only title and price", async () => {
    const db = testDb();
    const variantId = "gid://shopify/ProductVariant/42";
    const productId = "gid://shopify/Product/100";
    await db.channelLink.create({
      data: { connectionId, kind: "ITEM", externalId: variantId, localId: sample.ids.widget },
    });

    // Unlinked item queues nothing.
    ok(await sample.admin.put(`/api/items/${sample.ids.robot}`, { name: "Updated Robot", priceCents: 2500 }));
    expect(await db.channelEvent.count({ where: { topic: "product.update" } })).toBe(0);

    // Edit changing neither name nor price queues nothing.
    ok(await sample.admin.put(`/api/items/${sample.ids.widget}`, { brand: "Acme" }));
    expect(await db.channelEvent.count({ where: { topic: "product.update" } })).toBe(0);

    // Two quick edits debounce to one event.
    ok(await sample.admin.put(`/api/items/${sample.ids.widget}`, { name: "Widget Pro" }));
    ok(await sample.admin.put(`/api/items/${sample.ids.widget}`, { name: "Widget Ultra", priceCents: 1995 }));
    const events = await db.channelEvent.findMany({ where: { connectionId, topic: "product.update" } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ externalId: `product:${sample.ids.widget}`, direction: "OUT", status: "RECEIVED" });

    await db.channelEvent.update({ where: { id: events[0]!.id }, data: { runAfter: new Date(0) } });
    graph.mockResolvedValueOnce({ productVariant: { id: variantId, product: { id: productId } } })
      .mockResolvedValueOnce({
        productUpdate: { product: { id: productId }, userErrors: [] },
        productVariantsBulkUpdate: { productVariants: [{ id: variantId }], userErrors: [] },
      });

    await drainChannelEvents(db);
    expect(await db.channelEvent.findUniqueOrThrow({ where: { id: events[0]!.id } })).toMatchObject({ status: "DONE" });

    const mutationCalls = graph.mock.calls.filter(([q]) => q.includes("mutation"));
    expect(mutationCalls).toHaveLength(1);
    const [mutationQuery, mutationVars] = mutationCalls[0]!;
    expect(mutationQuery).toContain("productUpdate");
    expect(mutationQuery).toContain("productVariantsBulkUpdate");
    expect(mutationVars).toEqual({
      product: { id: productId, title: "Widget Ultra" },
      productId,
      variants: [{ id: variantId, price: "19.95" }],
    });
    expect(mutationVars.product).not.toHaveProperty("descriptionHtml");
    expect(mutationVars.product).not.toHaveProperty("status");
    expect(mutationVars.product).not.toHaveProperty("media");
    expect(mutationVars.product).not.toHaveProperty("tags");

    // Batch update also enqueues product.update; null priceCents skips price update.
    const item = ok(await sample.admin.get(`/api/items/${sample.ids.widget}`)).body;
    const batchRes = ok(await sample.admin.post("/api/items/batch", {
      commit: true,
      source: "bulk",
      expect: { create: 0, update: 1 },
      rows: [{ row: 1, id: item.id, hash: item.rowHash, fields: { priceCents: null } }],
    }));
    expect(batchRes.body.commit).toBe(true);
    const second = await db.channelEvent.findFirstOrThrow({ where: { connectionId, topic: "product.update" } });
    expect(second.status).toBe("RECEIVED");
    await db.channelEvent.update({ where: { id: second.id }, data: { runAfter: new Date(0) } });
    graph.mockClear()
      .mockResolvedValueOnce({ productVariant: { id: variantId, product: { id: productId } } })
      .mockResolvedValueOnce({ productUpdate: { product: { id: productId }, userErrors: [] } });
    await drainChannelEvents(db);
    const nullPriceMutation = graph.mock.calls.filter(([q]) => q.includes("mutation"));
    expect(nullPriceMutation).toHaveLength(1);
    expect(nullPriceMutation[0]?.[0]).not.toContain("productVariantsBulkUpdate");
    expect(nullPriceMutation[0]?.[1]).toEqual({ product: { id: productId, title: "Widget Ultra" } });

    // Bundle rename/re-price also enqueues product.update when linked.
    const bundle = ok(await sample.admin.post("/api/bundles", {
      sku: "BND-LINKED", name: "Bundle One", priceCents: 3500, components: [{ itemId: sample.ids.widget, qty: 1 }],
    })).body;
    await db.channelLink.create({ data: { connectionId, kind: "ITEM", externalId: "gid://shopify/ProductVariant/901", localId: bundle.id } });
    ok(await sample.admin.patch(`/api/bundles/${bundle.id}`, { name: "Bundle One" }));
    expect(await db.channelEvent.count({ where: { connectionId, externalId: `product:${bundle.id}` } })).toBe(0);
    ok(await sample.admin.patch(`/api/bundles/${bundle.id}`, { name: "Bundle Two", priceCents: 3900 }));
    expect(await db.channelEvent.count({ where: { connectionId, externalId: `product:${bundle.id}`, status: "RECEIVED" } })).toBe(1);
  });

  it("creates DRAFT products for selected items, activates mapped locations, links variants, queues stock, and stays idempotent", async () => {
    const db = testDb();
    const showWh = await db.warehouse.create({ data: { code: "SHOW", name: "Showroom" } });
    await db.channelLocationMap.create({ data: { connectionId, externalLocationId: showLocationId, warehouseId: showWh.id } });

    const itemA = ok(await sample.admin.post("/api/items", { sku: "NEW-A", name: "Alpha Sensor", priceCents: 4999 })).body;
    const itemB = ok(await sample.admin.post("/api/items", { sku: "NEW-B", name: "Beta Cable", priceCents: 1200 })).body;

    const createCalls: Record<string, unknown>[] = [];
    const activateCalls: Record<string, unknown>[] = [];
    graph.mockImplementation(async (query: string, variables: Record<string, unknown>) => {
      if (query.includes("query ChannelLinkSku")) {
        return { productVariants: { nodes: [] } };
      }
      if (query.includes("mutation ChannelProductCreate")) {
        createCalls.push(variables);
        const sku = (variables.input as { variants: { sku: string }[] }).variants[0]!.sku;
        const suffix = sku === "NEW-A" ? "101" : "102";
        return {
          productSet: {
            product: {
              id: `gid://shopify/Product/${suffix}`,
              variants: {
                nodes: [{
                  id: `gid://shopify/ProductVariant/${suffix}`,
                  sku,
                  inventoryItem: { id: `gid://shopify/InventoryItem/${suffix}` },
                }],
              },
            },
            userErrors: [],
          },
        };
      }
      if (query.includes("mutation ChannelActivate")) {
        activateCalls.push(variables);
        return { inventoryActivate: { userErrors: [] } };
      }
      throw new Error(`Unexpected Shopify query: ${query}`);
    });

    const queued = ok(await sample.admin.post(`/api/channels/${connectionId}/products`, { itemIds: [itemA.id, itemB.id] })).body;
    expect(queued).toEqual({ queued: 2 });

    await drainChannelEvents(db);

    expect(createCalls).toHaveLength(2);
    expect(createCalls).toEqual([
      {
        input: {
          title: "Alpha Sensor",
          status: "DRAFT",
          productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
          variants: [{
            sku: "NEW-A",
            price: "49.99",
            optionValues: [{ optionName: "Title", name: "Default Title" }],
            inventoryItem: { tracked: true },
          }],
        },
      },
      {
        input: {
          title: "Beta Cable",
          status: "DRAFT",
          productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
          variants: [{
            sku: "NEW-B",
            price: "12.00",
            optionValues: [{ optionName: "Title", name: "Default Title" }],
            inventoryItem: { tracked: true },
          }],
        },
      },
    ]);
    // Activated at both mapped locations for each of the two items.
    expect(activateCalls).toHaveLength(4);
    expect(activateCalls.map((v) => v.location)).toEqual([locationId, showLocationId, locationId, showLocationId]);

    const links = await db.channelLink.findMany({ where: { connectionId, kind: "ITEM" }, orderBy: { localId: "asc" } });
    expect(links).toEqual([
      { connectionId, kind: "ITEM", externalId: "gid://shopify/ProductVariant/101", localId: itemA.id },
      { connectionId, kind: "ITEM", externalId: "gid://shopify/ProductVariant/102", localId: itemB.id },
    ]);
    const stockEvents = await db.channelEvent.findMany({ where: { connectionId, topic: "stock.push" } });
    expect(stockEvents).toHaveLength(4);

    // Re-running create and replaying the events must not create a second product.
    expect(ok(await sample.admin.post(`/api/channels/${connectionId}/products`, { itemIds: [itemA.id, itemB.id] })).body).toEqual({ queued: 0 });
    await db.channelEvent.updateMany({ where: { connectionId, topic: "product.create" }, data: { status: "RECEIVED" } });
    await db.channelEvent.updateMany({ where: { connectionId, topic: "stock.push" }, data: { runAfter: new Date(Date.now() + 60_000) } });
    await drainChannelEvents(db);
    expect(createCalls).toHaveLength(2);
  });

  it("links instead of creating when the SKU already exists in Shopify", async () => {
    const db = testDb();
    const existingItem = ok(await sample.admin.post("/api/items", { sku: "EXIST-1", name: "Existing SKU", priceCents: 1500 })).body;
    graph.mockResolvedValueOnce({
      productVariants: {
        nodes: [{
          id: "gid://shopify/ProductVariant/777",
          sku: "EXIST-1",
          product: { id: "gid://shopify/Product/777" },
          inventoryItem: { id: "gid://shopify/InventoryItem/777" },
        }],
      },
    });

    ok(await sample.admin.post(`/api/channels/${connectionId}/products`, { itemIds: [existingItem.id] }));
    await drainChannelEvents(db);

    expect(graph).toHaveBeenCalledTimes(1);
    expect(graph.mock.calls[0]?.[0]).toContain("ChannelLinkSku");
    expect(await db.channelLink.findFirstOrThrow({ where: { connectionId, kind: "ITEM", localId: existingItem.id } }))
      .toMatchObject({ externalId: "gid://shopify/ProductVariant/777" });
    expect(await db.channelEvent.count({ where: { connectionId, topic: "stock.push" } })).toBe(1);
  });

  it("parks an unknown outcome on create; a Retry links the product Shopify made, or creates it once if Shopify has none", async () => {
    const db = testDb();
    const made = ok(await sample.admin.post("/api/items", { sku: "TIMEOUT-1", name: "Uncertain Item", priceCents: 3000 })).body;
    const lost = ok(await sample.admin.post("/api/items", { sku: "TIMEOUT-2", name: "Lost Item", priceCents: 3100 })).body;
    const created: string[] = [];
    let attempt = 0;
    graph.mockImplementation(async (query: string, variables: Record<string, unknown>) => {
      if (query.includes("query ChannelLinkSku")) {
        // After the lost reply, Shopify really has TIMEOUT-1; TIMEOUT-2 never reached it.
        const hit = attempt > 0 && variables.query === `sku:${JSON.stringify("TIMEOUT-1")}`;
        return { productVariants: { nodes: hit ? [{ id: "gid://shopify/ProductVariant/501", sku: "TIMEOUT-1", product: { id: "gid://shopify/Product/50" }, inventoryItem: { id: "gid://shopify/InventoryItem/51" } }] : [] } };
      }
      if (query.includes("mutation ChannelProductCreate")) {
        const sku = (variables.input as { variants: { sku: string }[] }).variants[0]!.sku;
        if (attempt === 0) throw new Error("Shopify connection lost after sending");
        created.push(sku);
        return { productSet: { userErrors: [], product: { id: "gid://shopify/Product/60", variants: { nodes: [{ id: "gid://shopify/ProductVariant/601", sku, inventoryItem: { id: "gid://shopify/InventoryItem/61" } }] } } } };
      }
      if (query.includes("mutation ChannelActivate")) return { inventoryActivate: { userErrors: [] } };
      throw new Error(`Unexpected Shopify query: ${query}`);
    });

    ok(await sample.admin.post(`/api/channels/${connectionId}/products`, { itemIds: [made.id, lost.id] }));
    await drainChannelEvents(db);
    const parked = await db.channelEvent.findMany({ where: { connectionId, externalId: { in: [`product-create:${made.id}`, `product-create:${lost.id}`] } }, orderBy: { externalId: "asc" } });
    expect(parked.map((e) => [e.status, e.error?.includes("may have created")])).toEqual([["PARKED", true], ["PARKED", true]]);

    // The parked events never run again on their own.
    await drainChannelEvents(db);
    expect(created).toEqual([]);

    attempt = 1;
    for (const event of parked) ok(await sample.admin.post(`/api/channels/${connectionId}/events/${event.id}/retry`));
    await drainChannelEvents(db);

    expect(created).toEqual(["TIMEOUT-2"]);
    expect(await db.channelLink.findFirst({ where: { connectionId, kind: "ITEM", localId: made.id } }))
      .toMatchObject({ externalId: "gid://shopify/ProductVariant/501" });
    expect(await db.channelLink.findFirst({ where: { connectionId, kind: "ITEM", localId: lost.id } }))
      .toMatchObject({ externalId: "gid://shopify/ProductVariant/601" });
    for (const event of parked) expect((await db.channelEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe("DONE");
  });

  it("lists only eligible unlinked candidates and excludes inactive, sample, bundle, unpriced, already-linked, and Shopify-matched items", async () => {
    const db = testDb();
    const eligible = ok(await sample.admin.post("/api/items", { sku: "ELIG-1", name: "Eligible Item", priceCents: 2500 })).body;
    const unpriced = ok(await sample.admin.post("/api/items", { sku: "NO-PRICE", name: "Unpriced Item", priceCents: null })).body;
    const linked = ok(await sample.admin.post("/api/items", { sku: "LINKED-1", name: "Linked Item", priceCents: 1800 })).body;
    const shopifyMatched = ok(await sample.admin.post("/api/items", { sku: "IN-SHOPIFY", name: "In Shopify", priceCents: 2100 })).body;
    const inactive = ok(await sample.admin.post("/api/items", { sku: "INACT-1", name: "Inactive Item", priceCents: 1000 })).body;
    ok(await sample.admin.put(`/api/items/${inactive.id}`, { isActive: false }));
    ok(await sample.admin.post("/api/bundles", {
      sku: "BND-1", name: "Bundle Item", priceCents: 4000, components: [{ itemId: eligible.id, qty: 1 }],
    }));
    await db.channelLink.create({ data: { connectionId, kind: "ITEM", externalId: "gid://shopify/ProductVariant/888", localId: linked.id } });

    graph.mockImplementation(async (query: string, vars: { query: string }) => {
      // One batched search for every unlinked SKU, not one call per item.
      expect(query).toContain("query ChannelLinkSkus");
      return {
        productVariants: {
          nodes: vars.query.includes(JSON.stringify("IN-SHOPIFY"))
            ? [{ id: "gid://shopify/ProductVariant/999", sku: "IN-SHOPIFY" }, { id: "gid://shopify/ProductVariant/998", sku: "IN-SHOPIFY-2" }]
            : [],
          pageInfo: { hasNextPage: false },
        },
      };
    });

    const res = await app.inject({
      method: "GET",
      url: `/api/channels/${connectionId}/products/candidates`,
      headers: { "x-profile": String(sample.profiles.admin.id) },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual([{ id: eligible.id, sku: "ELIG-1", name: "Eligible Item", priceCents: 2500 }]);
    expect(graph).toHaveBeenCalledTimes(1);
    expect(res.json().some((r: { id: number }) => r.id === unpriced.id)).toBe(false);
    expect(await db.channelLink.findFirst({ where: { connectionId, kind: "ITEM", localId: shopifyMatched.id } }))
      .toMatchObject({ externalId: "gid://shopify/ProductVariant/999" });
  });

  it("renders Create products in Shopify with Draft guidance, item checkboxes, and a disabled button when nothing is ticked", () => {
    const channel = {
      id: connectionId, kind: "SHOPIFY" as const, shopDomain: "test-store.myshopify.com",
      clientId: "fake", enabled: true, defaultWarehouseId: sample.ids.warehouse,
    };
    const html = renderUi(createElement(SalesChannels), (qc) => {
      qc.setQueryData(["sales-channels"], [channel]);
      qc.setQueryData(["warehouses"], [{ id: sample.ids.warehouse, code: "MAIN", name: "Main", isSample: false }]);
      qc.setQueryData(["sales-channels", connectionId, "locations"], [{ id: locationId, name: "Main", warehouseId: sample.ids.warehouse }]);
      qc.setQueryData(["sales-channels", connectionId, "events"], []);
      qc.setQueryData(["sales-channels", connectionId, "product-candidates"], [
        { id: 10, sku: "SKU-ONE", name: "Widget One", priceCents: 1995 },
        { id: 11, sku: "SKU-TWO", name: "Widget Two", priceCents: 2500 },
      ]);
    });

    expect(html).toContain("Create products in Shopify");
    expect(html).toContain("New products start as Draft, so they are not for sale until you publish them in Shopify");
    expect(html).toContain("photos and descriptions");
    expect(html).toContain("SKU-ONE");
    expect(html).toContain("Widget One");
    expect(html).toContain("SKU-TWO");
    expect(html).toContain("Select all items");
    expect(html).toContain("Select SKU-ONE");
    expect(html).toContain("Select SKU-TWO");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*Create draft products/);
  });

  it("documents draft product creation and title/price sync in the help guides", () => {
    expect(help("sales-channels.md")).toMatch(/New products start as \*\*Draft\*\*, so they are not for sale until you publish them in Shopify/);
    expect(help("sales-channels.md")).toMatch(/changing its name or sale price in Profit\.Doctor overwrites the Shopify product title or variant price/);
    expect(help("shopify-test-guide.md")).toMatch(/## 8\. Create a draft product/);
    expect(help("shopify-test-guide.md")).toMatch(/status \*\*Draft\*\*/);
  });
});
