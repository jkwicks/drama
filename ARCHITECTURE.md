# Drama application architecture

## Runtime

Next.js 16 App Router runs React 19 server and client components. The root layout calls `connection()` (so every page renders per request), loads the streaming preferences from the `Setting` table, and renders shared Library / Browse / Upcoming navigation with Add Drama. Pages and client URL hooks have Suspense boundaries and loading skeletons.

```mermaid
flowchart TD
  UI[Client boards, cards and dialogs] --> Actions[Validated server actions]
  UI --> API[Route handlers]
  Pages[Server pages] --> DB[Prisma 7 / better-sqlite3]
  Actions --> DB
  Actions --> TMDB[Axios TMDB client]
  API --> DB
  API --> TMDB
  DB --> SQLite[Persistent SQLite file]
  TMDB --> External[api.themoviedb.org/3]
```

## Hosting and configuration

The Mac laptop is the host. A launchd agent (`com.drama.server`, template in `scripts/launchd/`) runs `next start -H 0.0.0.0 -p 3000` from the repo, restarts it if it exits, and logs to `.run/server.log`. `scripts/deploy-local.sh` runs these steps, stopping at the first failure:

1. back up the library;
2. `npm ci`;
3. `prisma migrate deploy`;
4. `npm run db:migrate-history` (Phase 3; does nothing once the history has been converted);
5. build;
6. restart the service.

Access is limited to the home network; there is no authentication.

`src/lib/env.ts` validates configuration. `src/instrumentation.ts` calls it once at server start through `instrumentation-node.ts`, which exits the process on failure. Next.js would otherwise log a failing `register()` and keep serving 500s. The checks are:

- `DATABASE_URL` is required and must be an absolute `file:/` path in production;
- the database file must exist;
- `TMDB_API_KEY` is required outside tests.

`src/lib/prisma.ts` and `src/lib/tmdb.ts` read their settings through the same module.

Backups: `scripts/backup-db.sh` (`npm run db:backup`) uses SQLite's online backup, verifies the copy and keeps 30. The `com.drama.backup` agent runs it daily into iCloud Drive. That agent can't prune there, because of macOS privacy controls; runs from Terminal can.

## Data and mutations

`src/lib/prisma.ts` constructs Prisma Client using `@prisma/adapter-better-sqlite3` with `fileMustExist: true`, so a wrong path fails instead of creating an empty library. Generated code lives in `src/generated/prisma` (gitignored; `postinstall` runs `prisma generate`); migrations live in `prisma/migrations`. The CLI loads `.env` through `prisma.config.ts`.

The `Drama` model contains a unique optional TMDB ID; titles/country/overview/artwork; genres and cast names; watch status, rating, liked and completion date (`status` and `lastWatched`, both cached values derived from the watch history, see below); ordering; airing signals; region-tagged streaming JSON and sync timestamps; the pre-Phase 3 season columns `watchedSeasons` and `seasonStatuses` (no longer read or written; dropped in Phase 6); the TMDB season list (`tmdbSeasons`, JSON, season 0 excluded, unknown episode counts as null; `src/lib/tmdb-seasons.ts`); alternative titles (`altTitles`, pipe separated) and the raw `originCountry`; creation/update timestamps; and a nullable `removedAt`.

`Person` (TMDB person ID, name, photo, `fetchedAt`) and `DramaCredit` (drama, person, character, billing order, episode count) hold each title's top 20 cast from `aggregate_credits`. A title's credits are replaced as a whole, with the Person rows upserted, in the same transaction as the rest of its TMDB write. `Drama.cast` (top 5 names) stays filled until Phase 6.

`Viewing` (one watch-through of one season: status, `isRewatch`, `startedAt`/`finishedAt` as date-only values, `episodeCount`, `datesApproximate`) and `EpisodeWatch` (episode number, `watchedAt` timestamp or null for "caught up, date unknown"; unique per viewing) hold the watch history. A hand-written partial unique index, `Viewing_one_open_per_season`, allows one planned or watching viewing per season. See **Watch history** below.

