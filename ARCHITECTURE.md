# My Dramas: architecture (v2)

A single-user drama tracker. Next.js 16 (App Router), React 19, Prisma 7 on SQLite, TMDB for show data. It runs on the owner's Mac and is reached over the home network. The v2 plan that produced this design is in [`docs/plans/v2/`](docs/plans/v2/README.md). Data sources, terms and retention are in [`docs/data-sources-and-terms.md`](docs/data-sources-and-terms.md).

```mermaid
flowchart TD
  Browser[Pages, cards and dialogs] -->|server actions| Actions[src/app/actions/*]
  Browser -->|navigation| Pages[Server pages]
  Pages --> DB[(SQLite via Prisma 7)]
  Actions --> DB
  Pages --> TMDB[TMDB request layer]
  Actions --> TMDB
  Pages -. after response .-> Refresh[Background refresh]
  Refresh --> TMDB
  Refresh --> DB
  TMDB --> API[api.themoviedb.org/3]
  Pages --> Wikidata[query.wikidata.org]
```

## Runtime and hosting

- **Rendering.** The root layout calls `connection()`, so every page renders per request. Slow parts (TMDB rails, availability, cast) stream behind their own Suspense boundaries. Cache Components is not enabled. There is no service worker; `app/manifest.ts` lets a phone add the app to its home screen.
- **Host.** The Mac laptop. The launchd agent `com.drama.server` (template in `scripts/launchd/`, installed by `scripts/launchd/install.sh`) runs `next start -H 0.0.0.0 -p 3000` with `NODE_ENV=production`, restarts it when it exits, starts at login, and logs to `.run/server.log`. The `com.drama.backup` agent runs `scripts/backup-db.sh` daily at 03:30. There is no development server in normal use.
- **Deploy.** `npm run deploy` (`scripts/deploy-local.sh`) stops at the first failure: back up the library, `npm ci`, `prisma migrate deploy`, `next build`, restart the service and wait for it to answer.
- **Access.** Home network only, with no authentication. Never port-forward it. Remote access would need a private network and authentication first.
- **Configuration** (`src/lib/env.ts`, checked once at startup by `src/instrumentation.ts`, which exits on failure):
  - `DATABASE_URL`: required; an absolute `file:/` path in production; the file must exist, because a new empty library would hide the real one.
  - `TMDB_API_KEY`: required outside tests.
  - `TMDB_API_BASE_URL`: optional; https, or http to localhost only. The end-to-end tests use it for their fake TMDB.
  - `WIKIDATA_DISABLED=1` (tests only) skips Wikidata requests.
  - `TMDB_FAULT_RATE` / `TMDB_FAULT_PATH` inject TMDB failures for manual testing.
  - `DRAMA_BACKUP_DIR` / `DRAMA_BACKUP_KEEP` for backups.

## Data model

`src/lib/prisma.ts` builds the Prisma client on `@prisma/adapter-better-sqlite3` with `fileMustExist: true`. The generated client is in `src/generated/prisma` (gitignored; `postinstall` runs `prisma generate`). Migrations are in `prisma/migrations`.

| Model | Holds |
|---|---|
| `Drama` | A library title: TMDB ID (unique, optional), titles, country and raw `originCountry`, overview, artwork, year, genres, `altTitles`, the TMDB season list `tmdbSeasons` (JSON), region-tagged availability `watchProviders` (JSON) with `watchProvidersSyncedAt`, airing data with `airingSyncedAt`, rating, liked, queue `sortOrder`, `removedAt` (soft removal), MyDramaList/AsianWiki IDs. `status` and `lastWatched` are **cached values derived from the watch history**. |
| `Viewing` | One watch-through of one season: status, `isRewatch`, `startedAt`/`finishedAt` (date-only), `episodeCount`, `datesApproximate`. |
| `EpisodeWatch` | One episode of a viewing: number (unique per viewing) and `watchedAt` (a timestamp, or null for "caught up, date unknown"). |
| `Person`, `DramaCredit` | Each library title's top 20 cast from TMDB `aggregate_credits`, by TMDB person ID, with character and billing order. |
| `PersonCache` | TMDB's actor-page response (`/person/{id}` with TV credits), with `fetchedAt`. |
| `Setting` | App-wide JSON by key: `streaming` = `{ region, providerIds }` (default AU with Netflix, Prime Video, Disney+, SBS On Demand, ABC iview, Rakuten Viki, iQIYI), and the internal `migration.history` marker. |

