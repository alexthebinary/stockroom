# Sales

Sales sits above Purchases. It has three screens: Sales orders, Invoices and Receivables.

A sales order commits to sell and posts no money by itself. Open Sales orders and tap New. Choose the customer and the warehouse the goods leave from, add each item with a quantity and a price, then Create order. Numbers run SO-00001, SO-00002, and so on. The list has the same tools as purchase orders: search, filters, saved views, a column chooser, row checkboxes and a CSV of the rows you tick.

Each order shows three statuses. Invoicing is not invoiced, part invoiced or invoiced. Payment is unpaid, part paid or paid. Shipping is not shipped, part shipped or shipped. Open an order to change lines while it is still open. A line that has shipped or been invoiced cannot drop below that quantity, and an invoiced line keeps its price.

Create invoice bills the outstanding quantity at the order price. Posting debits Accounts Receivable for the total and credits Sales Revenue, Shipping & Handling Revenue and Sales Tax Payable. It also debits Cost of Goods Sold and credits Inventory Asset at average landed cost. Invoiced units still at the warehouse move to Customer Custodial at zero inventory value. They are reserved for the invoiced customer and unavailable to other orders. The due date is the invoice date plus the customer's terms.

**Ship remaining** issues the customer's units and records a WH-OUT movement without a journal entry. If goods ship first, they leave available stock and remain in owned inventory until the invoice recognizes their cost. Invoicing needs stock on hand or units already shipped for that order. Serial-tracked items and bundles follow their existing stock workflows.

Void an unpaid invoice to reverse its posting. Units still in Customer Custodial return to available stock. Shipped units stay shipped and their cost returns to owned inventory until a replacement invoice is posted. Sales orders already in progress at the cutover can finish under the previous posting flow.

On the invoice, enter the amount and hold Record payment. A payment number is CP-00001 and up. It debits cash and credits Accounts Receivable, in full or in part, and never more than is still open.

Receivables lists posted invoices that still have a balance, grouped by customer. Current means not yet past the due date. 1–30, 31–60, 61–90 and 90+ are days late. Open an invoice number to record the payment.

Cancel an order only before anything has shipped and before a posted invoice exists. Cancelling again leaves it cancelled. The assistant can explain these steps but cannot ship, invoice, take a payment or read a customer's balance.
