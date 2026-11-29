# ProfitIndex v2 — design

**Mode: Operate.** People are in a task: a clerk at the dock with a phone and
gloves, an accountant at a desk. The tool should disappear into the task; the
brand lives in precise details. The visual world is carried over from v1
(`../DESIGN.md`, "machine-shop precision"): every number a measured figure,
every record a datasheet.

## Tokens

The page behind the cards uses the sunken `--canvas`. The top bar is `--surface`.
The phone keeps its bottom tabs.

| Role | Light | Dark |
|---|---|---|
| `--canvas` | #f0f1ec | #0c0d0b |
| `--surface` | #fafaf7 | #121311 |
| `--ink` | #111210 | #eeefe9 |
| `--hero-ink` | #111210 | #111210 |
| `--signal` | #c6d55a | #c6d55a |

`theme.css` owns the spacing scale (4 / 8 / 12 / 16 / 24 / 32 / 48), type scale
(12 / 14 / 16 / 20 / 25 / 31 and 44 for the hero), and color tints. Use Funnel
Sans Variable and tabular numerals. A card uses one 1 px border and the 14 px
`--radius-card`. Chips and inputs use the 8 px `--radius-control`. Where
elevation helps, use `--shadow-card` once.

Lime signals the active tab, a completed step, the primary action, or data in a
chart. Use plate and ink for surfaces. Use warning orange for overdue balances
and other items that need attention. Reserve red for failed, void and error states.
Mantine palettes run light to dark. Use `lime.4` when a control needs the signal
as its fill.

## Navigation

From 1100 px the job's sections sit in a top bar: the ProfitIndex mark, the
section links, a search field (also opened with ⌘K or Ctrl+K), and the avatar
menu. Admin and accounting see Home, Sales, Purchases, Warehouse and Reports.
A clerk keeps today's menu on that bar: Home, Receive, Stock count, Stock,
Sales orders and Purchase orders.

The row under the bar lists the current section's pages as pills. The active
pill is filled with `--signal`. Bills shows how many drafts are waiting, from
the same bills query the desk already loads. Home and Reports have no second
row. Reports keeps its own category tabs. Settings, About, Feedback, the
company switch and who's working live in the avatar menu.

From 641 px to 1099 px those sections collapse to an icon rail on the left,
with tooltips and no labels. The page row stays. At 640 px and below (the
same breakpoint as the phone layouts) the bottom tab bar and More are unchanged.

The page column is centred and stops at 1440 px. On a phone the page leaves
room under the last card so the round feedback button, which sits above the
tab bar, does not cover it. The edge Feedback tab and its element marking stay
on wider screens.

## Components

- **Card.** Use one surface per section, with a title, optional subtitle, and
  an optional action at the right. Keep records together on hairlines inside
  the section.
- **KpiCard and HeroCard.** Put the measured value below its label and show the
  comparison period in the delta. The net position hero uses a fixed ink
  background, a sparkline, and at most two actions.
- **StatusPill.** Label the state in words on a tinted surface. Paid and Posted
  use lime. Open uses ink. Draft and Overdue use orange. Void and Failed use red.
- **LineChart, Sparkline and SegmentBar.** Use lime, ink, orange and their tints.
  Previous-period lines use dashed ink. Give chart values on hover and keyboard
  focus. Aging legends name each bucket and show its share. Use solid strokes
  and fills. A faint fill under a line is optional.
- **AlertBanner.** Keep the message and one action together on the relevant
  status tint.
- **DataTable.** The card variant is the default. Use a tinted header row and
  hairlines between records. Wide screens use a table. Under 900 px the rows
  stack and remain tappable, grouped by party where appropriate. The name cell
  keeps the real link or button.
- **Stat, Ruled and RuledRow** remain available for existing pages and compact
  lists within a card.
- **Coach and Checklist.** Keep first-use tips quiet and dismissible. The home
  walkthrough disappears when the steps are done.
- **Kitchen components** (`components/kitchen/`, adapted from dqnamo's Kitchen,
  github.com/dqnamo/website, ISC). `TactileButton` gives dock controls travel.
  `HoldToConfirmButton` guards actions that move money and cannot be undone with
  a tap. The keyboard equivalent is holding Enter or Space. `ReceiptPrinter`
  prints the WH-IN receipt after delivery.

## Onboarding (`components/onboarding/`, `features/setup/`)

App Store style: one question per screen, a big title, the action at the
thumb. With sample data it's five screens (welcome, company, you, team, how to
start); starting empty adds warehouse, vendors, items and opening stock.
On a laptop the question sits beside an **ink stage** with a drafting grid,
showing a live picture of what's being built on receipt paper: the
letterhead as you type the company name, "Who's working?" on a phone as people
are added, an item's label as you type its SKU. The finish prints a setup
receipt (the flow's one authored moment). "Who's working?" is a centred grid
of avatar tiles. Choices and roles are real radios (`Choice`, `Chips`).

## Motion

150–250 ms state changes on an exponential ease-out. One authored moment per
flow: the receipt feeding out of the printer (dock), the lime rule drawing
under a settled figure (bill paid). Tabs fade in over 160 ms. Existing stat
figures count up once, and buttons dip on press. All of it is off under
`prefers-reduced-motion`.

## Process

Design passes follow [impeccable](https://github.com/pbakaus/impeccable)'s
Operate-mode guidance and craft floor: build fully, inspect once in a batch
(phone and desktop, light and dark — the e2e saves these screenshots to
`e2e/screenshots/`), fix everything in one go, confirm once, stop.

A review flags, in new or changed UI: a hand-rolled list, form field or button where
`DataTable`, `components/form.ts` or a Mantine control already exists; a hex colour,
radius or font size that is not a `theme.css` / `theme.ts` token. Multi-line text keeps a
line height of at least 1.3. `.claude/tools/ui-audit.py` reports the elements that push a
page wider than the screen and any tight multi-line text.

## Pilot screens

Admin Home reads top to bottom through net position, KPIs, money in vs out,
aging, bills due this week and work waiting. From 1100 px, Recent activity and
Books check sit in a right column. They follow Work waiting in the single-column
layout. On phones the KPI row swipes horizontally. Accounting Home leads with
payables and upcoming bills. Clerk Home puts four quick actions above expected
deliveries. Bills puts its summary and overdue notice above the tabbed list card.

Use 7d or 30d for rolling periods through today, and Month or Quarter for the
calendar period to date. Each period compares with the same elapsed days in the
prior period, capped at the previous calendar period's end. The KPIs reflect
period-end balances. Money in and out reflect recorded cash activity. Aging
charts show positive open balances by due date.

## Forms and accessibility

- **Forms** (`components/form.ts`, `useBlurErrors`): labels above inputs; a field is checked when it is left, never per
  keystroke, and all fields on submit, with focus moved to the first problem. Messages say what to do ("Choose the
  vendor this order goes to."). Submit is not disabled for an incomplete form; it shows `loading` while saving and an
  inline alert that says nothing was saved if the request fails. Number fields have no stepper buttons.
- Touch controls have at least 44 px of target area. Standalone mouse targets
  have at least 24 px. Keep horizontal scrolling within the component.
- Keep the skip link, named tabs and icon buttons, labelled landmarks, 2 px
  keyboard focus ring and reduced-motion support. Measure light and dark text
  against the WCAG 2.2 AA contrast threshold.
- A calendar day (due date, bill date) is stored as midnight UTC and shown as
  that day in every time zone.

## Change log

- 2026-11-29 card-based redesign. References in `docs/design/refs/`.
- 2026-11-29 desktop navigation moves to a top bar. The phone tab bar stays.
