# Stage B Redesign Inventory & Work Packages

Pre-digested screen inventory for migrating `v2/apps/web/src/features/` (excluding pilot features `bills/` and `home/`) to the Stage A card-based design system (`Card`, `KpiCard`, `HeroCard`, `StatusPill`, `SegmentBar`, `PeriodSelect`, `AlertBanner`, `LineChart`, and `DataTable` card variant).

Router source: `v2/apps/web/src/App.tsx` (plus shell overlays in `v2/apps/web/src/components/Shell.tsx` and `App.tsx`).

---

## Phone-First Clerk Constraint (Big Touch Targets)

The following feature directories are **phone-first for dock/warehouse clerks** (often one-handed or wearing gloves; must preserve `>= 44px` hit targets, `TactileButton` / `size="xl"` `72px` CTAs, `ActionIcon size={44}`, and full-screen `Scanner` ergonomics from `v2/DESIGN.md`):

- **`receive/`** (`/receive` — `ReceiveWizard.tsx`)
- **`scan/`** (`/receive/practice` — `Practice.tsx`, plus shared `Scanner.tsx` overlay)
- **`stocktake/`** (`/stocktake` — `Stocktake.tsx`)
- **`labels/`** (`/labels` — `LabelSheet.tsx`, print sheet + phone-accessible controls)

---

## Feature Inventory

### 1. `feedback/`

Supporting helper (no UI): `v2/apps/web/src/features/feedback/anchor.ts`.

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/feedback` | `FeedbackPage` (`v2/apps/web/src/features/feedback/FeedbackPage.tsx`, `Questions.tsx`, `Suggestions.tsx`, `ClarifyChat.tsx`, `feedback.css`) | `PageHeader`, `PageTabs`/`PageTabPanel`, `Alert.feedback-attention`, hand-rolled `.ruled`/`.ruled-row` lists, Mantine `Badge`, `SegmentedControl` (in `Questions`), `Select`/`Textarea` form (in `Suggestions`), Mantine `Drawer` + `Paper withBorder` (in `ClarifyChat`) | `Alert.feedback-attention` -> `AlertBanner`; `.ruled`/`.ruled-row` note/question/suggestion rows -> `Card` list; `Badge` -> `StatusPill`; `ClarifyChat` spec `Paper` -> `Card` |
| Shell global overlay (`<FeedbackLayer />` in `App.tsx`, portaled to `#shell-feedback` / `#shell-phone-feedback`) | `FeedbackLayer` (`v2/apps/web/src/features/feedback/FeedbackLayer.tsx`, `feedback.css`) | Edge `.fb-tab` / header `.fb-header-button`, Mantine `Menu`, `.fb-overlay`/`.fb-pin` + `Popover`, `.fb-fixed` toast bar, Mantine `Drawer`, `Chips` (from `onboarding/Onboarding.tsx`), `Textarea`/`TextInput`/`FileButton` | Keep edge tab/pin overlay mechanics; `Drawer` form + `.fb-fixed` banner -> `Card`/`AlertBanner` tokens and `StatusPill` counts where applicable |

### 2. `help/`

Supporting helper (no UI): `v2/apps/web/src/features/help/stream.ts`.

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| Shell header overlay (`<HelpPanel />` in `Shell.tsx`) | `HelpPanel` (`v2/apps/web/src/features/help/HelpPanel.tsx`) | Header `ActionIcon` (`44px`), Mantine `Drawer` (right, `440px`), `ScrollArea`, inline-bordered turn `Stack` blocks, `Alert` error, `Textarea` + `ActionIcon` send | Turn `Stack` blocks -> `Card` messages (user sunken vs assistant plate); `Alert` -> `AlertBanner` |

