# ProfitIndex UI simplification review

Acceptance: a ranked list of at most 25 simplification proposals for the warehouse, accounting, and admin jobs, grounded in the current nav, the ten daily tasks, and the 2026-11-29 screenshots. No repo files were edited.

The other job already owns three changes. This review does not propose them again: Payables becomes Bills → Unpaid, Receivables becomes Invoices → Unpaid, and the coach tip cards come out. What that job should not drop is listed under "Already in flight".

Reviewed from source under `v2/apps/web/src` and `v2/apps/api/src`, plus the existing matrices in `/tmp/pi-1129/audit-light` and `/tmp/pi-1129/audit-dark`. The captures are the Admin session (phone tabs Home, Orders, Reports, Settings, More). Clerk and Accounting phone bars are taken from `Shell.tsx`. Five read-only passes covered Sales, Purchases, Stock, Reports, and Settings / Feedback / Home. The prior visual review (`docs/reviews/design-review-2026-11-29.md`) already covers contrast, the floating Feedback hit target, the six-way Feedback clip, transfer prerequisites, and return eligibility. Those are not repeated here.

## Already in flight

Bills → Unpaid (`BillDesk.tsx`, tab `open`) and Payables (`Payables.tsx`, `GET /reports/ap-aging`) are the same nine open bills and the same **We owe $29,850.00** on the captured company. Payables adds vendor subtotals, **Past due**, **Vendors**, and the words **1-30 days late**. Unpaid is a flat table. The merge should keep those three stats and the late wording, and it should remember `openCents !== 0` (a vendor credit is "Vendor owes us", not a hidden row).

Invoices (`Sales.tsx` `Invoices`) and Receivables (`Sales.tsx` `Receivables`, `GET /reports/ar-aging`) are the same five posted invoices, net **$29,770.00**. The invoice list is flat, with an Open column and a Posted chip. Receivables groups by customer and turns the due cell into a date, **N days late**, or **Customer credit**. That grouping has to land on Invoices → Unpaid. There is no Sales report tab today (`Reports.tsx` category `sales` has `tabs: []` and is not rendered). Do not add an AR or AP report.

Home, search, and the guided steps still name Payables: `Homes.tsx` lines 101, 107, 130 and `GlobalSearch.tsx` "Payables". Point those at the Unpaid tab in the same change, and redirect `/payables` and `/sales/receivables`.

## How clicks were counted

Start on that job's Home, already signed in. Desktop groups start open (`Shell.tsx` `useState(true)`). One click is one control: a nav item, a tab, a row, a menu item, a hold, or a modal submit. Typing and scanning are named and not counted. The live company has one warehouse, so Receive skips "Where is it arriving?" and Stock count skips "Which warehouse are you counting?".

| Task | Who | Desktop | Phone |
| --- | --- | --- | --- |
| Receive a delivery | Clerk | 5. **Receive a delivery**, the **Expected here** card, **Open scanner**, **Check & finish**, **Finish delivery**. A home row (`/receive?po=`) still stops on **Who is it from?** with **· Selected**. | Same 5. Receive is already a tab. |
| Post a bill | Accounting | 2 when a draft exists: **Review the next bill**, **Hold to post**. 3 otherwise: **Bills**, the To review row, hold. | Same. Bills is a tab. |
| Pay a bill | Accounting | 4. **Open Payables** (or the Payables tab), the bill number, **Record payment**, **Record payment** in **Pay this bill**. Bills → Unpaid → row → both payment buttons is 5. | 4 with the Payables tab. Admin has no Payables tab: **More** → Payables makes 5, unless the home row **Payables are overdue** is used. |
| Create a purchase order | Admin | 1 to the form (**New purchase order** on Home), then 5 to save one line: open Vendor, pick it, open Item, pick it, **Create order**. Orders → **New** is one extra. | Admin: the home button is still 1 to the form. Clerk and Accounting add **More** before Orders. |
| Create a sales order | Whoever sells | 2 to the form: **Sales Orders**, **New**. Then customer, item, **Create order**. No home button does this. | 3 to the form: **More**, **Sales Orders**, **New**. Clerk, Accounting, and Admin all need More. |
| Ship | Clerk | 3. **Sales Orders**, the row, **Hold to ship remaining**. | 4. **More** first. |
| Invoice | Accounting | 3. **Sales Orders**, the row, **Hold to create invoice**. The Invoices list cannot create one. | 4. **More** first. |
| Record a customer payment | Accounting | 3. **Invoices** (or **Receivables**), the invoice, **Hold to record payment**. Amount is already the open balance. | 4. **More**, then Invoices or Receivables. The hold sits under the bottom tabs on a 390 invoice (`390_sales_invoices_2.png`), so it also needs a scroll. |
| Count stock | Clerk | 1 to the wizard (**Stock count**), then **Review**, then **Finish count**. | 1. **Stock count** is a tab. Home has no count button. |
| Adjust stock | Clerk or Admin | 5 to the form. **Inventory**, **Stock adjustments**, **New transaction**, a kind, then **Post**. | No path. `DataTable` returns the phone list before `toolbar` (`DataTable.tsx` around the `if (!wide)` branch). `390_items%3Ftab=adjustments.png` shows **+ Add item** and no **New transaction**. |

