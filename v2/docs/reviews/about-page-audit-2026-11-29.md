# About Page (`Guide.tsx`) Audit — 2026-11-29

Audit of [Guide.tsx](file:///home/alex/Desktop/Projects/web/ProfitIndex-worktrees/r-docs-1129/v2/apps/web/src/features/home/Guide.tsx) against the current router (`App.tsx`), navigation model (`components/nav/model.ts`), `Shell.tsx`, `GlobalSearch.tsx`, `Homes.tsx`, and feature screens.

Format: **Statement in Guide.tsx** -> **What is true now** -> **Source file:line**

---

## Intro & Navigation (`Guide.tsx:41-43`)

1. **"Home shows the work waiting for your job. On Admin Home, Net position is receivables less payables. Change the period on Money in vs out to update the chart and comparisons. On Clerk Home, Quick actions opens Receive, Stock count, Print label and Returns."**
   - **What is true now (Admin Home missing sections):** Admin Home also has a **New purchase order** header button, **Receive** and **Freight bill** buttons on the **Net position** hero card, three KPI cards (**We owe**, **Customers owe**, **Inventory value**), **Money in vs out** period selector (`7d`, `30d`, `Month`, `Quarter`), **Aging** (payables and receivables), **Due this week** (bills due in the next 7 days), **Work waiting** (Bills to review, Unknown items, Units awaiting a bill, plus Items at reorder minimum when > 0), **Recent activity** (latest 5 journal entries), and **Books check**.
   - **Source:** `v2/apps/web/src/features/home/Homes.tsx:197-288`, `v2/apps/web/src/components/PeriodSelect.tsx:4`.

2. **(Missing) Accounting Home**
   - **What is true now:** Accounting Home is not described. It shows a **Review next bill** header button when drafts exist, three KPI cards (**We owe** or **Vendors owe us**, **Overdue**, **Due in 7 days**), **Due this week**, **Aging** (payables), and **Work waiting** (Bills to review, Unknown items, Units awaiting a bill).
   - **Source:** `v2/apps/web/src/features/home/Homes.tsx:145-195`.

3. **(Missing) Clerk Home expected deliveries, GuidedPath, and Ask how something works**
   - **What is true now:** Clerk Home also shows **Work waiting** (deliveries in progress with Resume, and **Expected deliveries**). All three Home views show a role-specific getting-started checklist (**Welcome** / **Next step**) until completed, and **Ask how something works** at the bottom.
   - **Source:** `v2/apps/web/src/features/home/Homes.tsx:55-103, 186-191, 263-269`, `v2/apps/web/src/features/home/GuidedPath.tsx:11-36`, `v2/apps/web/src/features/home/AskHelp.tsx:10-48`.

4. **"Your job (clerk, accounting, or admin) chooses the navigation."**
   - **What is true now:** In the UI (`Who's working?`, `Settings > Team`, avatar menu), the three jobs are labeled **Warehouse**, **Accounting**, and **Admin**.
   - **Source:** `v2/apps/web/src/lib/profile.tsx:26`, `v2/apps/web/src/components/Shell.tsx:200`, `v2/apps/web/src/features/home/ProfilePicker.tsx:17-21`.

5. **"The row under it lists that section's pages."**
   - **What is true now:** There is no second navigation row under the top bar (`SHELL_SUB_HEIGHT = 0`). For **Sales**, **Purchases**, and **Warehouse**, the section's pages render as **folder tabs** at the top of the page sheet above the content. **Home** and **Reports** have no folder tabs. On Purchases, the **Bills** folder tab shows a badge count of draft bills to review.
   - **Source:** `v2/apps/web/src/components/nav/model.ts:67-86, 137-138`, `v2/apps/web/src/components/Shell.tsx:125, 182-185, 251-271`.

6. **"Settings, About and Feedback are in the avatar menu for admin and accounting."**
   - **What is true now:** For every job, the avatar menu also holds **Switch person** and **Appearance** (**Match this device**, **Light**, **Dark**); for admins, it also holds **Switch company…**. On phones, **Settings**, **About**, and **Feedback** are also listed under **More** for admin and accounting.
   - **Source:** `v2/apps/web/src/components/Shell.tsx:198-231`, `v2/apps/web/src/components/nav/model.ts:46-47, 53, 117-125`.

7. **"From a tablet width the sections are icons on the left."**
   - **What is true now:** Accurate for `641px–1099px` (`rail` mode); folder tabs remain above the page sheet for multi-page sections.
   - **Source:** `v2/apps/web/src/components/nav/model.ts:130-134`, `v2/apps/web/src/components/Shell.tsx:125, 238-243`.

8. **"On phones, admins have Home, Purchase orders, Bills and Reports. More opens Settings and the other sections."**
   - **What is true now:**
     - On phones (`<= 640px`), the admin bottom bar shortens "Purchase orders" to **Orders** (via `phoneTabLabel`), showing **Home**, **Orders**, **Bills**, **Reports**, and **More**.
     - **Accounting** phone navigation is missing: accounting has **Home**, **Bills**, **Reports**, and **More** in the bottom bar.
     - For admin and accounting, **More** opens Settings, About, Feedback, and the remaining pages (`Sales orders`, `Invoices`, `Returns`, `Stock`, `Receive`, and for admin `Stock count`; `Purchase orders` is also under More for accounting).
   - **Source:** `v2/apps/web/src/components/nav/model.ts:37-48, 122-125, 130-134, 140-143`, `v2/apps/web/src/components/Shell.tsx:278-316`.

9. **(Missing) Global search (`Ctrl K` / `⌘K` / `/`)**
   - **What is true now:** The top bar includes a **Search** control (keyboard shortcuts `Ctrl K` / `⌘K`, or `/` outside text fields). It offers quick **Go to** actions and searches purchase orders and items (all jobs), plus bills, vendors, journal entries, vendor credits, and payments (Accounting and Admin).
   - **Source:** `v2/apps/web/src/components/Shell.tsx:187`, `v2/apps/web/src/components/GlobalSearch.tsx:13-45, 88-116`, `v2/apps/api/src/routes/search.ts:14-47`.

---

## Document flow & Sales (`Guide.tsx:45-89`)

10. **"On the invoice, enter the amount and hold Record payment." (`Guide.tsx:61`) / "enter Amount $ and hold Record payment." (`Guide.tsx:83`)**
    - **What is true now:** The hold button inside the **Record payment** card on the invoice detail page is labeled **Hold to record payment** (while the quick swipe button on Invoices rows is **Record payment**, which scrolls to that card).
    - **Source:** `v2/apps/web/src/features/sales/Sales.tsx:554-559, 700-728`.

11. **"Open an order to change lines while it is still open. ... Tick rows to export them to CSV." (`Guide.tsx:71`)**
    - **What is true now:** On an open sales order, after changing lines, shipping & handling, or tax rate, press **Save lines** to persist changes. The Sales orders list also has **Open**, **Closed / cancelled**, and **All** tabs, search, filters (Customer, Invoicing, Payment, Shipping, Created from/to), saved views, and a **Columns** chooser on wide screens.
    - **Source:** `v2/apps/web/src/features/sales/Sales.tsx:85-90, 138-205, 466`, `v2/apps/web/src/components/DataTable.tsx:152-167`.

12. **"Void an unpaid invoice with no posted returns..." (`Guide.tsx:74`)**
    - **What is true now:** On the invoice detail page, choose **Void…**, then **Hold to void {number}**.
    - **Source:** `v2/apps/web/src/features/sales/Sales.tsx:732-743`.

13. **"Pick the receiving warehouse, date and reason. ... Returns lists the RMA documents and their status." (`Guide.tsx:77`)**
    - **What is true now:** On **Return items**, the warehouse field is labeled **Receive into**; if a line is serial-tracked, **Serial numbers** (one per line) are required. The **Returns** page has **All**, **Draft**, **Posted**, and **Void** tabs, and a draft return also has **Hold to void draft** alongside **Hold to post return**.
    - **Source:** `v2/apps/web/src/features/sales/Returns.tsx:36-45, 178-203, 268-274`.

14. **"Net receivables, Past due, and Customers appear above both tabs." (`Guide.tsx:80`)**
    - **What is true now:** Only **Net receivables** and **Past due** KPI cards appear above the tabs on Invoices (`AgingSummary` renders two cards, not three — there is no **Customers** card). When any invoice is overdue, an alert banner with **View unpaid** appears.
    - **Source:** `v2/apps/web/src/features/sales/Sales.tsx:532-537`, `v2/apps/web/src/components/AgingList.tsx:12-23`.

---

## Purchases (`Guide.tsx:91-112`)

15. **"Purchase orders. ... Tick rows to export them to CSV." (`Guide.tsx:94`)**
    - **What is true now:** Purchase orders also has **Open**, **Closed / cancelled**, and **All** tabs, search, filters (Vendor, Billing, Payment, Receiving, Created from/to), saved views, and a **Columns** chooser on wide screens. Opening an order also shows **Add a freight bill** and any freight-in bills covering that order.
    - **Source:** `v2/apps/web/src/features/orders/Orders.tsx:77-120, 381-423`.

16. **"Open a draft to check the vendor, vendor invoice number, dates, quantities, prices, discounts, and shipping." (`Guide.tsx:97`)**
    - **What is true now:** On a draft inventory bill, you can also **Attach the vendor's bill** (image or PDF), pick how freight is spread (**Line value** or **Units**), review **Match to order** (when linked to a PO), and preview **What will be booked**. On Bills, selecting rows on wide screens also offers **Export CSV detail** (one row per bill line).
    - **Source:** `v2/apps/web/src/features/bills/BillPage.tsx:189-198, 240-293`, `v2/apps/web/src/features/bills/BillDesk.tsx:148-159`.

17. **"Review the allocation and the posting preview before posting." (`Guide.tsx:100`)**
    - **What is true now:** Creating a freight bill (**Continue**) opens a draft freight bill (`DraftFreightBill`) where you enter **Carrier's invoice number**, **Bill date**, and (for freight-in) pick **Spread by line value** or **Spread by units** and review **Spread (as last saved)** before **Hold to post**. Draft freight bills do not show a Dr/Cr posting preview table (unlike draft inventory bills).
    - **Source:** `v2/apps/web/src/features/bills/BillPage.tsx:370-489`.

18. **(Missing) Voiding a posted payment (`Guide.tsx:106, 109`)**
    - **What is true now:** On a posted bill's **Payments and credits** card, posted payments have a **Void** button that reverses the payment entry.
    - **Source:** `v2/apps/web/src/features/bills/BillPage.tsx:663-667`.

---

## Stock (`Guide.tsx:129-156`)

19. **"Every item and bundle, with on hand, awaiting bill, and price. ... Edit covers name, weight, size, brand, category, default vendor, reorder minimum, and reorder quantity. The SKU is set when the item is added." (`Guide.tsx:132`)**
    - **What is true now:**
      - Inventory rows also show **in transfer** counts when units are moving between warehouses.
      - Selecting an item row opens **Item details**, where **SKU** is editable (`PUT /api/items/:id` accepts `sku`), alongside **Name**, **Serial number**, **Model number**, **Weight (lb)**, **Length × Width × Height (in)**, **Brand**, **Category**, **Default vendor**, **Reorder minimum**, and **Reorder quantity**.
    - **Source:** `v2/apps/web/src/features/settings/Items.tsx:163, 187, 215, 765-798`, `v2/apps/api/src/routes/catalog.ts:55-60, 142-146`.

20. **"Receive on phone. ... Open scanner reads the box barcode. No barcode? Pick the item." (`Guide.tsx:147`)**
    - **What is true now:** When AI is available, the scanner also lets you photograph a packing slip to extract matched lines for review. For an unknown barcode, you can tap **describe it** to leave a note for accounting, and offline scans queue on the device and send when back online.
    - **Source:** `v2/apps/web/src/features/receive/ReceiveWizard.tsx:284-290, 452-458, 547, 560-593, 620-622`.

21. **"On a phone, swipe the item row left or open its actions menu, then choose Print label. On a larger screen, tick items and choose Print labels." (`Guide.tsx:153`)**
    - **What is true now:** On medium screens (`641px–899px`, below the 900px table breakpoint), each item row also shows a **Print label** button; on wide screens (`>= 900px`), tick items and choose **Print labels**. The label sheet supports up to 50 copies per item.
    - **Source:** `v2/apps/web/src/features/settings/Items.tsx:171, 192, 217`, `v2/apps/web/src/components/DataTable.tsx:92, 107`, `v2/apps/web/src/features/labels/LabelSheet.tsx:44, 70`.

---

## Reports (`Guide.tsx:158-182`)

22. **"Books check. Compares debits with credits and Accounts Payable with open bills, vendor by vendor. It checks stock at average cost by item and checks the value of billed goods still with vendors. It also compares each inventory account balance with the stock value recorded in that account." (`Guide.tsx:161`)**
    - **What is true now:** Books check also checks inventory shipped but not yet invoiced (`inventoryOutbound`) against open sales order lines, and checks physical stock registers (`ON_HAND`, `HELD`, `CUSTODIAL`, `VENDOR_HELD`, `TRANSFER_IN_TRANSIT`).
    - **Source:** `v2/apps/api/src/books.ts:94-195`, `v2/apps/web/src/features/reports/Reports.tsx:318-367`.

23. **"Inventory movement lists stock movements, including Transfer out and Transfer in." (`Guide.tsx:173`)**
    - **What is true now:** Inventory movement also provides a period selector (`7d`, `30d`, `Month`, `Quarter`), custom date range, item search, and Type, Brand, and Category filters.
    - **Source:** `v2/apps/web/src/features/reports/Reports.tsx:740-808`.

---

## Settings, Feedback & Help (`Guide.tsx:184-225`)

24. **"Team. People and their jobs: clerk, accounting, or admin." (`Guide.tsx:190`)**
    - **What is true now:** The UI displays jobs as **Warehouse**, **Accounting**, and **Admin**.
    - **Source:** `v2/apps/web/src/lib/profile.tsx:26`, `v2/apps/web/src/features/settings/Settings.tsx:83, 112`.

25. **"More vendors are added from the setup link on this tab." (`Guide.tsx:193`)**
    - **What is true now:** The link on the Vendors card is **Add in setup**, which opens `/setup` (where vendors can be added one by one or imported from CSV).
    - **Source:** `v2/apps/web/src/features/settings/Settings.tsx:231-239`, `v2/apps/web/src/features/setup/SetupWizard.tsx:588-591`.

26. **"Transaction map. ... Select a document to edit its account assignments." (`Guide.tsx:199`)**
    - **What is true now:** Transaction map also lets you filter by **All classes**, **Posting**, or **Non-posting**, change a document's class between **Posting** and **Non-posting**, and **Add document** to define custom documents (marked **Not used by any screen yet**).
    - **Source:** `v2/apps/web/src/features/settings/TransactionMap.tsx:21-24, 96-99, 161-189, 227`.

27. **"The Feedback page opens on Questions for Serhii if any are unanswered, then on Needs attention if notes are waiting for an answer or a confirmed spec, otherwise on Open. ... When clarify is available, Clarify asks the questions that turn the note into a spec." (`Guide.tsx:219`)**
    - **What is true now:**
      - Feedback also has an **Operations & logic** tab (`DESIGN`) for whole-app workflow and accounting rule suggestions (not pinned to one screen).
      - On notes in Feedback, the clarify action button is labeled **Clarify**, **Answer the question**, or **Change the spec** depending on note state.
      - The Feedback control is on the right edge on wide screens, in the top header on tablets (`<= 899px`), and in the bottom tab bar on phones; it is hidden on `/receive`, `/stocktake`, and `/labels`.
    - **Source:** `v2/apps/web/src/features/feedback/FeedbackPage.tsx:18-52, 106-108`, `v2/apps/web/src/features/feedback/FeedbackLayer.tsx:98-100, 149, 226-237`.

28. **"Help. The help button in the header opens a panel for the screen you are on." (`Guide.tsx:222`)**
    - **What is true now:** Home also has **Ask how something works** at the bottom of the screen, which answers questions and offers **Take me to {screen}** links.
    - **Source:** `v2/apps/web/src/features/home/AskHelp.tsx:10-48`, `v2/apps/web/src/features/home/Homes.tsx:99, 191, 269`.
