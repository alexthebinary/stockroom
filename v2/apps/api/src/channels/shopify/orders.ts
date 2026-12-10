import { State } from "@pi/domain";
import { z } from "zod";
import { audit } from "../../audit";
import type { Tx } from "../../db";
import type { ChannelConnection, ChannelEvent } from "../../generated/prisma/client";
import { createSalesOrder, invoiceSalesOrder, payCustomerInvoice, salesTotals } from "../../routes/sales";
import { lockOrder } from "../../sales-state";
import { shopifyGid } from "./client";

const money = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).transform((value) => Math.round(Number(value) * 100));
const id = z.union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^[1-9]\d*$/)]);
const optionalText = z.string().trim().nullish();
const orderIdFields = { id: id.optional(), admin_graphql_api_id: z.string().regex(/^gid:\/\/shopify\/Order\/[1-9]\d*$/).optional() };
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
  total_tax: money.default(0),
  total_shipping_price_set: z.object({ shop_money: z.object({ amount: money }) }).optional(),
  shipping_lines: z.array(z.object({ price: money, discounted_price: money.optional() })).default([]),
  line_items: z.array(z.object({
    sku: optionalText,
    variant_id: id.nullish(),
    quantity: z.number().int().positive().max(1_000_000),
    price: money,
    total_discount: money.default(0),
    discount_allocations: z.array(z.object({ amount: money })).default([]),
  })).min(1),
});

export class ParkChannelEvent extends Error {}

function orderGid(order: { id?: string | number; admin_graphql_api_id?: string }) {
  if (order.admin_graphql_api_id) return order.admin_graphql_api_id;
  if (order.id) return shopifyGid("Order", order.id);
  throw new ParkChannelEvent("The Shopify order ID is missing");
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
  const actor = "Shopify";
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
  if (event.topic === "orders/cancelled") {
    if (!link) throw new ParkChannelEvent("The cancelled Shopify order has no local order link");
    await lockOrder(tx, link.localId);
    const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: link.localId }, include: { lines: true, invoices: true } });
    if (order.lifecycle === State.soLifecycle.CANCELED) return;
    if (order.lines.some((line) => line.qtyShipped > 0)) throw new ParkChannelEvent("The Shopify order has already shipped");
    if (order.invoices.some((invoice) => invoice.status === State.customerInvoice.POSTED)) {
      throw new ParkChannelEvent("The Shopify order has a posted invoice. Review its payment and credit before cancelling");
    }
    await tx.salesOrder.update({ where: { id: order.id }, data: { lifecycle: State.soLifecycle.CANCELED } });
    await audit(tx, actor, "so.cancelled", "SalesOrder", order.id);
    return;
  }
  if (link) return;
  const order = paidOrder.parse(event.payload);
  const company = await tx.company.findUnique({ where: { id: 1 }, select: { currency: true } });
  if (order.currency && order.currency !== (company?.currency ?? "USD")) {
    throw new ParkChannelEvent(`Shopify order currency ${order.currency} differs from the company currency`);
  }
  let warehouseId = connection.defaultWarehouseId;
  if (order.location_id != null) {
    const externalLocationId = shopifyGid("Location", order.location_id);
    const location = await tx.channelLocationMap.findUnique({ where: { connectionId_externalLocationId: { connectionId, externalLocationId } } });
    if (!location) throw new ParkChannelEvent(`Unmapped Shopify location: ${externalLocationId}`);
    warehouseId = location.warehouseId;
  }
  if (!warehouseId) throw new ParkChannelEvent("No Shopify location or default warehouse is configured");

  const indexed = new Map<string, { itemId: number; qtyOrdered: number; amountCents: number }>();
  const variantIds = new Map<string, number>();
  for (const line of order.line_items) {
    if (!line.sku) throw new ParkChannelEvent("A Shopify line is missing a SKU");
    const item = await tx.item.findUnique({ where: { sku: line.sku } });
    if (!item) throw new ParkChannelEvent(`Unknown SKU: ${line.sku}`);
    const prior = indexed.get(line.sku);
    const qtyOrdered = line.quantity + (prior?.qtyOrdered ?? 0);
    const allocated = line.discount_allocations.reduce((sum, { amount }) => sum + amount, 0);
    const amountCents = (prior?.amountCents ?? 0) + line.price * line.quantity - (allocated || line.total_discount);
    if (amountCents < 0 || amountCents > 2_147_483_647 || qtyOrdered > 2_147_483_647) {
      throw new ParkChannelEvent(`Invalid quantity or price for SKU: ${line.sku}`);
    }
    indexed.set(line.sku, { itemId: item.id, qtyOrdered, amountCents });
    if (line.variant_id) {
      const variant = shopifyGid("ProductVariant", line.variant_id);
      if (variantIds.has(variant) && variantIds.get(variant) !== item.id) {
        throw new ParkChannelEvent(`Shopify variant ${variant} carries multiple SKUs`);
      }
      variantIds.set(variant, item.id);
    }
  }
  const lines = [...indexed.values()].map(({ itemId, qtyOrdered, amountCents }) => ({
    itemId, qtyOrdered, unitPriceCents: Math.round(amountCents / qtyOrdered),
  }));
  const shippingCents = order.total_shipping_price_set?.shop_money.amount ??
    order.shipping_lines.reduce((sum, line) => sum + (line.discounted_price ?? line.price), 0);
  const subtotalCents = lines.reduce((sum, line) => sum + line.qtyOrdered * line.unitPriceCents, 0);
  const taxableCents = subtotalCents + shippingCents;
  const taxRateBps = taxableCents === 0 ? 0 : Math.min(10000, Math.round(order.total_tax * 10000 / taxableCents));
  if (salesTotals(subtotalCents, shippingCents, taxRateBps).totalCents > 2_147_483_647) {
    throw new ParkChannelEvent("The Shopify order exceeds the supported invoice total");
  }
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
  if (Math.abs(order.total_price - invoice.totalCents) > 1) {
    return `Shopify total ${order.total_price} cents; posted invoice ${invoice.totalCents} cents`;
  }
}