Ship and invoice are both on the order and do not require each other in the button rules (`Sales.tsx` around the Shipment and Invoices cards). The sentence on that card says ship releases invoiced units. Help (`v2/docs/help/sales.md`) allows ship before invoice. The list subtitle says ship takes the stock out and the invoice posts what the customer owes. One of those sentences should remain.

## Same data, two doors

| Pair | What differs | Decision |
| --- | --- | --- |
| Bills → Unpaid and Payables | Aging, vendor totals, past-due words | In flight. Keep the aging on the tab. |
| Invoices and Receivables | Customer groups and late words | In flight. Keep them on Unpaid. Do not add a report. |
| Sales order Payment chip and those invoice screens | `paymentStatus` is **Unpaid** when nothing is invoiced yet (`sales-state.ts` `refreshSalesOrder`) | Keep invoicing and shipping on the order. Drop the Payment column after Unpaid exists. |
| Sales order Shipping chip and Stock → Sales shipments | The chip is work still to do. The tab is WH-OUT documents that exist, and the row opens the order, not a shipment page | Keep both. |
| Purchase orders and Bills | The order commits and shows an estimate. The bill posts money. PO-00008's estimate and its bill total are different numbers | Keep both screens. |
| Orders Receiving filter, Clerk **Expected here**, Reports **To receive** | Register, the scan starter, and an aged list that opens `/receive?po=` | Keep all three jobs. One list is enough for the aged view. See proposal 16. |
| Clerk home **Expected deliveries** and Receive **Expected here** | Same `/receiving/expected` rows | Keep the home list as the shortcut. The ninth row must not open Books check. |
| Stock on-hand and Reports **Stock value** | Same quantities from valuation. The report adds average, value, and ledger | Keep the report. |
| Stock's four history tabs and **Inventory movement** | Four document registers. The report adds a date range and a running balance | Keep the report. The four tabs can stay as registers. |
| **Awaiting bill**, the Waiting column, and the on-hand "awaiting bill" note | Same held quantity. The report is the only line list with days waiting | Keep the lines. They belong next to bills, not as a ninth report. |
| **Bundles** report and the bundle row on Stock | Stock shows how many can be made. The report adds the recipe cost | Keep the data as a type under inventory, not its own tab. |
| Stock count and **New transaction** | Both post an ADJ. Count is a shelf pass. The modal is one line with a cost (opening, gain, loss, reclass) | Keep both. The modal has to be reachable on a phone. |
| Freight on the inventory bill and **Freight bill** | Vendor shipping on the goods bill, versus a carrier invoice at `/bills/freight/new` | Keep both kinds. Three doors already share one route. |
| Header Help and Home **Ask how something works** | Both ask `/help`. The placeholder and the Help chip are the same receive question | One ask box. |
| About (`/guide`) and the help articles in `v2/docs/help/` (`sales.md`, `items.md`, `reports.md`, and the rest) | About repeats those articles section by section | About stays the manual. It leaves the daily rail. |
| Settings **Warehouses & vendors** and setup | The tab adds a warehouse and then says to add vendors from setup | One place to add a vendor. |
| Settings **Company** test companies and avatar **Switch company…** | Same `CompaniesPanel`. The avatar item is the only `job === "ADMIN"` check | One switcher. |
| Feedback **Needs attention** and **Open** | Needs attention is a subset of open notes | One list with a badge. |
| Feedback **Operations & logic** and the Open / Done / Won't fix notes | Same notes, second status words (**Won't do** vs **Won't fix**) | One status vocabulary. |

