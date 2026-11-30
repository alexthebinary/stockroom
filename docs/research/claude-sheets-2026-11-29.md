# Claude Sheets and Profit.Doctor

Acceptance: this file names each product people call “Claude Sheets,” says what it does and how data moves, ranks four integration options for Profit.Doctor against QuickBooks, Xero, inFlow, Cin7, and Katana, and ends with a five-line recommendation. Every factual claim has a URL and a date. Anything this pass did not confirm is marked unverified.

Research date: 2026-11-29. Profit.Doctor facts below are taken from the task brief (inventory and accounting web app: purchase orders, bills, vendor credits, barcode receiving, sales orders, invoices, returns, transfers, double-entry journal, weighted average cost, books check, CSV import/export, Fastify REST API, Postgres; users are an accountant, an owner, and a warehouse clerk). They are not independently verified against the codebase.

## 1. What “Claude Sheets” is in late 2026

The name covers one Anthropic product and several nearby Anthropic features, plus third-party spreadsheet tools that call Claude. They are not interchangeable. The one that matters for a product integration decision is **Claude Sheets**: a spreadsheet artifact inside Claude. It does not read live data from other apps.

### 1.1 Claude Sheets (Anthropic) — the product launched 10 November 2026

| | |
|---|---|
| Maker | Anthropic |
| What it is | A spreadsheet inside Claude. You, teammates, and Claude edit the same cells. |
| Status | Beta, rolling out from 10 November 2026 |
| Plans | Pro, Max, Ultra, Team, Enterprise. Not on Free. On by default for Team. Off by default for Enterprise until Organization settings > Artifacts. |
| Price | No separate fee. Usage counts against the plan. Pro is $17/month billed annually ($200 up front) or $20 month-to-month. Max is $100/month. Ultra is $200/month. Team standard seats are $25/member/month monthly or $20 billed annually; premium seats are $125 or $100. Minimum two Team members, maximum 150. Enterprise is $20/seat/month plus usage at API rates, billed annually. Prices exclude tax and can change. |
| In and out | Create from chat or the Artifacts “Sheets” tile. Import CSV, Excel, or Google Sheets, or paste. Export .xlsx or CSV. “Send to” continues the file in another tool. Announcement names Airtable, Asana, monday.com, and Smartsheet as places to keep working. |
| Platforms | Web, desktop, Claude for iOS, Claude for Android |

What it does, per Anthropic’s help article (updated the week of the 24 November 2026 crawl) and the 10 November 2026 announcement:

- Tabs, formulas across tabs, formatting, conditional formatting, dropdowns, checkboxes, charts, comments, cell history, sort (including custom multi-column sort), filter, find and replace.
- More than 250 functions. A sheet can hold more than 500,000 filled cells.
- Claude outlines each edit. Undo is available briefly; after that, version history restores an earlier copy and drops later edits.
- Sharing starts private. “Can edit” collaborators work in the same cells. “Anyone with the link” is view-only and only for people signed in to Claude. People outside the organization cannot comment.

Limits that decide the integration:

- **No live data.** “Sheets can’t pull live data from connected apps, and docs, decks, and dashboards can’t use a sheet as a data source.” A Profit.Doctor connector would not refresh a Claude Sheet.
- Not yet: multi-select dropdowns, PDF export. Not supported: macros, VBA, Power Query, DAX, print layout.
- Beta data controls: not available to organizations with HIPAA-ready configurations, or with zero data retention for Claude Code. **Sheets are not covered by zero data retention.**

