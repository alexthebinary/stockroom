# Ledger invariants, 2026-11-29

Acceptance: every `git log -i --grep='^fix'` commit that touches `v2/packages/domain` or `v2/apps/api/src` has a regression on HEAD, or a one-line reason; each named ledger invariant is property-tested and either holds or is a shrunk counterexample in a `.fails` test. No production code was changed. Parents were not checked out, so none of these rows claim the new test fails on the parent.

`fast-check` is a direct devDependency of `@pi/domain` and `@pi/api` (`^4.11.0`). Property tests live in `v2/packages/domain/src/*.property.test.ts` and `v2/apps/api/test/properties/*.test.ts`. New regressions live in `v2/apps/api/test/regressions/*.test.ts`.

## Invariants

Run counts are the defaults `sh .claude/verify.sh` executed on 2026-11-29. `PI_PROPERTY_RUNS` overrides the API posting, books, and adjustment loops. Mixed document sequences stay at 30: that property took 21.5s (about 0.72s per seed), so 1,000 sequences would be about 12 minutes. Posted entries and the domain fast-check properties do run 1,000 times. The new property and regression files are about 51s of the 213s API run. Adding 12 minutes of document sequences would push verify past twice the rest of the suite.

| Invariant | Test | Runs | Measured | Result |
| --- | --- | --- | --- | --- |
| `planEntry` returns only balanced lines, and required dimensions are present | `v2/packages/domain/src/posting.property.test.ts` | 1,000 random line sets; 1,000 constructed posting events; 1,000 negative `BILL_PAYMENT` sign flips | file 132ms | holds |
| Every `postEntry` journal entry has debits equal to credits; `WAREHOUSE_RECEIPT` is refused as non-posting and writes nothing | `v2/apps/api/test/properties/posting-balance.test.ts` | 1,000 balanced posting events | 12.1s | holds |
| After any mix of adjustment, bill, receipt, bill void, invoice, invoice void, sales return, return void, receive-now transfer, and vendor credit: books problems empty, every inventory account `glCents == stockCents`, every journal entry balanced, on-hand/held/reserved never negative. Checked after every step, including refused writes | `v2/apps/api/test/properties/books.test.ts` | 30 seeds, 6–12 operations each | 21.5s | holds |
| Stock on-hand, held, reserved, and cost-pool qty/value never go negative. An oversized loss is refused (400) and nets stay put | `v2/apps/api/test/properties/stock-void.test.ts` | 25 gain/loss cycles | 3.7s inside a 9.2s file | holds |
| `void` of an unpaid bill-and-hold invoice restores the pre-invoice GL, stock, custody, and pool nets | same file | 8 random qty/cost/price cycles on one company | 3.0s | holds |
| `void` of a posted sales return restores the pre-post nets. Drafting the return changes nothing | same file | 1 sequence, qty 3 | 693ms | holds |
| `void` of an inventory bill with no receipt restores the pre-post nets | same file | 1 sequence, qty 2 | 592ms | holds |
| Receive-now transfer keeps the cost pool and does not make on-hand negative. Transfers have no void | same file | 1 transfer of 1 unit | 454ms | holds |
| `void(bill)` after receipt restores the exact pre-bill stock nets | `v2/apps/api/test/properties/stock-void.fails.test.ts` | 1 sequence: PO qty 1 at 100 cents, post, receive 1, void | 1.1s, vitest expected failure | counterexample |
| Serial units move only on `MACHINES.serialUnit`, including `IN_TRANSIT` (`IN_STOCK` to `IN_TRANSIT` to `IN_STOCK`). Other machines' declared edges match `assertTransition`, and a name that is not an edge throws 409 | `v2/packages/domain/src/status.property.test.ts` | 1,000 from/to pairs; 1,000 walks of 20 steps; explicit transit pairs; 200 sweeps of every machine | walk 1046ms; file 1.16s | holds |
| A non-null `TransactionMapLine.accountId` wins over the `PostingRule`. `accountId: null` posts to the rule. Checked for bill-payment bank and inventory-adjustment gain | `v2/apps/api/test/properties/map-override.test.ts` | 300 payment amounts, then one override adjustment and one cleared adjustment | 5.6s | holds |

### Counterexample: void of a received bill