## What each job can ignore

Routes are not gated. Any job can open any URL, and search offers every action (`GlobalSearch.tsx` `ACTIONS`).

Clerk (label Warehouse). The job line is receive and count. The rail still includes Invoices, Returns, and Receivables. Ship stays on the sales order, so Sales orders stays. Purchase orders stay as a lookup. Bills, Payables, Reports, Settings, and Feedback are already off the rail. Home can still send **and N more** to `/reports`.

Accounting. Phone tabs already match the job: Home, Bills, Payables, Reports. Receive is on the desktop rail and is not a daily accounting task. Stock count is already absent. Feedback on the rail is the build queue (copy notes into Claude). The tester is this job, so the questions queue has to stay reachable. It does not have to be a primary rail item next to Bills.

Admin. Desktop shows every section. Phone tabs are Home, Orders, Reports, Settings. Home's first row is **Payables are overdue**, and Bills is the other queue. Neither is a phone tab. Settings is occasional. The captured 390 and 1440 homes are this session.

## This week

### 1. Home and search open the report they name

- Screens: Clerk home overflow, Admin home **Needs attention**, search **Reorder report**.
- Routes: `/` , `/reports?tab=toReceive`, `/reports?tab=reorder`, `/reports?tab=held`, `/reports?tab=stock`.
- Files: `v2/apps/web/src/features/home/Homes.tsx` (the "and N more" row near line 64, held units near line 132, reorder near line 133), `v2/apps/web/src/components/GlobalSearch.tsx` (Reorder report and Reports actions).
- Today those links go to `/reports`, which is Books check. The reorder row even says "Open Reports, Purchases, Reorder", and Purchases is not a label on screen.
- Benefit: the ninth expected order opens a list that already starts Receive. Reorder and awaiting-bill open the table the sentence describes.
- Risk: low. Existing `?tab=` keys already select the report.
- Size: S.

### 2. One name for purchase orders, one name for stock

- Screens: desktop rail, Admin phone tab, back links, Help's page name.
- Routes: `/orders`, `/orders/new`, `/orders/:id`, `/items`.
- Files: `v2/apps/web/src/components/Shell.tsx` (section `orders` label "Orders", admin tab, and the `/items` child renamed to "Inventory" near line 166), `v2/apps/web/src/features/orders/Orders.tsx` back label "Orders", `v2/apps/web/src/features/help/HelpPanel.tsx` `PAGE_NAMES.orders`.
- The page title is already **Purchase orders**. The rail, the back link, and the Admin phone tab say **Orders**, next to **Sales Orders**. `/items` is **Stock** as a page title, a phone tab, and a search action, and **Inventory** as the child of a group that is also named Stock. The first in-page tab can stay **Inventory**.
- Benefit: the phone tab and the sales item stop sharing a name. The rail stops showing two names for one list.
- Risk: people who learned the short label Orders.
- Size: S.

### 3. Admin phone tabs follow the home cards

- Screens: Admin phone bar. Captured on every 390 shot, including `390_.png` and `390_settings.png`.
- Routes: `/`, `/orders`, `/bills`, `/reports`. Settings moves to More.
- Files: `v2/apps/web/src/components/Shell.tsx` `TABS.ADMIN`. More already lists the rest of the rail. Stop repeating items that are already tabs (`Shell.tsx` near the More drawer).
- Home leads with overdue payables, a new purchase order, and bills. The thumb bar leads with Orders, Reports, and Settings. Reports is already one tap from **The books are sound**.
- After the Unpaid merge, the overdue row should open Bills → Unpaid, so this bar does not need a Payables tab of its own.
- Benefit: the row on the home screen and the thumb bar are the same work.
- Risk: Settings is one More tap away.
- Size: S.

### 4. Clerk rail stops at ship, receive, and count

