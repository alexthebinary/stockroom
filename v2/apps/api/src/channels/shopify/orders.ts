import { State } from "@pi/domain";
import { z } from "zod";
import { audit } from "../../audit";
import { Prisma, type Tx } from "../../db";
import type { ChannelConnection, ChannelEvent } from "../../generated/prisma/client";
import { createSalesOrder, invoiceSalesOrder, payCustomerInvoice, salesTotals, voidCustomerInvoice, voidCustomerPayment } from "../../routes/sales";
import { lockOrder } from "../../sales-state";
import { enqueueShopifyRefund } from "../outbox";
import { clientFor, shopifyGid } from "./client";
import { getFulfillmentOrders } from "./fulfillment-orders";

const money = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).transform((value) => Math.round(Number(value) * 100));
const id = z.union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^[1-9]\d*$/)]);
const optionalText = z.string().trim().nullish();
const discountAllocations = z.array(z.object({ amount: money })).default([]);
const discountCents = (allocations: { amount: number }[]) => allocations.reduce((sum, { amount }) => sum + amount, 0);
const MAX_CENTS = 2_147_483_647;
const orderIdFields = { id: id.optional(), admin_graphql_api_id: z.string().regex(/^gid:\/\/shopify\/Order\/[1-9]\d*$/).optional() };
const cancellation = z.object({ ...orderIdFields, financial_status: z.string().nullish() });
const paidOrder = z.object({
  ...orderIdFields,
  name: optionalText,
  currency: z.string().optional(),
  processed_at: z.iso.datetime({ offset: true }).transform((date) => new Date(date)),
  location_id: id.nullish(),
  email: optionalText,
  contact_email: optionalText,
  customer: z.object({ id: id.optional(), first_name: optionalText, last_name: optionalText, email: optionalText, phone: optionalText }).nullish(),
  total_price: money,
  current_total_price: money.optional(),
  taxes_included: z.boolean().optional(),
  total_tax: money.optional(),
  tax_lines: z.array(z.object({ price: money })).default([]),
  total_shipping_price_set: z.object({ shop_money: z.object({ amount: money }) }).optional(),
  shipping_lines: z.array(z.object({
    price: money, discounted_price: money.optional(), discount_allocations: discountAllocations,
  })).default([]),
  line_items: z.array(z.object({
    sku: optionalText,
    variant_id: id.nullish(),
    quantity: z.number().int().positive().max(1_000_000),
    price: money,
    total_discount: money.default(0),
    discount_allocations: discountAllocations,
  })).min(1),
});

export class ParkChannelEvent extends Error {}

const shipped = "The Shopify order has already shipped";
const reviewInvoice = "The Shopify order has a posted invoice. Review its payment and credit before cancelling";
const shopifyActor = "Shopify";

type Client = ReturnType<typeof clientFor>;
type PresentmentMoney = { presentmentMoney: { amount: string; currencyCode: string } };
type OrderTransaction = {
  id: string; kind: string; status: string; manualPaymentGateway: boolean; gateway: string | null;
  amountSet: PresentmentMoney; parentTransaction: { id: string } | null;
};
type RefundOrder = {
  netPaymentSet: PresentmentMoney;
  transactionsCount: { count: number } | null;
  transactions: OrderTransaction[];
};

export async function readShopifyRefund(client: Client, orderId: string) {
  const { order } = await client.graph<{ order: RefundOrder | null }>(
    `query ChannelRefundOrder($id: ID!) {
      order(id: $id) {
        netPaymentSet { presentmentMoney { amount currencyCode } }
        transactionsCount { count }
        transactions(first: 100) {
          id kind status manualPaymentGateway gateway
          parentTransaction { id }
          amountSet { presentmentMoney { amount currencyCode } }
        }
      }
    }`, { id: orderId },
  );
  if (!order) throw new ParkChannelEvent("The linked Shopify order could not be found");
  if (order.transactionsCount?.count !== order.transactions.length) {
    throw new ParkChannelEvent("Shopify did not return all of the order's payment transactions");
  }
  const sales = order.transactions.filter(({ status, kind }) => status === "SUCCESS" && (kind === "SALE" || kind === "CAPTURE"));
  const unsupported = sales.find(({ manualPaymentGateway, gateway }) => manualPaymentGateway !== false || !gateway || gateway.toLowerCase() === "gift_card");
  if (unsupported) {
    throw new ParkChannelEvent(`The Shopify order has a posted invoice paid through ${unsupported.gateway || "an unknown gateway"}. Review the cancellation payment in Shopify.`);
  }
  if (order.transactions.some(({ kind, status }) => kind === "REFUND" && (status === "PENDING" || status === "AWAITING_RESPONSE"))) {
    throw new ParkChannelEvent("A Shopify refund is still pending. Check it in Shopify before retrying");
  }
  const { amount, currencyCode } = order.netPaymentSet.presentmentMoney;
  const refunds = order.transactions.filter(({ status, kind }) => status === "SUCCESS" && kind === "REFUND");
  return { sales, refunds, netPayment: new Prisma.Decimal(amount), currency: currencyCode };
}

