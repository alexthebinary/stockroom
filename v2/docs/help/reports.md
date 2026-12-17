# Reports

On Reports, choose Accounting, Purchases or Inventory, then pick a report from the Report dropdown. Customer aging is available on Invoices → Unpaid.

Accounting contains Books check, Trial balance and Journal entries. Books check compares total debits with credits, inventory on hand against the stock cost pools item by item, inventory in transit against billed units not yet landed, inventory shipped but not yet invoiced against the cost still on each sales order line, and Accounts Payable against open vendor bills. It also compares each inventory account balance with the stock value recorded in that account and verifies physical stock registers. Read the Details for any differences. Trial balance lists account balances and debit/credit totals. Journal entries lets you inspect the financial entries and their lines.

Purchases contains Awaiting bill, To receive, To ship and Reorder. Awaiting bill shows goods counted at the dock that need a posted bill, oldest first; its estimates are not booked inventory value. To receive lists open orders with outstanding units, their warehouse, vendor and age. Billed units not yet received are inventory in transit. Unbilled expected units have no posted inventory value.

To ship lists open sales orders with units not yet shipped, oldest first, with Open orders, Units to ship and Order value at the top. Search by order number, customer or item, filter by warehouse, and tap an order to open it and ship it.

Reorder lists items whose on hand plus units still to receive on open orders is at or under the reorder minimum set on the item. Bundles and serial-tracked items are left out. Select rows and choose Create purchase orders. That makes one draft purchase order per default vendor, for the reorder quantity or the shortfall if the shortfall is larger, at the item's last cost, then opens Purchase orders. A row with no default vendor is skipped and named. When there is more than one warehouse, Deliver to chooses where those orders are sent.

Inventory contains Stock value, showing on-hand quantities, held quantities, average cost, stock value, ledger value and any variance. Average cost is shared across all warehouses for each item. Units awaiting bill are held outside the valued pool. The report compares owned stock value with inventory postings in the ledger for each item. Owned stock includes billed units at the vendor, units in warehouse transfer and units shipped before invoicing.

Bundles shows each bundle and the cost of its components. Inventory movement follows the goods in the warehouse: units leave on their Warehouse Issue (WH-OUT), not on the sales invoice or vendor credit, because invoiced and returned units wait on the warehouse floor (in Customer Custodial or Vendor Returns Pending Issue) until they ship. It shows stock movements (including Transfer out and Transfer in) and the running balance, with period (7d, 30d, Month, Quarter), date range, item search, Type, Brand and Category filters.

Bills, Unpaid shows vendor aging. Invoices, Unpaid shows customer aging. A past-due row shows how late it is (1–30, 31–60, 61–90 or 90+ days). Open a bill or invoice to record payments. The assistant can navigate to Reports or either Unpaid tab. The assistant cannot read totals, diagnose a specific entry or run a report against your company records.

In Journal entries and Inventory movement, the transaction number opens its source document in a new browser tab: receipts open the warehouse receipt, sales shipments open their warehouse issue (WH-OUT), customer refunds open the refund (CR) page, and bills, invoices, returns, transfers and adjustments open their own pages. Bundle shipments have no page yet.