### 3. `labels/` — **PHONE-FIRST / CLERK (BIG TOUCH TARGETS)**

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/labels` (`?items=...`) | `LabelSheet` (`v2/apps/web/src/features/labels/LabelSheet.tsx`, `v2/apps/web/src/features/labels/labels.css`) | `PageHeader`, `NumberInput` (`hideControls`), `Button` (Print), `.label-sheet` / `.label` CSS grid (`4in × 2in` print cards with `zxing-wasm` SVG barcodes) | Top `.no-print` controls -> `Card` toolbar with `>= 44px` controls; preserve `.label-sheet` / `@media print` geometry untouched |

### 4. `orders/`

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/orders` | `Orders` (`v2/apps/web/src/features/orders/Orders.tsx`, `v2/apps/web/src/lib/orderFilters.ts`) | `PullToRefresh`, `PageHeader`, `PageTabs` (`orderLifecycleTabs`), `TextInput` search + `Collapse` filter `SimpleGrid` (`Select`, `TextInput type="date"`), `SavedViews`, `DataTable` (selectable + CSV export + `phoneGroup`), `StatusBadge`, `ReceivingBadge`, `Money` | Filters + `SavedViews` -> `Card` filter bar; `DataTable` -> `DataTable` card variant; `StatusBadge`/`ReceivingBadge` -> `StatusPill` |
| `/orders/new` | `NewOrder` (`v2/apps/web/src/features/orders/Orders.tsx`) | `PageHeader`, `Problem`, `SimpleGrid` (`Select` vendor/warehouse), `.form-line` repeating rows (`Select`, `NumberInput`, `ActionIcon size={44}` remove), `Textarea`, `Alert`, `useBlurErrors` | Header fields + line-item builder + notes/footer -> grouped `Card` sections; inline error `Alert` -> `AlertBanner` |
| `/orders/:id` | `OrderDetail` (`v2/apps/web/src/features/orders/Orders.tsx`) | `PageHeader` + `Axes` badges, `Card withBorder className="section"` around Mantine `Table.ScrollContainer` (lines), `SimpleGrid` of 3 `Card withBorder className="section"` panels (Bills, Warehouse receipts, Freight-in bills), `StatusBadge` | Top metadata -> summary `Card` / `KpiCard` strip; line `Table` + related doc `Card`s -> `Card` + `DataTable` card variant; `StatusBadge` -> `StatusPill` |

### 5. `receive/` — **PHONE-FIRST / CLERK (BIG TOUCH TARGETS)**

