# Sales

Sales includes Sales orders, Invoices and Returns.

A sales order commits to sell and posts no money by itself. Open Sales orders and tap New. Choose the customer (or enter a new customer name, stored with 30-day terms) and the warehouse the goods leave from, add each item with a quantity and a price, plus optional shipping & handling, sales tax rate and notes, then Create order. Numbers run SO-00001, SO-00002, and so on. Use Open, Closed / cancelled, or All to switch between order lists. Both order pages also have search, filters, saved views, a Columns chooser and CSV export.

Open **Customers** on Sales orders to create or edit a customer and enter their billing and shipping addresses. Choose **Shipping same as billing** when both addresses match. The sales order captures the addresses when created. Each invoice captures the customer's addresses when issued and shows them under **Bill to** and **Ship to**.

Each order shows three statuses. Invoicing is not invoiced, part invoiced or invoiced. Payment is unpaid, part paid, paid or credit due. Shipping is not shipped, part shipped or shipped. Open an order to change lines, shipping or tax while it is still open, then tap Save lines. A line that has shipped or been invoiced cannot drop below that quantity, and an invoiced line keeps its price.

Hold to create invoice bills the outstanding quantity at the order price. Posting debits Accounts Receivable for the total and credits Sales Revenue, Shipping & Handling Revenue and Sales Tax Payable. It also debits Cost of Goods Sold and credits Inventory Asset at average landed cost. Invoiced units still at the warehouse move to Customer Custodial at zero inventory value. They are reserved for the invoiced customer and unavailable to other orders. The due date is the invoice date plus the customer's terms.

**Hold to ship remaining** issues the customer's units and records a WH-OUT movement without a journal entry. A new shipment needs a posted invoice. Invoiced units leave Customer Custodial. Goods already shipped before an invoice can still finish. They leave available stock and remain in owned inventory until the invoice recognizes their cost. Invoicing needs stock on hand or units already shipped for that order. Serial-tracked items and bundles are not on sales orders; ship a bundle from Stock or sell its components.

On an unpaid invoice with no posted returns, choose **Void…** and **Hold to void** to reverse its posting. Units still in Customer Custodial return to available stock. Shipped units stay shipped and their cost returns to owned inventory until a replacement invoice is posted. Sales orders already in progress at the cutover can finish under the previous posting flow.

On the invoice, enter Amount $ and hold **Hold to record payment**. A payment number is CP-00001 and up. It debits cash and credits Accounts Receivable, in full or in part, and never more than is still open.

### Sales returns

Open a posted invoice and choose **Return items**. Choose the receiving warehouse under **Receive into**, the **Return date** and **Reason**, then enter the quantities under **From customer custody** or **From shipped units**. Enter one serial number per line under **Serial numbers** for serial-tracked units. Bundles cannot be returned. **Save draft** creates an RMA number. Open the draft under **Returns** (which has **All**, **Draft**, **Posted** and **Void** tabs) and hold **Hold to post return** (or **Hold to void draft**).

Posting writes the money at once. It credits Accounts Receivable for the returned products and a share of shipping and sales tax based on the returned subtotal. It debits Sales Returns and Allowances (4050 by default), Sales Returns & Allowances – Shipping/Handling (4510), and Sales Tax Payable (2100), and restores Inventory Asset against Cost of Goods Sold at the original invoice cost. The journal and Transaction Map show the Sales Return entry.

What happens to the units depends on where they were. Units still in Customer Custodial (invoiced, not yet shipped) go back to available stock when the return is posted. They do not need a warehouse receipt, and they leave the original order's remaining shipment. Units the customer already received are not put on the shelf yet. Posting parks them in Customer Returns Pending Receipt. They are owned and valued. On Receive, choose Customer Return Receipt. **Customer returns waiting** lists them. Enter the quantity, which starts at the number still waiting, pick one serial per unit when the item is serial-tracked, and choose **Receive return**. That writes a WH-IN warehouse receipt, moves the units to on hand, and posts no journal entry. Until that receipt is done, the return says **Waiting for warehouse receipt** and each open line says **Waiting to be received**.

If the customer paid more than the new balance, the invoice and Invoices, Unpaid show a negative balance as customer credit. **Hold to void return** reverses the journal only while none of the shipped units have been received. Once a warehouse receipt has taken any of them, the return cannot be voided.

When a customer has a net credit, open an invoice with credit or open the customer's details under **Customers**. Enter the amount under **Customer refund** and use **Hold to record refund**. Refunds are numbered CR-00001 and up, debit Accounts Receivable, and credit the bank account configured for Customer refund in the Transaction Map. The refund reduces available credit and appears under **Payments and refunds**. To reverse it, choose **Void…** on the refund and hold to confirm.

Invoices opens on Unpaid when there are open balances and on All otherwise. Unpaid groups open balances by customer. Net receivables and Past due stay above both tabs, with a past-due banner when any invoice is overdue. Past-due rows show a late range of 1–30, 31–60, 61–90 or 90+ days. Open an invoice number to record a payment. Choose All to browse every invoice, including paid invoices that may still have eligible units to return.

Cancel an order only before anything has shipped and before a posted invoice exists. Cancelling again leaves it cancelled. The assistant can explain these steps but cannot ship, invoice, take a payment or read a customer's balance.
