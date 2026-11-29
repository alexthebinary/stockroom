# Polish audit, 2026-11-29 (impeccable critique: A design review + B detector/technical)

Run: two isolated sub-agent assessments (A: Opus, rubric + unslop + motion-design lenses, 32 screenshots in /tmp/pi-1129/final-shots + Raxon ref; B: `impeccable detect` + audit.md checks). No live-server overlay (screenshots used instead).

## Synthesis: ranked fixes for the polish pass
| # | Pri | Finding | Fix (spec in A §System proposal) |
|---|---|---|---|
| 1 | P1 | Three tab styles in four placements (header pills, Mantine underline tabs, segmented) | Three tiers: section = nav pill group; page = folder tabs joined to one page sheet; in-page view = segmented switch in sheet toolbar |
| 2 | P1 | Two 56 px header rows; title repeats active pill; header/content right edges misaligned (1424 vs 1376) | One aligned content column; drop duplicate title or pill; shared max-width for header + content |
| 3 | P1 | Dark mode: ink hero (#111210) vanishes on #121311 surface | Dark hero gets its own raised token + border |
| 4 | P1 | Lime (1.54:1) is the only active-state cue in places (WCAG 1.4.11) | Pair lime with ink fill / weight / shape; lime as accent edge only |
| 5 | P1 | Phone tabs lose tab/tabpanel semantics (PageTabs.tsx:67) | Keep role=tablist/tab/tabpanel on segmented fallback |
| 6 | P2 | Blanket reduced-motion 0.01ms rule kills state feedback (theme.css:466) | Targeted reduced-motion: drop movement, keep colour/opacity |
| 7 | P2 | Motion thin, 3 easings, 340-520 ms outliers | Tokens 100/160/240/320/400 ms, 3 named easings; View Transitions for routes; tab indicator slide; number tweens |
| 8 | P2 | Filters laid out 3 ways, card-in-card (Stock) | One filter toolbar pattern inside the sheet |
| 9 | P2 | Every card same weight; filler KPIs ("Vendors 2"); uppercase labels | Hierarchy: primary/secondary card weights; cut filler KPIs; sentence case |
| 10 | P2 | Mantine blue-grey on tab rules/progress tracks | Theme tokens only |
| 11 | P2 | Clerk: feedback button covers row arrows; "Start scanning" disabled with no reason | Safe-area offset; inline reason |
| 12 | P2 | Settings/Feedback show no active nav item | Avatar menu active state |
| 13 | P3 | 818 kB main JS, 317 kB CSS (full Mantine styles), 3.2 MiB precache | Route-level code split; per-component Mantine CSS |

Operator decisions (2026-11-29):
1. **Sheet only.** Each page = one bordered folder sheet; sections inside are sunken tiles + hairlines, no nested bordered cards.
2. **Lime drops 'you are here'.** Active top-nav pill and page/folder states use ink fill; lime keeps go, done, money-in, and the 2 px folder-tab top edge.
3. **Shared shell + big targets** for the clerk (48-56 px on clerk screens), no separate clerk shell.

---
# Appendix A: design review
# ProfitIndex redesign-1129: Assessment A (design review)

Scope: 32 screenshots in `/tmp/pi-1129/final-shots/` (14 screens, 1440 light, 390 light, and 1440 dark for home, bills, stock and reports-books), reference `8.png` (Raxon), and the shared code in `v2/apps/web/src`. Mode: Operate. Detector not run (Assessment B owns it).

Paths below are relative to `v2/apps/web/src/`.

---

## Design-specificity verdict

**About half of it is ProfitIndex's own. The chrome is still generic admin.**

These parts belong only to this product: the ink "Net position" hero with its lime sparkline and lime Receive action, tabular figures everywhere, orange used only for money that is late, the Books check page's `$70,070.00 = $70,070.00` equations with "Agrees" pills, and the tactile "Open scanner" dock button.

The rest would fit any Mantine SaaS if you swapped the name: Mantine's default underline tabs (with Mantine's blue-grey rule), uppercase tracked table headers, a row of three equal KPI cards on every list page, a "Filters" card above a table card, a greeting headline, and a second header row of outline pills. On Bills, Invoices, Returns, Settings and Feedback, nothing but the numbers says "ProfitIndex".

Unslop triage: **light slop / polish mode.** The palette, type and brand are real and should stay. What fails is structure, consistency and the navigation grammar, which is exactly what the folder-tab direction addresses.

---

## Heuristic scores

| # | Heuristic | Score | Evidence |
|---|---|---|---|
| 1 | Visibility of system status | 3 | Active section underline, lime page pill, draft count on the Bills pill, Step 2 of 5 with a progress bar, past-due banners. Gap: on Settings and Feedback no top-nav item is active (settings-1440-light, feedback-1440-light), so you can't see where you are. |
| 2 | Match with the real world | 3 | "We owe", "Customers owe", "Awaiting bill" and "Review, then post" are the accountant's own words. Gaps: "Transaction map", "Inventory in transit equals billed stock not yet arrived", "0 days old". |
| 3 | User control and freedom | 3 | Tabs live in the URL, saved views, Columns, hold-to-confirm for money moves. Not visible: undo after Remove (settings shows red text links with no visible guard). |
| 4 | Consistency and standards | **2** | Three tab grammars (outline pills, Mantine underline, segmented control) and three places for PageTabs (outside the card on PO and Settings, inside the card title on Bills, Sales and Stock, inside a picker card on Reports). Three filter layouts. Two content widths (1376 vs 1424). Table body text at 16 px on PO and 14 px on Sales. |
| 5 | Error prevention | 3 | "Start scanning" stays disabled until a supplier is picked, HoldToConfirm, blur validation (DESIGN.md). |
| 6 | Recognition over recall | 3 | Labelled nav, Ctrl K hint, counts on tabs. Reports makes you pick a category tab and then a report from a Select, which is two hops with the options hidden. |
| 7 | Flexibility and efficiency | 3 | Ctrl K search, saved views, column chooser, bulk select. No visible per-row keyboard actions. |
| 8 | Aesthetic and minimalist design | **2** | Every surface has the same weight (1 px border, 14 radius, 16 padding), with cards nested in cards (stock-1440 "Filters" inside "Inventory"; clerk-home "Quick actions" tiles inside a card). KPI cards hold "Vendors 2", "Customers 3", "0 / 0 / 0". |
| 9 | Error recovery | 3 | From code: `Problem` and `toastErr("Not saved")` in plain words (ui.tsx:119-146). No error states in the shots. |
| 10 | Help and documentation | 3 | "Ask how something works" sits on Home, plus a "Not sure" button in Receive and the Help panel. |
| | **Total** | **28 / 40** | Solid and usable. Consistency and visual hierarchy cap it. |

