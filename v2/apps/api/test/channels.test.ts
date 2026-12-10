import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";
import { Companies } from "../src/companies";
import { drainChannelEvents } from "../src/channels/worker";
import { shopifyClient, verifyShopifyHmac } from "../src/channels/shopify/client";
import { expectBooksSound, sampleCompany, testDb } from "./helpers";

const graph = vi.hoisted(() => vi.fn());
vi.mock("../src/channels/shopify/client", async (original) => ({
  ...await original<typeof import("../src/channels/shopify/client")>(),
  clientFor: () => ({ graph }),
}));

const domain = "test-store.myshopify.com";
const secret = "fake-channel-webhook-secret";
const signature = (raw: string) => createHmac("sha256", secret).update(raw).digest("base64");

// Adapted from the Shopify orders/paid example payload for the sample catalog.
const paidPayload = {
  id: "820982911946154508", admin_graphql_api_id: "gid://shopify/Order/820982911946154508", name: "#1001", currency: "USD",
  processed_at: "2026-01-15T10:11:12Z", location_id: null, financial_status: "paid",
  contact_email: "buyer@example.test", customer: { id: 987, first_name: "Test", last_name: "Buyer", email: "buyer@example.test" },
  total_price: "24.15", total_tax: "1.15",
  total_shipping_price_set: { shop_money: { amount: "3.00", currency_code: "USD" } },
  line_items: [{ id: 81, sku: "SAMPLE-WIDGET", variant_id: 42, quantity: 2, price: "10.00", total_discount: "0.00" }],
};