Supporting helper (no UI): `v2/apps/web/src/features/receive/outbox.ts`.

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/receive` (`?po=N`) | `ReceiveWizard` (`v2/apps/web/src/features/receive/ReceiveWizard.tsx`) | 5-step wizard: `Title` + `Badge` step pill + `Progress`, `WhereStep` (`SimpleGrid` of `UnstyledButton` > `Card withBorder`, `minHeight: 76`), `WhoStep` (expected PO `Card`s + supplier `Select` `Card` + "Not sure" button), `ScanAndCheck` (offline `Alert`, expected PO `Card`, `TactileButton size="xl"`, `LineList` `Card`s with `ActionIcon size={44}` `-/+`, `AddByHand` `Select`/`TextInput`, `TactileButton tone="signal"`, `Scanner` overlay, packing-slip `Modal fullScreen`, `NameUnknown` `Modal`), `DoneStep` (`ReceiptPrinter` + `TactileButton size="xl"`) | Step `Badge` -> `StatusPill`; `Alert` (offline/serial/unknown) -> `AlertBanner`; warehouse/expected-PO/line `Card`s -> new `Card` keeping `>= 44–76px` targets and `TactileButton`/`ReceiptPrinter`/`Scanner` untouched |

### 6. `reports/`

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/reports` (`?cat=&tab=`) | `Reports` (`v2/apps/web/src/features/reports/Reports.tsx`, `v2/apps/web/src/lib/csv.ts`) | `PageHeader`, `PageTabs` (3 categories: Accounting, Purchases, Inventory), `NativeSelect` sub-report switcher (9 sub-views) | Category `PageTabs` + sub-report selector -> `Card` / `SegmentBar` report header |
| `/reports?tab=books` | `BooksCheck` (in `Reports.tsx`) | Stack of 4 `Card withBorder` check cards (pass/fail icon + figures), `Alert` problems | 4 check cards -> `Card` / `KpiCard` grid with `StatusPill` ("Agrees" / "Does not agree"); problems `Alert` -> `AlertBanner` |
| `/reports?tab=tb` | `TrialBalance` (in `Reports.tsx`) | `ExportCsvButton`, Mantine `Table.ScrollContainer` with indented hierarchy + totals row | Wrap in `Card` with header toolbar (`ExportCsvButton`) + `DataTable` card variant or styled accounting `Table` inside `Card` |
| `/reports?tab=journal` | `Journal` (in `Reports.tsx`) | Filter `Group` (`Select`, `TextInput`, 2 date inputs), `FilterSummary`, `ExportCsvButton`, `Alert`, Mantine `Table` grouped by entry with Debit/Credit columns, "Show 50 more" pagination | Filter bar -> `Card`; journal table -> `Card` container (`DataTable` card variant or grouped ledger table); error `Alert` -> `AlertBanner` |
| `/reports?tab=held` | `HeldStock` (in `Reports.tsx`) | `TextInput` search, `FilterSummary`, `DataTable` (`phone` uses `.fig` / `.fig-warn`) | Search -> `Card` filter bar; `DataTable` -> `DataTable` card variant + `StatusPill` wait warning |
| `/reports?tab=toReceive` | `ToReceiveReport` (in `Reports.tsx`) | `TextInput` + `Select` warehouse, `FilterSummary`, summary text, `DataTable` | Filters -> `Card` filter bar; summary line -> `KpiCard` row (`units` + `order cost`); `DataTable` -> `DataTable` card variant + `StatusPill` billing |
| `/reports?tab=reorder` | `ReorderReport` (in `Reports.tsx`) | `TextInput` + `Select` warehouse, `FilterSummary`, `DataTable` with `selectable` ("Create purchase orders" + CSV) | Filters -> `Card` filter bar; `DataTable` -> `DataTable` card variant |
| `/reports?tab=stock` | `StockValue` (in `Reports.tsx`) | `TextInput` + `Checkbox` ("Hide zero stock"), `FilterSummary`, `ExportCsvButton`, Mantine `Table` with variance highlight + totals row | Filters -> `Card` filter bar; summary totals -> `KpiCard` row (Value vs Ledger); `Table` -> `Card` + `DataTable` card variant |
| `/reports?tab=bundles` | `BundlesReport` (in `Reports.tsx`) | `TextInput` + `Checkbox`, `FilterSummary`, `ExportCsvButton`, Mantine `Table` (bundle parent rows + indented component rows) | Filters -> `Card` filter bar; nested bundle `Table` -> `Card` container (grouped rows / `DataTable` card variant) |
| `/reports?tab=movement` | `InventoryMovementReport` (in `Reports.tsx`) | Date range + search + 3 `Select`s, `FilterSummary`, `ExportCsvButton`, `Alert`, Mantine `Table` (10 cols) | Date/filter toolbar -> `Card` (`PeriodSelect` + filters); `Table` -> `Card` + `DataTable` card variant; `Alert` -> `AlertBanner` |