type CancellationPayment = { id: number; invoiceId: number };

export async function lockShopifyCancellation(tx: Tx, id: number) {
  // Match the payment and invoice-void routes' invoice-then-order lock order.
  await tx.$queryRaw`SELECT id FROM "CustomerInvoice" WHERE "salesOrderId" = ${id} ORDER BY id FOR UPDATE`;
  await lockOrder(tx, id);
  return tx.salesOrder.findUniqueOrThrow({
    where: { id },
    include: { lines: true, invoices: { where: { status: State.customerInvoice.POSTED }, include: {
      payments: { where: { status: State.payment.POSTED } },
      salesReturns: { where: { status: State.salesReturn.POSTED }, select: { id: true } },
    } } },
  });
}

export function shopifyCancellationPayment(order: Awaited<ReturnType<typeof lockShopifyCancellation>>, orderId: string) {
  if (order.lines.some(({ qtyShipped }) => qtyShipped > 0)) throw new ParkChannelEvent(shipped);
  const [invoice] = order.invoices;
  if (!invoice) return;
  const [payment] = invoice.payments;
  if (order.invoices.length !== 1 || invoice.payments.length !== 1 || invoice.salesReturns.length ||
      !payment || payment.method !== "SHOPIFY" || payment.memo !== orderId ||
      payment.amountCents !== invoice.paidCents || invoice.paidCents !== invoice.totalCents) {
    throw new ParkChannelEvent(reviewInvoice);
  }
  return payment;
}

export async function cancelShopifySale(tx: Tx, orderId: number, refund?: { payment: CancellationPayment; reason: string }) {
  if (refund) {
    await voidCustomerPayment(tx, shopifyActor, refund.payment.id, refund.reason);
    await voidCustomerInvoice(tx, shopifyActor, refund.payment.invoiceId);
  }
  await tx.salesOrder.update({ where: { id: orderId }, data: { lifecycle: State.soLifecycle.CANCELED } });
  await audit(tx, shopifyActor, "so.cancelled", "SalesOrder", orderId);
}

function orderGid(order: { id?: string | number; admin_graphql_api_id?: string }) {
  if (order.admin_graphql_api_id) return order.admin_graphql_api_id;
  if (order.id) return shopifyGid("Order", order.id);
  throw new ParkChannelEvent("The Shopify order ID is missing");
}

async function salesWarehouse(tx: Tx, connection: ChannelConnection, orderId: string, locationId: string | number | null | undefined) {
  const fulfillmentOrders = await getFulfillmentOrders(clientFor(connection), orderId, "import");
  if (!fulfillmentOrders) throw new ParkChannelEvent("The Shopify order could not be found");
  if (fulfillmentOrders.pageInfo.hasNextPage) throw new ParkChannelEvent("The Shopify order has too many fulfillment assignments to check");
  if (!fulfillmentOrders.nodes.length && locationId == null) {
    if (!connection.defaultWarehouseId) throw new ParkChannelEvent("No Shopify location or default warehouse is configured");
    return connection.defaultWarehouseId;
  }

  const assignedLocations = fulfillmentOrders.nodes.length
    ? fulfillmentOrders.nodes.filter(({ status }) => status !== "CANCELLED").map(({ assignedLocation }) => assignedLocation.location?.id)
    : [shopifyGid("Location", locationId!)];
  if (!assignedLocations.length) throw new ParkChannelEvent("Shopify has no active fulfillment assignment for this order");
  const mappings = await tx.channelLocationMap.findMany({ where: { connectionId: connection.id } });
  const warehouses = new Set<number>();
  for (const location of new Set(assignedLocations)) {
    if (!location) throw new ParkChannelEvent("A Shopify fulfillment assignment is missing its location");
    const mapping = mappings.find(({ externalLocationId }) => externalLocationId === location);
    if (!mapping) throw new ParkChannelEvent(`Unmapped Shopify location ${location}. Choose a warehouse for this location.`);
    warehouses.add(mapping.warehouseId);
  }
  if (warehouses.size > 1) throw new ParkChannelEvent("Shopify assigned this order to more than one warehouse. Review where it should ship from.");
  return [...warehouses][0]!;
}