describe("Shopify channel", () => {
  let app: ReturnType<typeof buildApp>;
  let sample: Awaited<ReturnType<typeof sampleCompany>>;
  let connectionId: string;
  const locationId = "gid://shopify/Location/555";
  const inventoryItemId = "gid://shopify/InventoryItem/42";
  const body = JSON.stringify(paidPayload, null, 2).replace('"id": "820982911946154508"', '"id": 820982911946154508');

  beforeEach(async () => {
    graph.mockReset();
    vi.stubEnv("SHOPIFY_CHANNEL_TEST_SECRET", secret);
    sample = await sampleCompany();
    const opening = await sample.admin.post("/api/adjustments", {
      itemId: sample.ids.widget, warehouseId: sample.ids.warehouse, qty: 10, unitCostCents: 500, reason: "Channel opening stock",
    });
    expect(opening.status, JSON.stringify(opening.body)).toBe(200);
    const db = testDb();
    const connection = await db.channelConnection.create({
      data: {
        kind: "SHOPIFY", shopDomain: domain, clientId: "fake", secretRef: "SHOPIFY_CHANNEL_TEST_SECRET",
        defaultWarehouseId: sample.ids.warehouse, locations: { create: { warehouseId: sample.ids.warehouse, externalLocationId: locationId } },
      },
    });
    connectionId = connection.id;
    app = buildApp({ db, reader: null });
  });

  afterEach(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  function deliver(raw = body, hmac = signature(raw), eventId = "webhook-one", company = "main", id = connectionId, topic = "orders/paid") {
    return app.inject({
      method: "POST", url: `/api/channels/${company}/${id}/webhook`, payload: raw,
      headers: {
        "content-type": "application/json", "x-shopify-hmac-sha256": hmac, "x-shopify-shop-domain": domain,
        "x-shopify-topic": topic, "x-shopify-webhook-id": eventId,
      },
    });
  }

  async function waitEvent(externalId: string, status: "DONE" | "PARKED" | "FAILED" = "DONE") {
    return vi.waitFor(async () => {
      const event = await testDb().channelEvent.findFirst({ where: { connectionId, externalId } });
      expect(event, event?.error ?? "event missing").toMatchObject({ status });
      return event!;
    }, { timeout: 6_000, interval: 30 });
  }

  function cancel() {
    const raw = JSON.stringify({ id: paidPayload.id });
    return deliver(raw, signature(raw), "cancelled", "main", connectionId, "orders/cancelled");
  }

  it("verifies the raw body, authenticates without a profile and books one paid order across replays", async () => {
    const db = testDb();
    expect(verifyShopifyHmac(Buffer.from(body), signature(body), secret)).toBe(true);
    expect((await deliver(body, signature("unrelated"))).statusCode).toBe(401);
    expect((await deliver(body + " ", signature(body))).statusCode).toBe(401);
    expect((await deliver(body, "nonsense")).statusCode).toBe(401);
    expect(await db.channelEvent.count()).toBe(0);
    expect((await deliver(body, signature(body), "unknown", "co_999")).statusCode).toBe(404);
    expect((await deliver(body, signature(body), "unknown", "main", "missing")).statusCode).toBe(404);
    const deliveries = await Promise.all([deliver(), deliver()]);
    expect(deliveries.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    const event = await waitEvent("webhook-one");
    expect(event.attempts).toBe(1);
    const secondId = "different-delivery-id";
    expect((await deliver(body, signature(body), secondId)).statusCode).toBe(200);
    await waitEvent(secondId);
    const orders = await db.salesOrder.findMany({ where: { createdBy: "Shopify" }, include: { lines: true, invoices: { include: { payments: true } } } });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      paymentStatus: "PAID", invoicingStatus: "INVOICED", shippingStatus: "NOT_SHIPPED", shippingCents: 300,
      lines: [{ itemId: sample.ids.widget, qtyOrdered: 2, unitPriceCents: 1000 }],
      invoices: [{ taxCents: 115, totalCents: 2415, payments: [{ method: "SHOPIFY", amountCents: 2415, paidAt: new Date(paidPayload.processed_at) }] }],
    });
    expect(await db.channelEvent.count({ where: { direction: "IN" } })).toBe(2);
    await expectBooksSound();
  });

  it("parks unknown SKUs and unmapped explicit locations without creating orders", async () => {
    const unknown = JSON.stringify({ ...paidPayload, line_items: [{ ...paidPayload.line_items[0], sku: "UNKNOWN-SKU" }] });
    expect((await deliver(unknown)).statusCode).toBe(200);
    expect((await waitEvent("webhook-one", "PARKED")).error).toContain("Unknown SKU: UNKNOWN-SKU");
    const unmapped = JSON.stringify({ ...paidPayload, location_id: 999 });
    expect((await deliver(unmapped, signature(unmapped), "unmapped")).statusCode).toBe(200);
    expect((await waitEvent("unmapped", "PARKED")).error).toContain("Unmapped Shopify location");
    expect(await testDb().salesOrder.count({ where: { createdBy: "Shopify" } })).toBe(0);
    expect(await testDb().channelLink.count()).toBe(0);
  });

  it("parks a total mismatch before posting and reuses the linked customer on valid orders", async () => {
    const mismatch = JSON.stringify({ ...paidPayload, total_price: "25.00" });
    expect((await deliver(mismatch)).statusCode).toBe(200);
    expect((await waitEvent("webhook-one", "PARKED")).error).toContain("Shopify's order total does not match");
    expect(await testDb().salesOrder.count()).toBe(0);
    expect(await testDb().customerInvoice.count()).toBe(0);
    expect(await testDb().customerPayment.count()).toBe(0);

    expect((await deliver(body, signature(body), "corrected-order")).statusCode).toBe(200);
    await waitEvent("corrected-order");
    const next = JSON.stringify({
      ...paidPayload, id: 12346, admin_graphql_api_id: "gid://shopify/Order/12346",
      customer: { ...paidPayload.customer, email: "updated@example.test" },
    });
    expect((await deliver(next, signature(next), "second-order")).statusCode).toBe(200);
    await waitEvent("second-order");
    const orders = await testDb().salesOrder.findMany({ where: { createdBy: "Shopify" } });
    expect(orders).toHaveLength(2);
    expect(orders.every(({ paymentStatus }) => paymentStatus === "PAID")).toBe(true);
    expect(new Set(orders.map(({ customerId }) => customerId)).size).toBe(1);
  });

  it.each([
    {
      label: "a discount that cannot be divided across units",
      payload: {
        total_price: "29.00", total_tax: "0.00", total_shipping_price_set: undefined,
        line_items: [{ ...paidPayload.line_items[0], quantity: 3, discount_allocations: [{ amount: "1.00" }] }],
      },
      reason: "Shopify's discounted price cannot be split evenly across units",
    },
    {
      label: "prices that include tax",
      payload: { total_price: "23.00", taxes_included: true },
      reason: "Shopify prices include tax",
    },
    {
      label: "tax that cannot be reproduced by a rate",
      payload: {
        total_price: "1000.01", total_tax: "0.01", total_shipping_price_set: undefined,
        line_items: [{ ...paidPayload.line_items[0], quantity: 2, price: "500.00" }],
      },
      reason: "Profit.Doctor cannot match Shopify's tax to the cent",
    },
    {
      label: "a current total that differs from the original",
      payload: { current_total_price: "21.00" },
      reason: "Shopify's current total differs from the original total",
    },
  ])("parks $label without posting", async ({ payload, reason }) => {
    const db = testDb();
    expect((await deliver(JSON.stringify({ ...paidPayload, ...payload }))).statusCode).toBe(200);
    expect((await waitEvent("webhook-one", "PARKED")).error).toContain(reason);
    expect(await db.salesOrder.count()).toBe(0);
    expect(await db.customerInvoice.count()).toBe(0);
    expect(await db.customerPayment.count()).toBe(0);
  });

  it("posts discounted items, net shipping and exact tax with a payment equal to the invoice", async () => {
    const raw = JSON.stringify({
      ...paidPayload, total_price: "20.74", current_total_price: "20.74", total_tax: undefined,
      tax_lines: [{ price: "0.74" }],
      shipping_lines: [{ price: "3.00", discounted_price: "3.00", discount_allocations: [{ amount: "1.00" }] }],
      line_items: [{ ...paidPayload.line_items[0], discount_allocations: [{ amount: "2.00" }] }],
    });
    expect((await deliver(raw)).statusCode).toBe(200);
    await waitEvent("webhook-one");
    const order = await testDb().salesOrder.findFirstOrThrow({
      where: { createdBy: "Shopify" }, include: { lines: true, invoices: { include: { lines: true, payments: true } } },
    });
    expect(order).toMatchObject({
      shippingCents: 200, lines: [{ qtyOrdered: 2, unitPriceCents: 900 }],
      invoices: [{ subtotalCents: 1800, shippingCents: 200, taxCents: 74, totalCents: 2074,
        lines: [{ amountCents: 1800 }], payments: [{ method: "SHOPIFY", amountCents: 2074 }] }],
    });
    expect(order.invoices[0]!.payments[0]!.amountCents).toBe(order.invoices[0]!.totalCents);
    await expectBooksSound();
  });

  it("rejects a second Shopify location for the same warehouse", async () => {
    const map = (locationId: string, warehouseId: number | null) => app.inject({
      method: "PUT", url: `/api/channels/${connectionId}/location-map`,
      headers: { "x-profile": String(sample.profiles.admin.id) }, payload: { locationId, warehouseId },
    });
    const otherLocation = "gid://shopify/Location/556";
    expect((await map(locationId, sample.ids.warehouse)).statusCode).toBe(200);
    const duplicate = await map(otherLocation, sample.ids.warehouse);
    expect(duplicate.statusCode, duplicate.body).toBe(400);
    expect(duplicate.json().error).toBe("This warehouse is already mapped to another Shopify location.");
    expect(await testDb().channelLocationMap.count({ where: { connectionId } })).toBe(1);
    expect((await map(locationId, null)).statusCode).toBe(200);
    expect((await map(otherLocation, sample.ids.warehouse)).statusCode).toBe(200);
  });

  it("remembers a Shopify cancellation that arrives before the paid order", async () => {
    expect((await cancel()).statusCode).toBe(200);
    await vi.waitFor(async () => {
      expect((await testDb().channelEvent.findFirst({ where: { connectionId, externalId: "cancelled" } }))?.status)
        .toMatch(/^(DONE|PARKED)$/);
    });
    expect((await deliver()).statusCode).toBe(200);
    expect((await waitEvent("webhook-one", "PARKED")).error).toBe("The Shopify order was cancelled");
    expect(await testDb().salesOrder.count()).toBe(0);
    expect(await testDb().customerInvoice.count()).toBe(0);
    expect(await testDb().customerPayment.count()).toBe(0);
  });

  it("refuses to ship a paid Shopify order while its cancellation needs review", async () => {
    const db = testDb();
    expect((await deliver()).statusCode).toBe(200);
    await waitEvent("webhook-one");
    const order = await db.salesOrder.findFirstOrThrow({ where: { createdBy: "Shopify" } });
    expect((await cancel()).statusCode).toBe(200);
    expect((await waitEvent("cancelled", "PARKED")).error).toContain("posted invoice");
    const shipment = await app.inject({
      method: "POST", url: `/api/sales-orders/${order.id}/ship`,
      headers: { "x-profile": String(sample.profiles.admin.id) }, payload: {},
    });
    expect(shipment.statusCode, shipment.body).toBe(409);
    expect(shipment.json().error).toBe("The Shopify order was cancelled. Review the cancellation before shipping.");
    expect(await db.salesOrderLine.findFirst({ where: { salesOrderId: order.id } })).toMatchObject({ qtyShipped: 0 });
    expect(await db.customerInvoice.findFirst({ where: { salesOrderId: order.id } })).toMatchObject({ status: "POSTED", paidCents: 2415 });
    expect(await db.channelEvent.count({ where: { topic: "order.fulfill" } })).toBe(0);
    await expectBooksSound();
  });

  it("registers the company-qualified webhook URL for every Shopify topic", async () => {
    vi.stubEnv("CHANNEL_WEBHOOK_BASE_URL", "https://shop.example.test");
    graph.mockResolvedValueOnce({ webhookSubscriptions: { nodes: [] } });
    graph.mockResolvedValue({ webhookSubscriptionCreate: { userErrors: [] } });
    const response = await app.inject({
      method: "POST", url: `/api/channels/${connectionId}/subscribe`, headers: { "x-profile": String(sample.profiles.admin.id) },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(graph.mock.calls.slice(1).map(([, variables]) => variables)).toEqual(
      ["ORDERS_PAID", "ORDERS_CANCELLED", "REFUNDS_CREATE"].map((topic) => ({
        topic, subscription: { uri: `https://shop.example.test/api/channels/main/${connectionId}/webhook`, format: "JSON" },
      })),
    );
  });

  it("retains the local shipment after a Shopify failure and retries it without tracking", async () => {
    const db = testDb();
    expect((await deliver()).statusCode).toBe(200);
    await waitEvent("webhook-one");
    const order = await db.salesOrder.findFirstOrThrow({ where: { createdBy: "Shopify" } });
    const pageInfo = { hasNextPage: false };
    const lookup = { order: { fulfillmentOrders: { pageInfo, nodes: [{
      id: "gid://shopify/FulfillmentOrder/4", status: "OPEN", assignedLocation: { location: { id: locationId } },
      lineItems: { pageInfo, nodes: [{ id: "gid://shopify/FulfillmentOrderLineItem/5", sku: "SAMPLE-WIDGET", remainingQuantity: 2 }] },
    }] } } };
    graph.mockResolvedValueOnce(lookup).mockRejectedValueOnce(new Error("Temporary Shopify error"))
      .mockResolvedValueOnce(lookup).mockResolvedValueOnce({ fulfillmentCreateV2: {
        fulfillment: { id: "gid://shopify/Fulfillment/6" }, userErrors: [],
      } });
    const ship = await app.inject({
      method: "POST", url: `/api/sales-orders/${order.id}/ship`, headers: { "x-profile": String(sample.profiles.admin.id) },
      payload: {},
    });
    expect(ship.statusCode, ship.body).toBe(200);
    const externalId = `shipment:${ship.json().docNumber}`;
    // Keep inventory work separate here. The next test exercises the real timer.
    await db.channelEvent.updateMany({ where: { topic: "stock.push" }, data: { runAfter: new Date(Date.now() + 60_000) } });
    await drainChannelEvents(db);
    const failure = await waitEvent(externalId, "FAILED");
    expect(failure.error).toBe("Temporary Shopify error");
    expect(await db.salesOrder.findUnique({ where: { id: order.id } })).toMatchObject({ shippingStatus: "SHIPPED", paymentStatus: "PAID" });

    const retry = await app.inject({
      method: "POST", url: `/api/channels/${connectionId}/events/${failure.id}/retry`,
      headers: { "x-profile": String(sample.profiles.admin.id) },
    });
    expect(retry.statusCode, retry.body).toBe(200);
    await drainChannelEvents(db);
    expect((await waitEvent(externalId)).attempts).toBe(2);
    for (const index of [1, 3]) expect(graph.mock.calls[index]?.[1].fulfillment).not.toHaveProperty("trackingInfo");
  });

  it("pushes a shipment with trimmed tracking and debounces absolute stock through the outbox", async () => {
    const db = testDb();
    const calls = { stock: [] as Record<string, unknown>[], fulfillment: [] as Record<string, unknown>[], order: [] as string[] };
    graph.mockImplementation(async (query: string, variables: Record<string, unknown>) => {
      const pageInfo = { hasNextPage: false };
      if (query.includes("query ChannelVariant")) return {
        // Not yet stocked at the location: Shopify would ignore the quantity, so the push must stock it first.
        productVariants: { pageInfo, nodes: [{ id: "gid://shopify/ProductVariant/42", sku: "SAMPLE-WIDGET", inventoryItem: { id: inventoryItemId, inventoryLevel: null } }] },
      };
      if (query.includes("inventoryActivate")) {
        expect(query).toContain("@idempotent(key: $key)");
        expect(variables).toMatchObject({ item: inventoryItemId, location: locationId });
        calls.order.push("activate");
        return { inventoryActivate: { userErrors: [] } };
      }
      if (query.includes("inventorySetQuantities")) {
        expect(query).toContain("@idempotent(key: $key)");
        calls.order.push("set");
        calls.stock.push(variables);
        return { inventorySetQuantities: { userErrors: [] } };
      }
      if (query.includes("query ChannelFulfillmentOrders")) return {
        order: { fulfillmentOrders: { pageInfo, nodes: [{
          id: "gid://shopify/FulfillmentOrder/4", status: "OPEN", assignedLocation: { location: { id: locationId } },
          lineItems: { pageInfo, nodes: [{ id: "gid://shopify/FulfillmentOrderLineItem/5", sku: "SAMPLE-WIDGET", remainingQuantity: 2 }] },
        }] } },
      };
      if (query.includes("fulfillmentCreateV2")) {
        calls.fulfillment.push(variables);
        return { fulfillmentCreateV2: { fulfillment: { id: "gid://shopify/Fulfillment/6" }, userErrors: [] } };
      }
      throw new Error("Unexpected Shopify call");
    });
    expect((await deliver()).statusCode).toBe(200);
    await waitEvent("webhook-one");
    const order = await db.salesOrder.findFirstOrThrow({ where: { createdBy: "Shopify" } });
    for (const qty of [1, 2]) {
      const change = await app.inject({
        method: "POST", url: "/api/adjustments", headers: { "x-profile": String(sample.profiles.admin.id) },
        payload: { itemId: sample.ids.widget, warehouseId: sample.ids.warehouse, qty, unitCostCents: 500, reason: "Channel stock test" },
      });
      expect(change.statusCode, change.body).toBe(200);
    }
    expect(await db.channelEvent.count({ where: { topic: "stock.push" } })).toBe(1);
    const ship = await app.inject({
      method: "POST", url: `/api/sales-orders/${order.id}/ship`, headers: { "x-profile": String(sample.profiles.admin.id) },
      payload: { tracking: { number: " 123abc ", company: " UPS ", url: " https://example.test/track " } },
    });
    expect(ship.statusCode, ship.body).toBe(200);
    await app.listen({ host: "127.0.0.1", port: 0 });
    await waitEvent(`shipment:${ship.json().docNumber}`);
    await waitEvent(`${sample.ids.widget}:${locationId}`);
    expect(calls.fulfillment).toEqual([{ fulfillment: {
      notifyCustomer: false, trackingInfo: { number: "123abc", company: "UPS", url: "https://example.test/track" },
      lineItemsByFulfillmentOrder: [{
        fulfillmentOrderId: "gid://shopify/FulfillmentOrder/4",
        fulfillmentOrderLineItems: [{ id: "gid://shopify/FulfillmentOrderLineItem/5", quantity: 2 }],
      }],
    } }]);
    const balance = await db.stockBalance.findUniqueOrThrow({ where: { itemId_warehouseId: { itemId: sample.ids.widget, warehouseId: sample.ids.warehouse } } });
    expect(calls.stock).toEqual([{ key: expect.any(String), input: {
      name: "available", reason: "correction", referenceDocumentUri: expect.any(String),
      quantities: [{ inventoryItemId, locationId, quantity: balance.onHand - balance.reserved, changeFromQuantity: null }],
    } }]);
    expect(calls.order).toEqual(["activate", "set"]);
    await expectBooksSound();
  });
});

it("uses the company in the webhook path even with a conflicting header", async () => {
  const db = testDb();
  const companies = new Companies(db, process.env.TEST_DATABASE_URL!);
  const company = await companies.create("Webhook tenant");
  const app = buildApp({ db, reader: null, companies });
  vi.stubEnv("SHOPIFY_CHANNEL_TEST_SECRET", secret);
  try {
    const other = companies.dbFor(company.id)!;
    const connection = await other.channelConnection.create({ data: {
      kind: "SHOPIFY", shopDomain: domain, clientId: "fake", secretRef: "SHOPIFY_CHANNEL_TEST_SECRET",
    } });
    const payload = JSON.stringify(paidPayload);
    const response = await app.inject({
      method: "POST", url: `/api/channels/${company.id}/${connection.id}/webhook`, payload,
      headers: {
        "x-company": "co_999999", "content-type": "application/json", "x-shopify-hmac-sha256": signature(payload),
        "x-shopify-shop-domain": domain, "x-shopify-topic": "orders/paid", "x-shopify-webhook-id": "isolated",
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(await other.channelEvent.count({ where: { externalId: "isolated" } })).toBe(1);
    expect(await db.channelEvent.count({ where: { externalId: "isolated" } })).toBe(0);
  } finally {
    await app.close();
    await companies.remove(company.id);
    vi.unstubAllEnvs();
  }
});

it("caches the Shopify token and renews once on a 401", async () => {
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ access_token: "first", expires_in: 86400 }))
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ access_token: "second", expires_in: 86400 }))
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }));
  const client = shopifyClient({ shopDomain: domain, clientId: "oauth-test-id", clientSecret: secret, apiVersion: "2026-10" }, send);
  await expect(client.graph("{ shop { name } }")).resolves.toEqual({ ok: true });
  await expect(client.graph("{ shop { name } }")).resolves.toEqual({ ok: true });
  expect(send.mock.calls.map(([url]) => String(url).split("/admin/")[1])).toEqual([
    "oauth/access_token", "api/2026-10/graphql.json", "api/2026-10/graphql.json", "oauth/access_token", "api/2026-10/graphql.json",
  ]);
  expect(new Headers(send.mock.calls[4]?.[1]?.headers).get("X-Shopify-Access-Token")).toBe("second");
});