Sources: [Introducing Claude Whiteboards, Claude Sheets, and Claude Data](https://claude.com/resources/articles/sheets-whiteboards-data), dated 10 November 2026. [Get started with Claude Sheets](https://support.claude.com/en/articles/18324300-get-started-with-claude-sheets), help page crawled 24 November 2026, “Updated this week” when opened 29 November 2026. [@claudeai](https://x.com/claudeai/status/2120206365759094857), 10 November 2026, 17:26 UTC: “Starting to roll out today: Claude Whiteboards, Claude Sheets and Claude Data… In beta on paid plans” is the follow-up in the same thread, [status/2120206368619831597](https://x.com/claudeai/status/2120206368619831597). [Plans & pricing](https://claude.com/pricing), opened 29 November 2026 (Pro/Max/Ultra prices, Sheets = No on Free and Yes on Pro/Max/Ultra, Enterprise FAQ). [What is the Team plan?](https://support.claude.com/en/articles/9266767-what-is-the-team-plan), help page dated 9 November 2026.

Secondary articles from 11 November 2026 that say 100,000 cells, 144 functions, and no find-and-replace or multi-column sort disagree with the later help article. This report uses the help article.

### 1.2 Claude for Excel (Anthropic) — Claude inside Excel, not Claude Sheets

Sidebar in an open workbook. It explains formulas with cell citations, changes assumptions while keeping formula links, debugs errors, builds or fills models, sorts, filters, edits pivot tables, applies conditional formatting, and adds data-validation dropdowns. It can pull context through connectors such as S&P Global, LSEG, and Daloopa, and it can use Skills. It shares one conversation with PowerPoint, Word, and Outlook.

- Generally available on 7 May 2026 for Pro, Max, Team, and Enterprise, as part of Claude for Microsoft 365. The current Excel doc (crawled 24 November 2026) still says generally available to those four plans. The pricing table also marks Claude for Microsoft 365 Yes on Ultra. Free is No.
- Install “Claude for Microsoft 365” from Microsoft AppSource. Excel on the web; Windows Microsoft 365 build 16.0.13127.20296 or later; Mac version 16.46 or later, build 21011600 or later. Not on Excel 2016/2019 perpetual, iPad, or Android.
- Same Claude account usage limits. No separate add-in fee found on the doc.
- Data: inputs and outputs deleted on the backend within 30 days, with exceptions in Anthropic’s retention article. Chat history is local IndexedDB, not synced across devices. The add-in does not inherit an organization’s custom data retention. Activity is not in Enterprise audit logs. If the Compliance API is on, Excel sessions are included. Anthropic says not to use it for final client deliverables or audit-critical calculations without a person checking, and warns that untrusted workbooks can contain prompt injections.
- Unsupported: Excel data tables, macros, VBA. A known Microsoft 365 issue after the September and October 2026 Windows updates dropped some users’ add-in chat history and uploaded skills.

Sources: [Use Claude for Excel](https://claude.com/docs/office-agents/excel), crawled 24 November 2026. [Collaborate with Claude across Excel, PowerPoint, Word and Outlook](https://claude.com/blog/collaborate-with-claude-across-excel-powerpoint-word-and-outlook), dated 7 May 2026. [Advancing Claude for Excel and PowerPoint](https://claude.com/resources/articles/claude-excel-powerpoint-updates), dated 11 March 2026 (then still described as beta for the cross-app update; Word beta noted 10 April 2026). Pricing table, [claude.com/pricing](https://claude.com/pricing), opened 29 November 2026.

Beta start date of 27 October 2025 and Pro expansion on 24 January 2026 come from a secondary article ([aiawareness.ai](https://www.aiawareness.ai/when-was-claude-for-excel-released-and-whats-next/), 2 August 2026) and are **unverified** against an Anthropic page in this pass. A stale help URL, [support.claude.com/en/articles/12650343-claude-for-excel](https://support.claude.com/en/articles/12650343-claude-for-excel), still said “beta” and “Max, Team, and Enterprise” when searched 29 November 2026. The 24 November 2026 product doc supersedes it.

### 1.3 Claude for Google Workspace, and the Google Sheets connector (Anthropic)

Public beta on 6 October 2026, on all paid Claude plans. One Google Workspace Marketplace install (Extensions > Claude > Open Claude) puts a sidebar in Docs, Sheets, and Slides. In Sheets, Claude writes formulas, builds pivot tables and native charts, adds tabs, and can pull a range into Python and write results back. Default mode is “Ask before edits”; “Accept all edits” applies changes without stopping. Admins can deploy it to a domain or groups.

Separate Docs, Sheets, and Slides connectors, also beta, let Claude create and edit Google files from a Claude chat, in a pane beside the conversation, scoped to the user’s Google sharing permissions. On Team and Enterprise an owner enables those connectors first. The Google Drive connector by itself is a different, older read path; this pass did not re-read its tool list.

This is what people mean by “Claude for Sheets” when they mean Anthropic’s current Google add-on. It is not the Claude Sheets artifact.

Sources: [Claude now works with Google Docs, Sheets, and Slides](https://claude.com/resources/articles/claude-now-works-in-google-docs-sheets-and-slides), dated 6 October 2026. Marketplace app id cited there: [workspace.google.com/marketplace/app/claude/12459801340](https://workspace.google.com/marketplace/app/claude/12459801340). [Use Google Workspace connectors](https://support.claude.com/en/articles/10166901-use-google-workspace-connectors), crawled 19 November 2026: Gmail, Calendar, and Drive connectors are on all Claude plans including the stated “all users” line; live edit of Docs, Sheets, and Slides is described in that same article. Help for Claude Sheets explicitly points Google-file users at Claude for Google Workspace ([Get started with Claude Sheets](https://support.claude.com/en/articles/18324300-get-started-with-claude-sheets)).

### 1.4 Older “create a spreadsheet file” in Claude

The pricing table lists “Create and edit files with code execution” as Yes on Free, Pro, Max, and Ultra, separate from “Claude Sheets (beta),” which is No on Free. So Claude could already produce spreadsheet files before Claude Sheets. That path is file generation, not a shared editable sheet, and it does not change the integration conclusion. Source: [claude.com/pricing](https://claude.com/pricing), opened 29 November 2026. The exact file types on the Free code-execution path were **not** re-checked in this pass.

### 1.5 Claude Data (formerly Dashboards)

Generally available on 10 November 2026 on paid plans. It asks questions of warehouses and CRMs (announcement names Amazon Redshift, BigQuery, and ClickHouse), with certified queries and live sharing still in beta. It needs a data connector. It is not a spreadsheet, and a Claude Sheet cannot feed it. Relevant only because a future “ask the books” feature would look like a connector into Claude chat or Claude Data, not into Claude Sheets. Source: same 10 November 2026 announcement. Whether Postgres is a supported Claude Data source was **not** checked.

### 1.6 Custom connectors (how a Profit.Doctor MCP would actually attach)

Claude connects to a remote MCP server by URL: Customize > Connectors > Add custom connector, or an owner adds it for Team/Enterprise and each member signs in. Custom connectors exist on Free, Pro, Max, Ultra, Team, and Enterprise; Free is limited to one. Anthropic does not verify custom connectors. Claude calls the server from Anthropic’s cloud, so the URL must be reachable from the internet. OAuth client id/secret are optional advanced settings. As of 24 November 2026, MCP servers can also ship skills (public beta) and use Tasks and elicitation (generally available).

Sources: [Get started with custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), crawled 24 November 2026. [Use connectors to extend Claude’s capabilities](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities), crawled 24 November 2026. [MCP servers can now ship skills, run tasks, and more](https://claude.com/resources/articles/skills-over-mcp-tasks-and-more), dated 24 November 2026.

The pricing security table marks “Admin controls for remote and local connectors” as No on Free, Pro, Max, and Ultra. Source: [claude.com/pricing](https://claude.com/pricing), opened 29 November 2026. A books connector on a personal Pro login therefore has no org-level connector admin.

### 1.7 Third parties with similar names

These are not Claude Sheets.

- **Legacy “Claude for Sheets” Workspace add-on (`=CLAUDE()` on an Anthropic API key).** A search index still described [workspace.google.com/marketplace/app/claude_for_sheets/909417792257](https://workspace.google.com/marketplace/app/claude_for_sheets/909417792257) as “Claude for Sheets™,” listing updated 3 April 2025, with `=CLAUDE()` calling the Messages API. A direct fetch of that URL on 29 November 2026 returned HTTP 400, so whether the listing is still installed anywhere is **unverified**. A third-party guide updated 29 October 2026 says that listing and Anthropic’s old docs for it were gone, and that Anthropic’s current Google product is the sidebar above ([docgpt.ai](https://docgpt.ai/claude-for-google-sheets-how-to-guide/), updated 29 October 2026; the author sells a competing add-on).
- **GPT for Sheets / Autosheet (Talarian).** Third-party Google Sheets add-on. Marketplace listing updated 27 November 2026. Runs Claude and other models, including row-by-row formulas, and lists an Autosheet MCP “added August 2026” in Claude’s directory. Not affiliated with Anthropic. Sources: [Workspace listing](https://workspace.google.com/marketplace/app/gpt_for_sheets_%E2%80%93_autosheet/677318054654); [Autosheet connector](https://claude.com/marketplace/connectors/autosheet).
- **SheetGPT.** Third-party `=GPT` formulas that can call Claude. Listing updated 22 November 2026. [Workspace listing](https://workspace.google.com/marketplace/app/sheetgpt_ai_for_sheets_chatgptclaudegemi/1071108744264).
- **Google’s Sheets MCP** and many community Sheets servers. Developer endpoints, not a product named Claude Sheets. A secondary guide dated 26 November 2026 describes Google-hosted Workspace MCP servers as generally available since 24 November 2026, with a Sheets server of six tools ([drydock.si](https://drydock.si/guides/google-workspace-mcp-server)). That GA date was **not** confirmed on a Google page in this pass.
- **Name collisions that are not inventory software.** InFlow Pay’s MCP (`https://app.inflowpay.ai/mcp`) is a payments wallet, article dated 8 April 2026 on the page even though the search index said 3 November 2026 ([inflowpay.ai](https://www.inflowpay.ai/news/inflow-mcp-server-is-live-business-to-ai-b2ai-commerce-starts-now)). `grinich/inflow` is a LinkedIn inbox agent. Neither is inFlow Inventory.

## 2. What this means for Profit.Doctor

Claude Sheets is a place to build and share a model. It is not a live reporting surface and it has no third-party “push my ledger in” API. The paths that exist today are file in/out, Claude sitting on an Excel or Google file the user already has, or a custom MCP that Claude chat can call. The warehouse clerk’s barcode receiving stays in the app. The accountant and the owner are the people who already leave for a spreadsheet.

Training and retention, because the books would leave the database:

- Free, Pro, Max, and Ultra: model training is **Opt-out**, not off. Source: pricing table, opened 29 November 2026.
- Team: “we don’t train Claude on your content by default.” Source: [Updates to Claude Team](https://claude.com/resources/articles/claude-team-updates), 28 January 2026.
- Claude Sheets are excluded from zero data retention (help article above).
- Xero’s own Claude page says Xero data is not used to train Claude. That is Xero’s statement about the Xero connector, not a promise that covers a CSV the user uploads. Source: [xero.com/ai-in-accounting/claude](https://www.xero.com/ai-in-accounting/claude/), page dated 29 November 2026 in the search index and opened the same day.

## 3. Options, ranked

### 1. Export a report pack and open it where Claude already lives (do this)

**User gets:** The accountant or owner exports the reports they already trust (trial balance, books-check exceptions, inventory valuation at weighted average cost, open purchase orders, open invoices, aged vendor credits) and asks Claude about that snapshot in Claude for Excel, in Google Sheets with the Workspace add-on, or by importing the file into Claude Sheets. Formulas stay visible. Nothing writes back.

**Effort:** No new product surface if CSV export already exists. A single “accountant pack” download (several CSVs or one workbook) is a small Fastify route in front of queries the app already runs. Document the three open paths in one help paragraph.

**Risks:** The sheet is stale the moment it is exported; say the timestamp in the file. Customer, vendor, and cost data are copied into Anthropic (and into Google or Microsoft if those files are used). On a personal Pro plan, training is opt-out only, and there is no admin control of connectors. Claude for Excel is explicitly unfit for audit-critical numbers without a human check, and a vendor spreadsheet can carry prompt injection. Do not export wage or other data you would not email.

**Why first:** It uses the spreadsheet habit the brief already states, it matches Xero’s “read, then act in the system of record” stance, and Claude Sheets’ own limit (“can’t pull live data”) makes a deeper Sheets integration a dead end.

### 2. Keep sheet-shaped catalog and price-list import as a reviewed file, not a Claude write (do this only as an import you already own)

**User gets:** A vendor price list or item catalog arrives as CSV or xlsx. Someone, optionally with Claude in the sheet, cleans columns. Profit.Doctor imports into a staging review. A person confirms before costs or sell prices change. Weighted average cost and vendor credits stay computed by the app.

**Effort:** Low if CSV import of items already exists. Medium if the missing piece is a diff screen (old cost, new cost, margin, unmatched SKUs). Do not spend that effort on a Claude-specific format.

**Risks:** A live sync that lets a model write item cost, a bill, or a journal line can move weighted average cost and the books with no receipt. Claude for Excel warns that external files can instruct the model to change data. Treat the sheet as untrusted input. No write from Claude into Postgres.

### 3. A read-only remote MCP of a few reports (later, and only if the exports are not enough)

**User gets:** In Claude chat, not inside a Claude Sheet: “what is short against open orders,” “which bills would fail books check,” “valuation by location.” Each answer is a tool call against current Postgres, with a link or id back to the screen in Profit.Doctor. Same shape as Xero’s directory connector, narrower than Katana’s.

**Effort:** High relative to the team. A public HTTPS MCP server, per-user OAuth into the existing Fastify auth, a handful of read tools, rate limits, and an audit log of who asked what. Team plan so an owner can add and remove the connector. Weeks, not a patch, if auth and tenancy are done properly. Skills-over-MCP (beta, 24 November 2026) could ship a “month-end questions” skill later; it is not required to start.

**Risks:** The tool output is still sent to Anthropic for the reply. A sloppy tool that accepts arbitrary SQL, or that returns every customer, is a data leak with a natural-language front door. Stale data is less of a problem than with exports, until someone caches tool results. Write tools are the failure mode: Katana and inFlow allow creates and updates from chat; a three-person ledger should not. Prompt injection in a vendor name or a bill memo can try to steer a later tool call, which is why the tool list should be read-only and boring.

**Not Claude Sheets.** The help article says sheets cannot pull live connected data. An MCP answers in chat. Users who want a grid export the answer or keep using option 1.

### 4. A native Claude Sheets integration, or any write connector (do not build)

**User gets nothing stable.** There is no documented API for an outside app to create or update a Claude Sheet. Export and import of xlsx/CSV is the whole contract. A write connector (post a bill, receive stock, post a journal, change a cost) copies the riskiest part of QuickBooks, Katana, and inFlow and skips the controls those products are still warning users to apply (“check the invoice in QuickBooks,” “confirm before it acts,” “deleting stays in the product”).

**Effort:** Large, and it would sit on a beta surface that Anthropic says is still “simple spreadsheet functionality.”

**Risks:** Silent ledger writes, weighted-average-cost corruption, no zero-data-retention coverage, and a warehouse flow that does not belong in a chat.

## 4. What the neighboring products do

| Product | Claude / sheet relationship found | Reads | Writes from the AI | Source |
|---|---|---|---|---|
| QuickBooks Online | First-party connector in Claude. US customers only. Announced inside Claude 23 April 2026 as analysis of profit, cash flow, and benchmarks. 28 July 2026 expansion adds sales invoicing, payroll lookup, and lending benchmarks. Help article updated 28 October 2026: reports, industry benchmarks, transaction import, invoices and estimates, payment links. Invoices Claude creates land in QuickBooks immediately; Intuit says to check them before sending. | Yes | Yes, on the sales and catalog surface Intuit lists. Journal entries and inventory receiving were **not** in those Intuit pages. | [Intuit, 23 April 2026](https://www.intuit.com/blog/news-social/intuit-apps-now-available-in-claude/); [Intuit, 28 July 2026](https://www.intuit.com/blog/news-social/quickbooks-expands-into-claude-and-chatgpt-with-new-sales-invoicing-payroll-and-lending-features/); [QuickBooks help, updated 28 October 2026](https://quickbooks.intuit.com/learn-support/en-us/help-article/accounting-bookkeeping/use-quickbooks-connector-claude/L3YBlo6Ht_US_en_US) |
| Xero | First-party Claude connector on any Xero business plan, any Claude plan including Free. Read-only on purpose. Separate developer MCP for custom workflows. | Yes: reports, invoices, bills, contacts, cash | Connector: no create, edit, approve, reconcile, or pay. Developer MCP: Xero calls it a developer tool; this pass did **not** open the developer tool list. | [Xero Central](https://central.xero.com/s/article/Connect-Xero-using-the-Xero-connector-in-Claude) (article timestamp in the fetch says 11 July 2025; the body describes the current connector); [Xero Claude page](https://www.xero.com/ai-in-accounting/claude/), opened 29 November 2026 |
| Katana | First-party remote MCP, `https://mcp.katanamrp.com`, added in Claude as a custom connector. Claude’s free plan is enough, per Katana. Owner has “Access to MCP” by default; others need an owner to turn it on. | Live stock, orders, production, suppliers | Create and update, including sales orders, purchase orders, manufacturing orders, stock transfers, adjustments, and BOMs. Delete is off. Katana tells users to confirm before the write. One example prompt drops open sales orders into Google Sheets, which is Katana’s MCP plus a Sheets connector, not Claude Sheets. | [katanamrp.com/mcp](https://katanamrp.com/mcp/), opened 29 November 2026. The page body has no launch date. A search index date of 16 June 2026 is **unverified** as the ship date. |
| inFlow Inventory | A connector in Claude’s directory titled inFlow Inventory. Anthropic labels it a **community** connector and says Anthropic does not verify it. The listing says it is inFlow’s MCP, needs a plan with API access, and the user needs MCP Access, all locations, and no sales-rep restriction. inFlow’s own 13 November 2026 release notes say the AI Report Assistant left beta, and that an MCP save error on customers and sales orders was fixed. | Yes, products, stock, and “most other record types” | Yes. “Changes are saved in your account right away.” The listing says to review the plan before approving. Webhooks and file attachments are excluded. | [Claude directory listing](https://claude.ai/directory/807c90e7-6153-437b-a7d3-59a021a1dda1), opened via search 29 November 2026; [inFlow release notes](https://www.inflowinventory.com/cloud-updates), 13 November 2026 section |
| Cin7 | No first-party Cin7 Claude connector showed up on cin7.com in this search. Third parties offer one: Zapier’s Cin7 Core triggers/actions exposed through Zapier MCP, Truto’s generated MCP (read and write described, 19 October 2026), Vinkius’s Cin7 Omni connector (list-style tools, page dated 16 October 2026), and a community Cin7 Core MCP described as read-only GETs (Glama, 27 November 2026). | Depends on the third party | Depends on the third party. Not a Cin7-supported books integration unless Cin7 documents it. | [Zapier](https://zapier.com/apps/cin7-core/integrations/anthropic-claude), no date on the fetch; [Truto, 19 October 2026](https://truto.one/blog/connect-cin7-core-to-claude-sync-inventory-purchases-and-logistics/); [Vinkius](https://vinkius.com/en/ai-agent-connect/cin7-omni), search date 16 October 2026; [Glama](https://glama.ai/mcp/connectors/io.usefulapi/cin7-core), 27 November 2026 |

Pattern: accounting systems that take the ledger seriously (Xero’s shipped connector) stay read-only. Inventory systems that want “run the warehouse from chat” (Katana, the inFlow directory server) allow creates and updates and tell the user to confirm. QuickBooks is in between: read plus a sales-document write, US only, and Intuit still says to open QuickBooks and check the invoice. None of them integrate with Claude Sheets as a live grid. They integrate with Claude chat, and they still use ordinary spreadsheets when a person wants a grid.

## 5. Recommendation

1. Do not build a Claude Sheets integration. The product is a beta artifact that imports and exports files and cannot read live apps, so the useful move is the CSV and xlsx export Profit.Doctor already has.
2. Add one dated accountant pack (valuation, open orders, open bills, books-check exceptions) and a short note: open it in Excel with Claude for Excel, or in Google Sheets with Claude’s add-on, and type nothing back into the ledger that a person has not checked.
3. Keep catalog and price-list import as a staged file with a human confirm. Claude may clean the sheet. It does not write weighted average cost.
4. Consider a read-only MCP only after those exports are in weekly use, on a Team plan, with a few named reports and no post, receive, or cost tools.
5. Leave barcode receiving, journals, and vendor credits inside Profit.Doctor. Copy Xero’s connector, not Katana’s write tools.

## Unverified or conflicting

- Direct fetch of the old “Claude for Sheets” Marketplace URL returned HTTP 400 on 29 November 2026. Listing text in a search index (updated 3 April 2025) and a competitor’s 29 October 2026 claim that it was removed disagree. Live status unknown.
- Claude for Excel beta start (27 October 2025) and the Pro expansion date (24 January 2026) are from a secondary article only. GA on 7 May 2026 is from Anthropic.
- A stale Claude help article still described Claude for Excel as beta for Max, Team, and Enterprise. The 24 November 2026 product doc says generally available.
- Katana MCP ship date is not on the page.
- Xero developer MCP write-tool list was not opened. Secondary writeups claim invoices, payments, and journals.
- QuickBooks journal entries, bills, and inventory adjustments via the official connector were not in the Intuit pages read here. A secondary close-up dated 15 October 2026 says the connector does not post journals or bills ([islandwaters.ai](https://islandwaters.ai/insights/ai-month-end-close/)).
- Cin7 has no first-party statement found. Absence of a search hit is not proof Cin7 will never ship one.
- Google-hosted Sheets MCP “generally available 24 November 2026” is from a secondary guide.
- An older localized Team billing help page still shows $30 and $150 seats. The English help page dated 9 November 2026 ($25 / $20 and $125 / $100) is the one used here.
- Profit.Doctor’s actual export routes, auth model, and whether CSV import of price lists already exists were not read in the repo.
