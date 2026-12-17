import type { HELP_PAGES } from "./help";

/**
 * What each screen is for, in a few sentences. It answers "What should I do on this screen?" at once,
 * and tells the help model which screen the person is on. Wording comes from the source page in
 * docs/help; help-cards.test.ts fails when that page changes until the guide is reviewed.
 */
export type ScreenGuide = {
  /** Shown as "On {name}" and named in the model's context. */
  name: string;
  /** Matched against the route's path; the first match wins, so more specific routes come first. */
  path: RegExp;
  /** Optional query match, for screens that are a tab of another page (Settings, Sales channels). */
  query?: RegExp;
  answer: string;
  source: typeof HELP_PAGES[number];
};

export const SCREEN_GUIDES: ScreenGuide[] = [
  { name: "Home", path: /^\/$/, source: "getting-started",
    answer: "Home shows what needs you first. Admin Home has Net position, Receive and Freight bill, money in and out, aging and Work waiting. Accounting Home starts with Review next bill when drafts wait. Warehouse Home has Quick actions for Receive, Scanner, Print label and Returns. Work waiting links straight to each job." },
  { name: "Scanner practice", path: /^\/receive\/practice/, source: "receive",
    answer: "Scanner practice lets you try the barcode scanner without changing any stock. Aim a box barcode into the white frame: a buzz and a lime frame mean it counted, orange means check the screen." },
  { name: "Receive", path: /^\/receive/, source: "receive",
    answer: "Receive is for counting a delivery at the dock. Choose the warehouse, pick the expected order or the supplier, tap Open scanner and scan each box. Check the counts, then tap Finish delivery to print the WH-IN receipt. Customer Return Receipt here takes back units customers returned." },
  { name: "New sales order", path: /^\/sales\/orders\/new/, source: "sales",
    answer: "Pick the customer and the warehouse the goods leave from, then add each item with a quantity and price. Choose a bundle under Bundle to sell it at its own price. Add optional shipping & handling, a sales tax rate and notes, then Create order. An order posts no money until it is invoiced." },
  { name: "Sales order", path: /^\/sales\/orders\/\d+/, source: "sales",
    answer: "This page shows one sales order and its invoicing, payment and shipping status. Change lines while it is open and tap Save lines. Hold Hold to create invoice to bill it, then Hold to ship remaining to ship it. Type a Tracking number and Carrier in the Shipment card first to send tracking to Shopify." },
  { name: "Sales", path: /^\/sales\/orders/, source: "sales",
    answer: "Sales lists sales orders. Use Open, Closed / cancelled or All, search and filters to find one, and New to create one. Customers is where you add or edit a customer and their addresses. Open an order to invoice, ship or cancel it." },
  { name: "Customer return", path: /^\/sales\/invoices\/\d+\/return/, source: "sales",
    answer: "Choose Receive into, the Return date and Reason, then enter the quantities under From customer custody or From shipped units. Save draft creates an RMA, which you post from Returns." },
  { name: "Invoice", path: /^\/sales\/invoices\/\d+/, source: "sales",
    answer: "This page shows one customer invoice. Enter Amount $ and hold Hold to record payment to take a payment. Return items starts a sales return. When the customer has credit, Customer refund records money paid back. Void… reverses an unpaid invoice with no posted returns." },
  { name: "Invoices", path: /^\/sales\/invoices/, source: "sales",
    answer: "Invoices opens on Unpaid when customers owe money, grouped by customer with late ranges for past-due invoices. All shows every invoice. Open an invoice number to record a payment, return items or refund a credit." },
  { name: "Returns", path: /^\/sales\/returns/, source: "sales",
    answer: "Returns lists customer returns (RMA) under All, Draft, Posted and Void. Open a draft and hold Hold to post return to write the credit. Units the customer already received wait for a warehouse receipt: use Receive return on the return or on Receive." },
  { name: "Refunds", path: /^\/sales\/refunds/, source: "sales",
    answer: "Refunds lists money paid back to customers, numbered CR-00001 and up. Open one to see the customer, amount, method, memo, the invoice credit it used and its journal entry. Choose Void… to reverse it. Record a new refund from an invoice with credit or from the customer under Customers." },
  { name: "New purchase order", path: /^\/orders\/new/, source: "getting-started",
    answer: "Pick the Vendor and Deliver to, add each Item with Qty and Unit $, then tap Create order. An order commits to buy and posts no money until its bill is posted." },
  { name: "Purchase order", path: /^\/orders\/\d+/, source: "getting-started",
    answer: "This page shows one purchase order with its lines, bills, warehouse receipts and freight bills. Enter the vendor's bill prepares its bill, and Add a freight bill starts a carrier bill for it." },
  { name: "Purchases", path: /^\/orders/, source: "getting-started",
    answer: "Purchases lists purchase orders. Use Open, Closed / cancelled or All, search and filters, and New to order from a vendor. The flow is purchase order, then vendor bill, then warehouse receipt." },
  { name: "Freight bill", path: /^\/bills\/freight/, source: "bills-payables",
    answer: "Choose Bringing stock in or Shipping to customers, pick the carrier, the amount and, for freight-in, the orders it covers, then Continue. On the draft, enter the invoice number, choose how to spread freight-in and hold Hold to post." },
  { name: "Bill", path: /^\/bills\/\d+/, source: "bills-payables",
    answer: "On a draft bill, check the vendor, invoice number, dates, quantities, prices, discounts and freight, then hold Hold to post bill. On a posted bill, Record payment pays it, Vendor credit returns units or records a discount, and Void reverses it when nothing blocks that." },
  { name: "Bills", path: /^\/bills/, source: "bills-payables",
    answer: "Bills opens on To review when drafts wait, otherwise on Unpaid, which groups what you owe by vendor and due date. Unknown items is where accounting matches scanned barcodes to items. Freight bill enters a carrier invoice." },
  { name: "Stock adjustments", path: /^\/items/, query: /tab=adjustments/, source: "items",
    answer: "Stock adjustments lists ADJ documents. Choose New adjustment for an opening stock entry, a gain, a loss or a reclassification. For a shelf count, use Scanner instead; it posts the differences as one adjustment." },
  { name: "New transfer", path: /^\/transfers\/new/, source: "items",
    answer: "Choose two different warehouses, the date and any notes, then add each item and quantity; only available stock at the source can move, and serial-tracked items need their serial numbers. Save a draft to ship later, or tick Receive now and choose Post transfer when the units are already at the destination." },
  { name: "Transfer", path: /^\/transfers/, source: "items",
    answer: "This is a transfer (TR) between two warehouses. A draft can be shipped or cancelled. Ship makes the units unavailable at both warehouses until you choose Receive at the destination. Transfers have no journal entry." },
  { name: "Transfers", path: /^\/items/, query: /tab=transfers/, source: "items",
    answer: "Transfers move stock between warehouses. Choose New transfer, pick two different warehouses and the items, save a draft, then Ship and later Receive. Tick Receive now to post both steps together. Transfers have no journal entry." },
  { name: "Warehouse receipt", path: /^\/receipts\/\d+/, source: "receive",
    answer: "This is a WH-IN warehouse receipt. It shows its type, the vendor, when and by whom it was received, a link to the purchase order or sales return it came from, and its lines. A warehouse receipt records the stock movement and posts no journal entry." },
  { name: "Labels", path: /^\/labels/, source: "items",
    answer: "This sheet prints 4 by 2 inch labels with the SKU, the name and a barcode. Add an item under Item if it is not listed yet, set Copies of each (up to 50), then choose Print." },
  { name: "Stock", path: /^\/(?:items|receipts|labels)/, source: "items",
    answer: "Stock lists every item and bundle with on hand, awaiting bill and price. Search or filter, open a row to edit it, + Add item to add one, and Views to download or upload the catalog. Tabs show Warehouse receipts, Warehouse Issues, Stock adjustments and Transfers." },
  { name: "Adjustment", path: /^\/adjustments/, source: "items",
    answer: "This is a stock adjustment (ADJ). It records an opening stock entry, a gain, a loss, a reclassification or the differences from a stock count, line by line." },
  { name: "Scanner", path: /^\/stocktake/, source: "items",
    answer: "Scanner is for counting a shelf. Choose the warehouse, scan or search each item and enter the count; each line reads short, over or ok. Review lists only the differences, and Finish count posts them as one ADJ document. Anything you did not count stays as it is." },
  { name: "Reports", path: /^\/reports/, source: "reports",
    answer: "Choose Accounting, Purchases or Inventory, then a report. Accounting has Books check, Trial balance and Journal entries. Purchases has Awaiting bill, To receive, To ship and Reorder. Inventory has Stock value, Bundles and Inventory movement. Transaction numbers open their documents." },
  { name: "Sales channels", path: /^\/settings/, query: /tab=channels/, source: "sales-channels",
    answer: "Connect Shopify here with the shop address, client ID and client secret, then Test connection. Map each Shopify location to a warehouse under Location map and choose Subscribe webhooks. Push all stock sends quantities, and Recent Shopify events shows anything that Needs review, with Retry." },
  { name: "Settings", path: /^\/settings/, source: "settings",
    answer: "Settings has Team, Warehouses & vendors, Accounts, Transaction map, Company and Sales channels. Accounts holds the chart of accounts and account assignment. Company has test companies. Sales channels connects Shopify." },
  { name: "About", path: /^\/guide/, source: "getting-started",
    answer: "About explains how Profit.Doctor works: the purchase and sales document flows, what each document does to stock and the books, and how Shopify connects. Use its contents to jump to a section." },
  { name: "Feedback", path: /^\/feedback/, source: "index",
    answer: "Feedback lists notes and questions pinned to spots in the app, and the test guides. Help questions it could not answer are saved here too, so the help pages can be improved." },
];

/** The guide for a route such as "/settings?tab=channels", or undefined when none fits. */
export function screenGuide(route: string): ScreenGuide | undefined {
  const [path = "/", query = ""] = route.split("?");
  return SCREEN_GUIDES.find((guide) => guide.path.test(path) && (!guide.query || guide.query.test(query)));
}

/** "What should I do on this screen?" and close variants; a specific question about a screen goes on to the cards. */
const SCREEN_QUESTION = [
  /^(?:what (?:should|can|do) i do|what(?:'s| is| does)|how (?:do i use|does|to use)|explain|help(?: me)?(?: with)?)\s+(?:(?:on|in|with)\s+)?(?:this|the current|the) (?:screen|page|tab|view)(?: do| for)?\s*\??$/i,
  /^what (?:should|can|do) i do here\s*\??$/i,
  /^(?:where am i|what is this|what's this)\s*\??$/i,
];
export function isScreenQuestion(question: string): boolean {
  const q = question.trim().replace(/\s+/g, " ");
  return q.length <= 80 && SCREEN_QUESTION.some((pattern) => pattern.test(q));
}
