# Phase 6: Cleanup and tests

**Goal:** remove the legacy fields and dead code, make the code easier to change, and protect the main journeys with automated checks.
**Depends on:** Phase 5, and at least two weeks of daily use on the Phase 3 history model. **Size:** M.

## Tasks

### 6.1 Drop the legacy season columns
- Precondition:
  - take a backup;
  - confirm with `grep` that nothing outside the v1 backup importer reads `watchedSeasons` or `seasonStatuses`.
- Migration: drop `Drama.watchedSeasons` and `Drama.seasonStatuses`.
- Keep the conversion function so v1 backups still import, and move it to `src/lib/backup/v1.ts`.
- Delete `src/lib/watched-seasons.ts` once nothing imports it.

### 6.2 Split `src/app/actions.ts`
It is 445 lines and covers five concerns. Split it into:
- `actions/library.ts`: add, remove, restore, like, rating, queue
- `actions/progress.ts`: from Phase 3
- `actions/sync.ts`: refresh, replace match
- `actions/backup.ts`: export and import
- `actions/preferences.ts`: from Phase 2.7

Each file starts with `"use server"`. Update the test harness's dependency maps.

### 6.3 Remove dead code
- In `searchTvShows` ([`tmdb.ts`](../../../src/lib/tmdb.ts)), remove the `try/catch` that only rethrows.
- Remove `getDramaAiringInfo` if Phase 2.3 hasn't already.
- Remove the non-strict branch of `getDramaDetailsByTmdbId` if no caller uses it any more, and its outdated "Never throws" comments.
- Archive or delete `searchAndEnrichDrama` and `prisma/seed.ts`, which hold one-off history data. The README also mentions a `prisma/backfill.ts` that does not exist.
- `getShowDetails` returns `ShowDetails | null` but never returns `null`. Tighten the type, and remove the 404 branch in its route (if the route still exists after Phase 4).
- Delete components the Phase 4 screens replaced and that are still around: `drama-board.tsx`, `catalog-board.tsx`, `upcoming-board.tsx`, `drama-card.tsx`, `catalog-card.tsx` and `upcoming-card.tsx`, plus any unused `ui/` parts. Confirm each has no importers first.

### 6.4 Bounded caches
- The provider cache in [`catalog.ts`](../../../src/lib/catalog.ts) is a `Map` that only grows. Cap it at about 2,000 entries, evicting the least recently used, or prune expired entries on write.
- Apply the same cap to the rail caches from Phase 4.

### 6.5 Dependencies
- Move `shadcn` to `devDependencies`, since it is a CLI and not used at runtime.
- Apply minor and patch updates:
  - `next` and `eslint-config-next` to 16.4.x;
  - `prisma` and `@prisma/*` to 7.10.x;
  - `axios`, `@base-ui/react`, `lucide-react` and `tailwindcss`;
  - `react` and `react-dom` to 19.3.x.
- Read the Next 16.4 release notes and bundled docs first. Update one group at a time and run `npm run verify` after each.
- Not in v2: Prisma 8 (still a release candidate), TypeScript 7, ESLint 10.

### 6.6 Automated journey checks
- Add Playwright as a dev dependency, with two projects: a phone viewport (`iPhone 13`) and a desktop viewport.
- Run against a production build, using a temporary database seeded with fixtures. Stub TMDB by intercepting requests or with a local fake server.
- Journeys:
  1. Search → add as Watching.
  2. +1 episode three times, then Undo.
  3. Finish the last episode → the show moves to Completed and History shows the dates.
  4. Start a rewatch → History shows two viewings.
  5. Browse with a service and "Korean" selected → reload → the same results.
  6. Library: Watching tab with a service filter.
  7. Reorder the Plan to Watch queue with the keyboard.
  8. Export, then import into an empty database.
- Add `npm run e2e`, but leave it out of `verify` if it is slow.

### 6.7 Documentation
- Rewrite `ARCHITECTURE.md` for v2:
  - viewings and episodes, and the derived status;
  - the TMDB request layer;
  - background refresh;
  - server-side preferences;
  - the new routes (`/`, `/library`, `/browse`, `/title/[tmdbId]`, `/upcoming`, `/settings`);
  - backup v2;
  - the laptop launchd setup.
- Update the README sections on setup, deploy, and backup and restore.
- Mark `change-queue.md` as historical and link to this plan.