Removal is soft and reversible: active queries exclude `removedAt`. There is no permanent-delete flow.

The comma-separated `Drama.cast` names and the pre-v2 season columns `watchedSeasons`/`seasonStatuses` were dropped in Phase 6. The column-drop migration refuses to run on a database whose history was never converted (see README, "Restoring an old SQLite backup").

**Dates.** Date-only values (`lastWatched`, `startedAt`, `finishedAt`, air dates) are stored at UTC midnight of the Mac's local calendar date and shown with `timeZone: "UTC"` in `en-AU` order (`src/lib/date.ts`: `formatDateOnly`, `monthYearToDate`, `todayDateOnly`, `localDateString`). `toISOString()` is never used for "today", because during an Australian morning the UTC date is still yesterday. `watchedAt` is a full timestamp.

## Watch history and the derived status

The rules are in `src/lib/progress-rules.ts` (pure, also used in the browser) and `src/lib/progress.ts` (database; every function takes a transaction client). Each server action in `src/app/actions/progress.ts` is one transaction that writes and then calls `recomputeDrama`.

1. **One open viewing per season.** This is checked in the transaction and backed by the hand-written partial unique index `Viewing_one_open_per_season`.
2. **A season's status** is its most recent viewing's. `createViewing` keeps `createdAt` strictly increasing per drama, so there are no ties. A season with no viewings is unplanned.
3. **The show's status:**
   - no viewings → Plan to Watch;
   - any season Watching → Watching;
   - otherwise any season Plan to Watch → Plan to Watch;
   - otherwise the highest-numbered season decides, so finishing S1 and dropping S2 is Dropped.
4. **`lastWatched`** is the latest Completed `finishedAt`.
5. **Episodes.** The next episode is the highest watched plus 1. Marking the last episode (`episodeCount`, from `tmdbSeasons` and kept current while Watching) completes the viewing; an unknown count never does. `unmarkLatestEpisode(viewingId, expectedEpisode)` reopens a viewing its last episode completed. It refuses unless that episode is still the highest, so a repeated or late Undo never removes the wrong one.
6. **Idempotent marking.** An episode already recorded returns the current state, including a repeat tap within 10 minutes of the tap that completed a viewing. An episode beyond the next one is refused; Set episode… (`setWatchedThrough`) fills gaps without dates instead.
7. **Rewatches.** Starting or planning a season that has a Completed viewing creates a new viewing with `isRewatch`. The earlier one is kept.

**`setShowStatus`** (the action bar, card menus and quick-add buttons) works on the current season: the lowest one without a Completed viewing, or season 1.
- **Watching** starts the current season, or resumes a planned one.
- **Plan to Watch** plans it. Seasons in progress go back to planned and keep their episodes.
- **Completed / Dropped** close open viewings. With none open, Completed records every aired season without a completion, and Dropped records one viewing.
- **Watched** takes a `FinishChoice`: `today` (exact), `month` (approximate) or `unknown` (no date).
- Choosing the status the show already has does nothing.

The title page's season cards use `startViewing`, `planSeason`, `completeSeason`, `dropSeason` and `unplanSeason`. History uses `editViewing` and `deleteViewing`.

**Trackers.** `trackerFor` (pure) picks the season a "+1 Ep" button tracks and gives its last episode, episode count, next aired season and latest `watchedAt`. `episodeTrackers` loads them for Home and the Library. `EpisodeTracker` (`src/components/tracking/`):
- shows a tap at once and sends taps one at a time, in order, each naming its episode (counted in refs, so fast taps send 8, 9, 10…);
- on a failure, cancels the queued taps and shows the server's state again;
- refreshes the page once its queue is empty.

## Server actions

Action files are in `src/app/actions/`, and each starts with `"use server"`:

| File | Actions |
|---|---|
| `library.ts` | `addDramaFromTmdb`, `bulkCommitBackfill`, `removeDrama`, `restoreDrama`, `getRemovedDramas`, `setDramaRating`, `setDramaLiked`, `reorderPlanToWatch`, `moveDramaToTopOfQueue` |
| `progress.ts` | Watch history: `markEpisode`, `unmarkLatestEpisode`, `setWatchedThrough`, season and viewing actions, `setShowStatus` |
| `sync.ts` | `refreshLibrary`, `getRefreshTitles`, `replaceDramaMatch` |
| `backup.ts` | `exportLibrary`, `importLibrary` |
| `preferences.ts` | `saveStreamingPreferences` |
| `seasons.ts` | `getWatchingSeasons` (the Watching season picker) |
| `matches.ts` | `searchMatches` (Replace match), `searchBackfillCandidates` (Backfill; several queries per call, because a page runs its actions one at a time) |

