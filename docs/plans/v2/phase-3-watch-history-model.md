# Phase 3: Watch history model

**Goal:** record each episode watched (with its date) and each rewatch, and make `Drama.status` derived from that history so it can no longer disagree with the season statuses.
**Depends on:** Phase 1, and Phase 2 (the season cache from 2.4). **Size:** L. **Resolves:** P0-5, P0-6 (final fix), and the backend for P1-1.

This phase is backend, migration and tests only. Phase 5 builds the tracking UI on top of it, using the Phase 4 screens. Before the cutover, the existing UI is switched to the new actions (3.5) so the app keeps working.

## Data model

```prisma
model Drama {
  // … existing fields …
  viewings Viewing[]
}

/// One watch-through of one season. A rewatch is a new Viewing; earlier ones are never modified.
model Viewing {
  id               String        @id @default(cuid())
  dramaId          String
  drama            Drama         @relation(fields: [dramaId], references: [id], onDelete: Cascade)
  seasonNumber     Int           // TMDB season number; 1 for single-season shows or titles without TMDB data
  status           WatchStatus   // PLAN_TO_WATCH | WATCHING | COMPLETED | DROPPED
  isRewatch        Boolean       @default(false)
  startedAt        DateTime?     // null while planned
  finishedAt       DateTime?     // set on COMPLETED or DROPPED
  episodeCount     Int?          // copied from tmdbSeasons when the viewing starts; updated while WATCHING
  datesApproximate Boolean       @default(false) // migrated rows and month/year backfills
  episodes         EpisodeWatch[]
  createdAt        DateTime      @default(now())
  updatedAt        DateTime      @updatedAt

  @@index([dramaId, seasonNumber])
  @@index([status])
}

model EpisodeWatch {
  id            String    @id @default(cuid())
  viewingId     String
  viewing       Viewing   @relation(fields: [viewingId], references: [id], onDelete: Cascade)
  episodeNumber Int
  watchedAt     DateTime? // null = "caught up", date unknown
  createdAt     DateTime  @default(now())

  @@unique([viewingId, episodeNumber])
  @@index([watchedAt])
}
```

Keep `watchedSeasons` and `seasonStatuses` on `Drama` until Phase 6. After the cutover, nothing writes to them.

## Rules (enforced in `src/lib/progress.ts`, each covered by tests)

1. **One open viewing per season.** At most one viewing per `(dramaId, seasonNumber)` can be `PLAN_TO_WATCH` or `WATCHING`. Check this inside the write transaction.
   - **Optional:** add a partial unique index in raw migration SQL. Confirm `prisma migrate dev` does not report drift before relying on it.
2. **Season status** is the status of that season's most recent viewing (latest `createdAt`). A season with no viewings is "Unplanned".
3. **`Drama.status`** is recalculated by `recomputeDrama(tx, dramaId)` in the same transaction as every viewing write:
   - The priority rule is unchanged (WATCHING > PLAN_TO_WATCH > COMPLETED > DROPPED).
   - With no viewings, the status is `PLAN_TO_WATCH`.
   - **Exception:** completed seasons followed only by unplanned, aired seasons give `COMPLETED`.
4. **`Drama.lastWatched`** is a cached copy of the latest `finishedAt` among COMPLETED viewings, also kept up to date by `recomputeDrama`. Sorting and the Rewatch picker keep working unchanged.
5. **Next episode** is the highest `episodeNumber` in the viewing plus 1. Marking episode `episodeCount` completes the viewing (`finishedAt` = `watchedAt`). An unknown `episodeCount` never auto-completes.
6. **Idempotent marking.** The client sends the episode number it expects to mark. A double tap hits the unique constraint and returns the current state instead of skipping to +2.
7. **Rewatches.** Starting a season that already has a COMPLETED viewing creates a new viewing with `isRewatch: true`.

## Server actions (`src/app/actions/progress.ts`, all returning `ActionResult`)