---

## Cognitive load

Checklist: 8 items, **3 fail, so the load is moderate.**

- Single focus: pass. Each page has one main list or task.
- Chunking: pass.
- **Grouping: fail.** The two navigation levels for one page sit 300 px apart and look unrelated. On bills-1440-light, the page pill "Bills 1" is in the header at y=84 and the view tabs "To review / Unpaid / ..." are inside a card at y=445. Nothing visual connects "which page" to "which view of it".
- **Visual hierarchy: fail.** Apart from the Home hero, every card has the same border, radius and title size (20 px / 600). On Stock, the "Inventory" card title, the "Inventory" tab and the "Filters" card title all read at one level.
- One thing at a time: pass. The Receive and Stock count wizards do this well.
- **Minimal choices: fail.** At the top of stock-1440-light the clerk-or-admin eye meets 5 sections, 3 page pills, 4 page actions (Add item, Create bundle, Upload CSV, Download template), 5 view tabs, a search, Save view, 2 selects and Columns: 22 controls before the first row.
- Working memory: pass.
- Progressive disclosure: partial. Sales hides filters behind a button. Stock shows them always.

---

## Emotional journey (owner or accountant, one morning)

1. **Home (peak).** The ink hero with $69,734.00 and a lime line answers "how are we doing" in one glance. "The books are sound" in Books check is reassuring and specific. Confidence is high.
2. **Bills (flat).** Calm, but 60 % of the screen is empty canvas under one row (bills-1440-light), and the page title repeats the active pill. It is correct and has no life.
3. **Stock (valley).** Nested cards, a title that repeats the tab label, "Save view" styled like a disabled button, and four actions in the header. Here the product feels assembled rather than designed.
4. **Settings and Feedback (disorientation).** The top nav loses its active state, and the tabs float on the canvas outside any card, unlike every other page.
5. **Dark mode (lost peak).** The hero melts into the page: hero-ink #111210 on surface #121311 (home-1440-dark). The one authored moment disappears.

The journey ends on a lower note than it starts. The folder pass should carry the hero's confidence down into the list pages.

---

## Strengths

1. **Disciplined meaning in figures and colour.** Tabular numerals throughout. Every delta names what it compares to ("vs previous 30 days"). Orange appears only on overdue money (invoice due cells, Past due KPI, banners). Lime appears only on go, done or selected. This is better than most finance UIs and must survive the redesign untouched.
2. **The clerk's phone path is genuinely dock-ready.** The 56 px bottom tab bar, the 2x2 quick-action tiles about 108 px tall, the tactile "Open scanner" slab with 6 px travel, one question per wizard screen, and a step counter (clerk-home-390-light, stock-count-390-light).
3. **Books check is a signature screen.** "$555,957.00 = $555,957.00 · Agrees" is the machine-shop precision idea made literal. It is the model for how the other reports should feel.

---

## Priority issues

### 1. [P1] Three tab grammars and no visual link between navigation levels
- **Evidence:** bills-1440-light (outline pills in the header plus underline tabs in the card), purchase-orders-1440-light and settings-1440-light (underline tabs loose on the canvas), stock-390-light and feedback-390-light (segmented control that scrolls and clips "Needs attention" and "Transacti...").
- **Cause:** `components/PageTabs.tsx:53` renders Mantine `Tabs.List` in its default variant. Nothing in `theme.ts:46-55` styles Tabs. The page pills are a separate system in `components/cards.css:285-300`. Placement varies by page: outside the card at `features/orders/Orders.tsx:77` and `features/settings/Settings.tsx:44`, inside the card at `features/sales/Sales.tsx:201` and `features/bills/BillDesk.tsx:103-104`, and inside a Filters-plus-card pair at `features/settings/Items.tsx:133-137`.
- **Fix:** give each tier one grammar. Section = top-nav pill. Page = folder tab joined to the page sheet. View = segmented "view switch" inside the sheet's toolbar. Make `PageTabs` own the surface it joins, so a page can't place the tabs wrongly. Specs are in System proposal (a), (b) and the view switch.

### 2. [P1] The header takes 112 px on two rows, and the page title repeats the active pill
- **Evidence:** bills-1440-light, stock-1440-light, purchase-orders-1440-light. "PURCHASES · [Purchase orders] [Bills 1]" sits above an H1 "Bills". The actions in the second row end at x=1424, while the content column ends at x=1376, so right edges never line up.
- **Cause:** `components/Shell.tsx:95` sets the header height to `SHELL_BAR_HEIGHT + SHELL_SUB_HEIGHT` (56+56). Its `.shell-subnav` (`cards.css:267-284`) is full-bleed, while `features/feedback/feedback.css:66` adds `padding-inline-end: calc(16px + 48px)` only to `AppShell-main`. `PageHeader` docks the action into the subnav (`components/ui.tsx:66,94`).
- **Fix:** remove the second header row. One 64 px bar holds the logo, the section pill nav and the tools. The page pills become folder tabs under the page title, inside the content column. Page actions go back to the page-title row, right-aligned to the same column edge as the sheet. The feedback gutter applies to the whole page column, header content included (`max-width: 1440px; margin-inline: auto; padding-inline: 32px`), or the edge tab moves into the header as an icon button so the gutter can go.

### 3. [P1] Dark mode removes the hero and flattens depth
- **Evidence:** home-1440-dark (the hero card shows only as a border), stock-1440-dark and bills-1440-dark (cards barely separate from the canvas).
- **Cause:** `theme.css:11` fixes `--hero-ink: #111210` in both schemes, while dark `--surface` is `#121311` (`theme.css:44`). Dark `--canvas` `#0c0d0b` is only about 2 % lighter-to-darker than the surface.
- **Fix (dark tokens):** `--canvas: #0a0b09`, `--surface: #161714`, `--surface-raised: #1d1f1a` (for folder tabs on hover and popovers), `--surface-border: #2c2e28`, `--line: #262823`. Hero in dark: `--hero-ink: #1f2219`, with `border-color: color-mix(in srgb, var(--signal) 28%, transparent)`. The lime-tinted plate keeps it the brightest object without inverting it.