### 6.8 Data retention and the first review
- Switch the cards and the recommender from `Drama.cast` names to `DramaCredit` person IDs, then drop `Drama.cast`.
- Extend the background job to refresh the **oldest** titles continuously, about 10 per run by oldest `watchProvidersSyncedAt`, so no TMDB-derived data passes 5 months. Removed titles also need refreshing, or their TMDB fields cleared.
- Delete `PersonCache` entries older than 6 months, and `Person` rows that no longer have any credits.
- Add `npm run data:review`. It prints what [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md) §4.3 and §5 ask for:
  - oldest and newest sync for each kind of data;
  - counts over 5 months;
  - cache sizes;
  - age of the latest backup.
- Run a full review with that document's checklist and add a row to its review log.

## Verification

- [x] `npm run verify` and `npm run e2e` pass. (3 Dec 2026: 168 tests; 16 journeys)
- [x] `npm run data:review` reports no TMDB-derived data older than 5 months. (3 Dec 2026, on a read-only copy)
- [x] A v1 backup taken before Phase 3 still imports into a fresh v2 database. (3 Dec 2026, rebuilt from `drama-2026-12-02_152600-initial.db`)
- [x] `grep -r "seasonStatuses\|watchedSeasons" src` finds only the v1 backup converter. (`src/lib/backup/v1.ts` and its caller in `actions/backup.ts`; `seasonStatusesFromViewings` is a different name)

## Session notes

### 3 December 2026

Branch `v2/phase-6`, based on `v2/phase-5` (`ab6f813`, not yet merged), so it contains Phase 5 too. Not merged. `npm run verify` passes: 168 tests, lint, tsc, `prisma validate`, build. `npm run e2e` passes: 16 (8 journeys × phone and desktop).

The live `dev.db` was only read: copied read-only with SQLite's backup API, and both new migrations were rehearsed on the copies. No migration or script ran against it, so `db:backup` wasn't needed.

**Before deploying: wait until about 17 Dec 2026.** The plan asks for two weeks of daily use on the Phase 3 model first; Phase 3 went live on 3 Dec. This branch has two migrations that drop columns.

