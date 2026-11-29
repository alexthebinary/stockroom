⚠️ DEGRADED: single-context (delegated read-only review)

# ProfitIndex design review — 2026-11-29

The highest-priority fix is the dark-mode Feedback alert. Its title and message measure **1.21:1** contrast. At phone width, the floating Feedback button also covers part of Create order and receives taps in the shared area. The broader layout holds up across the three widths. Stock and sales lists share a coherent ruled-row pattern, and the new lists use it too.

## Method and tool results

- **Build and scope.** The worktree started clean at `fc4341f2ee66`. The first health check returned its ancestor `74fe544`. During the deployment, the tunnel briefly returned 502. I stopped the two initial runs, then restarted after [live health](https://decorating-linda-revealed-numeric.trycloudflare.com/api/health) returned `{"ok":true,"build":"fc4341f"}`. Health still showed `fc4341f` at 10:21:46 ET, after both screenshot matrices and the supplemental pass. At 10:25 ET it showed descendant `e09c602`, which updates About and Help copy. The worktree stayed at the candidate. The detector matrix has no per-page build stamp, so its final scans may include the newer copy. The ranked findings use the candidate screenshots and source.
- **Visual pass.** I used Impeccable's audit, critique, and layout references, followed by Web Design Engineer's critique and browser acceptance rubrics. I assessed screenshots before reading the detector output. The Admin view exercises the broadest navigation. I looked at the clerk's receive, stock count, labels and transfer surfaces through that view. For operating screens I checked the path from title and status to work and action. For About I checked lookup and reading. I kept the review in one context per the handoff. Questions skipped: delegated run.
- **Browser matrix.** I copied the project harness to `/tmp/pi-1129/ui-audit.py`, added routes and tab selections, and ran Playwright Chromium 145 at 390×844, 768×1024 and 1440×900 in both schemes. Touch and coarse pointer were emulated for both narrower widths. The matrix covered 36 states per width and scheme. It includes the main navigation, the five Stock tabs, core document forms and details, Returns, Transfers, Transaction map, Questions, About, labels, and scan practice. `#transaction-map` and `#questions` are evidence labels for tabs opened by a click. Browser contexts blocked service workers and all non-GET requests. The runs recorded zero non-GET attempts.
- **Populated detail evidence.** Live GETs returned zero sales returns and zero transfers. Detail ID 1 returned 404 for each, so the primary matrix records their missing-document states. A separate 48-capture pass exercised the live eligible return form for invoice 3, Questions → Answered, the Sales Return account editor, and multiple unsaved transfer lines. It also supplied synthetic list and detail GET responses inside the browser for returns and transfers. Those four states use the live build's frontend with sample data, including eight lengthy serialized lines to stress detail layout. The live company had one warehouse throughout the review.
- **Project harness.** Both logs end with 108 captures per scheme. There was no document-level horizontal overflow, clipped desktop table, or visible desktop-style table at 390 or 768. The only console errors were the two known missing-document 404s at each width and scheme. The harness found zero tight multiline body matches, zero unlabeled fields and zero missing rings in its 45-tab desktop sample. Its leaf-text sizes were 12, 14, 16, 20, 25 and 31 px. The harness's overflow check examines the document edge. The Feedback strip scrolls inside its own container, and the separate geometry check measures it.
- **Impeccable.** I ran `detect --json` on the candidate sources and `detect --json --scope layout` on the same tree. The source scan returned two primary accent-border flags and one advisory decorative-grid flag. The layout-only scan returned zero. The onboarding grid and the Help answer marker serve the documented design. I scanned the fully rendered live pages via Chromium CDP with the same read-only network guard. It completed **228 scans**, with **145** exits at 2 for primary findings and **83** at 0, and zero operational failures. Across the matrix there were **197 primary** and **70 advisory** entries. The repeated side-tab warning (132 entries) describes the app’s intentional active-navigation marker. All nine primary contrast entries pointed to the Feedback alert across its three states and three dark viewports. The remaining entries include heading skips, long lines, line breaks, and dark placeholder contrast advisories. The per-state JSON and reaggregated rule counts are in `impeccable-live/`.
- **Positive control.** `impeccable detect /tmp/pi-1129/impeccable-control.html` returned exit **2** and printed **“12 anti-patterns found.”** The control includes 8 px text, 0.90× leading, a skipped heading level and gradient text. The text-mode findings are in `/tmp/pi-1129/impeccable-control.stderr`.
- **Evidence paths.** Screenshot paths below start at `/tmp/pi-1129/`. The route matrices and raw metrics are in `audit-light/report.json` and `audit-dark/report.json`. Supplemental captures and geometry are in `supplement/` and `targeted/`. The reproducible scripts and logs are in the same directory. Device rendering, camera use, printed labels, form submission and completed stock movements were outside this read-only pass.

### Rubric results

**Impeccable audit 13/20, acceptable.** Accessibility **2/4** (contrast and hit targets), performance **3/4** (route loads and source inspection, with no profiling), theming **2/4** (the alert bypasses semantic warning colors), responsive design **3/4** (the matrix stacks successfully, with local clipping and occlusion), implementation integrity **3/4** (shared primitives give the core screens a consistent structure).

**Impeccable critique 24/40, acceptable.** On the 0–4 scale, status **2**, match to the work **3**, control and freedom **3**, consistency **3**, error prevention **2**, recognition **2**, efficiency **2**, minimalism **3**, recovery **2**, help **2**. The owner needs to find a specific posting rule, the clerk needs to keep item and serial context together, and a low-vision tester needs to read the question count and reach the corresponding view.

**Web Design Engineer 6.8/10.** Philosophy **8**, hierarchy **6**, craft **7**, functionality **6**, originality **7**. Keep the tabular figures, ruled lists, and sparse signal color. Home and bills show how to keep the amount, state and next action easy to compare. Stock, Returns and Invoices share a title alignment and 16 px gutters on the phone. Both new registers reuse `DataTable`. The live Transaction map stacks its columns into labeled rows, and its editor explains that changes affect new entries.

## Findings

### 1. P1 — Feedback's dark-mode attention alert loses its message

**Where.** `/feedback` and Questions, 390/768/1440 dark. Screenshots `audit-dark/390_feedback%23questions.png` and `audit-dark/1440_feedback.png`. Source [FeedbackPage.tsx:74](../../v2/apps/web/src/features/feedback/FeedbackPage.tsx#L74), [theme.css:16](../../v2/apps/web/src/theme.css#L16), [theme.css:34](../../v2/apps/web/src/theme.css#L34).

**Observed.** The alert title and body are white on `#ffe3e3`, **1.21:1** against a **4.5:1** normal-text threshold. Both the project harness and Impeccable identified the pair. This is where the page explains how many questions need answers. The same text is readable on the dark-red light-scheme fill.

**Fix.** Apply the shared `--warn-bg` and `--warn-fg` tokens to the alert surface, title and icon, with `--text` for body copy. Check the computed title and body pairs in both schemes.

### 2. P2 — The floating Feedback button blocks part of Create order

**Where.** `/orders/new`, 390 light and dark. Screenshots `targeted/light-390-create-order-overlay.png` and `targeted/dark-390-create-order-overlay.png`. Source [feedback.css:8](../../v2/apps/web/src/features/feedback/feedback.css#L8), [Orders.tsx:214](../../v2/apps/web/src/features/orders/Orders.tsx#L214).

**Observed.** The 44 px Feedback button overlaps the 138 × 44 px Create order control by a **40 × 37.5 px** bounding-box intersection. A hit test at the intersection's center resolves to Feedback in both schemes. Bottom padding gives the end of the form more room to scroll, while the two controls still collide in the initial viewport.

**Fix.** Give phone Feedback a fixed place in the More menu or a reserved shell slot outside the content hit area. Preserve access to the feedback form and verify by hit-testing the Create order button at initial scroll and with the bottom action in view.

**Other undersized controls.** On `/labels`, both unlabeled copy-count stepper arrows measured **24 × 17 px** at all widths and schemes. The count input meets the narrow target height. On `/receipts/6` the standalone order link measured **72 × 20 px** with a mouse. Screenshots `audit-light/390_labels.png` and `audit-light/1440_receipts_6.png`. Source [LabelSheet.tsx:45](../../v2/apps/web/src/features/labels/LabelSheet.tsx#L45), [Documents.tsx:44](../../v2/apps/web/src/features/stock/Documents.tsx#L44), [theme.css:444](../../v2/apps/web/src/theme.css#L444). Hide the default count steppers as on the other forms, and extend the fact link to 24 px height on desktop.

### 3. P2 — Feedback's main views are clipped at phone and tablet widths

**Where.** `/feedback` and Questions, 390/768 light and dark. Screenshots `audit-light/390_feedback.png`, `audit-dark/768_feedback%23questions.png`, and `supplement/dark-390-questions-answered-viewport.png`. Source [FeedbackPage.tsx:67](../../v2/apps/web/src/features/feedback/FeedbackPage.tsx#L67), [theme.css:254](../../v2/apps/web/src/theme.css#L254), [Questions.tsx:124](../../v2/apps/web/src/features/feedback/Questions.tsx#L124).

**Observed.** The upper selector needs **651 px**. Its scroll port is **358 px** at 390 and **468 px** at 768 with navigation open. Open, Done and Won't fix are offscreen at 390, and only 2 px of Open is initially visible at 768. The nested Open/Answered selector fits. Reaching the page's default Open view again from Questions requires discovering the sideways scroll.

**Fix.** Use a narrow-screen view selector with the current view visible, or a wrapping tab group that keeps all six choices visible. Preserve keyboard selection and 44 px targets. Keep the compact Open/Answered selector inside Questions.

### 4. P2 — New stock and sales entry points advertise actions unavailable for the current record

**Where.** `/items?tab=transfers` → `/transfers/new` and `/sales/returns` → `/sales/invoices/2` → Return items, all widths and schemes. Screenshots `audit-light/390_items%3Ftab=transfers.png`, `audit-dark/390_transfers_new.png`, `audit-light/390_sales_returns.png`, `audit-light/390_sales_invoices_2.png` and `audit-light/390_sales_invoices_2_return.png`. Source [Items.tsx:61](../../v2/apps/web/src/features/settings/Items.tsx#L61), [Transfers.tsx:129](../../v2/apps/web/src/features/stock/Transfers.tsx#L129), [Sales.tsx:548](../../v2/apps/web/src/features/sales/Sales.tsx#L548), [Returns.tsx:36](../../v2/apps/web/src/features/sales/Returns.tsx#L36), [Returns.tsx:139](../../v2/apps/web/src/features/sales/Returns.tsx#L139).

**Observed.** A one-warehouse company gets a New transfer button, then a complete form underneath a message saying it needs a second warehouse. The form offers the same warehouse choices for both ends. Invoice 2 shows a primary Return items button although the live eligibility response is zero. Its destination is an explanatory empty state. The Returns register tells the user to open a posted invoice and leaves them to find one.

**Fix.** On Transfers, put the warehouse prerequisite and a link to Warehouses & vendors in the entry state. On the form, wait for the warehouse lookup and show fields once transfers are possible. Filter destination choices against the source. On invoices, expose return eligibility adjacent to the status and show Return items when there are eligible units. Link the Returns empty state to Invoices and keep a recovery link on the deep-linked empty return form.

### 5. P2 — Populated return and transfer details separate the line, status and next action

**Where.** `/sales/returns/1129001`, `/transfers/1129001` (synthetic GETs), 390 light/dark and 1440 light/dark. Screenshots `supplement/light-390-fixture-return-detail-viewport.png`, `supplement/dark-390-fixture-transfer-detail.png`, `supplement/light-1440-fixture-return-detail.png`. Comparison `targeted/light-1440-bill-sticky.png`. Source [Returns.tsx:220](../../v2/apps/web/src/features/sales/Returns.tsx#L220), [Transfers.tsx:208](../../v2/apps/web/src/features/stock/Transfers.tsx#L208), [theme.css:302](../../v2/apps/web/src/theme.css#L302), [theme.css:417](../../v2/apps/web/src/theme.css#L417), [BillPage.tsx:517](../../v2/apps/web/src/features/bills/BillPage.tsx#L517).

**Observed.** The generic mobile table rule lays out each first cell as flex. On the return, SKU/name and the serial paragraph become side-by-side items, squeezing the identifier into seven lines in the 390 px fixture. The lines still stack into cards at both narrow widths. The long fixture puts the return's post control at page y=3,160 and transfer Receive at y=3,129 on the 844 px screen. Both actions also follow all lines on desktop. In the posted bill comparison, the live summary stays visible at top 72 px while the line area scrolls on desktop, and reflows above lines at narrow widths.

**Fix.** Wrap the return item and serials in one cell group and stack the serials below the item with a token gap and safe wrap. Label the source invoice explicitly. Reuse the bill detail grid for return totals and transfer state with the relevant next action at desktop widths. On narrow screens, keep a compact summary before the lines and retain a separate review-and-post action after them.

### 6. P2 — Lookup pages make users scroll for known sections and records

**Where.** Settings → Transaction map at 390/768, and `/guide` (About) at 390/1440, both schemes. Screenshots `audit-dark/390_settings%23transaction-map.png`, `supplement/dark-390-transaction-map-edit-viewport.png`, `audit-light/390_guide.png` and `audit-light/1440_guide.png`. Source [TransactionMap.tsx:131](../../v2/apps/web/src/features/settings/TransactionMap.tsx#L131), [TransactionMap.tsx:160](../../v2/apps/web/src/features/settings/TransactionMap.tsx#L160), [Guide.tsx:5](../../v2/apps/web/src/features/home/Guide.tsx#L5), [Guide.tsx:36](../../v2/apps/web/src/features/home/Guide.tsx#L36).

**Observed.** The live map has 23 documents and filters by class. At 390, its cards span **4,548 px**, and the Sales Return edit button starts **3,273 px** down the page. The subtle document name is the edit control. The Sales Return editor closes on Escape. When I opened it with the keyboard at 1440, focus moved into the editor. After Escape and the closing transition, focus was outside the original document button. About has ten sections and no in-page links. Its desktop introduction spans **1,140 px**, with **141–159 characters** per rendered line by DOM range measurement. Impeccable independently flagged the long lines. At 390, the dense introduction precedes the first section and pushes later lookup topics further down.

**Fix.** Add a document-name search alongside the class filter and an explicit Edit affordance. Preserve the compact desktop grid and the future-entries note. Return keyboard focus to the triggering document after the editor closes. Give About a short list of linked sections, cap prose at about 68–75ch, and use the 24 px section gap and 8–12 px within-section rhythm. Keep the buying and selling sequences intact.

**Type and spacing.** At 768 both schemes, the two-line 31 px Home heading uses **37.2 px** leading (1.20×) because the header action shares the available width. The body-oriented harness excludes headings. The eligible return form also jumps from its H1 directly to an H3 for the item. Screenshots `targeted/light-768-home-viewport.png` and `supplement/light-390-return-form.png`. Source [theme.ts:39](../../v2/apps/web/src/theme.ts#L39), [ui.tsx:59](../../v2/apps/web/src/components/ui.tsx#L59), [Returns.tsx:155](../../v2/apps/web/src/features/sales/Returns.tsx#L155). Use at least 1.3× when titles wrap, keep heading levels consecutive, and replace About's repeated 6 px list gap with the 8 px token.

## Ten fixes to do first

S is a localized styling or markup change. M needs changes across components, route state or data.

| Order | Fix | Size |
| --- | --- | --- |
| 1 | Apply semantic warning colors to Feedback's dark alert and check both schemes. | S |
| 2 | Move phone Feedback out of the document action area. | M |
| 3 | Reflow Feedback's six primary views below 900 px. | S |
| 4 | Surface the second-warehouse requirement on Transfers and filter the destination list. | M |
| 5 | Gate Return items on eligible quantity and link the empty Returns register to Invoices. | M |
| 6 | Hide the Label Sheet steppers and enlarge the receipt order link. | S |
| 7 | Stack return serials below the line identity and label the source invoice. | S |
| 8 | Bring return credit and transfer state into the established detail summary layout. | M |
| 9 | Add Transaction map search, explicit edit labels and focus restoration. | M |
| 10 | Add About section links and reading measure, then align multiline heading leading and heading order. | M |

## Verification

The browser commands were `python3 /tmp/pi-1129/ui-audit.py <live-base> /tmp/pi-1129 audit-light light` and the same command with `audit-dark dark`. The rendered detector ran through `python3 /tmp/pi-1129/impeccable-live.py`, which invokes `impeccable detect --json --cdp <port> --target <live-host>` per state.

The repo verifier ran after dependency install and Prisma generation. `env -u TEST_DATABASE_URL sh .claude/verify.sh` finished with **60 domain tests** and **292 API tests** passing. The API suite used the branch's local test database. Full output is in `/tmp/pi-1129/repo-verify.log`.
