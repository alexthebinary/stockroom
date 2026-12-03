# Profit.Doctor v2 — design

**Mode: Operate.** People are in a task: a clerk at the dock with a phone and
gloves, an accountant at a desk. The tool should disappear into the task; the
brand lives in precise details. The visual world is carried over from v1
(`../DESIGN.md`, "machine-shop precision"): every number a measured figure,
every record a datasheet.

## Tokens

The page behind the work is the sunken `--canvas`. One page sheet (`--surface`,
one border) holds the screen. The top bar is canvas too, and picks up a hairline
after the page scrolls. The phone keeps its bottom tabs.

| Role | Light | Dark |
|---|---|---|
| `--canvas` / `--surface-sunken` | #f0f1ec | #0a0b09 |
| `--surface` | #fafaf7 | #161714 |
| `--surface-raised` | #ffffff | #1d1f1a |
| `--ink` | #111210 | #eeefe9 |
| `--hero-ink` | #111210 | #1f2219 |
| `--signal` | #c6d55a | #c6d55a |

`theme.css` owns the spacing scale (4 / 8 / 12 / 16 / 24 / 32 / 48) and the
aliases `--page-x`, `--page-top`, `--title-gap`, `--title-to-folder`,
`--sheet-pad`, `--group-gap`, `--grid-gap`, `--card-head`, `--toolbar-gap` and
`--section-gap`. Type scale is 12 / 14 / 16 / 20 / 25 / 31 and 44 for the hero.
Nothing on a screen is smaller than 12. Card titles are 16 / 1.4 / 600 beside a
32 px icon circle. Table text is 14. Labels are sentence case. The hero tracks
at −0.03em. Use Funnel Sans Variable and tabular numerals. The sheet uses the
14 px `--radius-card`. Chips and inputs use the 8 px `--radius-control`.

Lime is go, done, money in, and the 2 px top edge of the active folder tab.
It does not mark "you are here". Section pills, the rail, folder tabs and the
phone tab bar use ink for the current place. Warning orange is for overdue
balances and other items that need attention. Reserve red for failed, void and
error states. Mantine palettes run light to dark. Use `lime.4` when a control
needs the signal as its fill.

Buttons are 32, 40 and 48 px. The default is 40. The clerk's dock controls
(56 and 72) and hold-to-confirm stay as they are.

Motion tokens are `--dur-instant` 100 ms, `--dur-quick` 160, `--dur-base` 240,
`--dur-slow` 320 and `--dur-tween` 400, with `--ease-out`, `--ease-in-out` and
`--ease-in`. `prefers-reduced-motion` drops travel, scale and number tweens and
keeps colour, border and opacity.

## Navigation

Three tiers. A section is the top-nav pill group (ink fill, a sliding
indicator). A page is a folder tab joined to the one page sheet: the active tab
is the sheet surface, with concave corners, a 2 px lime top edge, 44 px height
and a 12 px radius. An in-page view (To review / Unpaid / All) is a segmented
switch in the sheet toolbar. On a phone that switch is a 48 px track, or a
select when there are more than three views, and it keeps tab, tablist and
tabpanel roles. Phone route pages do not use the folder shape. The phone tab
bar shortens "Purchase orders" to "Orders" and keeps the full name everywhere
else.

From 1100 px the job's sections sit in one 64 px bar: the Profit.Doctor mark, the
section pills, a search field (icon until 1280 px, then a 240 px field; also
opened with ⌘K or Ctrl+K), and the avatar menu. The mark, the pills and the
page column share one 1440 px measure, including the feedback gutter. Admin and
accounting see Home, Sales, Purchases, Warehouse and Reports. A clerk keeps a
flat menu: Home, Receive, Stock count, Stock, Sales orders and Purchase orders.

Folder tabs for the current section sit under the page title, inside the
content column. Bills shows how many drafts are waiting, from the same bills
query the desk already loads. Home and Reports have no folder tabs. Reports
keeps its category switch inside its card. Settings, About and Feedback live in
the avatar menu; that menu's current page is an ink ring on the avatar.

From 641 px to 1099 px the sections collapse to an icon rail. The active rail
item is an ink tile. Folder tabs stay. At 640 px and below, the bottom tab bar
and More replace both. The page column leaves room at the right and under the
last row so the round feedback button does not cover a row action.

## Components

- **Card.** Inside the page sheet a card is a sunken tile: canvas fill, no
  second border. It takes a title, an optional subtitle, an optional 32 px icon
  circle (`ok`, `warn`, or `go`) and an optional action at the right. The hero
  stays an ink slab with its own dark raised colour and border. Home uses the
  icon on net position, money in vs out, aging, due this week, work waiting,
  recent activity and the books check.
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

Durations are the tokens above, on `--ease-out` unless a slide wants
`--ease-in-out`. Route changes use the View Transitions API (a 160 ms fade and
a 4 px rise) and fall back to the same fade where the API is missing. The
section indicator slides. A KPI amount eases over 400 ms when its cents change.
One authored moment per flow stays: the receipt feeding out of the printer
(dock), the lime rule drawing under a settled figure (bill paid). Buttons dip
on press. Reduced motion drops the travel and the tween and keeps the colour
and opacity changes.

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
- 2026-11-29 polish: one sheet, folder tabs, ink for "you are here", motion tokens.
- 2026-12-03 adds `--shadow-emboss`, `--shadow-inset` and `--shadow-focus-signal`, a focused Reorder exception, inset period switches, a short Home and Margin summary, and a static Today chart marker.
- 2026-12-03 Home money in vs out adds an opt-in 3D bar view with an inset switch and net bars in narrow buckets.