`Setting` holds app-wide preferences as JSON by key. `streaming` (`src/lib/streaming-preferences.ts`) is `{ region, providerIds }`, defaulting to AU. On the first read with no row, a pre-Phase 2 per-browser cookie is moved into it unless that cookie is set to the US; saving deletes the cookie. `migration.history` records when `scripts/migrate-history.ts` converted the old season columns; it is not exported. Active queries exclude removed records. Removal is reversible. There is no permanent removal flow.

**Server actions return results.** Every action in `src/app/actions.ts` returns `ActionResult<T>` (`src/lib/action-result.ts`): `{ ok: true, data }` or `{ ok: false, error }`. Next.js strips the message from errors thrown by production server actions, so actions never let one escape:

- Validation and business failures throw `ActionError` inside `runAction`. Its message is written for the user and is returned as is, e.g. "Backup row 12 (“Title”): invalid date in lastWatched".
- Anything else is logged on the server and returned as a generic message. Prisma's "record not found" and "unique constraint" errors get specific wording.
- Clients call `unwrap(result)` inside their existing try/catch. `useMutationFeedback().fail(retry, error)` shows the message with a Retry button; a thrown non-`ActionError` means the server couldn't be reached.

**Adding never overwrites tracking data.**

- `addDramaFromTmdb` leaves an active title untouched and returns `{ alreadyInLibrary: true, id, status }`. It checks before calling TMDB, then again inside the write transaction.
- A removed title is restored with the requested status and a fresh `sortOrder` (end of queue, or top with `topOfQueue`), computed in the same transaction. It keeps its stored metadata and completion date.
- `bulkCommitBackfill` skips active titles (`skippedIds`). It restores removed ones as Completed with the entered date, or keeps their old date if none is entered.
- `/api/tmdb/search` adds each result's active library record, so Quick Add and Backfill show "In library" before you tap anything.

**Completion dates.** `lastWatched` is the latest `finishedAt` among Completed viewings (Phase 3; it was the first completion before). Earlier completions stay on their own viewings. Edit's completion date changes the latest Completed viewing. Browse sets a like separately (`setDramaLiked`), only when its button carries one, so "Plan to Watch" keeps a like.

**Date-only values** (completion dates, air dates) are stored as UTC midnight and shown with `timeZone: "UTC"` through `src/lib/date.ts`, in day-month order (`en-AU`):

- `formatDateOnly` formats them.
- `monthYearToDate` builds the first of a month.
- `todayDateOnly` turns the Mac's local calendar date into a date-only value.
- `localDateString` gives "today" for TMDB date queries.

`toISOString()` is never used for "today", because the UTC date is still yesterday during an Australian morning.

Status/rating/likes and season updates use validated server actions and mutation feedback. Each watch-history action is one transaction (see **Watch history**). Plan-to-watch sorting uses a transaction and dnd-kit pointer/keyboard sensors; only its dedicated handle suppresses touch scrolling.

Replacing a TMDB match enriches strictly before updating metadata. User status/rating/likes/date and the watch history survive; old airing signals reset. The unique TMDB constraint rejects a collision with another record. Completion dates can be corrected or cleared independently.

Backup export (version 2) serializes every record, including removed titles, with each drama's viewings and their episodes nested under it (`src/lib/backup-viewings.ts`); the old season columns are left out, and `status`/`lastWatched` are derived again on import. Version 1 backups import through `convertLegacyProgress`, the same conversion as the migration. Import validates its version, field types, enums, bounds, dates and duplicate identities before a transaction. A problem is reported with its row number and title. Viewings are checked too: valid statuses and season numbers, positive episode numbers unique within a viewing, `finishedAt` not before `startedAt`, and at most one open viewing per season. Duplicates match by ID or TMDB ID and can be skipped or replaced; "Replace" replaces a drama's viewings as a whole. Transaction failures roll back the batch. The export includes the streaming `Setting` row as an optional `settings` field (validated; unknown keys are rejected). Cast credits are not exported: refresh rebuilds them.