### 7. `sales/`

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/sales/orders` | `SalesOrders` (`v2/apps/web/src/features/sales/Sales.tsx`) | `PullToRefresh`, `PageHeader`, `PageTabs` (`orderLifecycleTabs`), `TextInput` + `Collapse` filter `SimpleGrid`, `SavedViews`, `DataTable` (selectable + CSV + `phoneGroup`), `StatusBadge` (`Axes`), `Money` | Filters + `SavedViews` -> `Card` filter bar; `DataTable` -> `DataTable` card variant; `StatusBadge` -> `StatusPill` |
| `/sales/orders/new` | `NewSalesOrder` (`v2/apps/web/src/features/sales/Sales.tsx`) | `PageHeader`, `Problem`, `SimpleGrid` (customer/new customer/warehouse), `.form-line` repeating rows (`Select`, `NumberInput`, `ActionIcon size={44}`), shipping/tax `SimpleGrid`, `Textarea`, `SalesTotals`, `Alert`, `useBlurErrors` | Customer/shipping, line items, and `SalesTotals` summary -> grouped `Card` sections; error `Alert` -> `AlertBanner` |
| `/sales/orders/:id` | `SalesOrderDetail` (`v2/apps/web/src/features/sales/Sales.tsx`) | `PageHeader` + `Axes`, `Card withBorder className="section"` editable lines `Table` + shipping/tax + `SalesTotals`, `Textarea` notes, `SimpleGrid` of 2 `Card`s (Invoices list + `HoldToConfirmButton`, Shipment + `HoldToConfirmButton` + Cancel) | Line editor, Invoices card, and Shipment card -> new `Card` sections; `StatusBadge` -> `StatusPill`; keep `HoldToConfirmButton` |
| `/sales/invoices` (`?tab=unpaid\|all`) | `Invoices`, `AllInvoices` (`v2/apps/web/src/features/sales/Sales.tsx`, `v2/apps/web/src/components/AgingList.tsx`) | `PullToRefresh`, `PageHeader`, `AgingSummary` (`SimpleGrid` of 3 `Stat`s), `PageTabs` (Unpaid / All), `AgingList` (grouped `DataTable` per customer), `DataTable` (selectable + CSV + `phoneActions`), `StatusBadge` | `AgingSummary` `Stat` row -> `KpiCard` row; `AgingList` & `AllInvoices` -> `Card` + `DataTable` card variant; `StatusBadge` -> `StatusPill` |
| `/sales/invoices/:id` (`#record-payment`) | `InvoiceDetail` (`v2/apps/web/src/features/sales/Sales.tsx`) | `PageHeader` + `StatusBadge` + Return CTA, 2-col `SimpleGrid` `Card`s (Total / Open), `Card` lines `Table` + `SalesTotals`, optional Returns/Payments `Card`s, `#record-payment` `Card` with `NumberInput` (`24/44px` stepper `ActionIcon`s) + `HoldToConfirmButton`, Void `Card` + `HoldToConfirmButton` | Total/Open `Card`s -> `KpiCard` row; lines/returns/payments/payment-form/void sections -> `Card` + `StatusPill`; keep `HoldToConfirmButton` & `formLink` |
| `/sales/invoices/:id/return` (FormSheet) | `NewSalesReturn` (`v2/apps/web/src/features/sales/Returns.tsx`, wrapped in `FormSheet` by `App.tsx`) | `SimpleGrid` (warehouse/date), `Textarea` reason, `Card withBorder className="section"` per returnable item (`NumberInput`s + serial `Textarea`), `Checkbox`, `Alert`, `useBlurErrors` | Item return cards -> `Card`; validation/submit `Alert`s -> `AlertBanner` |
| `/sales/returns` | `SalesReturns` (`v2/apps/web/src/features/sales/Returns.tsx`) | `PullToRefresh`, `PageHeader`, `PageTabs` (All/Draft/Posted/Void), `DataTable` (`phoneGroup`), `StatusBadge`, `Money` | `DataTable` -> `DataTable` card variant; `StatusBadge` -> `StatusPill` |
| `/sales/returns/:id` | `SalesReturnDetail` (`v2/apps/web/src/features/sales/Returns.tsx`) | `PageHeader` + `StatusBadge`, `.detail-grid` (`.detail-aside` with `Stat` + breakdown + `HoldToConfirmButton` post/void; `.detail-main` with reason + `.detail-line-table` `Table`) | `.detail-aside` -> `Card` + `KpiCard` ("Total credit"); `.detail-line-table` -> `Card` + `DataTable` card variant; `StatusBadge` -> `StatusPill`; `Alert` -> `AlertBanner` |

