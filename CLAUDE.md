# ProfitIndex

Inventory, purchasing and ledger app (Fastify + Prisma + React/Mantine PWA). Everything lives in `v2/`; `PRODUCT.md` is the product brief.

- Live: https://profit.doctor (Cloudflare named tunnel; quick-tunnel trycloudflare link kept as fallback). Dell, `/opt/stockroom/v2/deploy` (docker compose). Deploy = commit, then `sh v2/deploy/ship.sh` (push + start `profitindex-autodeploy.service` + wait until live; the 5-minute timer was removed 2026-11-29).
- This folder is the working copy. Branch `profitindex` descends from the deployed commit with v1 (backend/, frontend/, Render/Fly/Railway files) removed; v1 and the 10-08 plans are archived in the vault at `projects/profitindex-archive/`.
- Docs for new users: `v2/docs/help/*.md` (loaded into the help assistant's prompt). Design: `v2/DESIGN.md`. Deploy: `v2/deploy/README.md`.
- Tests: `cd v2 && npm ci && (cd apps/api && npx prisma generate) && npm test -w @pi/domain` (npm ci does not generate the Prisma client; both Grok jobs on 2026-11-09 lost minutes to it); API tests: `cd v2 && docker compose up -d db` (dev Postgres on :5432, never the live DB); each branch gets its own `profitindex_test_<branch>` DB, schema dropped every run, and runs on the same branch take turns via a Postgres advisory lock (2026-11-29); an explicit `TEST_DATABASE_URL` wins. `sh .claude/verify.sh` runs domain + API tests. After merging any branch that touches `schema.prisma`, run `cd v2/apps/api && npx prisma generate` before verify (stale client fails every test, 11-19 and 11-28).
- State and history: vault `topics/profitindex.md`.