The former unused `TMDBConfig` model is removed by the recovery migration. TMDB credentials come only from `TMDB_API_KEY`.

## TMDB and availability

`src/lib/tmdb.ts` owns the server-side Axios client (10-second timeout per attempt). Its adapter is wrapped by `src/lib/tmdb-request.ts`, so every request gets up to 3 attempts for network errors, timeouts, 5xx and 429 (exponential backoff with jitter, `Retry-After` capped at 10 s), never retries other 4xx, logs a 401 once, and is limited to 8 requests in flight across the server. `TMDB_FAULT_RATE` injects 503s into per-title provider lookups for testing.

Add, backfill, refresh and replace match fetch each title with **one request**: `/tv/{id}?append_to_response=aggregate_credits,alternative_titles,watch/providers` (`fetchTvBundle`). A reply missing an appended part counts as a failure. Strict enrichment propagates failures; successful empty provider results clear old availability. `src/lib/library-sync.ts` (`syncDramaFromTmdb`) commits a refresh: metadata, availability, seasons, alternative titles, origin, cast and (for Watching titles) airing data in one transaction, only after the lookup succeeded. A stored title with no Latin letters takes TMDB's English name when there is one.

Failures stay local. Browse settles each provider lookup separately: a failure gives `providers: null` ("Availability unknown"), and the availability filter keeps those titles. Show details fetches availability separately from details and cast, so its failure gives `watchProviders: null` with `providersError`. A failed recommendation cast lookup only drops the "Features …" reason. Search, catalog, discovery and recommendation APIs still return error responses when their main request fails, so clients can retry rather than presenting outages as empty results.

**Background refresh** (`src/lib/background-refresh.ts`): the Library page calls `after(() => startBackgroundRefresh(region))`. A run refreshes up to 10 Watching titles with `airingSyncedAt` over 12 hours old, then up to 20 titles whose availability is for another region (legacy arrays count as US) or that have no credits, oldest first, through `syncDramaFromTmdb`. A module-level promise allows one run at a time, and runs start at least 10 minutes apart.

Provider caches are keyed by show and region, expire after six hours, and cache only successful responses. The recommender's genre cache keeps only successful responses and expires after a week. Streaming preferences choose region/provider IDs via TMDB lists. Stored provider JSON includes region; legacy arrays represent US. Cards hide availability for a mismatched region until refreshed.

Refresh clients fetch the active title list and invoke the strict refresh action one title at a time. Progress and failures update after each response; retry targets failed IDs only. Each title is one TMDB request, committed by `syncDramaFromTmdb` only after it succeeds. Closing the dialog leaves its mounted refresh running; leaving the Library page stops further client-driven requests after the current invocation's lifecycle.

## Routes and UI

- `/`: server-loaded active library; independent country/status filters, counts, search and sorting; secondary library tools.
- `/browse`: paginated catalog, country/format/availability/sort/search controls. Locally empty filtered pages retain pagination.
- `/upcoming`: date-ordered premieres and a separate Date TBA view using upstream pagination.
- `/api/tmdb/search`, `/api/tmdb/show/[tmdbId]`: search and expanded show details, including region, score, synopsis, cast and seasons.
- `/api/catalog`, `/api/discover`, `/api/recommendations`: discovery/catalog/recommendation data.
- `/api/streaming`: region and provider options.

URL state uses Next's native History API integration with `useSearchParams`; it preserves unrelated parameters and avoids server requests for local filters. Pages wrap consumers in Suspense. Library ordering is available only when the full plan-to-watch list is visible. Discovery dismissals live in browser local storage with a reset action.

UI primitives use **Base UI (`@base-ui/react`)**, with shadcn-style components, Tailwind CSS 4 and Lucide icons. Poster images use Next Image and the allowed TMDB image host. The application has no authentication or multi-user isolation; restrict access externally. It requires persistent writable SQLite storage.