### 8. `scan/` — **PHONE-FIRST / CLERK (BIG TOUCH TARGETS)**

Supporting helpers (no UI): `v2/apps/web/src/features/scan/decoder.worker.ts`, `v2/apps/web/src/features/scan/feedback.ts`.

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/receive/practice` | `Practice` (`v2/apps/web/src/features/scan/Practice.tsx`) | `PageHeader`, `Button size="xl" h={72}` ("Open scanner"), list of `Card withBorder` scan reads, `Scanner` overlay | Keep `72px` scanner button; scan-read `Card withBorder` items -> `Card` + `StatusPill` (matched vs unknown) |
| Shared full-screen overlay (used by `ReceiveWizard`, `Stocktake`, `Practice`) | `Scanner` (`v2/apps/web/src/features/scan/Scanner.tsx`) | Full-screen `.scanner` `<video>` + `.scanner-frame`, top `ActionIcon size={48}` (Close, Torch, Type), bottom `.scanner-bar` (`TextInput`/`Button size="md"` manual code, `Button size="lg"` Photo & Done) | Keep full-screen camera + `48px` controls untouched; align `.scanner-bar` status text/buttons with design-system tokens only |

### 9. `settings/`

Supporting helper (no UI): `v2/apps/web/src/features/settings/accountAssignments.ts`.

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/items` (`?tab=inventory\|receipts\|shipments\|adjustments\|transfers`) | `Items` (`v2/apps/web/src/features/settings/Items.tsx`) | `PullToRefresh`, `PageHeader` (tab-dependent actions + `ItemCsvImport` `FileButton`), `PageTabs` (5 tabs), `TextInput` + `SavedViews` + Brand/Category `Select`s, `DataTable` (Inventory w/ `phoneGroup` + `phoneActions` label/ship, Receipts, Shipments, Adjustments), `TransferList` (from `stock/Transfers.tsx`), 3 `Modal`s (`EditItem`, `BundleForm`, `ShipBundle`) + CSV preview `Modal` | Filters + `SavedViews` -> `Card` filter bar; 5 tabbed lists -> `DataTable` card variant; `StatusBadge` -> `StatusPill`; `Alert`s -> `AlertBanner` |
| `/adjustments/new` (FormSheet) | `NewAdjustment` / `NewTransaction` (`v2/apps/web/src/features/settings/Items.tsx`, wrapped in `FormSheet` by `App.tsx`) | `Select` transaction kind/item/warehouse, `NumberInput` qty/cost, `TextInput` date/SKU/name/notes, `Alert` error, `useBlurErrors` | Form layout stays in `FormSheet`; error `Alert` -> `AlertBanner` |
| `/settings` (`?tab=team\|places\|accounts\|txmap\|company`) | `Settings` (`v2/apps/web/src/features/settings/Settings.tsx`, `Companies.tsx`, `TransactionMap.tsx`) | `PageHeader`, `PageTabs` (5 tabs), `Team` plain rows, `Places` (`Card withBorder` Warehouses + inline form, Vendors `Card`), `Accounts` (`Card withBorder` Account assignment selects + Chart of accounts `Table` + add form), `TransactionMap` (class `Select` filter, `Table` with `Badge`, `DocumentEditor` `Modal`), `Company` (`TestCompanyNotice` `Alert`, `Switch`, sample-data `Alert`, `CompaniesPanel` `Card` with `Badge`s) | `Team`/`Places`/`Accounts`/`Company` sections -> `Card` + `DataTable` card variant (COA, Vendors, Team); `TransactionMap` `Table` + `Badge` -> `Card` + `DataTable` card variant + `StatusPill`; `Alert`s -> `AlertBanner` |
| Shell overlays (`<TestCompanyPill />` in `App.tsx`, `<CompaniesModal />` in `Shell.tsx`) | `TestCompanyPill`, `CompaniesModal`, `CompaniesPanel` (`v2/apps/web/src/features/settings/Companies.tsx`) | Fixed `.test-company-pill` button, `Alert` recovery banner, `Modal` with `CompaniesPanel` (`Badge`s + `TextInput`/submit) | Recovery `Alert` -> `AlertBanner`; `CompaniesPanel` `Badge`s -> `StatusPill` inside `Card` rows |

