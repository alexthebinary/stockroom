import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enqueueShopifyRefund } from "../src/channels/outbox";
import { drainChannelEvents } from "../src/channels/worker";
import { inTx } from "../src/db";
import { ok, sampleCompany, testDb } from "./helpers";

const graph = vi.hoisted(() => vi.fn());
vi.mock("../src/channels/shopify/client", async (original) => ({
  ...await original<typeof import("../src/channels/shopify/client")>(),
  clientFor: () => ({ graph }),
}));

const orderId = "gid://shopify/Order/1001";
const transactionId = "gid://shopify/OrderTransaction/555";
const refundId = "gid://shopify/Refund/777";
const domain = "test-refund.myshopify.com";
const secret = "fake-shopify-refund-secret";
const review = "Shopify may have refunded this order. Check it in Shopify before retrying";
const paid = {
  admin_graphql_api_id: orderId, currency: "USD", processed_at: "2026-01-15T10:11:12Z",
  total_price: "24.15", total_tax: "1.15", shipping_lines: [{ price: "3.00" }],
  line_items: [{ sku: "SAMPLE-WIDGET", quantity: 2, price: "10.00" }],
};
const money = (amount: string) => ({ presentmentMoney: { amount, currencyCode: "USD" } });

function refundOrder(gateway: string, manualPaymentGateway: boolean, amount: string) {
  return { order: {
    netPaymentSet: money(amount),
    transactionsCount: { count: 1 },
    transactions: [{
      id: transactionId, gateway, kind: "SALE", status: "SUCCESS", manualPaymentGateway,
      amountSet: money("24.15"), parentTransaction: null as { id: string } | null,
    }],
  } };
}

const refundCalls = () => graph.mock.calls.filter(([query]) => query.includes("refundCreate("));

