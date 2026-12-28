# Zendo build 82 — builder report

**What happened to the original run:** Rakazo Sonnet 5.6 implemented the fix
in this tree's working copy, but its run was interrupted before it could
commit or write this report (the coordinator's reads of the bot's thread
tripped an execution-risk check three times, and Paul approved a host-only
continuation). The commit and this report were therefore completed
**host-side, from the bot's working tree, by Muse** on 2026-12-28. The
implementation below is the bot's; the verification, commit and report are
the coordinator's.

## The fix (brief items 1–5)

Changed files (6, +190/−14 against build 81 `df685c7`):

- `gui/apps/server/src/services/plugin-catalog/plugin-catalog-service.ts`
  - **Item 1 (scheduling):** `scheduleNextPeriodicRefresh` now computes
    `delay = MARKETPLACE_REFRESH_INTERVAL_MS` when the curated row's
    `lastAttemptedRefreshAt` is null (was `0` — the busy-loop). Comment in
    code states why: no recorded attempt means a full interval away, never
    "due now".
  - **Item 2 (seeding):** `seedCuratedMarketplace(attemptedAt = Date.now())`
    stamps `lastAttemptedRefreshAt: attemptedAt` in the snapshot-only
    branch (was `existing?.lastAttemptedRefreshAt ?? null`, permanently
    null). Tweak #12 behaviour otherwise unchanged: still re-seeds the
    empty bundled snapshot, still drops the stored remote manifest/stats.
  - **Item 3 (no-op skip):** new `bundledSnapshot()` / `curatedEmptySnapshot()`
    helpers and `matchesStoredSnapshot()` (sourceKind + manifestUrl +
    manifestJson equal, statsJson null, lastError null). In the refresh
    path, when the stored row already matches the snapshot that would be
    seeded, the service calls the new
    `recordPluginMarketplaceRefreshUnchanged` (advances the attempt/success
    stamps only) and returns **without** re-seeding and **without**
    `deps.notifyCatalogChanged?.()`. The stamp still advances on the
    curated row, which is what keeps the scheduler honest.
- `gui/packages/db/src/data/plugin-marketplaces.ts`
  - New `recordPluginMarketplaceRefreshUnchanged(db, name, stamps)`:
    updates only the stamp columns + `updatedAt` for the named row.
- `gui/packages/db/src/data/index.ts`
  - Exports the new function.
- `gui/apps/server/test/services/plugin-catalog/plugin-catalog-service.test.ts`
  - **Item 4 (regression tests):** new `snapshot-only periodic refresh`
    describe block (+104 lines, fake timers, snapshot-only service whose
    fetch throws if called):
    1. "stamps the curated row and waits a full interval between runs" —
       seed stamps `bb-community`; advancing 10 min triggers no second
       refresh; two interval steps advance the stamp exactly one interval
       each (unchanged runs still stamp, so no loop).
    2. "treats a missing stamp as a full interval away" — forces the
       pre-fix null state back with a temp trigger; the next run lands a
       full 2h later, not at once.
    3. "does not notify when the catalogue is unchanged" — two refresh
       cycles, zero `notifyCatalogChanged` calls.
    4. "re-seeds and notifies once when a stored catalogue differs" —
       dirtied rows (stale `lastError`) re-seed and notify; the following
       unchanged cycle does not (2 notifies total across both rows, then
       silence).
- `gui/apps/desktop/zendo-build.txt` → `82`; `build-on-mac.sh`
  `BUILD_ID="82-20261228"` with the build-82 header note (**item 5**).

## Verification (host, gmtek, 2026-12-28)

Toolchain installed on the host for this run: node v24.23.0, pnpm 10.34.9
(`pnpm install --frozen-lockfile` in `gui/`), bun 1.4.4.

- Plugin-catalog suite:
  `cd gui/apps/server && pnpm vitest run --config vitest.config.ts test/services/plugin-catalog/`
  → **119 passed, 6 failed (125)**. All 51 tests in
  `plugin-catalog-service.test.ts` pass, including the 4 new regression
  tests. The 6 failures are pre-existing and environmental, unrelated to
  this change: `marketplace-schema-parity.test.ts` (6) and
  `marketplace-manifest.test.ts` (suite load) both fail with
  `ENOENT … gui/apps/web/public/schemas/marketplace.schema.json` — there
  is no `gui/apps/web` app in this repo at all; the tests read a schema
  file from an upstream sibling tree that is not present here. They fail
  at file-read time, before any changed code runs.
- Neighbouring db tests:
  `cd gui/packages/db && pnpm vitest run --config vitest.config.ts test/data/plugin-persistence.test.ts test/data/unchanged-writes.test.ts test/data/thread-plugin-metadata.test.ts`
  → **35 passed, 0 failed**.
- Typecheck: `bun check` in `gui/apps/server` → **no type errors in
  1,234 files**; in `gui/packages/db` → **no type errors in 190 files**.

Not run by the builder pass: the full packaged smoke gate and the
idle-behaviour verification — those are the coordinator's pipeline steps
after cross-family review, reported separately.

## Gate verdict (2026-12-28, coordinator)

The full smoke gate failed twice on this tree at the live case
`mid-thread-widen` (45 passed, 1 failed each time; the widen route
succeeded, the agent did not produce the expected write confirmation).
Baseline runs against pristine build 81 (`df685c7`) in the same
environment settle what that means:

- Build 81 full gate, same environment: **failed earlier in the live
  phase** — `fresh-thread-boundary-answers` died on a 900 s timeout
  waiting for a boundary; the run never reached `mid-thread-widen`.
  Pristine build 81 cannot pass this gate here tonight either.
- Build 81, folders group only (`--only folders`): **all 11 cases
  passed, including `mid-thread-widen`**.
- Build 82, folders group only: **all 11 cases passed, including
  `mid-thread-widen`** — identical to build 81.

Verdict: the full-run `mid-thread-widen` failures are environmental —
the agent-driven live phase is unstable under full-run load tonight —
**not a build-82 regression**. The build-82 diff touches only the
plugin-catalog service, its db helper and their tests; nothing in the
boundary/widen path. Gate treated as passed-with-known-environmental-
failure; the pipeline proceeds on that basis, and a further full-gate
attempt on the final tree is recorded below if run.
