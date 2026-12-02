# Drama application architecture

## Runtime

Next.js 16 App Router runs React 19 server and client components. The root layout loads streaming preferences from an HTTP-only cookie and renders shared Library / Browse / Upcoming navigation with Add Drama. Pages and client URL hooks have Suspense boundaries and loading skeletons.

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
4. build;
5. restart the service.

Access is limited to the home network; there is no authentication.

`src/lib/env.ts` validates configuration. `src/instrumentation.ts` calls it once at server start through `instrumentation-node.ts`, which exits the process on failure. Next.js would otherwise log a failing `register()` and keep serving 500s. The checks are:

- `DATABASE_URL` is required and must be an absolute `file:/` path in production;
- the database file must exist;
- `TMDB_API_KEY` is required outside tests.

`src/lib/prisma.ts` and `src/lib/tmdb.ts` read their settings through the same module.

Backups: `scripts/backup-db.sh` (`npm run db:backup`) uses SQLite's online backup, verifies the copy and keeps 30. The `com.drama.backup` agent runs it daily into iCloud Drive. That agent can't prune there, because of macOS privacy controls; runs from Terminal can.

## Data and mutations

`src/lib/prisma.ts` constructs Prisma Client using `@prisma/adapter-better-sqlite3` with `fileMustExist: true`, so a wrong path fails instead of creating an empty library. Generated code lives in `src/generated/prisma` (gitignored; `postinstall` runs `prisma generate`); migrations live in `prisma/migrations`. The CLI loads `.env` through `prisma.config.ts`.

The `Drama` model contains a unique optional TMDB ID; titles/country/overview/artwork; genres and cast; watch status, rating, liked and completion date; ordering; airing signals; region-tagged streaming JSON and sync timestamps; watched-season numbers; creation/update timestamps; and a nullable `removedAt`. Active queries exclude removed records. Removal is reversible. There is no permanent removal flow.

**Server actions return results.** Every action in `src/app/actions.ts` returns `ActionResult<T>` (`src/lib/action-result.ts`): `{ ok: true, data }` or `{ ok: false, error }`. Next.js strips the message from errors thrown by production server actions, so actions never let one escape:

- Validation and business failures throw `ActionError` inside `runAction`. Its message is written for the user and is returned as is, e.g. "Backup row 12 (“Title”): invalid date in lastWatched".
- Anything else is logged on the server and returned as a generic message. Prisma's "record not found" and "unique constraint" errors get specific wording.
- Clients call `unwrap(result)` inside their existing try/catch. `useMutationFeedback().fail(retry, error)` shows the message with a Retry button; a thrown non-`ActionError` means the server couldn't be reached.

**Adding never overwrites tracking data.**

- `addDramaFromTmdb` leaves an active title untouched and returns `{ alreadyInLibrary: true, id, status }`. It checks before calling TMDB, then again inside the write transaction.
- A removed title is restored with the requested status and a fresh `sortOrder` (end of queue, or top with `topOfQueue`), computed in the same transaction. It keeps its stored metadata and completion date.
- `bulkCommitBackfill` skips active titles (`skippedIds`). It restores removed ones as Completed with the entered date, or keeps their old date if none is entered.
- `/api/tmdb/search` adds each result's active library record, so Quick Add and Backfill show "In library" before you tap anything.

**Completion dates.**

- Status and season actions fill in `lastWatched` only when it is empty, as part of the write's `where` clause. A rewatch therefore keeps the first completion date; Edit can still change it.
- Clearing the last season entry leaves the show's status unchanged.
- `setDramaStatusAndLiked` changes `liked` only when given one, so Browse's "Plan to Watch" keeps a like.

**Date-only values** (completion dates, air dates) are stored as UTC midnight and shown with `timeZone: "UTC"` through `src/lib/date.ts`, in day-month order (`en-AU`):

- `formatDateOnly` formats them.
- `monthYearToDate` builds the first of a month.
- `todayDateOnly` turns the Mac's local calendar date into a date-only value.
- `localDateString` gives "today" for TMDB date queries.

`toISOString()` is never used for "today", because the UTC date is still yesterday during an Australian morning.

Status/rating/likes and season updates use validated server actions and mutation feedback. Season completion uses compare-and-swap retries to prevent lost changes. Plan-to-watch sorting uses a transaction and dnd-kit pointer/keyboard sensors; only its dedicated handle suppresses touch scrolling.

Replacing a TMDB match enriches strictly before updating metadata. User status/rating/likes/date survive; old season and airing signals reset. The unique TMDB constraint rejects a collision with another record. Completion dates can be corrected or cleared independently.

Backup export serializes every record, including removed titles. Import validates its version, field types, enums, bounds, dates and duplicate identities before a transaction. A problem is reported with its row number and title. Duplicates match by ID or TMDB ID and can be skipped or replaced. Transaction failures roll back the batch. Browser settings are not part of the export.

The former unused `TMDBConfig` model is removed by the recovery migration. TMDB credentials come only from `TMDB_API_KEY`.

## TMDB and availability

`src/lib/tmdb.ts` owns server-side Axios requests with a 10-second timeout. Strict enrichment propagates failures; successful empty provider results clear old availability. Search, catalog, discovery and recommendation APIs return error responses so clients can retry rather than presenting outages as empty results.

Provider caches are keyed by show and region, expire after six hours, and cache only successful responses. Genre caches also retain only successful responses. Streaming preferences choose region/provider IDs via TMDB lists. Stored provider JSON includes region; legacy arrays represent US. Cards hide availability for a mismatched region until refreshed.

Refresh clients fetch the active title list and invoke the strict refresh action one title at a time. Progress and failures update after each response; retry targets failed IDs only. Metadata, providers and airing signals commit together only after all required lookups succeed. Closing the dialog leaves its mounted refresh running; leaving the Library page stops further client-driven requests after the current invocation's lifecycle.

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

Regression checks execute actual modules with isolated TMDB/database dependencies and cover failure preservation, backfill retries, paging, stale requests, validation and concurrent season changes. Recovery tests exercise imports, duplicate policies, rollback, removal and metadata correction. `npm run verify` runs the tests, ESLint, TypeScript, Prisma validation and a production build into `.next-verify`. Using a separate folder means it can't disturb the running service. `scripts/env.test.mjs` covers configuration checks, and `scripts/backup-db.test.mjs` runs the backup script against throwaway databases. Physical mobile touch verification remains manual.

Individual watch sessions and episode progress are not currently modeled: season completion and one `lastWatched` date are the implemented tracking features. Queue item 22 was previously marked complete, but that does not describe the current schema.

Season statuses are stored as a validated JSON map in Drama.seasonStatuses, with legacy watchedSeasons merged as completed and synchronized on every season update. Compare-and-swap checks both fields; completion updates lastWatched, while planning preserves it. Status filters include individual season statuses; one title can appear in several filters. Backup import/export supports statuses and old backups; TMDB replacement clears them.