describe("Shopify cancellation and refund", () => {
  let sample: Awaited<ReturnType<typeof sampleCompany>>;
  let connectionId: string;
  let lookup: ReturnType<typeof refundOrder>;
  let sendRefund: () => unknown;

  beforeEach(async () => {
    graph.mockReset();
    lookup = refundOrder("bogus", false, "24.15");
    sendRefund = () => ({
      refundCreate: { userErrors: [], refund: {
        id: refundId, transactions: { nodes: [{ status: "SUCCESS" }], pageInfo: { hasNextPage: false } },
      } },
    });
    graph.mockImplementation(async (query: string) => {
      if (query.includes("refundCreate(")) return sendRefund();
      if (query.includes("ChannelRefundOrder")) return lookup;
      if (query.includes("fulfillmentOrders")) return { order: { fulfillmentOrders: { nodes: [], pageInfo: { hasNextPage: false } } } };
      throw new Error(`Unexpected Shopify query: ${query}`);
    });
    vi.stubEnv("SHOPIFY_CANCEL_REFUND_TEST_SECRET", secret);
    sample = await sampleCompany();
    ok(await sample.admin.post("/api/adjustments", {
      itemId: sample.ids.widget, warehouseId: sample.ids.warehouse, qty: 10, unitCostCents: 500, reason: "Channel opening stock",
    }));
    const connection = await testDb().channelConnection.create({
      data: {
        kind: "SHOPIFY", shopDomain: domain, clientId: "test", secretRef: "SHOPIFY_CANCEL_REFUND_TEST_SECRET",
        defaultWarehouseId: sample.ids.warehouse,
      },
    });
    connectionId = connection.id;
    await deliver("orders/paid", "paid", paid);
    await event("paid", "DONE");
  });

  afterEach(async () => {
    await sample?.admin.app.close();
    vi.unstubAllEnvs();
  });

  async function deliver(topic: string, webhookId: string, payload: unknown) {
    const raw = JSON.stringify(payload);
    const response = await sample.admin.app.inject({
      method: "POST", url: `/api/channels/main/${connectionId}/webhook`, payload: raw,
      headers: {
        "content-type": "application/json", "x-shopify-topic": topic,
        "x-shopify-webhook-id": webhookId, "x-shopify-shop-domain": domain,
        "x-shopify-hmac-sha256": createHmac("sha256", secret).update(raw).digest("base64"),
      },
    });
    expect(response.statusCode, response.body).toBe(200);
  }

  function cancel(financialStatus = "paid", webhookId = "cancelled") {
    return deliver("orders/cancelled", webhookId, { admin_graphql_api_id: orderId, financial_status: financialStatus });
  }

  async function event(externalId: string, status: string) {
    await drainChannelEvents(testDb());
    return vi.waitFor(async () => {
      const row = await testDb().channelEvent.findFirst({ where: { connectionId, externalId } });
      expect(row, row?.error ?? "event missing").toMatchObject({ status });
      return row!;
    });
  }

  async function expectVoided(reason: string) {
    const db = testDb();
    expect(await db.customerInvoice.findFirstOrThrow()).toMatchObject({ status: "VOID", paidCents: 0, voidedBy: "Shopify" });
    expect(await db.customerPayment.findFirstOrThrow()).toMatchObject({ status: "VOID", method: "SHOPIFY" });
    expect(await db.salesOrder.findFirstOrThrow()).toMatchObject({ lifecycle: "CANCELED" });
    expect(await db.stockBalance.findUniqueOrThrow({
      where: { itemId_warehouseId: { itemId: sample.ids.widget, warehouseId: sample.ids.warehouse } },
    })).toMatchObject({ onHand: 10 });
    expect(await db.auditEvent.findMany({
      where: { actor: "Shopify", action: { in: ["customerPayment.voided", "invoice.voided", "so.cancelled"] } }, orderBy: { id: "asc" },
    })).toMatchObject([
      { action: "customerPayment.voided", detail: { reason } }, { action: "invoice.voided" }, { action: "so.cancelled" },
    ]);
    expect(ok(await sample.admin.get("/api/books/check")).body).toMatchObject({ sound: true });
  }

  async function expectStillPosted() {
    expect(await testDb().customerInvoice.findFirstOrThrow()).toMatchObject({ status: "POSTED", paidCents: 2415 });
    expect(await testDb().customerPayment.findFirstOrThrow()).toMatchObject({ status: "POSTED" });
    expect(await testDb().salesOrder.findFirstOrThrow()).toMatchObject({ lifecycle: "OPEN" });
  }

  it.each(["bogus", "shopify_payments"])("refunds a cancelled %s payment once and voids the sale", async (gateway) => {
    lookup = refundOrder(gateway, false, "24.15");
    await cancel();
    const outbound = await event(`refund:${orderId}`, "DONE");
    await cancel();
    await cancel("paid", "cancelled-replayed");
    await event("cancelled-replayed", "DONE");
    expect(refundCalls()).toEqual([[expect.stringContaining("@idempotent"), {
      key: outbound.id,
      input: { orderId, notify: true, currency: "USD", shipping: { fullRefund: true },
        transactions: [{ orderId, parentId: transactionId, amount: "24.15", gateway, kind: "REFUND" }],
      },
    }]]);
    expect(await testDb().channelEvent.count({ where: { connectionId, topic: "order.refund" } })).toBe(1);
    await expectVoided(refundId);
  });

  it.each([["refunded", "24.15"], ["voided", "24.15"], ["paid", "0.00"]])(
    "voids locally when Shopify has returned the money (%s, net %s)", async (status, amount) => {
      lookup = refundOrder("bogus", false, amount);
      await cancel(status);
      await event("cancelled", "DONE");
      expect(refundCalls()).toHaveLength(0);
      expect(await testDb().channelEvent.count({ where: { connectionId, direction: "OUT" } })).toBe(0);
      await expectVoided("refunded in Shopify");
    },
  );

  it.each([["bank_deposit", true], ["gift_card", false]])("parks a %s payment", async (gateway, manual) => {
    lookup = refundOrder(gateway, manual, "24.15");
    await cancel();
    expect((await event("cancelled", "PARKED")).error).toContain(gateway);
    expect(refundCalls()).toHaveLength(0);
    await expectStillPosted();
  });

  it("parks an unknown refund and does not send again on retry", async () => {
    sendRefund = () => { throw new Error("Network timeout after send"); };
    await cancel();
    const outbound = await event(`refund:${orderId}`, "PARKED");
    expect(outbound.error).toBe(review);
    await expectStillPosted();
    ok(await sample.admin.post(`/api/channels/${connectionId}/events/${outbound.id}/retry`));
    expect((await event(outbound.externalId, "PARKED")).error).toBe(review);
    await cancel("paid", "cancelled-replayed");
    await event("cancelled-replayed", "DONE");
    expect(refundCalls()).toHaveLength(1);
    await expectStillPosted();
    lookup = refundOrder("bogus", false, "0.00");
    ok(await sample.admin.post(`/api/channels/${connectionId}/events/${outbound.id}/retry`));
    await event(outbound.externalId, "DONE");
    expect(refundCalls()).toHaveLength(1);
    await expectVoided("refunded in Shopify");
  });

  it("parks Shopify's refund rejection without voiding locally", async () => {
    sendRefund = () => ({ refundCreate: { refund: null, userErrors: [{ message: "The card cannot be refunded" }] } });
    await cancel();
    expect((await event(`refund:${orderId}`, "PARKED")).error).toBe("The card cannot be refunded");
    expect(refundCalls()).toHaveLength(1);
    await expectStillPosted();
  });

  it("refunds the remaining amount of each original charge after a partial refund", async () => {
    lookup = refundOrder("bogus", false, "19.15");
    const [first] = lookup.order.transactions;
    first!.amountSet = money("10.00");
    const captureId = "gid://shopify/OrderTransaction/556";
    lookup.order.transactions.push(
      { ...first!, id: captureId, kind: "CAPTURE", gateway: "shopify_payments", amountSet: money("14.15") },
      { ...first!, id: "gid://shopify/OrderTransaction/557", kind: "REFUND", amountSet: money("5.00"), parentTransaction: { id: transactionId } },
    );
    lookup.order.transactionsCount.count = 3;
    sendRefund = () => ({
      refundCreate: { userErrors: [], refund: {
        id: refundId, transactions: { nodes: [{ status: "SUCCESS" }, { status: "SUCCESS" }], pageInfo: { hasNextPage: false } },
      } },
    });
    await cancel();
    await event(`refund:${orderId}`, "DONE");
    expect(refundCalls()).toHaveLength(1);
    expect(refundCalls()[0]?.[1].input.transactions).toEqual([
      { orderId, parentId: transactionId, gateway: "bogus", kind: "REFUND", amount: "5" },
      { orderId, parentId: captureId, gateway: "shopify_payments", kind: "REFUND", amount: "14.15" },
    ]);
    await expectVoided(refundId);
  });

  it("parks a cancellation after shipping", async () => {
    const order = await testDb().salesOrder.findFirstOrThrow();
    ok(await sample.admin.post(`/api/sales-orders/${order.id}/ship`));
    await cancel();
    expect((await event("cancelled", "PARKED")).error).toBe("The Shopify order has already shipped");
    expect(refundCalls()).toHaveLength(0);
    await expectStillPosted();
  });

  it("rechecks shipping before sending a queued refund", async () => {
    const db = testDb();
    const order = await db.salesOrder.findFirstOrThrow();
    await inTx(db, (tx) => enqueueShopifyRefund(tx, connectionId, orderId, order.id));
    ok(await sample.admin.post(`/api/sales-orders/${order.id}/ship`));
    expect((await event(`refund:${orderId}`, "PARKED")).error).toBe("The Shopify order has already shipped");
    expect(refundCalls()).toHaveLength(0);
    await expectStillPosted();
  });

  it("still refuses to void a paid invoice through the invoice endpoint", async () => {
    const invoice = await testDb().customerInvoice.findFirstOrThrow();
    const response = ok(await sample.admin.post(`/api/customer-invoices/${invoice.id}/void`), 409);
    expect(response.body.error).toContain("has a payment, so it can't be voided");
    await expectStillPosted();
  });
});

it("documents automatic cancellation refunds", () => {
  expect(readFileSync(join(__dirname, "../../../docs/help/sales-channels.md"), "utf8")).toContain("When you cancel an invoiced Shopify order before shipping, Profit.Doctor refunds the card or digital wallet and automatically voids the invoice and payment.");
});