### 10. `setup/`

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/setup` (or when `setup.data.required`) | `SetupWizard` (`v2/apps/web/src/features/setup/SetupWizard.tsx`, `stages.tsx`, `CsvImport.tsx`, plus `v2/apps/web/src/components/onboarding/Onboarding.tsx` & `onboarding.css`) | Bespoke split layout `OnboardingFrame` (`.ob`, `.ob-top` `Segments` progress, `.ob-step`, `.ob-foot` `.ob-cta` sticky thumb button, `.ob-stage` `.ob-paper` live preview cards, `Choice` radios, `Chips` radios, `.ob-list`/`.ob-row`), `CsvImport` (`FileButton`, `Textarea`, `Alert` with error `Table`), `SetupReceipt` (`ReceiptPrinter`) | Preserve `OnboardingFrame` + `ReceiptPrinter` split-stage UX; align `.ob-paper`/`.ob-list`/`.ob-add` surfaces and `CsvImport` `Alert` with `Card`/`AlertBanner` tokens |

### 11. `stock/`

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/receipts/:id` | `ReceiptDetail` (`v2/apps/web/src/features/stock/Documents.tsx`) | `PageHeader` + `StatusBadge`, `Group` of 4 `Fact` blocks (`.stat-label`), Mantine `Table.ScrollContainer` | 4 `Fact` blocks -> `KpiCard` / metadata `Card` row; line `Table` -> `Card` + `DataTable` card variant; `StatusBadge` -> `StatusPill` |
| `/adjustments/:number` | `AdjustmentDetail` (`v2/apps/web/src/features/stock/Documents.tsx`) | `PageHeader`, `Group` of 3 `Fact` blocks, Mantine `Table.ScrollContainer` | 3 `Fact` blocks -> `KpiCard` row; line `Table` -> `Card` + `DataTable` card variant |
| Embedded in `/items?tab=transfers` | `TransferList`, `TransferWarehouseNotice` (`v2/apps/web/src/features/stock/Transfers.tsx`) | `Alert` (needs 2nd warehouse), `DataTable` (`phoneInset`) with `TransferBadge` (`StatusBadge`) | `Alert` -> `AlertBanner`; `DataTable` -> `DataTable` card variant; `TransferBadge` -> `StatusPill` |
| `/transfers/new` (FormSheet) | `NewTransfer` (`v2/apps/web/src/features/stock/Transfers.tsx`, wrapped in `FormSheet` by `App.tsx`) | `SimpleGrid` (from/to/date), repeating `Group` line rows (`Select`, `NumberInput`, `ActionIcon`), conditional `MultiSelect` serials, `Textarea`, `Checkbox`, `Alert`s, `useBlurErrors` | Form layout stays in `FormSheet`; `Alert`s -> `AlertBanner` |
| `/transfers/:id` | `TransferDocument` (`v2/apps/web/src/features/stock/Transfers.tsx`) | `PageHeader` + `TransferBadge`, `.detail-grid` (`.detail-aside` with `SimpleGrid` facts + `Stat` units + Ship/Cancel/Receive buttons; `.detail-main` with notes + `.detail-line-table` `Table`), `Alert` | `.detail-aside` -> `Card` + `KpiCard` ("Units"); `.detail-line-table` -> `Card` + `DataTable` card variant; `TransferBadge` -> `StatusPill`; `Alert` -> `AlertBanner` |

### 12. `stocktake/` — **PHONE-FIRST / CLERK (BIG TOUCH TARGETS)**