- Screens: Clerk desktop rail and Clerk More.
- Routes kept: `/`, `/receive`, `/stocktake`, `/items`, `/sales/orders`, `/orders`, `/guide` only from Help.
- Files: `v2/apps/web/src/components/Shell.tsx` `RAIL.CLERK`.
- Drop Invoices, Returns, and Receivables. Keep Sales orders, because **Hold to ship remaining** lives on the order. Keep Purchase orders as the lookup. Put Receive and Stock count at the top of the rail. The phone tabs are already Home, Receive, Stock, Stock count.
- Benefit: the warehouse menu matches "Receive deliveries and count stock."
- Risk: a clerk who also collects loses the invoice link. Search can still open it until proposal 12. A shop with one login for both jobs should use Admin.
- Size: S.

### 5. The Stock header does the job of the tab you are on

- Screens: `/items` and `/items?tab=receipts|shipments|adjustments|transfers`, at 390 and 1440.
- Files: `v2/apps/web/src/features/settings/Items.tsx` (the header around line 61 and the adjustments toolbar around line 219), `v2/apps/web/src/components/DataTable.tsx` (phone return drops `toolbar`).
- Inventory keeps **+ Add item**, **Create bundle**, and **Upload CSV**. Warehouse receipts gets a link to Receive. Stock adjustments gets **New transaction** in the page header, which is where **New transfer** already sits, so it shows on a phone and on an empty list. The four catalog buttons leave the other tabs. `390_items%3Ftab=adjustments.png` is the before: catalog buttons, no way to post a gain or loss.
- Benefit: adjust stock on a phone becomes header → kind → Post, instead of impossible. Receipts stops offering to add an item.
- Risk: low. Stock count stays its own wizard.
- Size: S.

### 6. Three report groups, and every current report still opens

- Screens: `/reports` at 1440 (nine tabs in one row) and 390 (three wrapped rows before Books check). `1440_reports.png`, `390_reports.png`.
- Routes: keep `/reports?tab=` values `books`, `tb`, `journal`, `held`, `toReceive`, `reorder`, `stock`, `bundles`, `movement`.
- Files: `v2/apps/web/src/features/reports/Reports.tsx`, `v2/apps/web/src/theme.css` (`.tab-sep`), `v2/docs/help/reports.md`, `v2/apps/web/src/features/home/Guide.tsx`.
- On screen the groups Accounting, Purchases, and Inventory are hairlines with `aria-hidden`, not names. Make those three the tabs. Inside each, a select holds the current reports: Books check, Trial balance, Journal entries; Awaiting bill, To receive, Reorder; Stock value, Bundles, Inventory movement. Bookmarks with `?tab=` keep working. Do not drop a CSV or a filter.
- Weekly for this tester: Books check, Trial balance, Journal entries, Stock value. Movement when someone asks what moved. To receive, Reorder, and Bundles are purchasing, not the close.
- Benefit: the phone stops spending the first screen on tab wrap. "Purchases" becomes a real control, which the home sentence already promises.
- Risk: nine names move from a tab to a select. Old muscle memory.
- Size: M.

### 7. Feedback opens on the queue that has the count

- Screens: `/feedback`. `390_feedback.png` shows **Open** selected, "No open feedback", and a red alert that 4 questions for Serhii are waiting.
- Files: `v2/apps/web/src/features/feedback/FeedbackPage.tsx` (the segmented control near line 67).
- Default to **Questions for Serhii** when `openQuestions > 0`, otherwise **Needs attention** when that set is non-empty, otherwise **Open**. Leave all six values in place this week so the design-review reflow can still show them. Do not move the edge button again here.
- Benefit: the tester's first view is the four questions, not an empty Open list that points at them.
- Risk: a builder who wanted Open first uses one extra tap.
- Size: S.

### 8. A phone row can print a label

- Screens: Stock at 390 (`390_items.png` has no row checks), `/labels` (`390_labels.png` tells you to tick rows on Stock).
- Routes: existing `/labels?items=`.
- Files: `v2/apps/web/src/components/DataTable.tsx` (selection exists only on the wide table), `v2/apps/web/src/features/settings/Items.tsx` (Print labels), `v2/apps/web/src/features/labels/LabelSheet.tsx`.
- Add a row action on the phone list that opens the current label sheet for that item. Leave Labels out of the nav. The sheet is empty until an item is chosen. Search **Print labels** can stay on `/items` until an item is in the query.
- Benefit: printing a label is possible on the clerk's phone. Today the only path is a wide table.
- Risk: a mis-tap prints. The sheet still asks for a copy count and Print.
- Size: M.