async function resolveCustomer(tx: Tx, connectionId: string, order: z.infer<typeof paidOrder>) {
  const customer = order.customer;
  const externalId = customer?.id == null ? null : shopifyGid("Customer", customer.id);
  const email = (customer?.email || order.email || order.contact_email || "").slice(0, 200);
  if (externalId || email) {
    const key = `channel-customer:${externalId ?? email.toLowerCase()}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
  }
  const link = externalId && await tx.channelLink.findUnique({
    where: { connectionId_kind_externalId: { connectionId, kind: "CUSTOMER", externalId } },
  });
  if (link) return link.localId;
  const matches = email ? await tx.customer.findMany({
    where: { email: { equals: email, mode: "insensitive" }, isActive: true }, take: 2,
  }) : [];
  if (matches.length > 1) throw new ParkChannelEvent("The Shopify email matches more than one customer");
  const name = [customer?.first_name, customer?.last_name].filter(Boolean).join(" ") || email || "Shopify customer";
  const local = matches[0] ?? await tx.customer.create({ data: { name: name.slice(0, 200), email: email || null, phone: customer?.phone?.slice(0, 40), termsDays: 0 } });
  if (externalId) await tx.channelLink.create({ data: { connectionId, externalId, kind: "CUSTOMER", localId: local.id } });
  return local.id;
}

export async function applyShopifyEvent(tx: Tx, connection: ChannelConnection, event: ChannelEvent): Promise<string | undefined> {
  const actor = shopifyActor;
  const connectionId = connection.id;
  if (event.topic === "refunds/create") {
    throw new ParkChannelEvent("Review the Shopify refund against the original invoice, inventory return and customer credit");
  }
  if (event.topic !== "orders/paid" && event.topic !== "orders/cancelled") {
    throw new ParkChannelEvent(`Unsupported Shopify topic: ${event.topic}`);
  }
  const externalId = orderGid(z.object(orderIdFields).parse(event.payload));
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`channel-order:${connectionId}:${externalId}`}, 0))::text`;
  const key = { connectionId, externalId, kind: "ORDER" as const };
  const link = await tx.channelLink.findUnique({ where: { connectionId_kind_externalId: key } });
  const cancellationKey = { connectionId, externalOrderId: externalId };
  if (event.topic === "orders/cancelled") {
    // Take the same order lock as shipping before recording the cancellation.
    const order = link && await lockShopifyCancellation(tx, link.localId);
    await tx.channelOrderCancellation.upsert({
      where: { connectionId_externalOrderId: cancellationKey },
      create: { ...cancellationKey, salesOrderId: link?.localId },
      update: { salesOrderId: link?.localId },
    });
    if (!order || order.lifecycle === State.soLifecycle.CANCELED) return;
    let refund: { payment: CancellationPayment; reason: string } | undefined;
    try {
      const payment = shopifyCancellationPayment(order, externalId);
      if (payment) {
        const shopify = await readShopifyRefund(clientFor(connection), externalId);
        const { financial_status } = cancellation.parse(event.payload);
        if (financial_status === "refunded" || financial_status === "voided" ||
            shopify.netPayment.isZero()) {
          refund = { payment, reason: "refunded in Shopify" };
        } else {
          if (!shopify.sales.length) return "Shopify did not return an eligible card or wallet payment";
          await enqueueShopifyRefund(tx, connectionId, externalId, order.id);
          return;
        }
      }
    } catch (error) {
      // Commit the shipping block even if Shopify cannot be checked right now.
      return error instanceof Error ? error.message : "The Shopify payment could not be checked";
    }
    await cancelShopifySale(tx, order.id, refund);
    return;
  }
  if (await tx.channelOrderCancellation.findUnique({ where: { connectionId_externalOrderId: cancellationKey } })) {
    throw new ParkChannelEvent("The Shopify order was cancelled");
  }
  if (link) return;
  const order = paidOrder.parse(event.payload);
  if (order.taxes_included) throw new ParkChannelEvent("Shopify prices include tax. Review the order before importing it.");
  if (order.current_total_price !== undefined && order.current_total_price !== order.total_price) {
    throw new ParkChannelEvent("Shopify's current total differs from the original total. Review the order before importing it.");
  }
  const company = await tx.company.findUnique({ where: { id: 1 }, select: { currency: true } });
  if (order.currency && order.currency !== (company?.currency ?? "USD")) {
    throw new ParkChannelEvent(`Shopify order currency ${order.currency} differs from the company currency`);
  }
  const indexed = new Map<string, { itemId: number; qtyOrdered: number; unitPriceCents: number }>();
  const variantIds = new Map<string, number>();
  for (const line of order.line_items) {
    if (!line.sku) throw new ParkChannelEvent("A Shopify line is missing a SKU");
    const item = await tx.item.findUnique({ where: { sku: line.sku } });
    if (!item) throw new ParkChannelEvent(`Unknown SKU: ${line.sku}`);
    const prior = indexed.get(line.sku);
    const qtyOrdered = line.quantity + (prior?.qtyOrdered ?? 0);
    const discount = line.discount_allocations.length ? discountCents(line.discount_allocations) : line.total_discount;
    const amountCents = line.price * line.quantity - discount;
    if (amountCents < 0 || amountCents > MAX_CENTS || qtyOrdered > 2_147_483_647) {
      throw new ParkChannelEvent(`Invalid quantity or price for SKU: ${line.sku}`);
    }
    if (amountCents % line.quantity !== 0) {
      throw new ParkChannelEvent(`Shopify's discounted price cannot be split evenly across units of ${line.sku}.`);
    }
    const unitPriceCents = amountCents / line.quantity;
    if (prior && prior.unitPriceCents !== unitPriceCents) {
      throw new ParkChannelEvent(`Shopify charged different unit prices for ${line.sku}. Review the order before importing it.`);
    }
    indexed.set(line.sku, { itemId: item.id, qtyOrdered, unitPriceCents });
    if (line.variant_id) {
      const variant = shopifyGid("ProductVariant", line.variant_id);
      if (variantIds.has(variant) && variantIds.get(variant) !== item.id) {
        throw new ParkChannelEvent(`Shopify variant ${variant} carries multiple SKUs`);
      }
      variantIds.set(variant, item.id);
    }
  }
  const lines = [...indexed.values()];
  let shippingCents = order.total_shipping_price_set?.shop_money.amount;
  if (shippingCents === undefined || order.shipping_lines.some((line) => line.discount_allocations.length || line.discounted_price !== undefined)) {
    shippingCents = order.shipping_lines.reduce((sum, line) => {
      const net = line.discount_allocations.length
        ? line.price - discountCents(line.discount_allocations)
        : line.discounted_price ?? line.price;
      if (net < 0 || net > line.price) throw new ParkChannelEvent("Review the Shopify shipping discount before importing this order.");
      return sum + net;
    }, 0);
  }
  const subtotalCents = lines.reduce((sum, line) => sum + line.qtyOrdered * line.unitPriceCents, 0);
  const taxableCents = subtotalCents + shippingCents;
  const taxCents = order.total_tax ?? order.tax_lines.reduce((sum, line) => sum + line.price, 0);
  if (taxableCents + taxCents > MAX_CENTS || order.total_price > MAX_CENTS) {
    throw new ParkChannelEvent("The Shopify order exceeds the supported invoice total");
  }
  const taxRateBps = taxableCents === 0 ? 0 : Math.min(10000, Math.round(taxCents * 10000 / taxableCents));
  const totals = salesTotals(subtotalCents, shippingCents, taxRateBps);
  if (totals.taxCents !== taxCents) {
    throw new ParkChannelEvent("Profit.Doctor cannot match Shopify's tax to the cent. Review the order before importing it.");
  }
  if (totals.totalCents !== order.total_price) {
    throw new ParkChannelEvent("Shopify's order total does not match the items, shipping and tax. Review the order before importing it.");
  }
  const warehouseId = await salesWarehouse(tx, connection, externalId, order.location_id);
  const customerId = await resolveCustomer(tx, connectionId, order);
  const salesOrder = await createSalesOrder(tx, actor, {
    customerId, warehouseId, notes: `Shopify ${order.name || externalId}`.slice(0, 2000), lines, shippingCents, taxRatePct: taxRateBps / 100,
  });
  await tx.channelLink.create({ data: { ...key, localId: salesOrder.id } });
  for (const [variant, itemId] of [...variantIds].sort(([a], [b]) => a.localeCompare(b))) {
    const variantKey = { connectionId, kind: "ITEM" as const, externalId: variant };
    const itemLink = await tx.channelLink.upsert({
      where: { connectionId_kind_externalId: variantKey }, create: { ...variantKey, localId: itemId }, update: {},
    });
    if (itemLink.localId !== itemId) throw new ParkChannelEvent(`Shopify variant ${variant} already links to another item`);
  }
  const invoice = await invoiceSalesOrder(tx, actor, salesOrder.id);
  await payCustomerInvoice(tx, actor, invoice.id, {
    method: "SHOPIFY", amountCents: invoice.totalCents, paidAt: order.processed_at, memo: externalId,
  });
}
