import { DEFAULT_ROLE_ACCOUNTS, type Role, type Side } from "./accounts";
import { refuse } from "./errors";
import { assertCents, type Cents } from "./money";

/**
 * Every financial event v2 can post, and the side each of its roles takes.
 * Only bills (and, in Phase 2, invoices) and what follows from them post; a
 * purchase order never does (WMS doc).
 *
 * A negative amount flips a line to the other side, so an event whose
 * variance can go either way (a return credited above or below average cost)
 * is still one event.
 */
export const EVENTS = {
  OPENING_STOCK: { label: "Opening stock", sides: { inventoryOnHand: "DEBIT", openingEquity: "CREDIT" } },
  BILL_POSTED: { label: "Vendor bill – inventory", sides: { inventoryInbound: "DEBIT", payable: "CREDIT" } },
  RECEIPT_LANDED: { label: "Warehouse receipt", sides: { inventoryOnHand: "DEBIT", inventoryInbound: "CREDIT" } },
  WAREHOUSE_RECEIPT: { label: "Warehouse receipt", sides: {} },
  FREIGHT_IN_POSTED: {
    label: "Vendor bill – freight-in",
    sides: { inventoryInbound: "DEBIT", inventoryOnHand: "DEBIT", cogs: "DEBIT", payable: "CREDIT" },
  },
  FREIGHT_OUT_POSTED: { label: "Vendor bill – freight-out", sides: { outboundShipping: "DEBIT", payable: "CREDIT" } },
  VENDOR_PRICE_ALLOWANCE: {
    label: "Vendor price discount",
    sides: { payable: "DEBIT", inventoryInbound: "CREDIT", inventoryOnHand: "CREDIT", cogs: "CREDIT" },
  },
  PURCHASE_RETURN: {
    label: "Purchase return",
    sides: { payable: "DEBIT", inventoryOnHand: "CREDIT", inventoryInbound: "CREDIT", returnVariance: "CREDIT" },
  },
  INVENTORY_ADJUSTMENT_GAIN: { label: "Inventory adjustment – gain", sides: { inventoryOnHand: "DEBIT", adjustmentGain: "CREDIT" } },
  INVENTORY_ADJUSTMENT_LOSS: { label: "Inventory adjustment – loss", sides: { adjustmentLoss: "DEBIT", inventoryOnHand: "CREDIT" } },
  // Value moves between two items inside the same account: the old item's line is negative, so it credits.
  INVENTORY_RECLASSIFICATION: { label: "Inventory reclassification", sides: { inventoryOnHand: "DEBIT" } },
  BUNDLE_SHIPPED: { label: "Bundle shipped", sides: { cogs: "DEBIT", inventoryOnHand: "CREDIT" } },
  // Kept for sales orders that entered the earlier shipment-posting flow.
  SALES_SHIPPED: { label: "Sales shipment", sides: { inventoryOutbound: "DEBIT", inventoryOnHand: "CREDIT" } },
  WAREHOUSE_ISSUE: { label: "Warehouse issue", sides: {} },
  // Revenue splits off shipping and tax. New invoices expense owned inventory at AVCO.
  INVOICE_POSTED: {
    label: "Customer invoice",
    sides: { receivable: "DEBIT", cogs: "DEBIT", revenue: "CREDIT", shippingRevenue: "CREDIT", salesTaxPayable: "CREDIT", inventoryOnHand: "CREDIT", inventoryOutbound: "CREDIT" },
  },
  INVOICE_COSTED: { label: "Customer invoice costing", sides: { cogs: "DEBIT", inventoryOutbound: "CREDIT" } },
  // Legacy shipments expensed units in the shipment entry. Void puts that cost back in transit.
  INVOICE_UNCOSTED: { label: "Invoice void – cost back in transit", sides: { inventoryOutbound: "DEBIT", cogs: "CREDIT" } },
  CUSTOMER_PAYMENT: { label: "Customer payment", sides: { bank: "DEBIT", receivable: "CREDIT" } },
  CUSTOMER_REFUND: { label: "Customer refund", sides: { receivable: "DEBIT", bank: "CREDIT" } },
  BILL_PAYMENT: { label: "Vendor payment", sides: { payable: "DEBIT", bank: "CREDIT" } },
  VENDOR_REFUND: { label: "Vendor refund", sides: { bank: "DEBIT", payable: "CREDIT" } },
  SALES_RETURN: {
    label: "Sales return",
    sides: { salesReturns: "DEBIT", salesReturnsShipping: "DEBIT", salesTaxPayable: "DEBIT", receivable: "CREDIT", inventoryOnHand: "DEBIT", cogs: "CREDIT" },
  },
  TRANSFER_SHIPPED: { label: "Transfer shipped", sides: {} },
  TRANSFER_RECEIVED: { label: "Transfer received", sides: {} },
} as const satisfies Record<string, { label: string; sides: Partial<Record<Role, Side>> }>;