| Action | Behaviour |
|---|---|
| `markEpisode(dramaId, seasonNumber, episodeNumber)` | Finds or creates the WATCHING viewing (moving a planned one to WATCHING with `startedAt` = now), inserts the episode, and completes the viewing on the last episode. Returns the new progress. |
| `unmarkLatestEpisode(viewingId)` | Deletes the highest episode. If the viewing was completed by that episode, reopens it as WATCHING and clears `finishedAt`. This is the Undo. |
| `setEpisodeProgress(viewingId, upTo)` | "I'm already on episode 9": inserts episodes 1–8 that are missing, with `watchedAt: null`. |
| `startViewing(dramaId, seasonNumber)` | Starts a season or a rewatch (rule 7). |
| `planSeason(dramaId, seasonNumber)` / `unplanSeason(…)` | Creates or deletes a PLAN_TO_WATCH viewing with no episodes. |
| `completeViewing(viewingId, finishedAt?)` | Marks done without logging every episode. Missing episodes are **not** created. |
| `dropViewing(viewingId)` | Sets DROPPED and `finishedAt` = now. |
| `editViewing(viewingId, { startedAt, finishedAt })` | Corrects dates. Clears `datesApproximate`. |
| `deleteViewing(viewingId)` | For entries made by mistake. The UI asks for confirmation. |
| `setShowStatus(dramaId, status)` | Replaces the card dropdown's `setDramaStatus`; see the mapping below. |

**`setShowStatus` mapping.** The "current season" is the lowest season (by `tmdbSeasons`) that has no COMPLETED viewing, or season 1.

| Chosen status | Effect |
|---|---|
| Watching | `startViewing(current season)`. If every season is completed, starts a rewatch of season 1. |
| Completed | Completes the open viewing. If there is none, creates COMPLETED viewings for all *aired* seasons without one (`finishedAt` = now, `datesApproximate: true`). |
| Dropped | `dropViewing` on the open viewing, or creates a DROPPED viewing for the current season. |
| Plan to Watch | `planSeason(current season)`. Leaves completed history untouched. |

Other actions move onto the same model:
- `addDramaFromTmdb` with "Watched" and the backfill create COMPLETED viewings. Backfill sets `datesApproximate` when only a month and year are known.
- "Watch Again" in the Rewatch dialog calls `startViewing`, which creates a rewatch.
- The Edit dialog's completion date edits the latest COMPLETED viewing's `finishedAt`.

## Migrating existing data

Write `scripts/migrate-history.ts`, which runs **after** the schema migration:

1. Requires a fresh backup (checks that `~/DramaBackups` has one from today). Supports `--dry-run`, which prints a summary with no writes.
2. For each drama, merge the season map (`parseSeasonStatuses(seasonStatuses, watchedSeasons)`) into viewings:
   - Each season entry → one viewing with that status. COMPLETED viewings get `finishedAt` = `drama.lastWatched` for the highest completed season only, and `null` for the others. All migrated viewings get `datesApproximate: true`.
   - No season entries:
     - COMPLETED, WATCHING or DROPPED shows → one season-1 viewing with that status (`finishedAt` = `lastWatched` where applicable).
     - PLAN_TO_WATCH shows → no viewing, because the derived status is already PLAN_TO_WATCH.
3. Run `recomputeDrama` for every drama, then **compare**. The script fails, rolls back and lists the titles if any of these differ from before:
   - the count of each `status`;
   - each drama's `status`;
   - each drama's `lastWatched`.
4. Safe to re-run: skip any drama that already has viewings.

## Backup format v2

- `exportLibrary` writes `version: 2`, with `viewings: [{ …, episodes: [...] }]` nested under each drama.
- `importLibrary` accepts v1, converted through the same function as the migration, and v2.
- Validation:
  - episode numbers are positive and unique within a viewing;
  - statuses are valid;
  - `finishedAt` is not before `startedAt`;
  - at most one open viewing per season.
- The duplicate-handling policies are unchanged. "Replace" replaces a drama's viewings as a whole.

## 3.5 Cutover

- Switch the UI that exists at this point to the new actions. If Phase 4 is already done, that means its ActionBar and title page; otherwise:
  - The card status dropdown calls `setShowStatus`.
  - The details dialog's season dropdowns call `planSeason`, `startViewing`, `completeViewing`, `dropViewing` and `unplanSeason`.
- Remove `setSeasonStatus`, `setSeasonWatched`, `setDramaStatus` and `setDramaStatusAndLiked`. Keep the liked toggle as `setDramaLiked`.
- Library filters read season statuses from the viewings. Include `viewings` (without episodes) in the Library page query, plus a computed `progress` field (`{ seasonNumber, watched, total }`) for Watching shows.

