import { Anchor, Card, List, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "../../components/ui";

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <Card withBorder className="section">
      <Title order={2} mb="xs">
        {title}
      </Title>
      {lead ? <Text mb="sm">{lead}</Text> : null}
      {children}
    </Card>
  );
}

function Flow({ title, steps }: { title: string; steps: [string, string][] }) {
  return (
    <Stack gap="xs">
      <Text fw={600}>{title}</Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        {steps.map(([name, detail]) => (
          <Card key={name} withBorder>
            <Text fw={600}>{name}</Text>
            <Text size="sm" c="dimmed">
              {detail}
            </Text>
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  );
}

/** How the system works, one section per nav area, in nav order. */
export function Guide() {
  return (
    <Stack gap="lg">
      <PageHeader title="About" />
      <Text>
        Profit.Doctor records buying, receiving, selling, and the journal those documents write. A purchase order or a sales order commits to a deal and posts no money. Bills, invoices, sales returns, payments and stock adjustments write the journal. Warehouse receipts and issues record physical movement. Each item has one average landed cost, shared by every warehouse. Home shows the work waiting for your job. On Admin Home, Net position is receivables less payables alongside Receive and Freight bill quick actions, KPIs (We owe, Customers owe, Inventory value), Money in vs out (with 7d, 30d, Month, and Quarter periods), Aging, Due this week, Work waiting, Recent activity, and Books check. On Accounting Home, KPIs (We owe or Vendors owe us, Overdue, Due in 7 days), Due this week, Aging, and Work waiting sit below Review next bill when drafts are waiting. On Warehouse Home, Quick actions opens Receive, Stock count, Print label and Returns, above Work waiting and Expected deliveries. Every Home view also shows a getting-started checklist until completed and Ask how something works at the bottom. Your job (Warehouse, Accounting, or Admin) chooses the navigation. On a wide screen, Admin and Accounting see Home, Sales, Purchases, Warehouse, Reports, Settings and About in the top bar. Sales, Purchases and Warehouse pages appear as folder tabs at the top of the page sheet, with a draft count on Bills. A Warehouse user's top bar lists Home, Receive, Stock count, Stock, Sales orders and Purchase orders. Search in the header (Ctrl+K, ⌘K, or /) jumps to actions and searches records. The avatar menu holds Switch person, Appearance (Match this device, Light, or Dark), Switch company… for Admin, and Feedback for Admin and Accounting. At tablet widths, the sections sit as icons in a left rail. On phones, Admin has Home, Orders, Bills and Reports; Accounting has Home, Bills and Reports; and Warehouse has Home, Receive, Stock and Stock count, with the remaining pages under More. You pick your name on Who's working. There is no password.
      </Text>

      <Section title="Document flow" lead="Two chains. The order commits. A later document posts the money. A warehouse document moves the units.">
        <Stack gap="md">
          <Flow
            title="Buying"
            steps={[
              ["1. Purchase order", "Commits to buy. Posts nothing. It tells the dock what to expect. Number PO-00001 and up. Billing, payment, and receiving each move on their own."],
              ["2. Vendor bill", "Posts the money for the goods: Dr Inventory / Cr Accounts Payable, at landed cost (price, less discounts, plus freight spread over the lines). Number BILL-00001 and up."],
              ["3. Warehouse receipt", "Records the boxes that arrived. Number WH-IN-00001 and up. A new receipt needs a posted vendor bill. It moves billed goods from Vendor-Held under Inbound Inventory into the warehouse. A customer return's receipt moves Customer Returns Pending Receipt onto the shelf and posts nothing. Goods already counted before a bill can still finish and stay awaiting bill until that bill posts."],
            ]}
          />
          <Flow
            title="Selling"
            steps={[
              ["1. Sales order", "Commits to sell. Posts nothing. Number SO-00001 and up. Invoicing, payment, and shipping each move on their own."],
              ["2. Invoice", "Hold to create invoice bills the quantity at the order price. The invoice posts revenue and cost at average landed cost. Goods still at the warehouse move to Customer Custodial."],
              ["3. Warehouse issue", "Hold to ship remaining records WH-OUT and releases the customer's units without a journal entry. A new shipment needs a posted invoice. Invoiced units leave Customer Custodial. Goods already shipped before an invoice can still finish, and their cost stays in owned inventory until the invoice posts. Ship back on a vendor return records a WH-OUT that empties Vendor Returns Pending Issue and posts nothing."],
              ["4. Customer payment", "On the invoice, enter Amount $ and hold Hold to record payment. Number CP-00001 and up. Debits Bank / Cash and credits Accounts Receivable, in full or in part, and never more than is still open."],
              ["5. Sales Return", "From a posted invoice, choose Return items before or after shipment. Posting credits the invoice at once. Units still in Customer Custodial go back to stock. Units the customer already has wait in Customer Returns Pending Receipt until Receive return writes a warehouse receipt, which posts nothing."],
            ]}
          />
        </Stack>
      </Section>

      <Section title="Sales" lead="Customer orders, invoices, returns, what customers still owe, and the shipments those orders send out.">
        <List spacing={6}>
          <List.Item>
            <b>Sales orders.</b> Open Sales orders and tap New. Choose the customer and the warehouse the goods leave from. Add each item with a quantity and a price, then Create order. You can type a new customer name, a shipping and handling amount, a sales tax rate, and notes. A customer added by name is stored with 30-day terms. Open an order to change lines, shipping, or tax while it is still open, then choose Save lines. A line that has shipped or been invoiced cannot drop below that quantity, and an invoiced line keeps its price. Cancel an order only before anything has shipped and before a posted invoice exists. Serial-tracked items and bundles are not on a sales order. Ship a bundle from Stock, or sell its components. Posts nothing. Use Open, Closed / cancelled, or All, search, filters, saved views, the Columns chooser, and tick rows to export to CSV.
          </List.Item>
          <List.Item>
            <b>Invoices.</b> On the order, choose Hold to create invoice. The due date is the invoice date plus the customer's terms. The total is the goods, plus shipping and handling not already billed, plus tax at the order's rate. The total debits Accounts Receivable. The goods credit Sales Revenue (4000), shipping and handling credits Shipping & Handling Revenue (4100), and tax credits Sales Tax Payable (2100). The invoice debits Cost of Goods Sold and credits Inventory Asset at average landed cost. On an unpaid invoice with no posted returns, choose Void… and Hold to void to reverse the journal and return unshipped units in Customer Custodial to stock. The invoice list shows each invoice's open balance.
          </List.Item>
          <List.Item>
            <b>Returns.</b> Open a posted invoice from Invoices, All. Choose Return items when the invoice has eligible units. Pick the warehouse under Receive into, the Return date, and Reason. Enter quantities under From customer custody for units still at the warehouse or From shipped units for goods coming back, plus one serial number per line for serial-tracked units. You can also credit a proportional share of shipping and sales tax. Choose Save draft, then Hold to post return (or Hold to void draft). The return debits Sales Returns and Allowances (4050 by default) for the returned subtotal and credits Accounts Receivable for the total credit. Any shipping and tax credits debit their original posting roles. The return debits Inventory Asset and credits Cost of Goods Sold at the original invoice cost. Posting writes that journal at once. Units still in Customer Custodial (invoiced, not shipped) return to available stock then, with no warehouse receipt. Units the customer already received wait in Customer Returns Pending Receipt. They are owned and valued, and they are not on the shelf until the warehouse receives them. Receive lists those under Customer returns waiting. Enter the quantity, pick one serial per unit when the item is serial-tracked, and choose Receive return. That writes a WH-IN warehouse receipt, puts the units on hand, and posts no journal entry. The return says Waiting for warehouse receipt, and each line says Waiting to be received, until that receipt is done. If payments exceed the reduced invoice total, the balance shows a customer credit. Returns has All, Draft, Posted, and Void tabs. Hold to void return reverses the journal only before any of those shipped units are received. Once a warehouse receipt has taken any of them, the return cannot be voided.
          </List.Item>
          <List.Item>
            <b>Invoices, Unpaid.</b> Open balances grouped by customer. Past-due rows show a late range of 1–30, 31–60, 61–90, or 90+ days. Net receivables and Past due appear above both tabs, with a past-due banner when any invoice is overdue. Invoices opens on Unpaid when there are open balances, otherwise on All. A negative invoice balance is a customer credit. Open an invoice number to record a payment. All shows every invoice.
          </List.Item>
          <List.Item>
            <b>Customer payments.</b> On a posted invoice with a balance, enter Amount $ and hold Hold to record payment. The payment number is CP-00001 and up. It debits Bank / Cash and credits Accounts Receivable. The amount cannot be more than what is still open.
          </List.Item>
          <List.Item>
            <b>Warehouse Issues.</b> Hold to ship remaining on the order records a WH-OUT document. Invoiced goods leave Customer Custodial. A new sales shipment needs a posted invoice. The shipment has no journal entry. On Stock, Warehouse Issues, Issue type is Sales Shipment or Vendor Return Issue. Each row shows that type and a link to the sales order or vendor credit. A vendor return of goods already received shows the vendor name. A bundle ships from its Inventory row. That takes every component out of the chosen warehouse at its average cost and debits Cost of Goods Sold. If any component is short, nothing is shipped.
          </List.Item>
        </List>
      </Section>

      <Section title="Purchases" lead="Orders to vendors, their bills, and what we still owe.">
        <List spacing={6}>
          <List.Item>
            <b>Purchase orders.</b> New opens Vendor, Deliver to, Item, Qty, and Unit $. Create order saves it. Number PO-00001 and up. Open an order to see its lines, bills, warehouse receipts, and freight-in bills. Enter the vendor's bill prepares its bill, and Add a freight bill starts a carrier bill for it. Billing, payment, and receiving each have their own status. Posts nothing. Use Open, Closed / cancelled, or All, search, filters, saved views, the Columns chooser, and tick rows to export to CSV.
          </List.Item>
          <List.Item>
            <b>Vendor bills.</b> Bills is accounting's inbox. To review lists drafts and opens first when there is a draft. Otherwise, Bills opens on Unpaid. Unpaid lists posted bills with an open balance. Unknown items is the dock's unmatched scans. All lists every bill. Open a draft to check the vendor, vendor invoice number, dates, quantities, prices, discounts, shipping, and how freight is spread (Line value or Units), or attach a copy of the vendor's bill. Review Match to order and What will be booked. Save for later saves the draft. Discard draft removes an unposted draft. Hold to post bill posts it. A vendor, an invoice number, and a positive total are required. Posting debits Inventory Asset and credits Accounts Payable at landed cost. Units already counted at the dock move to on hand in the same moment. Billed units awaiting delivery are included in valuation as Vendor-Held under Inbound Inventory. A new warehouse receipt is offered only for units billed and not yet received. A posted bill with units still outstanding offers Receive these. Tick rows on wide screens to export CSV or line-by-line CSV detail. Number BILL-00001 and up.
          </List.Item>
          <List.Item>
            <b>Freight bills.</b> Freight bill on Bills opens the carrier invoice. Choose Bringing stock in or Shipping to customers, pick the carrier and amount, and (for freight-in) choose the purchase orders it brought in, then Continue. On the draft, enter the carrier's invoice number and date, choose Spread by line value or Spread by units, review Spread (as last saved), and hold Hold to post. Freight-in adds to the cost of the orders it brought: units not yet here cost more on arrival, units on the shelf raise the average, and units already gone go to cost of goods sold. Freight-out debits Outbound Shipping Expense and credits Accounts Payable.
          </List.Item>
          <List.Item>
            <b>Unknown items.</b> On Bills, Unknown items, a box may offer Match to an item when it looks like something still on the order, something this vendor has supplied before, or the same brand. One tap matches that item and remembers the barcode. You can choose a different item. A person always confirms.
          </List.Item>
          <List.Item>
            <b>Vendor credits.</b> On a posted inventory bill, choose Vendor credit. Return units, or Price discount. Posting the credit writes the journal at once and debits Accounts Payable. Received units leave on-hand stock at average cost and wait in Vendor Returns Pending Issue. They are no longer owned. On Stock, Warehouse Issues, choose Issue type Vendor Return Issue. Vendor returns waiting lists them. Enter the quantity and choose Ship back. That writes a WH-OUT warehouse issue and posts no journal entry. The bill line says Waiting to ship back until those units leave. Units that never arrived reduce inventory in transit when the credit is posted and need no warehouse issue. When the credit's amount differs from the stock cost removed, the difference posts to Vendor Return Variance. A price discount reduces the cost of units still in transit or on hand, or cost of goods sold for units already gone, and moves no units. The credit number is VC-00001 and up. If a credit after payment leaves Vendor owes us, Record vendor refund records the money when it arrives. A credit is not itself a cash refund. Void… on a posted bill reverses the entry and moves landed stock back to awaiting bill with a fresh draft. A bill that is paid, credited, or whose stock was already used cannot be voided.
          </List.Item>
          <List.Item>
            <b>Bills, Unpaid.</b> Posted unsettled bills, grouped by vendor and due date. We owe, Past due, and Vendors appear above every Bills tab. View on the past-due notice filters Unpaid to overdue bills, and Show all unpaid restores the list. Past-due rows show a late range of 1–30, 31–60, 61–90, or 90+ days. Open a bill and tap Record payment. Enter Amount $, a method (ACH, wire, check, card, bank, or cash), and a date. A full or partial payment debits Accounts Payable and credits Bank / Cash. Number PAY-00001 and up. Open on the bill is the total less what is paid and credited. Under Payments and credits, Void reverses a posted payment.
          </List.Item>
        </List>
      </Section>

      <Section title="When the boxes arrive before the bill">
        <Text>
          A new receipt starts only after the vendor bill is posted. Receive offers purchase orders that still have units billed and not yet received. Goods already counted at the dock stay <b>awaiting bill</b>: visible, not sellable, and not valued, because only a bill may create the financial entry. When accounting posts that draft, those units land in stock at their landed cost.
        </Text>
      </Section>

      <Section title="Average cost">
        <List spacing={4}>
          <List.Item>Each item has one average cost across all warehouses. New stock joins it at landed cost.</List.Item>
          <List.Item>A carrier's freight bill raises the cost of the units it carried: units not yet here cost more on arrival, units on the shelf raise the average, units already gone go to cost of goods sold.</List.Item>
          <List.Item>Returns of received units leave at average cost. If the vendor credits a different amount, the difference posts to Vendor Return Variance.</List.Item>
          <List.Item>A price discount, with no units returned, reduces the cost of units still in transit or on hand, or cost of goods sold for units already gone.</List.Item>
        </List>
      </Section>

      <Section title="Stock" lead="What is on the shelf, what arrived, what left for a customer, what is moving between warehouses, and what was counted or adjusted.">
        <List spacing={6}>
          <List.Item>
            <b>Inventory.</b> Every item and bundle, with on hand, awaiting bill, in transfer, and price. When a bin has quantity or value, the row lists Inbound Inventory (Vendor-Held and Customer Returns Pending Receipt) and Outbound Inventory (Customer Custodial and Vendor Returns Pending Issue). Search by name, SKU, brand, or barcode, and filter by brand or category. + Add item asks for a SKU and a name. Views has Download catalog (CSV), Upload catalog changes and Paste from Excel: edit prices and details in a spreadsheet, check the preview, then Apply saves every row together. Download template gives the columns for new items. Tick rows and choose Bulk edit to reprice or update several items at once, or open a row's Item details to edit one. Edit covers SKU, name, serial number, model number, weight, size, brand, category, default vendor, reorder minimum, and reorder quantity. Tick rows to export them to CSV, print labels, or, from two or more ordinary items, create a bundle.
          </List.Item>
          <List.Item>
            <b>Warehouse receipts.</b> Every WH-IN, split into Purchase Receipts and Sales Returns. Sales Returns also lists customer returns waiting to be received. Choose Receive at the top to start a delivery. Receipt type is Purchase Order Receipt or Customer Return Receipt. Open a receipt to see its type, a link to the purchase order or sales return, and the items counted. A purchase receipt moves Vendor-Held under Inbound Inventory into the warehouse without a journal entry. Partial deliveries leave the rest to receive. A customer return's receipt moves Customer Returns Pending Receipt onto the shelf and posts nothing.
          </List.Item>
          <List.Item>
            <b>Warehouse Issues.</b> Issue type is Sales Shipment or Vendor Return Issue. The screen opens on the type that has work waiting, and on Sales Shipment when both or neither do. Each row shows that type and a link to the sales order or vendor credit. A vendor return's issue has no customer; the row shows the vendor name. Vendor returns waiting sits on Vendor Return Issue when received goods still have to go back. Choose Ship back to write the WH-OUT. That issue posts nothing. A new sales shipment needs a posted invoice. Goods already shipped before an invoice can still finish from the sales order. Shipping to a customer is done from the sales order, or from Ship on a bundle row. This tab is the register.
          </List.Item>
          <List.Item>
            <b>Stock adjustments.</b> Opening stock, gains, losses, and reclassifications. Open one to see each line. Choose New adjustment at the top of the page to enter an adjustment. Opening stock debits Inventory Asset and credits Opening Balance Equity, and it asks for a unit cost. A gain debits Inventory Asset and credits Inventory Adjustment Gain. A loss debits Inventory Adjustment Loss and credits Inventory Asset. A reclassification moves quantity and cost to a new item. The inventory asset total does not change. Posting is final. Fix a mistake with a reversing adjustment. Bundles and serial-tracked items are not adjusted here. Number ADJ-00001 and up.
          </List.Item>
          <List.Item>
            <b>Transfers.</b> Open Stock, Transfers, then New transfer (available when two or more warehouses exist). Choose different warehouses in From warehouse and To warehouse. Enter quantities of available stock and select any required serial numbers. Choose Save draft. Open the transfer and choose Ship, then Receive on arrival. For stock already at the destination, tick Receive now and choose Post transfer to record both steps together. Shipped units show as in transit and become available at the destination on receipt. Both steps are non-posting. They leave inventory value unchanged and create no journal entry. Number TR-00001 and up.
          </List.Item>
          <List.Item>
            <b>Receive on phone.</b> Receive a delivery. Choose the warehouse when there is more than one. Receipt type is Purchase Order Receipt or Customer Return Receipt. Pick a purchase order with units billed and not yet received. Open scanner reads the box barcode, and when enabled can photograph a packing slip to add matched lines for review. No barcode? Pick the item. For a serial-tracked item, scan or type each unit's serial. The count must have the matching serials. For an unknown barcode, you can tap describe it to leave a note for accounting. Offline scans wait on the phone and send when back online. Check the quantities, then Finish delivery. That writes a WH-IN receipt. Unknown items are set aside for accounting and do not stop finishing. Abandon delivery is available while scanning. A new receipt needs a posted bill and moves Vendor-Held under Inbound Inventory into the warehouse. Goods already counted before a bill stay awaiting bill, and a draft appears under Bills, To review. Customer Return Receipt shows Customer returns waiting when a customer sent goods back. Choose Receive return. That receipt posts nothing.
          </List.Item>
          <List.Item>
            <b>Scanner.</b> Pick the warehouse. With one warehouse it is already selected. The count starts empty. Scan a barcode or search for an item. Type the count, or use minus and plus. Scanning the same item again adds to its count. Review lists only the lines that differ from on hand. Items you did not count are left as they are. A partial count is fine. The reason starts as Stock count and today's date, and it is stored on the adjustment. Finish count posts every difference as one ADJ document. Serial-tracked items and bundles stay in the search list, disabled. Count a bundle by counting its components.
          </List.Item>
          <List.Item>
            <b>Labels and bundles.</b> From Warehouse Home, choose Print label and pick an item. In Stock, open Inventory. On a phone, swipe the item row left or open its actions menu, then choose Print label. On a tablet-width screen, tap Print label on the row; on a wide screen, tick items and choose Print labels. Each label is 4 by 2 inches and shows the SKU, the name, and a barcode (the item's first barcode, or its SKU). Choose how many copies (up to 50), then Print. A bundle is a sellable item made of a fixed recipe of other items. It has no stock of its own. Available is how many complete bundles the components on hand can make. Create bundle asks for a name, a SKU, an optional price, and the component rows. The price is only what you type. Serial-tracked items cannot be components, and a bundle cannot contain another bundle. A bundle cannot be received. Receive and adjust its components.
          </List.Item>
        </List>
      </Section>

      <Section title="Reports" lead="Choose Accounting, Purchases or Inventory, then pick a report from the Report dropdown.">
        <List spacing={6}>
          <List.Item>
            <b>Books check.</b> Compares debits with credits and Accounts Payable with open bills, vendor by vendor. It checks stock at average cost by item, billed goods still with vendors, and goods shipped before invoicing. It also compares each inventory account balance with the stock value recorded in that account and verifies stock registers. Read the Details for any differences.
          </List.Item>
          <List.Item>
            <b>Trial balance</b> lists each account balance and the debit and credit totals.
          </List.Item>
          <List.Item>
            <b>Journal</b> entries lists every financial entry, newest first, with its debit and credit lines. Filter by event, text, and dates, and load more. Numbers run JE-000001 and up.
          </List.Item>
          <List.Item>
            <b>Awaiting bill</b> shows goods counted at the dock that still need a posted bill, oldest first. The amounts there are estimates. They are not booked inventory value. <b>To receive</b> lists open orders with units still outstanding, their warehouse, vendor, and age. Billed units not yet received are inventory in transit. Unbilled expected units have no posted inventory value.
          </List.Item>
          <List.Item>
            <b>Reorder</b> lists items at or under their minimum, counting what is already on order. <b>Stock value</b> shows on-hand quantity, awaiting bill, average cost, stock value, and the ledger value. When a bin has quantity or value, the row lists Inbound Inventory (Vendor-Held and Customer Returns Pending Receipt) and Outbound Inventory (Customer Custodial and Vendor Returns Pending Issue), each with its quantity and value. Stock value includes units in warehouse transfer. <b>Bundles</b> lists each bundle and its components. <b>Inventory movement</b> lists stock movements, including Transfer out and Transfer in, with period, date, item, type, brand, and category filters.
          </List.Item>
          <List.Item>
            See customer aging in <Anchor component={Link} to="/sales/invoices?tab=unpaid">Invoices, Unpaid</Anchor> and vendor aging in <Anchor component={Link} to="/bills?tab=unpaid">Bills, Unpaid</Anchor>.
          </List.Item>
          <List.Item>
            <b>CSV exports.</b> Trial balance, Journal entries, Stock value, Bundles, and Inventory movement each have Export to CSV file for the rows on screen. Reorder exports the rows you tick. Books check, Awaiting bill, and To receive do not.
          </List.Item>
        </List>
      </Section>

      <Section title="Settings" lead="Company, people, places, and which account each posting uses. Changing an assignment does not rewrite entries already posted.">
        <List spacing={6}>
          <List.Item>
            <b>First setup.</b> A new company asks for company details and people, then how to start. Sample data adds a warehouse, a supplier, a carrier, and three items, with no stock and no transactions. Starting empty also asks for warehouses, vendors, items, and opening stock. Opening stock debits Inventory Asset and credits Opening Balance Equity.
          </List.Item>
          <List.Item>
            <b>Team.</b> People and their jobs: Warehouse, Accounting, or Admin. Remove deactivates a profile. People add themselves from Who's working. The avatar menu has Switch person and Appearance (Match this device, Light, or Dark). An admin also has Switch company… there. Admin and Accounting open Settings and About from the top bar, the tablet rail or More on phones. Feedback is in the avatar menu.
          </List.Item>
          <List.Item>
            <b>Warehouses and vendors.</b> Add a warehouse with a short code and a name. Vendors are suppliers or carriers, with payment terms. Those terms set a vendor bill's due date. Add a vendor the same way: a name, supplier or carrier, terms in days and an optional email, then Add vendor. Paste rows to add many at once.
          </List.Item>
          <List.Item>
            <b>Chart of accounts and account assignment.</b> Accounts has both. Code, name, and type add a posting account. A header account only totals its children. Entries use active posting accounts. Account assignment maps each posting role to an account. Inventory roles start on 1200 Inventory Asset and can use any active asset posting account.
          </List.Item>
          <List.Item>
            <b>Transaction map.</b> Shows each document's class and posting lines, with a filter by class. Select a document to change its class or edit its account assignments. For an inventory line, choose an active asset posting account or Use role default to follow Account assignment. Changes affect new entries only. Transfer Shipped and Transfer Received show as Non-posting. Add document defines a custom document (marked Not used by any screen yet).
          </List.Item>
          <List.Item>
            <b>Company.</b> Company settings, including the Beta feedback tab on the edge of each screen. Test companies: type a name and choose Create and open, or use Switch company… in the avatar menu. A test company starts empty and runs setup. The main company's books stay as they are. While you are in one, a Test company button at the bottom of every screen switches you back. Switching asks who's working again. Deleting a test company removes everything in it. The main company cannot be deleted.
          </List.Item>
        </List>
      </Section>

      <Section title="Helpers that suggest, never post">
        <List spacing={4}>
          <List.Item><b>Reorder</b> (Reports): items at or under their minimum, counting what is already on order. Tick rows and create one draft purchase order per default vendor. A row with no default vendor is skipped and named.</List.Item>
          <List.Item><b>Match to order</b> on a vendor bill: ordered, received and billed side by side, with a warning when a price is more than 1% off the order. It never blocks posting. Freight bills and bills with no purchase order do not show it.</List.Item>
          <List.Item><b>Unknown items</b> (Bills): the likely items for an unrecognised box are offered as one-tap matches. A person always confirms.</List.Item>
          <List.Item><b>Help</b> answers from the help pages and can link to the right screen. It does not read your company records, and it does not post.</List.Item>
        </List>
      </Section>

      <Section title="Feedback and Help" lead="Notes about the app, and answers about how it works. Neither one posts to the books.">
        <List spacing={6}>
          <List.Item>
            <b>Feedback.</b> The Feedback control (on the right edge on wide screens, in the header on tablets, and in the bottom bar on phones; hidden on Receive, Stock count, and Labels) lets a tester pin a note on what they see. Settings, Company, turns that tab on or off. The Feedback page opens on Questions for Serhii if any are unanswered, then on Needs attention if notes are waiting for an answer or a confirmed spec, otherwise on Open. It also has Operations & logic for whole-app workflow suggestions, plus Done and Won't fix. In Questions for Serhii, Open shows unanswered questions. Answered shows replies and lets you choose Edit answer. Copy open as Markdown, or Download. Open page returns to the screen the note was pinned on. Done, Won't fix, and Reopen change the note. When clarify is available, Clarify, Answer the question, or Change the spec turns the note into a spec.
          </List.Item>
          <List.Item>
            <b>Help.</b> The help button in the header opens a panel for the screen you are on, and Home has Ask how something works at the bottom. Both answer from the help pages and can offer Take me there links. Shown when help is configured. Help does not count stock, post a document, or look up a balance.
          </List.Item>
        </List>
      </Section>

      <Section title="Security and privacy (draft)">
        <Text fw={700} c="orange.8" mb="sm">DRAFT v0.1, not yet approved. Not in force.</Text>
        <Text mb="sm">
          This is a draft. It sets out how Profit.Doctor will protect your data and what it does with it. Where a rule is not in force yet, it says so.
        </Text>
        <Text fw={600} mb={4}>Privacy</Text>
        <List spacing={4} mb="sm">
          <List.Item>We use your data only to run Profit.Doctor for you. We do not sell it or use it for advertising.</List.Item>
          <List.Item><b>What we keep:</b> your name, email and job; the business records you enter (items, stock, orders, bills, invoices, payments, returns, customer and vendor details); feedback notes with optional screenshots and error details; questions asked to Help; and request logs for security.</List.Item>
          <List.Item><b>AI:</b> a question to Help, with the page it was asked from, goes to our AI providers (Anthropic, TypeSafe) to produce the answer.</List.Item>
          <List.Item><b>Who else sees it:</b> only our service providers, Cloudflare (hosting, backups, access control), Neon (database, US East), Anthropic, TypeSafe and ntfy.sh (team notifications), and only to run their service for us.</List.Item>
          <List.Item><b>How long:</b> business records while your account is open, then deleted within 90 days unless you ask for an export; feedback 12 months after a note closes; security logs 12 months; backups 35 days.</List.Item>
          <List.Item><b>Your rights:</b> ask to see, correct, export or delete your personal data, and we answer within 30 days. If a breach affects your data, we tell you within 72 hours of confirming it.</List.Item>
        </List>
        <Text fw={600} mb={4}>Security</Text>
        <List spacing={4}>
          <List.Item><b>In place:</b> HTTPS everywhere; data encrypted at rest; keys kept as hosting secrets, not in the code; the live site reports the exact build it runs; every posting is recorded in the journal with who and when.</List.Item>
          <List.Item><b>Not in place yet:</b> sign-in. Today there is no password, and anyone with the link can open the app, its records and feedback. Sign-in with two-step verification (Cloudflare Access), per-company access checked on the server, and feedback limited to the team are due by 16 December 2026.</List.Item>
          <List.Item><b>Backups:</b> the database keeps a short point-in-time history today. Nightly encrypted backups with a tested restore are due by 16 December 2026.</List.Item>
          <List.Item><b>Changes:</b> every change is tested before it ships. Required review and automated checks on every release are due by 4 January 2027.</List.Item>
        </List>
      </Section>
    </Stack>
  );
}