/** Documents that a screen actually posts. Their Dr/Cr lines seed the editable map. */
export const BUILTIN_DOCUMENTS = {
  "OPENING_STOCK": { name: "Opening Stock", class: "POSTING" },
  "BILL_POSTED": { name: "Vendor Bill", class: "POSTING" },
  "RECEIPT_LANDED": { name: "Legacy Receipt Reversal", class: "POSTING" },
  "WAREHOUSE_RECEIPT": { name: "Warehouse Receipt", class: "NON_POSTING" },
  "FREIGHT_IN_POSTED": { name: "Freight-in Bill", class: "POSTING" },
  "FREIGHT_OUT_POSTED": { name: "Freight-out Bill", class: "POSTING" },
  "VENDOR_PRICE_ALLOWANCE": { name: "Vendor Price Allowance", class: "POSTING" },
  "PURCHASE_RETURN": { name: "Purchase Return", class: "POSTING" },
  "INVENTORY_ADJUSTMENT_GAIN": { name: "Inventory Adjustment Gain", class: "POSTING" },
  "INVENTORY_ADJUSTMENT_LOSS": { name: "Inventory Adjustment Loss", class: "POSTING" },
  "INVENTORY_RECLASSIFICATION": { name: "Inventory Reclassification", class: "POSTING" },
  "BUNDLE_SHIPPED": { name: "Bundle Shipment", class: "POSTING" },
  "SALES_SHIPPED": { name: "Legacy Sales Shipment", class: "POSTING" },
  "WAREHOUSE_ISSUE": { name: "Warehouse Issue", class: "NON_POSTING" },
  "INVOICE_POSTED": { name: "Sales Invoice", class: "POSTING" },
  "INVOICE_COSTED": { name: "Sales Invoice Cost", class: "POSTING" },
  "INVOICE_UNCOSTED": { name: "Sales Invoice Void Cost", class: "POSTING" },
  "CUSTOMER_PAYMENT": { name: "Sales Invoice Payment", class: "POSTING" },
  "CUSTOMER_REFUND": { name: "Customer refund", class: "POSTING" },
  "BILL_PAYMENT": { name: "Vendor Bill Payment", class: "POSTING" },
  "VENDOR_REFUND": { name: "Vendor Refund", class: "POSTING" },
  "SALES_RETURN": { name: "Sales Return", class: "POSTING" },
  "TRANSFER_SHIPPED": { name: "Transfer Shipped", class: "NON_POSTING" },
  "TRANSFER_RECEIVED": { name: "Transfer Received", class: "NON_POSTING" },
} as const satisfies Record<keyof typeof EVENTS, { name: string; class: "POSTING" | "NON_POSTING" }>;

/**
 * "An individual item must be selected for every type of transaction" (GAAP
 * guide §II.3): every inventory line names its item, so stock value
 * reconciles item by item. Every payables line names its vendor, so AP
 * reconciles vendor by vendor.
 */
export const REQUIRED_DIMENSION: Partial<Record<Role, keyof Dimensions>> = {
  inventoryOnHand: "itemId",
  inventoryInbound: "itemId",
  inventoryOutbound: "itemId",
  payable: "vendorId",
  receivable: "customerId",
};

export type EventType = keyof typeof EVENTS;

export type Dimensions = { itemId?: number; vendorId?: number; customerId?: number; poLineId?: number; soLineId?: number };
export type AmountLine = Dimensions & { role: Role; amountCents: Cents; memo?: string };
export type PlannedLine = Dimensions & { role: Role; side: Side; amountCents: Cents; memo?: string };

const flip = (side: Side): Side => (side === "DEBIT" ? "CREDIT" : "DEBIT");

/** Turn role amounts into balanced, one-sided journal lines, or refuse. */
export function planEntry(event: EventType, amounts: AmountLine[]): PlannedLine[] {
  const definition = EVENTS[event];
  const sides = definition.sides as Partial<Record<Role, Side>>;
  const lines: PlannedLine[] = [];
  for (const { role, amountCents, ...rest } of amounts) {
    const side = sides[role];
    if (!side) throw refuse(`${definition.label} does not use the ${role} role`);
    assertCents(amountCents, `${role} amount`);
    if (amountCents === 0) continue;
    const dimension = REQUIRED_DIMENSION[role];
    if (dimension && rest[dimension] == null) {
      const who = dimension === "itemId" ? "item" : dimension === "customerId" ? "customer" : "vendor";
      throw refuse(`${definition.label}: every ${role} line must name its ${who}`);
    }
    lines.push({ role, side: amountCents > 0 ? side : flip(side), amountCents: Math.abs(amountCents), ...rest });
  }
  assertBalanced(lines, definition.label);
  return lines;
}

export function assertBalanced(lines: { side: Side; amountCents: Cents }[], label = "Entry") {
  const debits = lines.filter((l) => l.side === "DEBIT").reduce((s, l) => s + l.amountCents, 0);
  const credits = lines.filter((l) => l.side === "CREDIT").reduce((s, l) => s + l.amountCents, 0);
  if (debits !== credits) throw refuse(`${label} does not balance: debits ${debits} ≠ credits ${credits}`);
  if (debits === 0) throw refuse(`${label} has nothing to post`);
}

export { DEFAULT_ROLE_ACCOUNTS };