| Route / Mount | Component & File(s) | Current Building Blocks | Mapping to New Components |
|---|---|---|---|
| `/stocktake` | `Stocktake` (`v2/apps/web/src/features/stocktake/Stocktake.tsx`) | 3-step wizard: `Title` + step text + `Progress`, `WhereStep` (`Ruled` of `UnstyledButton.ruled-row`s, `Alert`), `CountStep` (`TactileButton size="xl"`, `Alert`, `CountList` using `Ruled` + `ActionIcon size={44}` `-/+` + `44px` `NumberInput`, `Select` fallback, `TextInput` reason, `TactileButton tone="signal"`, `Scanner` overlay), `PostedStep` (`TactileButton tone="signal"` + `Button`) | `WhereStep` / `CountList` `Ruled` rows -> `Card` rows keeping `>= 44px` steppers/inputs and `TactileButton`/`Scanner` untouched; `Alert`s -> `AlertBanner`; diff label -> `StatusPill` |

---

## Parallel Work Packages (Stage B)

All 5 packages are sized ~45 minutes each with **strictly disjoint file ownership**. Shared components outside the Stage A design system (`AgingList.tsx`, `FormSheet.tsx`, `SavedViews.tsx`, `GlobalSearch.tsx`, `Onboarding.tsx`) are each assigned to **exactly one** package.

> **Prerequisite from Stage A / Pilot:** Builders consume the shared primitives (`Card`, `KpiCard`, `HeroCard`, `StatusPill`, `SegmentBar`, `PeriodSelect`, `AlertBanner`, `LineChart`, and `DataTable` card variant) without modifying them or `theme.css` / `ui.tsx` / `DataTable.tsx` / `PageTabs.tsx` / `Shell.tsx` / `App.tsx`.

### Package 1 — Clerk Floor Flows (`receive`, `scan`, `stocktake`, `labels`)
- **Scope:** Preserve phone-first ergonomics (`>= 44px` targets, `TactileButton`, `ReceiptPrinter`, full-screen `Scanner`, `.label-sheet` print CSS) while upgrading cards, step pills, and alerts to `Card`, `StatusPill`, and `AlertBanner`.
- **Exact files (exclusive write access):**
  - `v2/apps/web/src/features/receive/ReceiveWizard.tsx`
  - `v2/apps/web/src/features/scan/Scanner.tsx`
  - `v2/apps/web/src/features/scan/Practice.tsx`
  - `v2/apps/web/src/features/stocktake/Stocktake.tsx`
  - `v2/apps/web/src/features/labels/LabelSheet.tsx`
  - `v2/apps/web/src/features/labels/labels.css`
- **Shared files touched:** None.

### Package 2 — Sales, Invoices & Returns (`sales` + `AgingList`)
- **Scope:** Upgrade `/sales/orders`, `/sales/orders/new`, `/sales/orders/:id`, `/sales/invoices`, `/sales/invoices/:id`, `/sales/returns`, `/sales/returns/:id`, `/sales/invoices/:id/return`, and the shared `AgingSummary`/`AgingList` component (keeping `{ groups, kind, phoneActions }` props intact for `bills/BillDesk.tsx`).
- **Exact files (exclusive write access):**
  - `v2/apps/web/src/features/sales/Sales.tsx`
  - `v2/apps/web/src/features/sales/Returns.tsx`
  - `v2/apps/web/src/components/AgingList.tsx` *(shared with `bills/BillDesk.tsx` — ONLY Package 2 may edit)*
- **Shared files touched:** `v2/apps/web/src/components/AgingList.tsx`.

