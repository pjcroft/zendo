# Zendo build 82 — brief: fix the plugin-marketplace refresh busy-loop

You are building Zendo build 82. Work ONLY in this tree:
`/mnt/storage/zendo-b82-build` (git branch `build-82`, starting at build 81,
commit df685c7). Do not touch the live warroom core, the Git hub, GitHub, or
any Mac. Every other behaviour stays identical to build 81.

## The bug (diagnosed and profiled on Paul's Legion laptop, 2026-12-28)

The desktop's bundled runtime server burns ~0.9 of a CPU core at idle,
forever. Cause, all in
`gui/apps/server/src/services/plugin-catalog/plugin-catalog-service.ts`:

- `startPeriodicRefresh()` runs a refresh immediately, and
  `runPeriodicRefresh()` reschedules itself in `.finally()` via
  `scheduleNextPeriodicRefresh()`.
- `scheduleNextPeriodicRefresh()` (~line 688) reads the CURATED marketplace
  row's (`bb-community`) `lastAttemptedRefreshAt` and computes
  `delay = lastAttempt === null ? 0 : max(0, INTERVAL - elapsed)`.
- Zendo is built with `curatedMarketplaceSnapshotOnly: true` (War Room
  tweak #12: bb-community is snapshot-only, never fetched). The
  snapshot-only branch of `seedCuratedMarketplace()` (~line 275) writes the
  row back with `lastAttemptedRefreshAt: existing?.lastAttemptedRefreshAt ?? null`
  — on any real install that is null, permanently.
- So every schedule computes delay 0: one full bundled-catalogue re-seed +
  DB upsert + `notifyCatalogChanged` broadcast per second, indefinitely.
  Profile proof: every hot stack was
  `performRefresh → seedBundledMarketplace → saveMarketplace`, and the
  bundled row's `last_attempted_refresh_at` advanced ~1000 ms per second.

## The fix — this and only this

1. **Scheduling:** in `scheduleNextPeriodicRefresh`, a null
   `lastAttemptedRefreshAt` must NOT mean "due now". Schedule a full
   `MARKETPLACE_REFRESH_INTERVAL_MS` out instead.
2. **Seeding:** in the snapshot-only branch of `seedCuratedMarketplace`,
   stamp `lastAttemptedRefreshAt` at seed time, the way
   `seedBundledMarketplace(refreshedAt)` already stamps its row (add a
   timestamp parameter defaulting to `Date.now()` if that's the clean way).
   Keep tweak #12's behaviour otherwise: still re-seed the empty bundled
   snapshot, still drop the stored remote manifest and stats.
3. **No-op skip:** in `performRefresh`, for the bundled row and for the
   snapshot-only curated row: when the catalogue content that would be
   seeded is identical to what is already stored, skip the re-seed write
   and skip `deps.notifyCatalogChanged?.()`. (Recording the attempt stamp
   itself is fine; the point is no full re-write and no plugins-changed
   broadcast when nothing changed.) Trace how `refreshOne` /
   `refreshMarketplaces` stamp attempts for these rows so the scheduling
   fix and the skip compose correctly.
4. **Regression tests** (extend
   `gui/apps/server/test/services/plugin-catalog/plugin-catalog-service.test.ts`
   or add a sibling test file in the same folder, using its existing
   fixtures/harness):
   - Snapshot-only on + fresh DB: after the service starts periodic refresh
     and the first refresh settles, the next refresh is scheduled ~2h out,
     not 0 — e.g. with fake timers, advancing 10 minutes triggers no second
     refresh, and the curated row's `lastAttemptedRefreshAt` is non-null
     after seeding.
   - Unchanged catalogue: a second refresh cycle with unchanged content
     produces no additional `notifyCatalogChanged` call.
5. **Version stamp:** `gui/apps/desktop/zendo-build.txt` → `82`;
   `build-on-mac.sh`: `BUILD_ID="82-20261228"`, plus a short build-82 note
   in its header comment block in the same style as the build 80/81 notes
   (state plainly: the marketplace refresh looped every second because the
   snapshot-only curated row never got a refresh timestamp; build 82 stamps
   it, treats a missing timestamp as a full interval away, and skips
   unchanged re-seeds/broadcasts).

## Verify and report

- Run the plugin-catalog vitest files for the server app
  (`gui/apps/server/test/services/plugin-catalog/`) and the server
  typecheck if the machine allows. If a step is killed by the computer's
  memory cap, say so plainly in the report — do not claim it passed.
- Commit everything on branch `build-82` in this tree with a clear message.
- Write `BUILD82-BUILDER-REPORT.md` in the tree root VIA YOUR SHELL to the
  real /mnt/storage path and verify it with `ls -la`: changed files (with
  the functions touched), how each of the 5 items above was done, test
  results (exact commands + pass/fail counts), and anything not run.

Done looks like: the fix committed on build-82, regression tests passing,
report on disk at /mnt/storage/zendo-b82-build/BUILD82-BUILDER-REPORT.md.
