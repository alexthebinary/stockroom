# ProfitIndex test and deploy timings

Measured on the Dell from candidate `7b77e9923a0c`. The historical live and
serial test measurements are from 2026-11-29. The local deployment rehearsal
used disposable containers and a private Postgres database.

## Full verification

| Stage | Before 1 | Before 2 | After 1 | After 2 |
|---|---:|---:|---:|---:|
| Domain, 68 tests | 1.9 s | 1.8 s | 1.39 s | 1.30 s |
| API, 311 tests | 178.0 s | 178.0 s | 26.45 s | 25.25 s |
| Web, 64 tests | — | — | 8.02 s | 4.65 s |
| `sh .claude/verify.sh` wall time | 179.9 s | 179.8 s | 41.22 s | 35.74 s |

The old API run spent about 147 s in test bodies and 27 s importing modules.
Dropping the schema took 0.14 s and applying 28 migrations took 1.7 s.
Parallelism alone brought the old domain-and-API command to 33.29 s. The new
verify command also generates Prisma Client and runs the web suite. The API
still runs all 60 files, with 310 passes and one expected failure.

Vitest runs up to 10 workers on the Dell. Each gets a fresh PostgreSQL clone
from a template keyed by the Prisma schema, config and migration contents.
The runner holds the namespace advisory lock through cleanup. Two concurrent
runs on the same branch both passed and the second logged that it was waiting
for the first. An explicit `TEST_DATABASE_URL` selects the PostgreSQL server
and namespace. Its role needs `CREATEDB` and access to the `postgres`
maintenance database. The runner creates its own template and clones.

`cd v2 && npm run check` compares the checkout with `origin/profitindex`,
including commits, working changes and untracked files. Vitest follows imports
in each affected workspace. Web source changes also select API tests with
computed web imports. Dependency, configuration, schema and test setup changes
run the full check. `npm run check:full` and `sh .claude/verify.sh` always
run the domain, API and web suites.

## Image build and export

| Candidate build stage | Before 1 | Before 2 | After 1 | After 2 |
|---|---:|---:|---:|---:|
| BuildKit export, including local unpack | 37.1 s | 37.0 s | 0.4 s | 0.4 s |
| Time in `exporting layers` | 28.5 s | 28.6 s | 0.2 s | 0.2 s |
| Image size from `docker image ls` | 1.27 GB | 1.27 GB | 870 MB | 870 MB |

The before runs built the original Dockerfile with different `APP_VERSION`
values. The after runs used two consecutive one-line About page edits with a
warm dependency cache. The runtime image contains the API bundle and PWA,
the wiki and Prisma migrations, and the API production dependencies and
migration CLI. Both copy edits reused the API build and dependency layers.
The first build with the new Dockerfile and a warm npm download cache took
49.37 s, including 23.4 s to export its new image layers.

## Commit to healthy in the local rehearsal

| Stage | Copy 1 | Copy 2 |
|---|---:|---:|
| `npm run check`, 62 tests in 16 API files | 8.12 s | 8.08 s |
| `docker build --progress=plain` wall time | 13.95 s | 13.05 s |
| Replace app container and see expected build on `/api/health` | 3.16 s | 3.28 s |
| Total for these stages | **25.23 s** | **24.41 s** |

Both images served the PWA manifest and contained the changed About heading.
The before and after images ran against the same disposable PostgreSQL
instance. The historical production baseline below includes the tunnel and
the deployment unit. The local rehearsal measured the test, build and HTTP
startup stages. Production commit-to-live timing remains to be measured by
the lead during a copy-only ship.

| Live baseline stage | Old timer, `52e10cc` | Direct ship, `3ad106b` |
|---|---:|---:|
| Push | 1.6 s | 2 s |
| Timer wait | ≈196 s | 0 s |
| Web and API build | 20.5 s | 20.5 s |
| Copy entire build stage | 4.3 s | 4.1 s |
| Image export | 37.4 s | 35.4 s |
| Recreate and health | ≈18 s | ≈18 s |
| Push to live | 285 s | 85 s |