### Package 3 — Stock Catalog, Adjustments, Transfers & Documents (`stock` + `Items` + `FormSheet`)
- **Scope:** Upgrade `/items` (5 tabs + 4 modals), `/adjustments/new`, `/receipts/:id`, `/adjustments/:number`, `/transfers/new`, `/transfers/:id`, and `FormSheet` modal/drawer wrapper. (`Items.tsx` imports `TransferList`/`TransferWarehouseNotice` from `Transfers.tsx`, so keeping them together avoids cross-package interface churn.)
- **Exact files (exclusive write access):**
  - `v2/apps/web/src/features/settings/Items.tsx`
  - `v2/apps/web/src/features/stock/Documents.tsx`
  - `v2/apps/web/src/features/stock/Transfers.tsx`
  - `v2/apps/web/src/components/FormSheet.tsx` *(shared by `NewFreightBill`, `NewSalesReturn`, `NewTransfer`, `NewAdjustment` — ONLY Package 3 may edit; preserve `{ title, onClose, children }` props)*
- **Shared files touched:** `v2/apps/web/src/components/FormSheet.tsx`.

### Package 4 — Purchase Orders & Reports (`orders` + `reports` + `SavedViews`)
- **Scope:** Upgrade `/orders`, `/orders/new`, `/orders/:id`, all 9 sub-reports under `/reports` (including `SegmentBar`/`PeriodSelect`/`KpiCard`/`Card` adoption for Books check, Trial balance, Journal, Awaiting bill, To receive, Reorder, Stock value, Bundles, Inventory movement), and shared `SavedViews` chip bar.
- **Exact files (exclusive write access):**
  - `v2/apps/web/src/features/orders/Orders.tsx`
  - `v2/apps/web/src/features/reports/Reports.tsx`
  - `v2/apps/web/src/components/SavedViews.tsx` *(shared by `Orders`, `SalesOrders`, `Items` — ONLY Package 4 may edit; preserve `{ storageKey, current, apply }` props)*
- **Shared files touched:** `v2/apps/web/src/components/SavedViews.tsx`.

### Package 5 — Settings, Setup, Help, Feedback & Global Search (`settings` [minus `Items.tsx`], `setup`, `help`, `feedback`)
- **Scope:** Upgrade `/settings` (Team, Places, Accounts, Transaction map, Company) + `CompaniesModal`/`TestCompanyPill`, `/feedback` + `FeedbackLayer` + `Questions` + `Suggestions` + `ClarifyChat`, `HelpPanel`, `/setup` (`SetupWizard`, `stages`, `CsvImport`), `GlobalSearch`, and `Onboarding` styles/frame; keep `v2/apps/web/test/transaction-map.test.tsx` passing.
- **Exact files (exclusive write access):**
  - `v2/apps/web/src/features/settings/Settings.tsx`
  - `v2/apps/web/src/features/settings/Companies.tsx`
  - `v2/apps/web/src/features/settings/TransactionMap.tsx`
  - `v2/apps/web/src/features/help/HelpPanel.tsx`
  - `v2/apps/web/src/features/feedback/FeedbackLayer.tsx`
  - `v2/apps/web/src/features/feedback/FeedbackPage.tsx`
  - `v2/apps/web/src/features/feedback/Questions.tsx`
  - `v2/apps/web/src/features/feedback/Suggestions.tsx`
  - `v2/apps/web/src/features/feedback/ClarifyChat.tsx`
  - `v2/apps/web/src/features/feedback/feedback.css`
  - `v2/apps/web/src/features/setup/SetupWizard.tsx`
  - `v2/apps/web/src/features/setup/stages.tsx`
  - `v2/apps/web/src/features/setup/CsvImport.tsx`
  - `v2/apps/web/src/components/GlobalSearch.tsx` *(ONLY Package 5 may edit)*
  - `v2/apps/web/src/components/onboarding/Onboarding.tsx` *(used by `SetupWizard` and `FeedbackLayer` — ONLY Package 5 may edit)*
  - `v2/apps/web/src/components/onboarding/onboarding.css` *(ONLY Package 5 may edit)*
  - `v2/apps/web/test/transaction-map.test.tsx` *(only if test selectors need updating alongside `TransactionMap.tsx`)*
- **Shared files touched:** `GlobalSearch.tsx`, `Onboarding.tsx`, `onboarding.css`.