Shared input checks and the columns of a new title are in `src/lib/library-write.ts`.

**Every action returns `ActionResult<T>`** (`src/lib/action-result.ts`): `{ ok: true, data }` or `{ ok: false, error }`. Production Next.js strips thrown error messages, so:
- validation and business failures throw `ActionError` inside `runAction`, and its message reaches the user;
- anything else is logged and returned as a generic message (Prisma's not-found and unique-constraint errors get specific wording);
- clients call `unwrap(result)`, and `useMutationFeedback().fail(retry, error)` shows the message with Retry.

**Adding never overwrites tracking data.** `addDramaFromTmdb` leaves an active title untouched and returns `alreadyInLibrary`. It checks before calling TMDB and again in the write transaction. A removed title is restored with the requested status and a fresh queue position. Backfill skips active titles and restores removed ones as Completed. Replacing a TMDB match keeps the viewings, rating, like and dates, and replaces the cast.

## TMDB request layer

- **Client.** `src/lib/tmdb.ts` owns the Axios client (10 s per attempt). `src/lib/tmdb-request.ts` wraps its adapter:
  - up to 3 attempts for network errors, timeouts, 5xx and 429, with exponential backoff and jitter (`Retry-After` capped at 10 s);
  - no retries for other 4xx; a 401 is logged once;
  - at most 8 requests in flight across the server.
- **One request per title.** Add, Backfill, refresh and Replace match fetch `/tv/{id}?append_to_response=aggregate_credits,alternative_titles,watch/providers` (`fetchTvBundle`). A reply missing an appended part counts as a failure. Lookups throw on failure, so stored data is never replaced with partial data.
- **Committing a refresh.** `syncDramaFromTmdb` (`src/lib/library-sync.ts`) writes metadata, availability, seasons, alternative titles, origin, cast and (for Watching titles) airing data in one transaction, only after the lookup succeeded. A successful empty provider list clears old availability. A stored title with no Latin letters takes TMDB's English name.
- **Failures stay local.**
  - A Browse card whose provider lookup failed shows "Availability unknown".
  - A title page's Where to watch fails on its own, with Retry.
  - A failed recommendation cast lookup only loses the "Features …" reason.
  - Pages whose main request fails say so, with Retry, instead of showing empty results.
- **Viki and iQIYI** (`src/lib/stand-ins.ts`). TMDB has no Australian data for them, so their US entries from the same response stand in, marked `region: "US"`. Stored JSON gets `standIns: "US"`. In Browse, selecting either queries `watch_region=US` and merges the pages.
- **Recommendations** (`src/lib/recommender.ts`) come from your top genres and the actors who appear most among the top-billed cast of your highly rated titles. Actors are matched to candidates by TMDB person ID.

**Caches.** Only successful responses are cached.

| Cache | Lifetime |
|---|---|
| Browse provider lookups (`catalog.ts`, in memory) | 6 h, at most 2,000 entries (`src/lib/lru-cache.ts`) |
| Home rails, upcoming, recommendations (`unstable_cache`) | 1 h |
| Browse pages (`unstable_cache`) | 10 min |
| Service list (`unstable_cache`) | 6 h |
| Genre list | 1 week |
| Actor pages (`PersonCache`) | 7 days fresh; served stale while refreshing; never served or kept past 6 months |
| Wikidata IDs | stored on `Person`/`Drama` and re-checked after 6 months; otherwise 1 week |

## Background refresh

Home and the Library call `after(() => startBackgroundRefresh(region))` (`src/lib/background-refresh.ts`). One run at a time, at least 10 minutes apart. Each run refreshes through `syncDramaFromTmdb`, oldest first within each group:

1. up to 10 Watching titles whose airing data is over 12 hours old;
2. up to 20 titles that need catching up: availability for another region, no Viki/iQIYI US lookup yet, or no cast;
3. up to 10 titles last synced over 30 days ago, removed titles included. This keeps all TMDB data well inside TMDB's 6-month limit while the app is in use.

Afterwards it deletes `PersonCache` rows over 6 months old and `Person` rows that no title credits. A failed title keeps its stored data. `npm run data:review` reports data age, cache sizes and the newest backup (read-only; `scripts/data-review.mjs`).

## Preferences on the server

Streaming preferences live in `Setting` `streaming`, shared by every device (`src/lib/streaming-preferences.ts`). On the first read with no row, an old per-browser cookie is moved into it unless it says US. Saving deletes the cookie. Stored availability is tagged with its region, and cards hide availability from another region until the background refresh catches up.

## Routes

| Route | What it is |
|---|---|
| `/` | Home: a hero with +1 Ep, then rails (Continue watching, New episodes this week, Up next, Recent on your services, Popular on your top two services, Premiering soon, Because you liked, Due for a rewatch). Empty rails are hidden; a failed rail shows Retry. |
| `/library` | The Library, filtered in the browser from URL state: status tabs (which include each season's status), services from stored availability, origin chips, sort, search, `?person=`. Plan to Watch has a reorder mode (dnd-kit, pointer and keyboard). Cards have +1 Ep (Watching) and a menu. |
| `/browse` | Browse, rendered on the server from the URL (`src/lib/browse-filters.ts`: services, origin, format, offer, genre, years, score, availability, hide, sort, q, page), so reloads and Back return the same view. |
| `/search` | Your library (title, original and alternative titles), then TMDB, with Watchlist / Watching / Watched. |
| `/title/[tmdbId]` | Title page: hero with the tracking buttons, Overview, Where to watch, Seasons, History (every viewing and its episodes), Cast, Similar. Library titles render from the database when TMDB fails. |
| `/person/[id]` | Actor page: your titles with them first, then their other TV, plus MyDramaList/AsianWiki links. |
| `/activity` | Episodes watched in the last 90 days by day, this month's totals, streak. |
| `/upcoming` | Premieres by date, and Date TBA. |
| `/settings` | My services; Advanced (watch region, Backup & recovery, Refresh library); About (credits). |
| `/api/discover` | Upcoming's paging. |

UI primitives are Base UI with shadcn-style components, Tailwind CSS 4 and Lucide icons. Design tokens are in `src/app/globals.css`. Shared media components are in `src/components/media/`, tracking in `src/components/tracking/`. One toast (`src/components/toast.tsx`) carries Undo and other actions. Controls are at least 44px. Images come from `image.tmdb.org` through Next Image.

## Backups

- **SQLite backups.** `npm run db:backup` (`scripts/backup-db.sh`) uses SQLite's online backup, checks the copy (`integrity_check`, at least one title) and keeps the newest 30. Copies go to iCloud Drive `DramaBackups`, or `DRAMA_BACKUP_DIR`. The daily agent can create files in iCloud Drive but not prune them; runs from Terminal (and every deploy) prune.
- **JSON export, version 2** (`src/app/actions/backup.ts`). Every title, including removed ones, with its viewings and episodes nested (`src/lib/backup-viewings.ts`), plus the `streaming` setting. Cast, actor pages and link IDs are not included: refresh rebuilds them.
- **Import** validates everything before one transaction and reports problems by row and title. Duplicates (by ID or TMDB ID) are skipped or replaced as a whole. `status` and `lastWatched` are derived again.
- **Version 1 backups** convert their season fields to viewings through `src/lib/backup/v1.ts`, which uses the same rules as the Phase 3 migration.

## Verification

- **`npm run verify`** runs `prisma generate`, the Node tests (`scripts/*.test.mjs`), ESLint, TypeScript, `prisma validate` and a production build into `.next-verify`, so it never touches the running service's `.next`.
  - Tests that need a database use real SQLite files: `scripts/support/real-db.mjs` applies the migrations once per test process and copies the result for each test.
  - Modules with `@/` imports are loaded through a `vm` loader with an explicit dependency map. A new import needs an entry, or the test fails with `Unexpected dependency`. `scripts/support/actions.mjs` loads every action file with one map.
- **`npm run e2e`** builds into `.next-e2e` and runs Playwright (`playwright.config.ts`, `e2e/`) on a phone viewport (Chromium with the iPhone 13's screen and touch) and a desktop one. It is not part of `verify`.
  - `e2e/server.mjs` seeds a temporary database from `e2e/fixtures.mjs` (made-up shows). It refuses any other path.
  - It starts a fake TMDB on 127.0.0.1 (`e2e/fake-tmdb.mjs`) and runs `next start` against both. Every test reseeds the database.
  - The journeys: search and add as Watching, +1 three times and Undo, finishing a season, starting a rewatch, Browse filters after a reload, the Library's Watching tab with a service filter, keyboard reordering, and export then import into an empty database.
- **Still manual:** real touch on a phone, and the checks in each phase file.