## Verification

Regression checks execute actual modules with isolated TMDB/database dependencies and cover failure preservation, backfill retries, paging, stale requests and validation. Watch-history, recovery and migration tests (`progress*.test.mjs`, `library-recovery.test.mjs`, `migrate-history.test.mjs`) run against real SQLite files: `scripts/support/real-db.mjs` applies the migrations once per test process with `prisma migrate deploy`, copies the result for each test, and uses the real Prisma client (Node runs the generated client and `src/lib` modules directly). Modules with `@/` imports still go through the `vm` loader with an explicit dependency map. `migrate-history.test.mjs` also runs the script on a read-only copy of the library named in `.env`, when there is one. `npm run verify` runs the tests, ESLint, TypeScript, Prisma validation and a production build into `.next-verify`. Using a separate folder means it can't disturb the running service. `scripts/env.test.mjs` covers configuration checks, and `scripts/backup-db.test.mjs` runs the backup script against throwaway databases. Physical mobile touch verification remains manual.

## Watch history (Phase 3)

Rules live in `src/lib/progress-rules.ts` (pure, also used by the browser) and `src/lib/progress.ts` (database; every function takes the transaction client). Server actions are in `src/app/actions/progress.ts`; each one is a single transaction that writes and then calls `recomputeDrama`.

1. **One open viewing per season**, checked in the transaction and backed by the partial unique index.
2. **A season's status** is its most recent viewing's (latest `createdAt`; `createViewing` keeps `createdAt` strictly increasing per drama, so there are no ties). No viewings: unplanned.
3. **The show's status:** no viewings → Plan to Watch; any season Watching → Watching; else any Plan to Watch → Plan to Watch; else the highest-numbered season decides, so a show dropped after finishing season 1 is Dropped.
4. **`lastWatched`:** the latest Completed `finishedAt`.
5. **Episodes:** the next episode is the highest watched plus 1. Marking episode `episodeCount` (from `tmdbSeasons`, kept current while Watching) completes the viewing; an unknown count never does. Undo (`unmarkLatestEpisode`) reopens a viewing that its last episode completed.
6. **Idempotent marking:** an episode already recorded returns the current state, including a repeat tap within 10 minutes of the tap that completed the viewing. An episode beyond the next one is refused.
7. **Rewatches:** starting or planning a season that has a Completed viewing creates a new viewing with `isRewatch`.

`setShowStatus` (the card dropdown) works on the current season: the lowest without a Completed viewing (from `tmdbSeasons` plus seasons with viewings), or season 1. Watching starts it, or resumes a planned season. Plan to Watch plans it; seasons in progress go back to planned, keeping their episodes. Completed and Dropped close open viewings; with none open, Completed records every aired season without a completion (approximate dates), and Dropped records one viewing on the current season or the highest season with history, whichever is later. If a closed status still isn't on top, it is recorded on the highest season. Choosing the status the show already has does nothing. The season dropdowns in Show details use `planSeason`, `startViewing`, `completeSeason`, `dropSeason` and `unplanSeason`; clearing a finished season asks, then deletes its latest viewing.

The Library page loads viewings (no episodes) and a `progress` field (`{ seasonNumber, watched, total }`) for Watching titles. Cards show season badges only when they add to the show's status (several seasons, or a season whose status differs). Status filters include each season's status.

`scripts/migrate-history.ts` (`npm run db:migrate-history`, `--dry-run`) converted the old season columns through `convertLegacyProgress`: one viewing per season entry, or one season-1 viewing for a non-planned show; when the entries disagreed with the stored status, `setShowStatus` logic was applied on top; `lastWatched` went to the highest Completed viewing (or the highest Dropped one). It runs in one transaction, compares status counts and every status and date, rolls back on any difference, needs a backup from today for a real run, and records `Setting` `migration.history` so later runs do nothing.