## Later

### 9. Cut the sentences that repeat the title

- Screens: sales orders, invoices, receivables, purchase orders, bills, payables, stock, the order's Shipment card.
- Files: `Sales.tsx` (subtitles near lines 161 and 488, ship line near 467), `Orders.tsx` near line 56, `BillDesk.tsx` near line 52, `Payables.tsx` near line 21, `Items.tsx` near line 61, `Sales.tsx` Receivables subtitle near line 664.
- The chips and the buttons already say invoiced, unpaid, and not shipped. The ship sentence disagrees with help. About and the help drawer keep the GAAP explanation.
- Benefit: a 390 list starts on the rows.
- Risk: a first week without the one-line definition. Acceptable once About stays linked from Help.
- Size: S.

### 10. Sales orders keep invoicing and shipping, and lose Payment

- Do this with the Invoices → Unpaid work, so "Unpaid" has one meaning.
- Files: `v2/apps/web/src/features/sales/Sales.tsx` (filter `paymentStatus`, column, `Axes`).
- An order with no invoice is already marked Unpaid. That is not the collections queue.
- Benefit: the five-order list stops repeating the invoice Open amount in a third place.
- Risk: Paid and Credit due are no longer an order filter. They live on the invoice.
- Size: S.

### 11. Returns becomes a tab on Invoices

- Routes kept: `/sales/invoices/:id`, `/sales/invoices/:id/return`, `/sales/returns/:id`.
- Files: `Shell.tsx` `SALES`, `v2/apps/web/src/features/sales/Returns.tsx` list, `Sales.tsx` invoice detail returns card.
- The register is empty in the capture and tells you to open a posted invoice. The invoice already lists its returns. Build this in the same pass as the Unpaid tab so that screen is rearranged once.
- Benefit: Sales loses a fourth item. Accounting More loses a row.
- Risk: a draft return is no longer a top-level destination. The invoice card still links to it.
- Size: M.

### 12. Search offers the actions this job's rail contains

- Files: `v2/apps/web/src/components/GlobalSearch.tsx` `ACTIONS`, using the same keys as `Shell.tsx` `RAIL`.
- A clerk who types "pay" currently sees Payables. Record search still finds records the API returns. This proposal is only the "Go to" actions.
- Benefit: search stops being a second, ungated menu.
- Risk: an admin signed in as clerk cannot jump to Settings from search. That matches the rail.
- Size: S.

### 13. One freight form, with a way back

- Routes: `/bills/freight/new`, then the draft at `/bills/:id`.
- Files: `NewFreightBill` and `DraftFreightBill` in `v2/apps/web/src/features/bills/BillPage.tsx`.
- The create screen and the draft both ask for carrier, amount, and orders. The draft then adds the carrier invoice number, the bill date, and the spread. Put those on the first screen. The draft keeps the spread preview and **Hold to post**. Add the back link **Bills**, which the inventory bill already has. Use one label for the kind: the desk says **Freight in**, the form says **Bringing stock in**, the draft says **Freight-in**, the order says **Freight-in bills**.
- Benefit: carrier, amount, and orders are entered once, and freight can be left the same way as any other bill.
- Risk: the spread preview is accurate after save. Keep that preview on the draft.
- Size: M.

### 14. A draft bill says each quantity once

- Files: `v2/apps/web/src/features/bills/BillPage.tsx` (the "received N · ordered N" line and the orange remainder sentence), `v2/apps/web/src/features/bills/MatchPanel.tsx`.
- Match to order already shows ordered, received, this bill, and all bills. The line repeats received and ordered. The orange sentence that says where the remainder goes (still inbound, or waiting for another bill) is the one to keep. The chip "Billing more than received" does not say that.
- Benefit: one status per line on the screen accounting posts from.
- Risk: low if the remainder sentence stays.
- Size: S.

### 15. Inventory movement opens the receipt

