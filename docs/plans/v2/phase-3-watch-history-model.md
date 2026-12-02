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

- [ ] Run the migration on a copy of the real database before running it on the live one.
- [ ] Spot-check 10 shows, including multi-season ones: status, season badges and completion date all match what they were before.
- [ ] Changing status from the card and from season dropdowns can no longer leave the card showing a status that contradicts its season badges.