## Tests

The current tests mock Prisma. These rules need a real SQLite database.
- **Spike first:** one test that applies the migrations to a temporary database (`DATABASE_URL=file:/tmp/…`, `prisma migrate deploy`) and runs an action against it.
- Options: the existing `vm` loader with a real client passed in for `@/lib/prisma`, or `tsx` as a dev dependency. Choose whichever works in under half a day.
- Cover:
  - each rule above;
  - two quick taps on the same `markEpisode` (one insert, same final state);
  - two concurrent `markEpisode` calls for consecutive episodes;
  - completion on the last episode, and undo after completion;
  - a rewatch creating a second viewing while the first stays unchanged;
  - every row of the `setShowStatus` table;
  - the migration on a copy of the real `dev.db`, with `--dry-run` and then for real (the comparison passes, and a re-run is a no-op);
  - a v1 backup imports to the same result as the migration;
  - v2 export, then import into an empty database, gives the same data.

## Manual checks

- [x] Run the migration on a copy of the real database before running it on the live one. (3 Dec 2026: dry run, real run and re-run on a fresh copy; same result as the live run.)
- [ ] Spot-check 10 shows, including multi-season ones: status, season badges and completion date all match what they were before.
- [ ] Changing status from the card and from season dropdowns can no longer leave the card showing a status that contradicts its season badges.

## Progress

The plan file has no task numbers before 3.5; these are the ones agreed at the start of the session.

- [x] 3.1 Schema, migration and real-database test helper (`7b748cb`)
- [x] 3.2 Rules in `src/lib/progress.ts` (`3c6d40e`)
- [x] 3.3 Server actions in `src/app/actions/progress.ts` (`f131fb3`)
- [x] 3.4 Add, backfill, completion date, replace match and backup v2 on viewings (`60e8f2f`)
- [x] 3.5 Cutover of the existing interface (`33873a7`, badges `56d6157`)
- [x] 3.6 `scripts/migrate-history.ts`, wired into deploy (`806e109`)
- [ ] Manual checks (above)

## Session notes

### 2 December 2026