- Files: `v2/apps/api/src/routes/reports.ts`, where a warehouse receipt's `transactionUrl` points at `/orders/:poId`.
- The receipt page already links to the order. The movement row should open `/receipts/:id`.
- Benefit: the receipt has one page.
- Risk: someone who wanted the order uses the link on the receipt.
- Size: S.

### 16. To receive becomes a view on purchase orders

- After proposal 6, so the report select shrinks cleanly.
- Routes: `/orders` with the existing receiving filter, plus outstanding lines, age, warehouse, and the order-cost total. `/reports?tab=toReceive` redirects. Row action stays `/receive?po=`.
- Files: `v2/apps/web/src/features/orders/Orders.tsx`, `v2/apps/web/src/lib/orderFilters.ts`, `Reports.tsx`.
- Orders already filters Receiving and Billing. To receive adds the line quantities, the age, and the receive link.
- Benefit: one open-PO list.
- Risk: the order filter bar is already long. Those extras have to appear on the row.
- Size: M.

### 17. Awaiting-bill lines sit on Bills

- After the Unpaid merge, so BillDesk is edited once.
- Files: `v2/apps/web/src/features/bills/BillDesk.tsx`, `Reports.tsx`. `GET /api/reports/held` stays. `/reports?tab=held` redirects.
- To review is draft bills. Held lines are units counted at the dock with no bill yet, including after a void. Keep it line-based, with days waiting.
- Benefit: the third view of that quantity goes away. Stock value still shows the count.
- Risk: mixing a line queue into a bill list. Give it its own tab, beside To review, so Unpaid stays about money.
- Size: M.

### 18. One way to ask how something works

- Files: `v2/apps/web/src/features/home/Homes.tsx` (`AskHelp` on every home), `v2/apps/web/src/features/home/AskHelp.tsx`, `v2/apps/web/src/features/help/HelpPanel.tsx`.
- When header Help is configured, Home does not also show **Ask how something works**. If Help is not configured, keep the home field, because the header control would have nothing to say. Link About from Help and take it off the daily rail.
- Benefit: Home is the work for that job. The receive question is asked in one place.
- Risk: two components today post slightly different help endpoints (`/help/chat` versus the streamed panel). Confirm both answer before removing the home field.
- Size: S.

### 19. Settings stops sending you back through setup

- Screens: Settings tabs Team, Warehouses & vendors, Accounts, Transaction map, Company. At 390 they wrap to two rows (`390_settings.png`). That wrap is acceptable. The duplicate flows are not.
- Files: `v2/apps/web/src/features/settings/Settings.tsx`, `v2/apps/web/src/features/settings/Companies.tsx`, `v2/apps/web/src/features/setup/SetupWizard.tsx`.
- Add a vendor on Warehouses & vendors. The tab currently lists vendors and says to add them from setup. Drop **Open setup** once setup is complete. Keep creating and switching test companies in the admin avatar **Switch company…**. Accounting can open Settings, and the Company tab has no job check, so Accounting can delete a test company today.
- Benefit: warehouses, vendors, and companies each have one door.
- Risk: opening stock and the first items still belong to the wizard.
- Size: M.

### 20. The same words on the sales documents

- Files: `v2/apps/web/src/components/ui.tsx` (status label for the refund state), `Sales.tsx` (filter "Credit due", order line item text), invoice line rendering in the same file.
- The Payment filter says **Credit due**. The list chip says **Refund due**. The order line says "P150 Controller". The invoice line says "02-005-00085 · P150 Controller".
- Benefit: the filter, the chip, and the two documents match.
- Risk: none.
- Size: S.

### 21. Accounting home shows what customers owe

- Only after Invoices → Unpaid exists. Do not point a new stat at `/sales/receivables`.
- Files: `v2/apps/web/src/features/home/Homes.tsx` Accounting home and the Admin Money block. `GET /api/home` has payable cents and no receivables figure (`v2/apps/web/src/lib/types.ts`).
- Benefit: record payment becomes Home → that figure → the invoice → hold. Today Accounting home is vendor money only, and the phone path is More → Invoices.
- Risk: a second money row if it ships before the tab.
- Size: S, plus a small home API field.

### 22. Books check shows shipped-not-invoiced