**Owner's decisions (3 Dec 2026)**
1. Next.js **16.4.6** (the plan's 16.4.x), not 16.5.0.
2. Playwright's phone project is **Chromium** with the iPhone 13's screen, touch and user agent, not WebKit.
3. The data review is **partial**: data age, health and dependencies. Re-reading the terms (checklist steps 1–3) needs the owner in a browser.
4. The column drops are written now, with "don't deploy before ~17 Dec" here.

**Done** (commit order: 6.3, 6.2, 6.1, 6.4, 6.8, 6.5, 6.6, 6.7, then the review)
- **6.3 Dead code:**
  - `getDramaDetailsByTmdbId` and `getWatchProviders` always throw on failure. Every caller already used strict mode, so the bare-record fallback, the `strict` option and the "Never throws" comments are gone. `EnrichedDramaData`'s airing, seasons and credits are non-null.
  - Removed `searchAndEnrichDrama`, the rethrowing `try/catch`, `prisma/seed.ts` (and its config entry; README fixed, including the non-existent `backfill.ts`), the unused `setCompletionDate` and `setEpisodeProgress` actions, and `/api/tmdb/search`. Backfill now uses `searchBackfillCandidates`.
  - `getShowDetails`, `getDramaAiringInfo` and the six old board/card components were already gone, except `upcoming-board`/`upcoming-card`, which `/upcoming` still uses. No unused `ui/` parts.
- **6.2:** `src/app/actions.ts` is split into `library.ts`, `sync.ts`, `backup.ts` and `preferences.ts`, next to `progress`, `seasons` and `matches`. Shared checks are in `src/lib/library-write.ts`. Tests load all four through `scripts/support/actions.mjs` with one dependency map.
- **6.1:** migration `20261203051221_drop_legacy_season_columns`.
  - A hand-written guard refuses to run (`CHECK constraint failed: run_phase_5_migrate_history_first`) on a database that has season data but no `migration.history` marker, i.e. a SQLite backup from before 3 Dec. It was tested both ways on temporary databases.
  - `convertLegacyProgress` and the v1 field checks are in `src/lib/backup/v1.ts`.
  - Deleted `watched-seasons.ts`, `scripts/migrate-history.ts` (and its test, npm script and deploy step 4).
  - README has "Restoring an old SQLite backup", which uses commit `2375941`, the last with the conversion script.
  - On a copy of the live library: 328 titles, 230 viewings and 6,112 credits unchanged; integrity check ok.
- **6.4:** `src/lib/lru-cache.ts` caps Browse's provider cache at 2,000 entries, pruning expired entries before evicting.
- **6.8:**
  - The recommender matches actors by TMDB person ID (top 5 billed per title, from `DramaCredit`).
  - Migration `…_drop_drama_cast_names` drops `Drama.cast`. Every live title with names also had credits, so nothing is lost.
  - Each background run also refreshes up to 10 titles synced over 30 days ago, removed titles included, then deletes old `PersonCache` rows and `Person` rows with no credits.
  - `npm run data:review` added; `data-sources-and-terms.md` updated, with a review-log row.
- **6.5:**
  - Updated: Prisma 7.10.1, Next and eslint-config-next 16.4.6, React 19.3.1, axios 1.22, Base UI 1.9, lucide-react 1.86, Tailwind 4.3.5, tailwind-merge 3.7.3. `shadcn` moved to devDependencies.
  - `verify` was run after each group. The bundled 16.4 upgrade docs and the release notes list no change that affects the app; 16.4.5 fixes `unstable_cache` and image-optimiser advisories.
- **6.6:** Playwright 1.65 with 8 journeys (see ARCHITECTURE "Verification"):
  - a temporary database the server refuses to swap for any other path, and a fake TMDB on 127.0.0.1 serving made-up shows;
  - `TMDB_API_BASE_URL` (https, or http to localhost only) and `WIKIDATA_DISABLED=1` keep the server off the network;
  - about 50 s with the build, so not part of `verify`.
- **6.7:** ARCHITECTURE rewritten for v2; README updated (configuration, deploy, restore, background refresh, e2e, data review); `change-queue.md` marked historical.
- **v1 backup check:** a v1 JSON rebuilt from `drama-2026-12-02_152600-initial.db` imported into a fresh, fully migrated database:
  - 328 titles, statuses 220 / 104 / 3 / 1, 227 viewings;
  - `lastWatched` changed only for the two Dropped titles from the Phase 3 decision (beauty inside, 哆啦A梦TV版).

**Deviations from the plan**
- **Order:** 6.8 ran before 6.5–6.7, so the e2e tests and docs cover the final state.
- **Rail caches:** these are Next's `unstable_cache` (size-limited in memory, a handful of files on disk), so they weren't capped. `data:review` reports their oldest files, including the image cache (TMDB artwork, oldest 99 days today).
- **Oldest-first refresh:** it skips titles synced in the last 30 days, so it doesn't re-request fresh titles every 10 minutes.
- **Bug fix found by the e2e tests:** Export library revoked the file's URL straight after `click()`, which can cancel the download (Chromium in tests; also a known Safari problem). The link is now attached while clicked and the URL revoked after a minute.
- **Backfill search:** it now goes through a batched server action. A page runs server actions one at a time, so four separate calls would be slower than the old parallel fetches.
- **`npm audit fix`** (no `--force`) updated transitive packages within their ranges. Left: `effect` (via `@prisma/config`, CLI only), which needs a breaking update.
- **`allowScripts`:** approves the 7.10.1 `prisma` and `@prisma/engines` install scripts, the same packages as before.
- **Generated files:** `tsconfig.json` gained `.next-e2e` type folders (added by `next build`, like `.next-verify`).

**Open items**
1. **Deploy no earlier than ~17 Dec 2026** with `npm run deploy` (backup, then the two migrations). Afterwards, `npm run data:review` should still say nothing needs action.
2. **Manual checks** below.
3. **Data review steps 1–3** in a browser (terms and credits), then set "Last reviewed" in `data-sources-and-terms.md`.
4. Delete `.run/drama-before-recovery-2026-10-05.db` by 25 Feb 2027 (`data:review` reminds you).
5. Tick Phases 5 and 6 in the plans README once their manual checks pass.
6. **Later:** Next 16.5, ESLint 10, TypeScript 7 and Prisma 8 were out of scope for v2. The `migration.history` marker stays, because the 6.1 guard reads it.
7. `change-queue.md`'s first line reads "Issue 6# Change queue". It looks like a stray paste and was left as it was.

### Manual checks for Phase 6

This phase file has no manual-check list of its own. These cover what changed and what the e2e tests can't see:
- **Phone (real touch, after deploy):** +1 Ep taps and Undo; card "⋯" menus and the quick-add popovers (Base UI 1.9); queue reordering by drag.
- **Phone:** Settings › Advanced › Backup & recovery › Export library downloads a file in iPhone Safari (the download fix).
- **Desktop and phone:** pages look unchanged after the Tailwind, Next and lucide-react updates (icons present, no layout shifts).
- **Home:** "Because you liked" still shows "Features …" reasons when you have highly rated titles.
- **After a day of use:** `.run/server.log` shows "Background refresh: … oldest" lines without failures.
