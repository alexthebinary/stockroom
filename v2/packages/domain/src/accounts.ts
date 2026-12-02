/**
 * The chart of accounts from the GAAP guide (§III). All inventory posts to the
 * one Inventory Asset account (1200). Each inventory line is tagged with its
 * role — on hand, inbound (billed but still on its way), or outbound (shipped
 * but not yet invoiced) — and that sub-ledger is what lets the shelf value
 * reconcile to the ledger to the cent.
 */
export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
export type Side = "DEBIT" | "CREDIT";

export type AccountDef = {
  code: string;
  name: string;
  type: AccountType;
  normalSide: Side;
  /** A header only sums its children; nothing posts to it. */
  header?: boolean;
  parent?: string;
  purpose: string;
};

export const CHART: AccountDef[] = [
  { code: "1000", name: "Bank / Cash", type: "ASSET", normalSide: "DEBIT", purpose: "Customer receipts, vendor payments and cash refunds" },
  { code: "1100", name: "Accounts Receivable", type: "ASSET", normalSide: "DEBIT", purpose: "Amounts due from customers on sales invoices" },
  { code: "1200", name: "Inventory Asset", type: "ASSET", normalSide: "DEBIT", purpose: "Stock on the shelf, stock billed but not yet arrived, and stock shipped but not yet invoiced, at average landed cost" },
  { code: "2000", name: "Accounts Payable", type: "LIABILITY", normalSide: "CREDIT", purpose: "Vendor bills: inventory, freight-in and freight-out" },
  { code: "2100", name: "Sales Tax Payable", type: "LIABILITY", normalSide: "CREDIT", purpose: "Sales tax collected on products and on shipping & handling" },
  { code: "3000", name: "Opening Balance Equity", type: "EQUITY", normalSide: "CREDIT", purpose: "Offset to the opening inventory balance" },
  { code: "4000", name: "Sales Revenue", type: "INCOME", normalSide: "CREDIT", purpose: "Product sales recognised at invoicing (bill-and-hold)" },
  { code: "4050", name: "Sales Returns and Allowances", type: "INCOME", normalSide: "DEBIT", purpose: "Product credits posted on sales returns (contra-income)" },
  { code: "4060", name: "Sales Returns & Allowances – Shipping/Handling", type: "INCOME", normalSide: "DEBIT", purpose: "Shipping & handling credits posted on sales returns (contra-income)" },
  { code: "4100", name: "Shipping & Handling Revenue", type: "INCOME", normalSide: "CREDIT", purpose: "Shipping & handling charged to customers" },
  { code: "4510", name: "Sales Returns & Allowances – Shipping/Handling", type: "INCOME", normalSide: "DEBIT", purpose: "Refunded shipping & handling on full returns (contra-income)" },
  { code: "4900", name: "Inventory Adjustment Gain", type: "INCOME", normalSide: "CREDIT", purpose: "Inventory overage / found stock" },
  { code: "5000", name: "Cost of Goods Sold", type: "EXPENSE", normalSide: "DEBIT", purpose: "Cost of units sold, at average landed cost" },
  { code: "6100", name: "Outbound Shipping Expense", type: "EXPENSE", normalSide: "DEBIT", purpose: "Actual freight-out billed by third-party carriers" },
  { code: "6950", name: "Vendor Return Variance", type: "EXPENSE", normalSide: "DEBIT", purpose: "Difference between a vendor credit and the cost of the units sent back (not cost of goods sold)" },
  { code: "6900", name: "Inventory Adjustment Loss", type: "EXPENSE", normalSide: "DEBIT", purpose: "Inventory shortage / shrinkage" },
];

/**
 * A role is what a posting line MEANS ("the payable"); the account it lands in
 * is data an admin can repoint. Roles are global — repointing `bank` moves
 * every payment and refund together, so the two sides of AP can never drift
 * apart the way per-event rules allowed.
 */
export const ROLES = {
  bank: { label: "Bank / cash account" },
  payable: { label: "Accounts payable" },
  inventoryOnHand: { label: "Inventory on hand" },
  inventoryInbound: { label: "Inventory billed, in transit" },
  inventoryOutbound: { label: "Inventory shipped, not yet invoiced" },
  cogs: { label: "Cost of goods sold" },
  openingEquity: { label: "Opening balance equity" },
  outboundShipping: { label: "Outbound shipping expense" },
  returnVariance: { label: "Vendor return variance" },
  adjustmentGain: { label: "Inventory adjustment gain" },
  adjustmentLoss: { label: "Inventory adjustment loss" },
  receivable: { label: "Accounts receivable" },
  revenue: { label: "Sales revenue" },
  shippingRevenue: { label: "Shipping & handling revenue" },
  salesReturns: { label: "Sales returns and allowances" },
  salesReturnsShipping: { label: "Sales returns & allowances – shipping/handling" },
  salesTaxPayable: { label: "Sales tax payable" },
} as const;

export type Role = keyof typeof ROLES;

export const INVENTORY_ROLES = ["inventoryOnHand", "inventoryInbound", "inventoryOutbound"] as const;
export type InventoryRole = (typeof INVENTORY_ROLES)[number];

export function isInventoryRole(role: string): role is InventoryRole {
  return INVENTORY_ROLES.some((inventoryRole) => inventoryRole === role);
}

/** Initial assignments for a new chart of accounts. */
export const DEFAULT_ROLE_ACCOUNTS: Record<Role, string> = {
  bank: "1000",
  payable: "2000",
  inventoryOnHand: "1200",
  inventoryInbound: "1200",
  inventoryOutbound: "1200",
  cogs: "5000",
  openingEquity: "3000",
  outboundShipping: "6100",
  returnVariance: "6950",
  adjustmentGain: "4900",
  adjustmentLoss: "6900",
  receivable: "1100",
  revenue: "4000",
  shippingRevenue: "4100",
  salesTaxPayable: "2100",
  salesReturns: "4050",
  salesReturnsShipping: "4060",
};