### 4. [P2] Off-palette Mantine greys on tabs and progress
- **Evidence:** reports-books-1440-light and reports-stock-1440-light (the 2 px rule under Accounting/Purchases/Inventory has a lavender cast), receive-1440-light and stock-count-1440-light (the empty part of the progress track is a cool #e9ecef).
- **Cause:** Tabs and Progress keep Mantine's default `--tab-border-color` and track colour (gray-2 and gray-3). `theme.ts:46-55` overrides neither, and `cssVariablesResolver` (`theme.ts:59-63`) doesn't remap the grays.
- **Fix:** in `cssVariablesResolver`, map `--mantine-color-gray-0..3` to `#f5f6f1, #eeefe9, #e6e7e1, #dcded6` (light) and `#1d1f1a, #22241f, #2a2c27, #33362f` (dark). Set Progress `styles: { root: { background: 'var(--line)' } }`. The folder tabs replace the underline Tabs, so the rule goes away anyway.

### 5. [P2] Filters and tables are composed three different ways, with nested cards
- **Evidence:**
  - stock-1440-light: a "Filters" card inside the "Inventory" card. The search, then Save view on its own row, then two selects take 3 rows and 190 px.
  - sales-orders-1440-light: a "Find orders" card stacks search / Filters / Save view / "7 of 7 orders" on 4 rows, which is 250 px of chrome for 7 data rows.
  - purchase-orders-1440-light: the filter card is followed by a table that is outside any card, with 16 px row text where other pages use 14 px.
- **Cause:** `features/settings/Items.tsx:137` (`<Card title="Filters">` inside `Card` at :130), the Sales filter `Card` before :200 in `features/sales/Sales.tsx`, and `features/orders/Orders.tsx:77-80`. `components/SavedViews.tsx:56` uses `variant="light"`/`"subtle"`, which renders as a greyed, disabled-looking chip.
- **Fix:** one `ListToolbar` row inside the sheet, 40 px tall with gap 8: `[search, flex 1, max 480][Filters (n)][Views ▾][spacer][Columns][count in 14px muted]`. No "Filters" heading. Brand and category selects open in the Filters popover. Save view becomes an item in the Views menu. One table text size: 14/1.4 in cells and 14/600 for the doc-number column.

### 6. [P2] Every surface has the same weight, and KPI cards hold filler
- **Evidence:** bills-1440-light ("Vendors 2"), invoices-1440-light ("Customers 3"), feedback-1440-light ("0 · 0 · 0"), reports-stock-1440-light ("Variance $0.00" weighted the same as the $70k values). All cards use the same 1 px border, 14 radius and 16 padding, with 20 px titles.
- **Cause:** `components/cards.css:2-9` (one card style), `cards.css:30` (`.pi-kpis` with three equal columns), and `components/Card.tsx:51-68`, where KpiCard is always a full card.
- **Fix:**
  - On list pages, make the KPI row one **figure strip** inside the sheet: sunken tiles `background: var(--canvas)`, radius 10, padding 16, no border, gap 12.
  - Fold counts like "Vendors 2" into the sheet subtitle ("2 vendors · 8 bills").
  - Give the figure that drives action (Past due, Variance when it isn't zero) the warn tone. Give the rest `--text-strong`.
  - Keep full KPI cards only on Home, where they sit on the canvas beside the hero.

### 7. [P2] Generic tells: uppercase tracked labels and a greeting headline
- **Evidence:** "PURCHASES", "WAREHOUSE" and "SALES" in the subnav, the ITEM / BILL DATE / VENDOR table headers on every table, "Good afternoon, Ada" (home-1440-light, clerk-home-1440-light).
- **Cause:** `cards.css:277-284` (`.shell-subnav-label`), `theme.css:240` and `:265` (table headers), `theme.css:67` (`.stat-label`), `features/home/Homes.tsx:38` (greeting).
- **Fix:**
  - Sentence-case table headers at 12/600, `--text-muted`, `letter-spacing: 0`, on a `--surface-sunken` header row.
  - Delete the subnav label, since the section pill already names it.
  - Set the Home H1 to the date and context ("Sunday, Nov 29"), with the subtitle "Where the business stands today". If the operator wants the greeting, move it into the avatar menu label.

### 8. [P2] Motion is thin where it would explain things and blunt where it exists
- **Evidence and code:**
  - `components/Shell.tsx:210` remounts the whole page on every pathname (`key={pathname}`) with a 6 px rise (`theme.css:352-353`). The header nav underline and page pills change with no transition: `.shell-pill` and `.shell-section` have none (`cards.css:252-300`).
  - The tab content fade exists only on Stock (`theme.css:233-235`, used at `Items.tsx:139`).
  - KPI values jump when the period changes: `CountUp` (`ui.tsx:29-44`) only animates from 0, and only inside `Stat`, not `KpiCard`.
  - Three different easing curves are in use: `--ease-out` (`theme.css:35`), `cubic-bezier(0.23,1,0.32,1)` (`theme.ts:52-53`, `theme.css:141,154,161,234`), and Mantine "pop".
  - The global reduced-motion rule (`theme.css:466-467`) sets every transition to 0.01 ms, which also removes colour and opacity feedback that animate.md says to keep.
- **Fix:** the motion tokens and transition list in System proposal (e).

---

## System proposal

### (a) Folder tab ("manila") component: `FolderTabs` + `FolderSheet`

**Where it is used.** Tier 2 only: the pages of a section (Purchase orders | Bills; Sales orders | Invoices | Returns; Stock | Receive | Stock count), Reports categories (Accounting | Purchases | Inventory) and Settings (Team | Warehouses & vendors | ...). Home and clerk pages have no folder. Tier-3 views (To review / Unpaid / All) use the view switch below, never folder tabs.

**Anatomy**
```
<div class="pi-folder">
  <div role="tablist" class="pi-folder-tabs">   <!-- or <nav> of links for routes -->
    <a class="pi-folder-tab" aria-current="page">Bills <span class="pi-folder-count">1</span></a> ...
  </div>
  <section class="pi-folder-sheet"> page header actions, figure strip, toolbar, table </section>
</div>
```
Page-level tabs are route links (`<nav aria-label="Purchases pages">` with `aria-current`). Reports and Settings tabs are real `role="tab"` elements with arrow-key roving (keep Mantine `Tabs` with `unstyled` plus these classNames).

**Geometry**
- Tab: height 44, padding-inline 20, gap 8 (label to count), font 14/600, radius `12px 12px 0 0`.
- Gap between tabs: 4. Strip aligned to the sheet's left edge.
- Sheet: radius 14 (`--radius-card`), padding 24 (16 on ≤640), `border: 1px solid var(--surface-border)`.
- When the active tab is first, the sheet's `border-top-left-radius` is 0.
- **Join:** the active tab gets `border: 1px solid var(--surface-border); border-bottom: 0; background: var(--surface); margin-bottom: -1px; position: relative; z-index: 1`, so its fill covers the sheet's top border under it.
- **Concave feet** at both bottom corners: `::before`/`::after`, 12x12, at `bottom: 0` and `left: -12px` / `right: -12px`, with `background: radial-gradient(circle at 0 0, transparent 11.5px, var(--surface-border) 11.5px 12.5px, var(--surface) 12.5px)`, mirrored for the right foot. The left foot is hidden when the tab is first. The curve flows into the sheet like the Raxon "Overview" tab.
- **Index edge (the signature):** the active tab gets `box-shadow: inset 0 2px 0 var(--signal)`, clipped by the tab's own radius. It reads as the lime label strip of a ledger folder. Lime keeps its meaning: "selected".

**Colours**

| Part | Light | Dark |
|---|---|---|
| Canvas behind | `#f0f1ec` | `#0a0b09` |
| Active tab and sheet | `#fafaf7` | `#161714` |
| Border | `#dcded6` | `#2c2e28` |
| Inactive tab bg | transparent | transparent |
| Inactive text | `#4a4d45` | `#b0b3a8` |
| Hover bg (inactive) | `color-mix(in srgb, #fafaf7 55%, #f0f1ec)` = `#f6f6f2` | `#121310` |
| Hover text | `#111210` | `#eeefe9` |
| Count chip | bg `--canvas` (active) / `--line` (inactive), 12/600 tabular, height 20, padding 0 6, radius 999 | same tokens |
| Count needing action (drafts) | `--warn-bg` / `--warn-fg` | same tokens |

**States**
- Hover: background and colour change in 120 ms `--ease-out`. No movement.
- Focus-visible: `outline: 2px solid var(--ink); outline-offset: -4px` inside the tab, so the join stays intact.
- Disabled: 40 % text, no hover.

**Overflow.** If the tabs exceed the width, the strip scrolls with `mask-image: linear-gradient(90deg, transparent, #000 24px, #000 calc(100% - 24px), transparent)`. Keep the scroll-into-view logic from `PageTabs.tsx:35-43`.

**Tablet rail (641–1099).** Same folder, tab height 44 (it already is).

**Phone (≤640).** No folder shape. The tier-2 page row becomes a full-width segmented track at the top of the sheet:
- Track `background: var(--canvas)`, radius 12, padding 4, height 48.
- Active chip `background: var(--surface)`, radius 9 (12−3), `box-shadow: 0 1px 2px rgb(17 18 16 / 8%)` and a 2 px lime inset top edge (the same signature).
- Labels 14/600, never 12 px.
- With more than 3 options, swap to a `Select` styled as a 48 px button ("View: Unpaid · 7 ▾") so nothing gets clipped. This fixes the cut-off "Transacti..." and "Needs attention" on settings-390 and feedback-390.
- Clerk pages: 56 px track, 16 px labels.

**View switch (tier 3, inside the sheet toolbar).** The same segmented track at desktop size: height 36, padding 3, chip radius 999, labels 14/500 (active 600) with counts. Mantine `SegmentedControl` with `radius="xl"`, `transitionDuration={200}` and `transitionTimingFunction="cubic-bezier(0.16,1,0.3,1)"`.

### (b) Top nav pill

- Bar: height 64, `background: var(--canvas)` (the bar becomes part of the desk, so the folder sheet is the brightest surface), no bottom border. A 1 px `--surface-border` hairline appears only once the page is scrolled (`[data-scrolled]`).
- Layout: `grid-template-columns: 1fr auto 1fr`. Logo and wordmark on the left, nav group centred, tools on the right. Bar content aligns to the 1440 page column with page padding-inline.
- **Nav group (track):**
  - `background: var(--surface); border: 1px solid var(--surface-border); border-radius: 999px; padding: 4px; gap: 2px`.
  - Items: height 40, padding-inline 16, radius 999, font 14/600, inactive `--text-muted`.
  - Hover: `background: var(--surface-sunken)`, `--text-strong`, 120 ms.
  - **Active:** ink fill, `background: #111210; color: #fafaf7` (dark: `#eeefe9` on `#161714` text). An optional Tabler icon at 16 px shows only in the active pill, as Raxon does.
  - Ink, not lime, for the section, so lime stays "selected page / go".
- **Sliding indicator:** one ink layer behind the items, `position: absolute; inset: 4px`, with the active slot clipped by `clip-path: inset(0 var(--r) 0 var(--l) round 999px)`. `--l`/`--r` are set from the active item's offsets in a `useLayoutEffect`. `transition: clip-path 260ms var(--ease-in-out)`. Text colour cross-fades in 160 ms. No width or left animation.
- Tools: search field height 40, radius 999, `--surface` with border, 240 wide at ≥1280 and an icon button below that. The avatar button is 40.
- Every page highlights a section. Settings and Feedback get a "More" state: the avatar button gets an ink ring (`box-shadow: 0 0 0 2px var(--ink)`), so the user always sees where they are.
- Rail (641–1099): the same pill language turned vertical. Items 44x44, radius 12, active ink fill.
- Phone: keep the bottom tab bar as it is (56 px, lime top bar on the active tab).

### (c) Spacing scale and where each step goes

The scale stays 4 / 8 / 12 / 16 / 24 / 32 / 48 (`theme.css:3`). Add semantic aliases:

| Token | Value | Use |
|---|---|---|
| `--page-x` | 32 (≥1100), 24 (641–1099), 16 (≤640) | Page padding-inline, header content included |
| `--page-top` | 24 (16 phone) | Header bottom to page title |
| `--title-gap` | 4 | H1 to subtitle |
| `--title-to-folder` | 24 (16 phone) | Title block to folder tabs |
| `--sheet-pad` | 24 (16 phone) | Folder sheet and card padding (cards go from 16 to 24 on desktop) |
| `--group-gap` | 24 | Between groups inside a sheet (figure strip → toolbar+table) and between cards stacked vertically |
| `--grid-gap` | 16 | Between cards side by side; figure-strip tiles use 12 |
| `--card-head` | 16 | Card header to body |
| `--toolbar-gap` | 8 | Controls within a toolbar |
| Row height | 48 desk, 56 phone list rows, 64 clerk dock rows | Tables and ruled lists |
| `--section-gap` | 48 | Between major page regions (Home: KPI band → charts band) |

Rhythm rule: 4 or 8 inside a control, 12 or 16 inside a group, 24 between groups, 48 between regions. Never use the same value at two levels next to each other.

Content width:
- `max-width: 1440px` including `--page-x`. The feedback gutter applies to the header as well.
- Wizard and form columns (Receive, Stock count, Settings forms) are capped at 720 px and centred inside the sheet. On receive-1440 the scan icons currently sit 1,350 px from their labels.

### (d) Type scale check

Scale 12 / 14 / 16 / 20 / 25 / 31 / 44 (ratio 1.25) is sound. Keep it. Assignments to change:

| Role | Now | Proposed |
|---|---|---|
| Page H1 | 31/1.2/600 | 31/1.15/600, `letter-spacing: -0.01em` |
| Sheet or section heading | 20/1.3/600 | 20/1.3/600 (only for sheet-level headings) |
| **Card title** | 20/600 (`cards.css:17`) | **16/1.4/600** next to the 32 px icon circle. The number below is the hero, as in Raxon. |
| KPI value | 25/650 | 25/1.15/650 tabular (Home KPI cards); figure-strip tiles 20/650 |
| Hero value | 44/650/−0.045em | Keep. Tighten tracking to −0.03em; −0.045 crowds "$69,734.00" in Funnel Sans. |
| Body / table cells | 14 (Sales) vs 16 (PO) | **14/1.4 everywhere**; doc-number column 14/600 |
| Labels / table headers | 12/600 uppercase +0.06em | 12/600 sentence case, tracking 0 |
| Delta / meta | 12 | 12 (floor; nothing smaller, including `.data-table .tag` at 11 px, `theme.css:258`) |

Weights: 400 body, 600 UI and headings, 650 figures only. Kill 700 on the wordmark (`Shell.tsx:128`, `fw={700}`) and use 650.

### (e) Motion tokens and transitions

```css
:root {
  --dur-instant: 100ms;  /* hover colour, press */
  --dur-quick:   160ms;  /* tab panel swap, chips, toggles, colour state */
  --dur-base:    240ms;  /* nav indicator, segmented indicator, modal */
  --dur-slow:    320ms;  /* drawer / bottom sheet enter, route enter */
  --dur-tween:   400ms;  /* number tween */
  --ease-out:    cubic-bezier(0.16, 1, 0.3, 1);   /* arrivals (existing token) */
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);  /* on-screen moves (indicator) */
  --ease-in:     cubic-bezier(0.4, 0, 1, 1);      /* exits, 70% of the enter duration */
}
```
Replace every `cubic-bezier(0.23, 1, 0.32, 1)` (`theme.ts:52-53`, `theme.css:141,154,161,234`) with `var(--ease-out)`. Style: "Corporate/precise". No overshoot, nothing over 8 px of travel, no hover lift.

Transitions to add:
1. **Route change.** Wrap navigations in the View Transitions API (react-router `viewTransition` on links, or `document.startViewTransition`). Give `view-transition-name` to `shell-header` (static) and `page`. Old page: opacity 1→0 in 120 ms `--ease-in`. New page: opacity 0→1 plus `translateY(4px)→0` in 240 ms `--ease-out`. Section-to-section only. Folder-tab page changes inside one section animate only the sheet's contents, so the tab strip stays put. Fallback when unsupported: the current `route-fade`, cut to 160 ms and 4 px (`theme.css:352-353`).
2. **Top nav indicator.** clip-path slide, 260 ms `--ease-in-out`. Label colours 160 ms.
3. **Folder tab switch.** The tab shapes do not move. The new active tab's background, border and lime edge fade in 160 ms. The sheet content cross-fades (opacity, plus `translateY(4px)` on enter) in 160 ms. Lock the sheet's `min-height` to the previous height during the swap so the page doesn't jump.
4. **View switch.** Mantine's segmented indicator slides in 200 ms `--ease-out`. Table rows cross-fade in 120 ms. Apply `.tab-fade` to every `PageTabPanel`, not only Stock.
5. **Card hover.** Only cards that are links (KPI with `to`, quick actions, due-this-week items, report cards). Change `border-color` to `--ink` at 40 % mix and `background` to `--surface-raised`, 120 ms. The trailing arrow icon moves `translateX(2px)` (a child moves, not the card, per animate.md). Non-link cards get no hover.
6. **Sheet, drawer and modal.** Bottom sheet (`Drawer`, `Shell.tsx:215`): enter `translateY(100%)→0` in 320 ms `--ease-out`, exit in 220 ms `--ease-in`, backdrop fade 200. Modal: `scale(.98)→1` plus fade in 240 ms. Menus: fade plus `translateY(-4px)` in 140 ms (replace "pop").
7. **Number changes.** Generalise `CountUp` (`ui.tsx:29-44`) into `<Tween value>`, which animates from the previous value to the new one over 400 ms `--ease-out` with rAF, for KPI, hero and figure-strip values when the period select changes. Format every frame with `usd()`, since tabular figures keep the width steady. Delta chips cross-fade in 160 ms.
8. **Loading to content.** Skeleton fades out in 120 ms and content fades in over 160 ms.

**Reduced motion.** Replace the blanket rule at `theme.css:466-467` with a targeted one:
```css
@media (prefers-reduced-motion: reduce) {
  :root { --dur-slow: 160ms; --dur-base: 120ms; --dur-tween: 0ms; }
  .route-fade, .tab-fade, .pi-folder-sheet > * { animation-name: fade-only; }   /* opacity only, no translate */
  .pi-nav-indicator { transition: none; }  /* jump; colour still fades */
  ::view-transition-group(*) { animation-duration: 120ms; }
  ::view-transition-new(page) { animation-name: fade-in; }  /* no translate */
  .mantine-Button-root:active { transform: none; }
}
```
Colour, border and opacity feedback stay at 120 ms. Spatial movement, scale and number tweens go. The receipt printer and the lime rule-in become static, as they already are.

### (f) Card header icon treatment

- `Card` gets `icon?: TablerIcon` and `tone?: 'ok' | 'warn'`.
- Circle: 32x32, `border-radius: 999px`, `background: var(--surface-sunken)`, `border: 1px solid var(--surface-border)`. Icon: Tabler 18 px, stroke 1.75, `color: var(--text-strong)`. Gap to title: 12. Header `align-items: center`. Subtitle 14 `--text-muted` under the title, aligned to the title, not to the circle.
- Tones: `ok` uses `--ok-bg` fill with `--ok-fg` icon (Books check when sound); `warn` uses `--warn-bg` / `--warn-fg` (Due this week when something is overdue). Lime-filled `--signal` circle with ink icon only on the card that holds the page's primary task (clerk Receive).
- Hero: circle `background: var(--hero-line)`, no border, icon `--hero-text`.
- Where: Home and Reports cards (Net position: `IconScale`; Money in vs out: `IconArrowsExchange`; Aging: `IconHourglass`; Due this week: `IconCalendarDue`; Work waiting: `IconInbox`; Recent activity: `IconActivity`; Books check: `IconChecklist`) and report check cards.
- Not on folder sheets, toolbars or table cards. One icon set, one size. No decorative icons.

### (g) Button sizes

| Size | Height | Padding-x | Icon | Font | Use |
|---|---|---|---|---|---|
| `sm` | 32 | 12 | 16 | 14/600 | Row actions, toolbar (Columns, Filters) on desk |
| `md` (default) | 40 | 16 | 18 | 14/600 | Page actions, dialog actions |
| `lg` | 48 | 20 | 20 | 16/600 | Hero actions (Receive, Freight bill), wizard Next/Review, phone primary |
| `dock` | 56 / 72 (`tactile-xl`) | 24 / 28 | 22 | 16–20/600 | Clerk flows: Open scanner, Start scanning |

- All buttons are pills (`radius="xl"` stays, `theme.ts:47`). On coarse pointers or ≤899, the minimum is 44 (`theme.css:289-292` stays) and clerk routes use 56.
- Variants:
  - Primary: ink filled, at most one per view.
  - Go: lime `--signal` with ink text, only for receiving and "post/approve".
  - Secondary: `--surface` with 1 px `--surface-border` and `--text-strong`. Replace the current sunken `light` resolver at `theme.ts:26-28`, whose grey makes "Save view" and "Create bundle" look disabled.
  - Tertiary: underlined text link.
  - Disabled: `--mantine-color-disabled` with 60 % text, plus a reason in a tooltip or helper text ("Pick a supplier first").
- Raxon-style action row on the hero: `lg` buttons, gap 12, icon left.

---

## Persona red flags

**Serhii, accountant at a desk (keyboard, long sessions)**
- Bills "To review": four blocks (KPIs, banner, card title, tabs) plus a Columns row sit above the single row of work (bills-1440-light). The task is two screens deep in chrome.
- Reports: category tab, then a Select, then the report. Two decisions, and the report list is hidden (reports-books-1440-light).
- Dark mode, his likely evening setting, loses card depth and the hero (home-1440-dark).
- No visible keyboard path for review then post on the bill rows. Ctrl K is the only accelerator shown.

**Owner or admin**
- On Settings and Feedback the top nav shows no active state (settings-1440-light). The admin pages feel detached.
- "We owe ↘ 46 %" shows in green. That is correct (lower is better), but the arrow and the green disagree at a glance for a non-accountant. Add the word: "46 % lower".
- KPI cards that are links have no hover affordance, so they look static.

**Gloved warehouse clerk on a phone**
- The round feedback FAB overlaps the row chevrons on the right edge (clerk-home-390-light at y≈690, invoices-390-light at y≈650), right where a gloved thumb lands.
- Receive: the supplier picker and the disabled grey "Start scanning" are pushed under the tab bar (receive-390-light). The disabled state reads as "broken", with no reason given.
- "Step 2 of 5" is a 12 px chip and the progress track is cool grey. Make it 14/600 with a lime fill on a `--line` track.
- Segmented controls show labels at 12 px (bills-390-light "Unknown items 1") and clip on scroll (settings-390-light). Gloves need 16 px labels and no clipping.
- Strength: the quick-action tiles and the "Open scanner" slab are right. Keep 56–72 px heights.

**Sam, keyboard and screen reader**
- The folder tabs must keep a visible focus ring inside the shape (spec a). Today the Mantine tab focus is unstyled beyond the default.
- Count badges in tabs ("Unpaid 7") read as "Unpaid 7". Add `aria-label="Unpaid, 7 bills"`, which the pill version already does at `Shell.tsx:191`.

---

## Minor observations

- On Stock, the card title "Inventory" repeats the active tab "Inventory" (`Items.tsx:130`, `title={tabLabel}`). Drop the title when it equals the tab.
- Mono SKUs (`SAMPLE-ROBOT`) use `ui-monospace` at 13 px in a 14 px table (`theme.css:248`). Use Funnel Sans tabular at 14 with `letter-spacing: 0.02em`, or match sizes.
- In "12 awaiting bill · 182" (stock-1440) the hint sits before the figure inside a right-aligned numeric column. Put the hint under the figure or in its own column.
- The Home "Ask how something works" input runs the full 1290 px width. Cap it at 720 or move it into the Help panel.
- The Aging legend wraps to a second line for "61–90 days 11.9%". At ≥1300 use a 3-column legend grid.
- The New purchase order button precedes the hero on phone (home-390-light). On phone, move page actions after the hero or into a header icon.
- The phone KPI swipe row has only a peek as affordance (the third card is clipped at 390). That's acceptable, but add `scroll-padding` and a 16 px right fade.
- The receive-1440 and stock-count-1440 content runs to 1424 (no feedback gutter on clerk pages) while other pages stop at 1376. Pick one.
- The Settings "Remove" links are red at 12 px with no visible confirmation. Use a tertiary button at 14 with a confirm popover.
- The brand mark is the 28 px app icon with radius 7. At 64 px bar height, use 32 px with radius 8 to match `--radius-control`.

---

## Provocative questions

1. If each page lives in one folder sheet, do the cards inside it need borders at all? Or should the sheet be the only bordered surface, with sunken tiles and hairlines doing the grouping, so the "cards everywhere" look ends?
2. Lime currently means "money in" (chart), "done" (Posted, Agrees), "go" (Receive) and "you are here" (page pill). Which one should it give up so the folder tab's lime edge reads clearly, and should the active top-nav pill be ink to protect it?
3. Does the gloved clerk ever use the desktop layout? If not, should clerk routes get their own dock shell (56 px everything, no folder, no top nav pills) instead of sharing the admin grammar with bigger targets?

---
# Appendix B: detector + technical audit
# Assessment B: detector evidence and technical audit (ProfitIndex v2/apps/web)

Scope: `impeccable detect --json src` over all of `src` (single run, exit 2, raw in `B-raw.json`), plus source-level audit of theme.css (593 lines), components/cards.css, Shell.tsx, PageTabs.tsx, nav/*, onboarding.css, feedback.css, and a `vite build`. No live render; contrast computed from tokens.

## 1. Detector findings (3 total, 0 errors, all "warning/slop")

| Rule | Count | Location | Verdict |
|---|---|---|---|
| side-tab | 2 | `src/theme.css:349` `.ask-answer { border-left: 3px solid var(--signal) }` (rounded `0 8px 8px 0` box); `src/components/onboarding/onboarding.css:141` `.ob-paper-row[data-signal] b` inset 4px box-shadow | theme.css:349 is a true hit (ask-help answer card). onboarding:141 is an underline-style highlighter on a `<b>` inside a mock receipt (bottom edge, not side): effectively a false positive. Also `theme.css:~359` `.shell-more .mantine-NavLink-root[data-active] { box-shadow: inset 2px 0 0 var(--signal) }` is a side-stripe the detector did not flag. |
| codex-grid-background | 1 | `onboarding.css:114` `.ob-plate` two-axis grid-line gradient | True but low impact; decorative plate behind the onboarding visual. |

No gradient-text, glow, emoji, or purple-gradient hits. Detector is nearly clean.

## 2. Audit findings (ranked)

**P0**: none.

**P1**
1. Lime `--signal` (#c6d55a) used as only differentiator for active/selected states. Contrast vs surface is 1.54:1 (needs 3:1 for non-text, SC 1.4.11). Cases: `.tabbar a[aria-current]::before` 3px bar (theme.css:~62, but text/icon also darkens, so partly mitigated), `.shell-pill[aria-current]` (cards.css:~299; text ink-on-signal 11.7:1 is fine, the pill fill vs page is the weak boundary but text distinguishes), `.shell-more` inset 2px stripe (cards.css, signal only: no text change = fail). Fix: pair signal with ink border/weight, or darken the indicator token (use `--ink` for the stripe).
2. Phone page-tab strip uses Mantine SegmentedControl with `role=radiogroup` semantics (PageTabs.tsx:49) while desktop uses Tabs.List/role=tablist; PageTabPanel (PageTabs.tsx:67) then forces `role="region"` on a Tabs.Panel. Phone tabs lose tab/tabpanel relationship (no aria-controls), screen-reader users get radio buttons controlling regions. Fix: keep Tabs.List with a scrollable style on phone, or add aria-controls/labelledby wiring.
3. Reduced-motion global kill `*, *::before, *::after { animation-duration:0.01ms !important; transition-duration:0.01ms !important }` (theme.css:466-467). The audit guide flags this pattern: it also removes state feedback (hold-to-confirm fill, scanner state transitions, swipe row). Per-component overrides already exist in 8 places; the blanket rule is redundant and destructive. Fix: delete the blanket, keep targeted overrides, and give `.hold-fill` a non-motion state cue (already `transition:none` at theme.css:166-167, fine).

**P2**
4. Touch targets below 44px that remain on coarse/narrow: `.shell-pill` 32px desktop, 44px under `(pointer:coarse),(max-width:1099px)` (OK, cards.css:290/336); `.pi-card-link` min-height 24px desktop, 44 on phone (cards.css:19, 403) OK; `.pi-period` select input 36px (cards.css:112) not raised on phone; `.fb-tab-count` 20px and `.fb-pin` 28px (feedback.css:7,50) are tester-only; `.guide-dot` 22px is non-interactive. `.fact-link` 24px (theme.css:333) meets SC 2.5.8 minimum. Net: mostly handled; only the 36px period select needs a coarse-pointer bump.
5. Hard-coded colors: onboarding.css has 23 hex literals (`#6f7366`, `#fafaf7`, `#111210`, `#cfd2c5`, `#c6d55a`) not tokens; theme.css tactile buttons and scanner (`#c6d55a`, `#f59f00`, `#000`) and hero tokens are literals by design (hero/scanner are fixed-dark). Onboarding mock phone is intentionally light in dark mode; acceptable, but `#6f7366` on `#fafaf7` = 4.65:1 (passes 4.5 barely) at 11px (onboarding.css:133,156). Fix: tokenise or at least raise to #5f6358.
6. Small type: 11px uppercase tracked labels at theme.css:258 (`.data-table .tag`, text-muted on surface 8.2:1 so contrast fine), onboarding.css:133,156 (11px). Below the 12px token floor used elsewhere (`--text-xs:12px`). Fix: use var(--text-xs).
7. Bundle: main chunk `index-*.js` 817.82 kB (246.6 kB gzip), triggers Rolldown >500 kB warning; `api` 155 kB, `Select` 107 kB, `PageTabs` chunk 54 kB; CSS 316.9 kB (49.9 kB gzip) because all of Mantine styles.css is imported (main.tsx:2-3). Routes Reports/Practice/Settings/SetupWizard are already `lazy()` (App.tsx:28-30); Home and the shell are not split. PWA precache 25 entries, 3.17 MiB. Fix: manualChunks/codeSplitting for @mantine/core + react vendor; lazy-load remaining feature routes; import only used Mantine component CSS layers.
8. Focus: global `:focus-visible { outline:2px solid var(--ink); outline-offset:2px }` (theme.css:~100) is good in light; in dark `--ink` is #eeefe9, also fine. `#main:focus { outline:none }` (theme.css:451) is acceptable (programmatic skip-link target, tabIndex -1). Only `outline:none` in src. No failures here.

**P3**
9. `.fb-tab` vertical writing-mode text at 13px (feedback.css:3-6); off-scale size (comment at theme.css:469 claims 13px stragglers were pulled in). Also its side-edge position can collide with content at 900px+.
10. `will-change`: none used. Good. Animations are transform/opacity/clip-path only; one layout-ish property: `.fb-tab` transitions `padding` (feedback.css:4) which triggers layout (tiny element).
11. Dead-ish: `.ob-visual > *` staggered rise 520ms with 4 delays; fine but the longest motion in the app.

## 3. Contrast table (computed WCAG ratios)

Light: text #2b2d28/#fafaf7 13.31; text-muted 8.23 (sunken 7.59); ok-fg 9.14; warn-fg 6.99; fail-fg 7.33; chart-in #748220 4.05 (graphic, passes 3:1; fails 4.5 if used as text); chart-out 4.49; chart-compare-muted 5.19; ink on signal 11.69; surface-border vs surface 1.30 and line 1.19 (decorative dividers; card edges and input borders at 1.3:1 fail SC 1.4.11 where border is the only boundary of an input, check Mantine input border override).
Dark: text 13.33; muted 8.75; ok 11.59; warn 10.98; fail 10.24; chart-compare 7.52; border #2a2c27 vs #121311 1.32 (same note). Hero muted on hero-ink 8.82. All text tokens pass AA/AAA; only non-text borders and signal are weak.

## 4. Responsive structure
Breakpoints: 640 (phone: bottom tabbar, `usePhone` in nav/viewport.ts), 641-1099 (top nav, identity hidden, 44px pills), >=1100 (rail + sticky detail aside), 1300 (wider grid), 899/900 split for coarse-pointer table/anchor sizing. Two slightly different thresholds (640/899/1099) are used across files; Shell `mode` (top/rail/phone) is the source of truth, CSS duplicates it. Shell has skip link, labelled navs, `aria-current`, hidden attr toggling, `Drawer` with `aria-haspopup=dialog` trigger. Safe-area inset handled on tabbar and content padding. No fixed-width overflow spotted; `.shell-pills` scrolls horizontally by design.

## 5. Every transition and animation defined

| Where | What | Duration / easing | Reduced-motion |
|---|---|---|---|
| theme.css:81-84 `.rule-in::after` rule-in (scaleX 0-1) | lime rule under finished figure | 480ms var(--ease-out) cubic-bezier(.16,1,.3,1) | animation none |
| theme.css:89 `.scanner-frame` | border-color | 150ms ease-out | blanket 0.01ms |
| theme.css:109 `.ruled-row` | background-color | 150ms ease-out | blanket |
| theme.css:141,154 `.tactile` faces | transform | 150ms cubic-bezier(.23,1,.32,1) | transition none |
| theme.css:161-162 `.hold-fill` | clip-path reset 180ms cubic-bezier(.23,1,.32,1); fill = `var(--hold-duration)` linear | | transition none |
| theme.css:179-180 `.printer-spin` | rotate loop | 900ms linear infinite | none |
| theme.css:189-190 `.printer-paper` receipt-feed | | 1750ms linear | none (print: none !important) |
| theme.css:233-235 `.tab-fade` tab-fade (opacity, 4px rise) | | 160ms cubic-bezier(.23,1,.32,1) | none |
| theme.css:253 `.data-row` | background-color | 150ms ease-out | blanket |
| theme.css:271 `.mantine-Button-root, ActionIcon` | transform, background-color | 150ms ease-out | none |
| theme.css:352-354 `.route-fade` route-in (opacity, 6px rise) | | 180ms ease-out | none |
| theme.css:357,359 `.mantine-NavLink-root`, `.chip` | background-color | 150ms ease-out | blanket |
| theme.css:530-531 `.swipe-row-main` | transform | 180ms ease-out (none while dragging) | blanket |
| theme.css:466-468 | reduced-motion blanket 0.01ms; Mantine Loader kept at 1s infinite | | |
| onboarding.css:16,172 | background-color | 150ms ease-out | |
| onboarding.css:23 | transform | 320ms ease-out | `.ob-segment::after` none |
| onboarding.css:61,70,79 | border/box-shadow/background/color | 150ms ease-out | |
| onboarding.css:105-110 `.ob-step` in-next/in-back (translateX 28px + fade) | | 340ms ease-out | replaced by 150ms linear fade |
| onboarding.css:124-127 `.ob-visual > *` ob-rise (16px rise + scale .985), stagger 70/140/210ms | | 520ms ease-out | 150ms fade |
| onboarding.css:174 `.ob-person .ob-avatar` | transform, box-shadow | 200ms ease-out | none |
| feedback.css:4 `.fb-tab` | padding | 150ms ease-out | blanket |
| theme.ts:52-54 Mantine defaults | Modal 180ms / Drawer 220ms cubic-bezier(.23,1,.32,1); Menu 120ms "pop" | | blanket |
| ui.tsx:32 count-up number | JS | skipped if reduced-motion matches | yes |
| setup/stages.tsx:243 | reduceMotion() helper | | yes |

Easing vocabulary: two curves (`--ease-out` .16,1,.3,1 and .23,1,.32,1) plus linear; durations cluster at 150/180ms with outliers 340-520ms (onboarding, rule-in). No bounce/elastic, no `will-change`.

## 6. Score sketch (audit.md rubric)
A11y 3, Performance 2 (817 kB main chunk, 317 kB CSS), Theming 3 (tokens + dark parity; onboarding literals), Responsive 3.5 (good, thresholds duplicated), Implementation Integrity 3-4 (3 low-severity detector hits). About 15/20 (Good).