`void(x)` restores exact pre-x balances for an unpaid invoice, a posted sales return, and a bill that was never received. It does not for a bill that was received.

Shrunk sequence in `stock-void.fails.test.ts`: order 1 widget at 100 cents, post the bill, receive 1, void the bill. The `it.fails` asserts stock, pool, system-stock, and GL nets equal the pre-bill snapshot. That assertion fails, which is why the test is `it.fails` (the suite stays green; this is not `test.skip`).

The measured shape is pinned by a passing test in `stock-void.test.ts` (the case "records held units left by voiding an inventory bill after receipt"): after the void, on-hand is 0, held is 1, reserved is 0, the cost pool is empty, vendor-held is empty, and GL nets match the pre-bill snapshot. Books stay sound on that path (`checkBooks` problems empty). The same shape is already expected by `v2/apps/api/test/purchasing.test.ts:169` (`onHand: 0`, `held: 1`, `poolValue: 0`) after voiding a received bill, and that test also expects the books to be sound.

This is coded behavior (void unlands the receipt back to held). It was not "fixed" in this branch. The accountant should confirm that returning received units to held, with a zero cost pool, is the intended void.

Not separately property-tested: a freight-in void is not an exact reversal once units have sold (commented in the void source). Adjustments have no void. A raw `postEntry` of payments is not passed to `checkBooks` in the posting-balance property, because those lines have no matching payable subledger; the map test reverses those entries before it checks the books.

## Fix commits

`git log -i --grep='^fix'` on this branch: 109 commits. Of those, 39 touch `v2/packages/domain` or `v2/apps/api/src`. This worktree adds three regression files for that set: `search-path.test.ts` (`bb24bf0`), `receiving-expected.test.ts` (`95bcf6f`), and `barcode-mismatch.test.ts` (`12ad52c`, which already had `purchasing.test.ts:208`). 35 are UI or web copy only. 15 are deploy, image, or autoapply tooling. 20 do not touch v2 domain or API source. The grep also matches a few `feat` subjects whose bodies contain a line starting with "fix" (`91e449c`, and older feat subjects filed as ui-only).

Citations are tests present on HEAD. "In the fix commit" means that file already covers the fix. "New" means this worktree added it. No parent was re-run.