Branch `v2-phase-3`, based on `main` (Phases 0–2). Not merged. `npm run verify` passes: 127 tests, lint, tsc, `prisma validate` and the build. The live `dev.db` was only ever read (copied with SQLite's backup API, read-only); it still has 7 migrations and no `Viewing` table.

**Owner's decisions (2 Dec 2026)**
1. `lastWatched` is the **latest** completion (rule 4), not the first (Phase 1.3). Earlier completions stay on their own viewings.
2. Rule 3 tie-break: with no Watching or planned season, the **highest-numbered season's status** decides, instead of "Completed beats Dropped". Otherwise choosing Dropped on a show with S1 completed would show Completed, failing this phase's own manual check.
3. When a title's season choices disagree with its stored status (the card dropdown was used afterwards), the migration applies `setShowStatus` logic on top so the status is kept. The same applies to version 1 backups.
4. A Dropped show's date moves onto its Dropped viewing and `lastWatched` is cleared (only Completed viewings set it). The migration reports these as expected changes.

**Done**
- **3.1:** `Viewing` and `EpisodeWatch` as in the plan, plus the optional partial unique index `Viewing_one_open_per_season` (hand-written SQL). `prisma migrate dev --create-only` against a migrated copy produced an empty migration, so there is no drift.
  - Test spike: `scripts/support/real-db.mjs` applies the migrations once per test process with `prisma migrate deploy` into a temporary file and copies it for each test. Node 26 runs the generated client and `src/lib` modules directly, so no `tsx` was needed. `verify` passes `--disable-warning=MODULE_TYPELESS_PACKAGE_JSON` to hide Node's notice about `.ts` files without `"type": "module"`.
  - Interactive transactions on the better-sqlite3 adapter run one at a time, so in-transaction checks can't race within the server.
- **3.2:** `src/lib/progress-rules.ts` (pure; used by the browser too) and `src/lib/progress.ts` (database). They use relative `.ts` imports so the migration script runs under plain `node`. Every rule has tests, including a randomised test that `setShowStatus` always ends on the chosen status without breaking rule 1.
- **3.3:** all ten actions in the plan, plus `completeSeason` and `dropSeason` (see deviations). Each one is a single transaction, returns `ActionResult` and revalidates the layout.
- **3.4:**
  - Adding as Watched, and backfill, call `setShowStatus(COMPLETED)`: every aired season gets a Completed viewing (approximate). Backfill passes its month/year date (the highest season gets it).
  - Restoring a removed title applies the requested status on top of its history.
  - The Edit dialog's date edits the latest Completed viewing (`setCompletionDate` keeps its name).
  - Backups are version 2. Import accepts v1 (through `convertLegacyProgress`, the migration's function) and v2, with the plan's validation, reported as e.g. `Backup row 1 (“Title”): viewing 2: episode 3 appears twice`.
- **3.5:** the card dropdown, Suggest next and Browse use `setShowStatus` (Browse sets the like with `setDramaLiked`). The details dialog's season dropdowns use the season actions. Rewatch's Watch Again calls `startViewing(id, 1)`. The Library page includes viewings (without episodes) and `progress`. `setDramaStatus`, `setDramaStatusAndLiked`, `setSeasonStatus` and `setSeasonWatched` are removed.
- **3.6:** `node scripts/migrate-history.ts [--dry-run]`, also `npm run db:migrate-history`. `deploy-local.sh` runs it as step 4/6, after `prisma migrate deploy`.
- **Tests:** `library-recovery.test.mjs` moved from a hand-written fake Prisma to real databases. New: `progress.test.mjs`, `progress-actions.test.mjs`, `migrate-history.test.mjs`. The obsolete season compare-and-swap tests in `reliability.test.mjs` were removed; real-database tests replace them.
- **Migration on a copy of the real library** (328 titles; Phase 2 migrations applied to the copy first):
  - The dry run and the real run gave the same report: 225 titles converted, 103 Plan to Watch titles with nothing to record. That makes 227 viewings: 222 Completed, 1 Watching, 1 Plan to Watch, 3 Dropped, 2 of them rewatches.
  - Status counts are unchanged: 220 / 104 / 3 / 1. Every status and every other date matches.
  - Reconciled (decision 3): **A Shop for Killers** → S1 Completed, then S1 Plan to Watch (rewatch). **Men on a Mission** → S1 Completed, then S1 Dropped (rewatch). Both use season 1 because the copy has no `tmdbSeasons` yet.
  - Expected changes (decision 4): **beauty inside** (2024-12-01) and **哆啦A梦TV版** (2026-08-25).
  - Without a backup from today, the run was refused. A re-run did nothing.
  - `migrate-history.test.mjs` repeats all of this on a fresh read-only copy whenever the tests run.
- **Smoke test:** `next start` (production build) on port 3103 against the migrated copy. `/`, `/browse`, `/upcoming`, `/?status=WATCHING` and `/api/tmdb/show/…` returned 200 with no server errors. 208 cards show "Completed …", the same as before minus the two Dropped shows above.
- **Docs:** ARCHITECTURE (new "Watch history" section, backups, deploy, tests) and README (deploy, restore, tracking, backups). `data-sources-and-terms.md` already lists viewings and episodes as your own data, and no TMDB data was added, so it is unchanged.

**Deviations from the plan**
- **Branch name:** `v2-phase-3`, as in earlier phases.
- **Backup check:** looks in `DRAMA_BACKUP_DIR`, by default the iCloud Drive folder, not `~/DramaBackups`.
- **The migration runs once:** a successful run writes `Setting` `migration.history`, and later runs (every deploy) do nothing.
  - Without this, a show whose viewings you later delete would be rebuilt from the old columns on the next deploy.
  - Backups now export only the `streaming` setting, so the marker never reaches a backup.
- **Extra actions:** `completeSeason` and `dropSeason(dramaId, seasonNumber)`. The season dropdowns need "complete this season" even when it has no viewing, and `completeViewing` / `dropViewing` take a viewing ID. `completeViewing` and `dropViewing` accept only open viewings.
- **Dates:** `startedAt` and `finishedAt` are date-only values (local calendar date at UTC midnight), like `lastWatched`, so a show finished at 9 am AEDT doesn't show the previous day. That includes completion by the last episode: `finishedAt` is that day, not the exact `watchedAt` timestamp. `watchedAt` is a full timestamp.
- **markEpisode details:**
  - Episodes beyond the next one are refused ("Episode 3 is next"); use `setEpisodeProgress` to skip ahead.
  - With no open viewing, only episode 1 starts one.
  - A repeat tap within 10 minutes on the episode that completed a viewing returns that viewing instead of starting a rewatch.
- **Planned vs in progress:**
  - `planSeason` on a Watching season, and `setShowStatus(PLAN_TO_WATCH)`, put the viewing back to planned, keeping its episodes and start date.
  - `unplanSeason` also removes a started viewing with no episodes. With episodes, it asks you to drop or delete instead.
- **`setShowStatus` gaps the plan left open:**
  - Choosing the current status does nothing.
  - Completed/Dropped close every open viewing.
  - With nothing open, they record on the current season or the highest season with history, whichever is later, so the season that decides the status is the one that changes.
  - Watching resumes a planned season before starting a new one.
- **Clearing a finished season** in the details dialog asks, then calls `deleteViewing` on its latest viewing. Otherwise there is no way to undo a mistaken "Completed" before Phase 5's history screen.
- **Season badges:** shown only when they add to the show's status (several seasons, or a season that differs). Otherwise all 220 migrated Completed shows would have gained an "S1 watched" badge. As a result, the two reconciled shows lost their old "S1 watched" badge: their season 1 now shows the newer viewing.
- **`recomputeDrama`** writes only when the status or date changes, so `updatedAt` stays meaningful and an imported backup keeps its own.
- **Replace match** keeps the viewings: they're your tracking, not TMDB data. The old code cleared season progress.
- **The two Browse calls** (status, then like) are no longer one transaction. If the second fails, the error is shown and Retry repeats both; both are safe to repeat.

**Open items**
1. **Phase 2 deployed (done, 2 Dec 2026).** Main was deployed to the live app (predeploy backup taken; the three Phase 2 migrations were tried on a copy first), then "Refresh all titles" ran for all 328 titles with no failures. Every TMDB-linked title now has `tmdbSeasons` (37 with more than one season), so this branch can be deployed directly and multi-season shows get the right current season. Status counts were unchanged (220/104/3/1).
2. **Phase 3 deployed (done, 3 Dec 2026)** with `npm run deploy` from main (`07a3740`), after a dry run, real run and re-run on a fresh copy. Live result: 225 titles converted, 103 planned titles with nothing to record, 227 viewings (222 Completed, 1 Watching, 1 Plan to Watch, 3 Dropped, 1 rewatch). With `tmdbSeasons` filled, A Shop for Killers now gets S1 Completed + S2 Plan to Watch instead of an S1 rewatch; Men on a Mission keeps S1 Completed + S1 Dropped (rewatch). Checked against a snapshot taken just before: all 328 titles keep their status; every completion date matches except the two expected Dropped ones (beauty inside, 哆啦A梦TV版); every legacy watched season has a Completed viewing; all 208 `lastWatched` dates equal the latest Completed `finishedAt`; `/`, `/browse` and `/upcoming` return 200 with no server errors. Still to do by hand: manual checks 2 and 3 on a phone and desktop (the data side of check 2 is covered by the comparison above). To preview a future conversion on a copy:
   ```sh
   sqlite3 dev.db ".backup /tmp/drama-check.db"
   DATABASE_URL=file:/tmp/drama-check.db npx prisma migrate deploy
   DATABASE_URL=file:/tmp/drama-check.db npm run db:migrate-history -- --dry-run
   ```
3. **Phase 5:** episode buttons, Undo, the History tab and showing `progress` on cards. The server side is ready.
4. **Phase 6:** drop `watchedSeasons` and `seasonStatuses` (nothing reads or writes them, except v1 import and the migration), and the `migration.history` marker if wanted.
5. ~~`data-sources-and-terms.md` still names `~/DramaBackups`~~ fixed 3 Dec 2026.
6. Tick Phase 3 in the plans `README.md` once manual checks 2 and 3 pass.
7. `npm run verify` now runs `prisma generate` first. After merging Phase 3, verify failed 42 tests because the ignored `src/generated` client still had the Phase 2 schema (it's only regenerated by `npm ci`/`install`).
7. Earlier phases' open items still apply, in particular installing the real `com.drama.server` agent (Phase 0).