- Files: `Reports.tsx` `BooksCheck`. The figures `outboundGlCents` and `outboundOpenCents` are already on `GET /api/books/check` (`v2/apps/api/src/books.ts`). Help describes the check. The card is not rendered.
- Do this after proposal 6 so the phone is not adding a fifth card under three rows of tabs.
- Benefit: the close check matches the help page. No new report.
- Risk: one more card.
- Size: S.

## Before and after

Desktop groups start open. The `/items` child is labeled Inventory only inside the desktop Stock group. Phone More today repeats the tabs. After, More lists only what is not already a tab. About is linked from Help. Feedback stays on the edge button. Payables and Receivables are omitted here because the other job is removing them as nav items.

```
CLERK desktop before
Home
Sales
  Sales Orders
  Invoices
  Returns
  Receivables
Purchases
  Orders
Stock
  Inventory
  Receive
  Stock count
About

CLERK desktop after
Home
Receive
Stock count
Stock
Sales orders
Purchase orders

CLERK phone before
Home, Receive, Stock, Stock count, More
More: Sales Orders, Invoices, Returns, Receivables, Orders, About
     (plus the tabs again)

CLERK phone after
Home, Receive, Stock, Stock count, More
More: Sales orders, Purchase orders

ACCOUNTING desktop before
Home
Sales
  Sales Orders, Invoices, Returns, Receivables
Purchases
  Orders, Bills, Payables
Stock
  Inventory, Receive
Reports, Settings, About, Feedback

ACCOUNTING desktop after
Home
Bills
Sales
  Sales orders
  Invoices
  Returns
Purchase orders
Stock
Reports
Settings

ACCOUNTING phone before
Home, Bills, Payables, Reports, More

ACCOUNTING phone after
Home, Bills, Invoices, Reports, More
More: Sales orders, Returns, Purchase orders, Stock, Settings
(Payables leaves this bar when Unpaid is the pay list.
 Invoices takes the slot so a customer payment is one tap.)

ADMIN desktop before
Home
Sales
  Sales Orders, Invoices, Returns, Receivables
Purchases
  Orders, Bills, Payables
Stock
  Inventory, Receive, Stock count
Reports, Settings, About, Feedback

ADMIN desktop after
Home
Purchases
  Purchase orders
  Bills
Sales
  Sales orders
  Invoices
  Returns
Stock
  Stock
  Receive
  Stock count
Reports
Settings

ADMIN phone before
Home, Orders, Reports, Settings, More

ADMIN phone after
Home, Purchase orders, Bills, Reports, More
More: Sales orders, Invoices, Returns, Stock, Receive, Stock count, Settings
```

## Copy that explains a control the screen already shows

Leave these alone until proposal 9, then delete the list-page lines. Keep the remainder sentence on a draft bill and the Books check explanation.

- "An order commits to sell. Ship takes the stock out, and the invoice posts what the customer owes." `Sales.tsx` sales-order subtitle. The three chips are on the next row. `1440_sales_orders.png`.
- "Ship releases invoiced units from customer custody." `Sales.tsx` Shipment card. Help allows the other order.
- "Posted from a sales order. A payment clears what the customer still owes." `Sales.tsx` Invoices subtitle.
- "Posted invoices not yet settled, by due date." Receivables. The Payables subtitle is that sentence with bills.
- "An order commits to buy; it posts nothing. Its bill posts the money, and its receipts bring the stock in." `Orders.tsx`.
- "Vendor bills are the only purchase documents that post money. Review what the dock received, then post." `BillDesk.tsx`. The same lesson is in the accounting guided step.
- "Items, receipts, adjustments and transfers." `Items.tsx`. It omits the Sales shipments tab that is on the next row.
- "Each line compares two records written by different code…" Books check. This one earns its place. It says why the four cards exist.
- About's opening paragraph (`Guide.tsx`) repeats the no-password line, the phone-tab line, and the order-posts-nothing line that Settings and the job picker also use.

## Kept on purpose

Purchase orders and bills stay separate screens. Receive, the order register, and an aged outstanding view stay three jobs until proposal 16 folds only the aged view into the register. Stock count and the one-line adjustment stay two screens. Stock value stays a report because the item list has sell price and on-hand, not average or ledger. Inventory movement stays because the four stock tabs have no date range and no running balance. The freight bill stays out of the nav. Labels stay out of the nav until an item is chosen.