| Commit | Subject | Class | Regression or reason |
| --- | --- | --- | --- |
| `389fb28` | fix: preserve the Bundles report column heading | ui-only | UI or web copy only; no domain or API behavior |
| `ed4b524` | fix: put revealed phone actions next in keyboard order | ui-only | UI or web copy only; no domain or API behavior |
| `23c1a1c` | fix: fill each phone segment with its touch target | ui-only | UI or web copy only; no domain or API behavior |
| `57409ae` | fix: finish label wording and preserve the invoice return view | ui-only | UI or web copy only; no domain or API behavior |
| `b550616` | fix: keep phone feedback above navigation and reveal the sheet handle | ui-only | UI or web copy only; no domain or API behavior |
| `52f698e` | fix: preserve addressable form routes and group stock by vendor | ui-only | UI or web copy only; no domain or API behavior |
| `32905ab` | fix: give the feedback trigger room beside content | ui-only | UI or web copy only; no domain or API behavior |
| `4a64e26` | fix: simplify dashboard subtitles and use sentence case | ui-only | UI or web copy only; no domain or API behavior |
| `48f815c` | fix(help): point payment and aging guidance to unpaid tabs | api-domain | v2/apps/api/test/help-jev.test.ts:18 (it.each; regression in the fix commit; parent not re-run) |
| `339dd20` | fix(ui): resolve feedback and document review findings | ui-only | UI or web copy only; no domain or API behavior |
| `312199d` | fix(inventory): preserve owned costs before sales invoicing (feedback #62) | api-domain | v2/apps/api/test/sales-ledger.test.ts:76 (regression added in the fix commit; parent not re-run) |
| `f011a1d` | fix(shell): scroll the left navigation rail when it is taller than the window | ui-only | UI or web copy only; no domain or API behavior |
| `24e008b` | fix(questions): list questions oldest first | api-domain | v2/apps/api/test/questions.test.ts:27 (regression added in the fix commit; parent not re-run) |
| `5e889c2` | fix(verify): check Postgres with node, not pg_isready | other | does not touch v2 domain or API source (.claude) |
| `708139f` | fix(gates): run throwaway Postgres on tmpfs and remove its volume | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `fb4f41c` | fix(web): name invoice amount steppers and stop wide bill tables clipping | ui-only | UI or web copy only; no domain or API behavior |
| `b43083a` | fix(bills): waiting units follow the lines on that bill (#8) | api-domain | v2/apps/api/test/payables.test.ts:416 (regression added in the fix commit; parent not re-run) |
| `436ade0` | fix(bills): store new bill and due dates at UTC midnight (#7) | api-domain | v2/apps/api/test/payables.test.ts:407 (regression added in the fix commit; parent not re-run) |
| `bb2f88f` | fix(payments): default the payment date to the local calendar day (#6) | api-domain | v2/apps/api/test/payables.test.ts:390 (regression added in the fix commit; parent not re-run) |
| `95749c3` | fix(orders): cash past the net owed is a refund due (#5) | api-domain | v2/packages/domain/test/status.test.ts:37 and v2/apps/api/test/payables.test.ts:380 (in the fix commits' tests; parent not re-run) |
| `7d7a02c` | fix(home): net credit balances into what we owe (#4) | api-domain | v2/apps/api/test/payables.test.ts:365 (regression added in the fix commit; parent not re-run) |
| `fe642aa` | fix(bills): one posted vendor invoice number (#3) | api-domain | v2/apps/api/test/purchasing-locking.test.ts:227 (regression added in the fix commit; parent not re-run) |
| `c745c02` | fix(freight): lock target PO lines before splitting freight-in (#2) | api-domain | v2/apps/api/test/purchasing-locking.test.ts:202 (regression added in the fix commit; parent not re-run) |
| `df8cdd7` | fix(receive): count a case barcode in units while offline (#1) | api-domain | v2/apps/api/test/scan-pay-idempotency.test.ts:98 (regression added in the fix commit; parent not re-run) |
| `10c106a` | Phone/dark layout pass: muted text token, plate-colour cards, table scroll cue, 44px touch targets; count-up stats, press feedback | ui-only | UI or web copy only; no domain or API behavior |
| `aa22470` | fix: keep bundles off purchase orders and receiving | api-domain | v2/apps/api/test/bundles.test.ts:78 (regression added in the fix commit; parent not re-run) |
| `5f4ad4e` | fix: pick serial-tracked items by hand on Receive (feedback #27) | ui-only | UI or web copy only; no domain or API behavior |
| `2c9746a` | fix: preserve bill-line stock ownership (review #4, #9, #10, #11, #12, #17) | api-domain | v2/apps/api/test/lineage.test.ts:36 (regression added in the fix commit; parent not re-run) |
| `45fce8c` | fix: enable production error logging by default (review #25) | api-domain | v2/apps/api/test/ops-review.test.ts:196 (regression added in the fix commit; parent not re-run) |
| `15097c4` | fix: serialize receipts and bills in PO line order (review #8) | api-domain | v2/apps/api/test/purchasing-locking.test.ts:138 (regression added in the fix commit; parent not re-run) |
| `f85bf06` | fix: limit reader calls by client and concurrency (review #24) | api-domain | v2/apps/api/test/ops-review.test.ts:153 (regression added in the fix commit; parent not re-run) |
| `fab2394` | fix: recover deleted companies before setup loads (review #22) | ui-only | UI or web copy only; no domain or API behavior |
| `55c1cb6` | fix: isolate queued scans and receive pointers by company (review #2) | ui-only | UI or web copy only; no domain or API behavior |
| `0932be0` | fix: bind each browser tab to its loaded company (review #1) | ui-only | UI or web copy only; no domain or API behavior |
| `7b3d71a` | fix: reconstruct AP aging from dated journal activity (review #20) | api-domain | v2/apps/api/test/ops-review.test.ts:121 (regression added in the fix commit; parent not re-run) |
| `3144ca6` | fix: serialize vendor credits with bill voids (review #7) | api-domain | v2/apps/api/test/purchasing-locking.test.ts:109 (regression added in the fix commit; parent not re-run) |
| `5d9d4b0` | fix: reconcile books and valuation in read-only snapshots (review #19) | api-domain | v2/apps/api/test/ops-review.test.ts:98 (regression added in the fix commit; parent not re-run) |
| `8c9380c` | fix: serialize bill quantity checks on PO lines (review #6) | api-domain | v2/apps/api/test/purchasing-locking.test.ts:95 (regression added in the fix commit; parent not re-run) |
| `1cd5556` | fix: lock bill edits against posting (review #3) | api-domain | v2/apps/api/test/purchasing-locking.test.ts:80 (regression added in the fix commit; parent not re-run) |
| `f9ae38e` | fix: reconcile payable role across account assignments (review #18) | api-domain | v2/apps/api/test/ops-review.test.ts:42 (regression added in the fix commit; parent not re-run) |
| `2a2bcf7` | fix: reserve and reconcile inventory accounts (review #5) | api-domain | v2/apps/api/test/ops-review.test.ts:10 (regression added in the fix commit; parent not re-run) |
| `12ad52c` | fix: barcode/item mismatch no longer jams the offline outbox; retry test expects saved result | api-domain | v2/apps/api/test/regressions/barcode-mismatch.test.ts:8 (new; parent not re-run). Also v2/apps/api/test/purchasing.test.ts:208 (in the fix commit; parent not re-run) |
| `c900ebf` | fix: deduplicate payment actions and guard pending submits (review #15) | api-domain | v2/apps/api/test/scan-pay-idempotency.test.ts:154 (regression added in the fix commit; parent not re-run) |
| `2017c43` | fix: serialize scans and recover submitted deliveries (review #13, #14, #16, #21) | api-domain | v2/apps/api/test/scan-pay-idempotency.test.ts:43 (regression added in the fix commit; parent not re-run) |
| `bb24bf0` | fix: test companies wrote stock, cost pools and numbers to the main company | api-domain | v2/apps/api/test/regressions/search-path.test.ts:16 (new; parent not re-run) |
| `0708afc` | fix: clean tool-call text from the clarify Worker's replies too, share the cleanup with the local model | api-domain | v2/apps/api/test/clarifier.test.ts:37 (regression added in the fix commit; parent not re-run) |
| `79b8e71` | fix: journal search links use the report's journal_q filter | api-domain | v2/apps/api/test/search.test.ts:36 (journal_q assertion at line 43; parent not re-run) |
| `d451e04` | fix: never show a tool call written as text in clarify questions; hide job log paths on the feedback page | api-domain | v2/apps/api/test/local-clarifier.test.ts:50 (regression added in the fix commit; parent not re-run) |
| `df4e4d5` | fix: ground help answers in full wiki and stop navigation loops | api-domain | v2/apps/api/test/help.test.ts:25 (regression added in the fix commit; parent not re-run) |
| `2f0f37a` | fix(v2): a vendor return books its variance to 6950, not cost of goods sold (feedback #16) | api-domain | v2/apps/api/test/payables.test.ts:214 (it.each; account 6950 asserted at line 225; parent not re-run) |
| `4d1e9fa` | fix(v2): the clarify chat uses what the tester already said, writes the checks itself, stops when asked, never drops a requirement | api-domain | v2/apps/api/test/clarifier.test.ts:28 (regression added in the fix commit; parent not re-run) |
| `3ed815a` | fix(v2): a purchase return credits Inventory, not COGS; items carry weight and dimensions | api-domain | v2/apps/api/test/payables.test.ts:178 and v2/apps/api/test/item-measurements.test.ts:5 (parent not re-run) |
| `e1bfee4` | fix(v2/autoapply): give the local model a 15-minute stream idle allowance | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `d9c6e59` | fix(v2/autoapply): review and migration-gate failures go back to the implementer too; the first prompt says how to test a screen | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `d49dcf8` | fix(v2): the clarify chat no longer answers a detailed tester with "tell me more" | api-domain | v2/clarify-worker/test/worker.test.js:17 (closest test in that commit: "first call asks a question"; those words are not asserted on that line; parent not re-run) |
| `99db605` | fix(v2/autoapply): fallback also covers a model restarting into CPU mode; retries keep early compiler errors; every change needs a test | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `0d905ce` | fix(v2/autoapply): GPU busy is a neutral skip; the local model's full transcript is kept per attempt | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `e698077` | fix(v2/autoapply): tell codex the local model's 32k window so it compacts instead of dying mid-task | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `9f3ef03` | fix(v2/deploy): DONE scan reads "#4, #5, and #6" and "#4 & #5"; a backup in the same minute is not a failed deploy | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `cb4612c` | fix(v2/autoapply): the gate keeps its verdict and cleans up after itself | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `c2b489a` | fix(v2/autoapply): final-review fixes — prompts under /tmp, PENDING stays recoverable, claims always released, durable rollback intent, prefix rechecked under the lock, validated recovery, contained crashes | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `a3f40a8` | fix(v2/deploy): a fix reverted in the same deploy is not marked done; health wait keeps its time budget | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `96c67e7` | fix(v2/deploy): a retried deploy keeps its first receipt and pinned backup; HALT fails closed | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `c41a28d` | fix(v2/deploy): deploy the chosen commit exactly, record it only when live, receipts, HALT, lock, correct DONE scan | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `e4850df` | fix(v2): clarify replies serialize per note; confirm binds to the shown revision; retries, replayable outcomes, turns in the list | api-domain | v2/apps/api/test/clarify.test.ts:53 (regression added in the fix commit; parent not re-run) |
| `4ca910e` | fix(v2): clarify Worker accepts doneWhen sent as one string | other | does not touch v2 domain or API source (v2) |
| `95bcf6f` | fix(v2): Receive opens on the orders when there is one warehouse (feedback #7) | api-domain | v2/apps/api/test/regressions/receiving-expected.test.ts:6 (new API regression; parent not re-run). The Receive screen itself is web and was not edited here |
| `069af50` | fix(v2): pick the order on a new freight bill; one inventory account (1200) | api-domain | v2/apps/api/test/purchasing.test.ts:101 (it.each on accounts 1200 and 1210; parent not re-run) |
| `6e5fcc2` | fix(v2/deploy): backups don't fail before R2 is set up | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `8713804` | fix(v2): install OpenSSL in the image so migrations can run | untestable | deploy, image, or autoapply tooling outside the ledger test suite |
| `18d26aa` | fix(v2): the Docker image builds from a clean checkout | untestable | untestable: Docker image build from a clean checkout (v2/apps/api/src/web.ts). hosting.test.ts was touched but verify.sh does not build the image. |
| `91e449c` | feat(v2/web): kitchen components and an impeccable design pass | api-domain | subject is feat; the body matched `^fix`. v2/apps/api/test/lists.test.ts:6 (parent not re-run). Web half not retested here |
| `84e42c4` | fix(accounting): senior-review fixes before deploy | other | does not touch v2 domain or API source (backend) |
| `4bbc308` | fix(accounting): guard account assignment against reconciliation breaks | other | does not touch v2 domain or API source (backend) |
| `20eb525` | fix(costing): value stock in transit at today's average; open pools before transfer claims | other | does not touch v2 domain or API source (backend) |
| `7888093` | fix(costing): stock arriving without a price comes in at the average | other | does not touch v2 domain or API source (backend) |
| `8a36f72` | fix(assistant): one turn at a time in the panel | ui-only | UI or web copy only; no domain or API behavior |
| `c1f3a35` | fix(assistant): ZenMux out of the chain; grok-4.3 primary; two safety nets | other | does not touch v2 domain or API source (backend) |
| `9575f70` | fix(ui): blank page after deploys — missing assets 404 instead of the app shell | other | does not touch v2 domain or API source (backend, frontend) |
| `80896fd` | fix(assistant): name the bills and invoices paths; 'what do we owe' took a refused guess and a detour | other | does not touch v2 domain or API source (backend) |
| `1147bf1` | fix(order): gross margin is ex-tax and net of returns | ui-only | UI or web copy only; no domain or API behavior |
| `6e44a82` | fix(search): placeholder no longer sits under the search icon | ui-only | UI or web copy only; no domain or API behavior |
| `b57b84b` | fix: product cost/price were dropped on save; transfers in transit broke the close | other | does not touch v2 domain or API source (backend) |
| `a572b50` | feat: Stockroom assistant — a copilot that reads, guides and proposes | ui-only | UI or web copy only; no domain or API behavior |
| `9af72da` | fix(receiving): refuse bulk PO receipt of serial-tracked lines | other | does not touch v2 domain or API source (backend) |
| `2ae247e` | fix(payments): void a payment with an atomic claim so concurrent reversals cannot both post | other | does not touch v2 domain or API source (backend) |
| `99a3fa2` | feat: month-end close, channel-aware order-to-cash, showroom counter sale | ui-only | UI or web copy only; no domain or API behavior |
| `695e427` | fix(a11y): light-variant contrast, and a sweep that survives the session | ui-only | UI or web copy only; no domain or API behavior |
| `e9906f0` | fix(theme): scheme-aware status cells, and a committed theme contract | ui-only | UI or web copy only; no domain or API behavior |
| `6d7483a` | fix(theme): a fixed grey cannot flip, and my sweep was lying about it | ui-only | UI or web copy only; no domain or API behavior |
| `8902818` | fix(nav): stop `inert` from disabling the whole desktop sidebar | ui-only | UI or web copy only; no domain or API behavior |
| `b3eb629` | fix(receiving): the camera flow books stock but never told the books | other | does not touch v2 domain or API source (backend) |
| `608678b` | fix(menubar): the fade lied, and three things read as one | ui-only | UI or web copy only; no domain or API behavior |
| `10c19c3` | fix(money): three more holes the partial states opened | ui-only | UI or web copy only; no domain or API behavior |
| `31653fa` | fix(money): lock the document before reading its balance — concurrent partial payments could overpay | other | does not touch v2 domain or API source (backend) |
| `6e82e5d` | fix(nav): size the menu bar on two axes, and stop it clipping on tablets | ui-only | UI or web copy only; no domain or API behavior |
| `2fb14be` | fix(seed): reset() had rotted and could not clear a serialised database | other | does not touch v2 domain or API source (.gitignore, backend) |
| `dab6523` | fix: four defects the reviews found, three of them first-contact | ui-only | UI or web copy only; no domain or API behavior |
| `231f39d` | fix: Receive page rendered a blank screen after login | ui-only | UI or web copy only; no domain or API behavior |
| `81def80` | fix: trackingMode was readable everywhere and writable nowhere | other | does not touch v2 domain or API source (backend) |
| `081d7ba` | fix: session token needs its own header, not Authorization | other | does not touch v2 domain or API source (backend, frontend) |
| `a464996` | fix: create the first administrator when a database has none | other | does not touch v2 domain or API source (backend) |
| `4b5dc70` | feat: record carrier and tracking on a shipment, and confirm delivery | ui-only | UI or web copy only; no domain or API behavior |
| `9b057af` | fix: reconcile the chart of accounts at boot, not only when seeding | other | does not touch v2 domain or API source (backend) |
| `bd5e52c` | feat: two-row navigation, and give the report and catalog tabs their own URLs | ui-only | UI or web copy only; no domain or API behavior |
| `8a8e8f5` | fix: close the unpost one-way door, guard ledger-only reversal, map retryable races to 409 | ui-only | UI or web copy only; no domain or API behavior |
| `8afead3` | fix: backfill hasBeenPosted, which the migration that added it never set | other | does not touch v2 domain or API source (backend) |
| `ce24532` | fix: block orphaned reversals, and stop claiming a tautology is a check | ui-only | UI or web copy only; no domain or API behavior |
| `eadbfe0` | fix: landed-cost rounding no longer strands cents in Prepaid Inventory | ui-only | UI or web copy only; no domain or API behavior |

## Verify

`sh .claude/verify.sh` exited 0 in 216s.

- Domain: 9 files, 68 passed, 1.47s.
- API: 59 files, 305 passed and 1 expected fail (306), 213.17s. The expected fail is `stock-void.fails.test.ts`.
- `npm run build -w @pi/web`: `tsc` and `vite build` exited 0 (chunk-size warning only).
- `npx vitest run` in `v2/apps/web`: 2 files, 14 passed, 3.24s.

## What was not done

- No production source was edited. No `apps/web` source was edited. Nothing was committed (this run leaves the worktree dirty for the lead to commit).
- 1,000 mixed document sequences were not run. The measured cost is about 0.72s per seed (21.5s for 30). 1,000 seeds would be about 12 minutes.
- Invoice-void exact restore was run for 8 cycles (3.0s), not 1,000. One cycle is an adjustment, a sales order, an invoice, and a void, with a books check around each.
- Oversized-loss refusals were run for 25 cycles (3.7s), not 1,000.
- Parents of the fix commits were not checked out. A citation is a test on HEAD, not a proof the test fails on the parent.
