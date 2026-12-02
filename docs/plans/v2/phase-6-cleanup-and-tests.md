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

- [ ] `npm run verify` and `npm run e2e` pass.
- [ ] `npm run data:review` reports no TMDB-derived data older than 5 months.
- [ ] A v1 backup taken before Phase 3 still imports into a fresh v2 database.
- [ ] `grep -r "seasonStatuses\|watchedSeasons" src` finds only the v1 backup converter.
