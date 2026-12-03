# My Dramas

A personal K-drama and C-drama library with TMDB search, ratings, likes, watch status, season and episode history, streaming preferences, recommendations and upcoming premieres. Built with Next.js 16, React 19, Base UI, Tailwind CSS 4, Prisma 7 and SQLite.

## Local setup

Use Node.js 20.19+ or a supported newer LTS release and npm. Install dependencies with `npm ci`.

Create `.env` in the project root:

```dotenv
DATABASE_URL="file:/absolute/path/to/drama/dev.db"
TMDB_API_KEY="your-tmdb-api-key"
```

Obtain an API key from your TMDB account settings. The key remains on the server. Keep `.env`, database files and backups private.

Configuration is checked when the server starts (`src/lib/env.ts`, run from `src/instrumentation.ts`). The server prints the problem and exits instead of starting if:

- `DATABASE_URL` is missing, isn't a `file:` URL, or (in production) isn't an absolute path;
- the database file doesn't exist;
- `TMDB_API_KEY` is missing; or
- `TMDB_API_BASE_URL` is set to anything but an https URL or a local http one. Leave it unset: only the end-to-end tests use it, for their fake TMDB.

A missing database file is never created: an empty new library would hide the real one.

`npm ci` runs `prisma generate` automatically (`postinstall`). npm only runs dependency install scripts listed under `allowScripts` in `package.json`. After upgrading `better-sqlite3`, `prisma`, `@prisma/engines` or `unrs-resolver`, approve the new version with `npm install-scripts approve <pkg>`.

```sh
npx prisma migrate deploy   # back up first: npm run db:backup
npm run deploy              # build and (re)start the service on http://localhost:3000
```

This is a personal app with no account or authentication layer. It is meant for the home network only: **never port-forward it**.

## Running on the Mac (production)

The app runs as a launchd service (`com.drama.server`). The service runs `next start -H 0.0.0.0 -p 3000` from this folder with `NODE_ENV=production`, restarts automatically if it stops, and starts at login. Logs go to `.run/server.log`.

- **First install:** `npm ci && npm run build && scripts/launchd/install.sh`. This installs and loads both the server and the daily backup agent in `~/Library/LaunchAgents`.
- **Deploy a change:** `npm run deploy` (`scripts/deploy-local.sh`). It stops at the first failure:
  1. backs up the library;
  2. runs `npm ci`;
  3. runs `prisma migrate deploy`;
  4. runs `npm run build`;
  5. restarts the service and waits until it answers.

  Pages may error for about a minute while it installs and builds.
- **Stop, start, restart, check:** there is no separate development server; this service is the only way the app runs.

  ```sh
  npm run deploy                                             # after code changes: back up, migrate, build, restart
  launchctl kickstart -k gui/$(id -u)/com.drama.server       # restart without rebuilding (e.g. after editing .env)
  launchctl bootout gui/$(id -u)/com.drama.server            # stop (it starts again at next login)
  scripts/launchd/install.sh server                          # start again after a stop
  launchctl print gui/$(id -u)/com.drama.server | grep -E 'state|pid'   # status
  tail -f .run/server.log                                    # logs
  scripts/launchd/install.sh uninstall                       # remove the server and backup agents for good
  ```

  A plain restart serves the existing `.next` build, so code changes need `npm run deploy`. `npm run dev` is not used; it would clash with the service on port 3000.
- **Phone access:** `http://<mac-ip>:3000`. Reserve the Mac's IP address in the router's DHCP settings so bookmarks keep working. The app is reachable while the Mac is awake. To keep it serving with the display off, turn on System Settings › Battery › Options › "Prevent automatic sleeping on power adapter when the display is off". A closed lid still sleeps the Mac unless an external display is connected.

The plist templates live in `scripts/launchd/`. `install.sh` fills in this folder's path and the path to `node`, so re-run it after moving the repo or changing Node installs.

## Using the library

**Finding your way around.** On a desktop, the top bar has Home, Library, Browse, Upcoming, a search field and Settings. On a phone, the bottom tabs are Home, Library, Search and Upcoming, with Browse and Settings in the top bar. Add the app to your phone's home screen to open it full-screen.

- **Home** is rows of shows: Continue watching, New episodes this week, Up next in your queue, Recent on your services, Popular on your top two services, Premiering soon, Because you liked …, and Due for a rewatch. Empty rows are hidden. A row that can't load says so with Retry, and the rest of the page still works. "See all" opens Browse or the Library with the same filters. "Recent on your services" is approximate: TMDB doesn't say when a show was added to a service.
- **Title pages** (`/title/…`) replace the old details pop-up. Tracking buttons (Watchlist, Watching, Watched, Like, a 1–10 rating) work whether or not the show is in your library. Below: Overview (with MyDramaList and AsianWiki links where Wikidata has them), Where to watch (your services first, marked "Yours"; "Watch" opens TMDB's watch page, since TMDB has no prices or direct links into apps), Seasons (each season's status, for shows in your library), Cast (tap an actor) and Similar. The "⋯" menu has Edit / replace match and Remove (with Undo).
- **Actor pages** show their details, the shows of theirs in your library, and their other TV (talk and variety shows and one- or two-episode appearances are behind "Show all"). "Show in my library" filters the Library to their shows.
- **Browse** has a row of your services, origin chips (Korean, Mainland China, Taiwan, Hong Kong), All formats and offer type, and a Filters drawer (genre, years, minimum TMDB score, "Not on my services", "Hide titles in my library"). Everything is in the URL, so a view can be bookmarked and Back returns to it. "Load more" adds the next page. Search results can only be filtered within each page TMDB returns.
- **Library** has status tabs, a row of services (counted from each title's stored availability), origin chips, sort and search, all in the URL. To reorder Plan to Watch, choose the Plan to Watch tab and tap Reorder (it says when it isn't available). Focus a handle, press Space, move with arrows, then Space to drop or Escape to cancel. Each card's menu changes its status, moves it to the top of the queue, or opens Edit / remove. The Library's "⋯" menu has "Add titles you've watched" (backfill).
- **Search** finds titles in your library (by title, original title or other titles) and on TMDB, with quick Watchlist, Watching and Watched buttons.
- **Settings** › My services picks your services. Advanced has the watch region (default Australia), Backup & recovery and Refresh library. About has the TMDB and JustWatch credits.
- **Viki and iQIYI** have no Australian data on TMDB, so their US listings stand in. They're in the default services (a saved selection isn't changed, so tick them in Settings if needed) and show with a small "US" marker; title pages list them under "Probably available (US listing)". Viki licenses shows region by region, so a US listing means probably, not certainly.
- Adding never changes a title you already track: you see "Already in your library (…)" and nothing is written. Adding a removed title restores it, keeping its rating, like and completion date.
- Every season you watch is recorded as a viewing, and a rewatch is a new viewing, so earlier ones are kept. Edit / remove changes the latest completion date. Dates carried over from before this history existed, and month/year backfill dates, are marked approximate.
- When a change fails, the message says why (for example, a TMDB outage) and offers Retry.
- **Background refresh:** opening Home or the Library also refreshes, after the page has loaded:
  - up to 10 Watching shows whose airing data is over 12 hours old;
  - then up to 20 titles that need catching up (another region, no cast yet, or no Viki/iQIYI US listing yet);
  - then up to 10 titles last refreshed over 30 days ago, removed ones included, so TMDB data stays inside TMDB's 6-month limit.

  It runs at most once every 10 minutes, and also clears out cached actor pages over 6 months old. Refresh all titles does the whole library at once.

## Backup and recovery

Settings › Advanced › Backup & recovery exports a versioned JSON file (version 2) including removed records, metadata and tracking data, with each title's viewings and episodes. Version 1 backups still import: their season choices are converted the same way as the Phase 3 migration (`src/lib/backup/v1.ts`). Export before importing. Import accepts backups up to 10 MB / 10,000 records, validates all records, and commits atomically. Skip duplicates preserves existing titles; Replace duplicates restores backup fields by library ID or TMDB ID. Contradictory identities or invalid data fail without partial writes. Streaming preferences are included as an optional `settings` field (older backups without it still import; Skip keeps the saved preferences). **Cast credits (`Person`, `DramaCredit`), cached actor pages (`PersonCache`) and MyDramaList/AsianWiki IDs are not in the backup:** they are rebuilt by refresh and by visiting the pages.

### Database backups

`npm run db:backup` (`scripts/backup-db.sh`) copies the SQLite file at `DATABASE_URL` using SQLite's online backup, which is safe while the server runs.

- **Where they go:** `DRAMA_BACKUP_DIR`, by default `iCloud Drive/DramaBackups` (`~/Library/Mobile Documents/com~apple~CloudDocs/DramaBackups`). Names are timestamped, e.g. `drama-2026-12-02_033000-daily.db`.
- **Checks:** each copy must pass `PRAGMA integrity_check` and contain at least one title, or the script exits non-zero and keeps nothing.
- **Retention:** the 30 newest backups are kept (`DRAMA_BACKUP_KEEP`).
- **Schedule:** the `com.drama.backup` launchd agent runs it daily at 03:30, or on wake if the Mac was asleep. Its log is `.run/backup.log`. `deploy-local.sh` also takes a `predeploy` backup.
- **iCloud limitation:** macOS lets the background agent create files in iCloud Drive but not list or delete them, so the daily run logs a warning instead of pruning. Running `npm run db:backup` from Terminal prunes; every deploy does this too.

To restore:
1. Stop the service: `launchctl bootout gui/$(id -u)/com.drama.server`.
2. Move the current `dev.db` aside; don't delete it.
3. `sqlite3 <backup>.db ".backup '/absolute/path/to/dev.db'"`.
4. Run `npx prisma migrate deploy`.
5. Start the service: `scripts/launchd/install.sh server`.

#### Restoring an old SQLite backup

A SQLite backup taken before 3 Dec 2026 (before Phase 3 was deployed) still keeps watch progress in the old season columns, which Phase 6.1 dropped. Step 4 then stops with `CHECK constraint failed: run_phase_5_migrate_history_first` and changes nothing. To convert it:

1. `npx prisma migrate resolve --rolled-back 20261203051221_drop_legacy_season_columns`.
2. In a separate worktree of commit `2375941` (the last one with the conversion script): `git worktree add /tmp/drama-phase5 2375941`, then `cd /tmp/drama-phase5 && npm ci`.
3. There, with `DATABASE_URL` pointing at the restored file: `npx prisma migrate deploy`, `npm run db:backup`, `npm run db:migrate-history`.
4. Back in this checkout: `npx prisma migrate deploy`.

A JSON export (version 1) needs none of this: import it from Settings.

Before applying migrations to an existing library, back up the database. The recovery migration adds `removedAt` and removes the unused `TMDBConfig` table; API configuration now uses `TMDB_API_KEY` only. Drama rows are preserved. Do not use `prisma migrate reset` on your library.

## Maintenance and verification

```sh
npm run verify        # tests, lint, tsc, prisma validate, production build
npm run e2e           # build into .next-e2e, then the Playwright journeys (phone and desktop)
npm run data:review   # read-only: TMDB data age, cache sizes, newest backup
```

`npm run e2e` uses a temporary database and a fake TMDB on this machine; it never opens `dev.db` or calls TMDB. `npm run e2e:run` reruns the journeys without rebuilding. The first run on a new machine needs `npx playwright install chromium`.

`npm run data:review` reads the library in `DATABASE_URL` (or `-- --db /path/to/copy.db`) and exits with code 1 when something needs action. Run it at each data review (see [`docs/data-sources-and-terms.md`](docs/data-sources-and-terms.md)).

`verify` builds into `.next-verify` (via `NEXT_DIST_DIR`), so it never overwrites the `.next` build the running service uses. `npm run build -- --webpack` is also supported.

Schema changes belong in `prisma/migrations`; run `prisma generate` after applying them. There is no seed script: add titles through the app, the Backfill dialog or a JSON backup.

TMDB requests have a 10-second timeout per attempt. Network errors, timeouts, 5xx and 429 responses are retried up to 3 attempts with backoff (honouring `Retry-After`), and at most 8 requests run at once. A rejected API key (401) is logged once. To test failure handling, set `TMDB_FAULT_RATE` (0 to 1) to fail that share of per-title availability lookups, or add `TMDB_FAULT_PATH` (a regular expression such as `^/discover/tv`) to fail other requests, e.g. the home rails; leave both unset normally. A failed availability lookup affects only its own Browse card ("Availability unknown") or the title page's Where to watch section. Catalog/upcoming failures offer retries. Search filters and sorts can apply to the current upstream TMDB page; pagination remains available even when a filtered page is empty. Physical touch gestures still need device verification.

Episode tracking: tap **+1 Ep** on a Continue watching card, a Watching card in the Library or a title page's hero to mark the next episode. A toast offers Undo for 6 seconds, and the last episode of a season offers to start the next one if it has aired. To catch up, use the card menu's Set episode…; those episodes are recorded without a date. Search, Browse and title pages offer Watchlist, Watching and Watched: Watching asks which season when two or more have aired, and Watched asks when you finished (just now, a month and year, or don't remember). Each title page has a History section listing every viewing and episode, where you can edit dates, start a rewatch or delete a viewing. Activity (Library menu) shows the episodes you've watched by day, with this month's totals and your streak.

Season tracking: on a title page in your library, each season card shows its status and progress, with Start, Plan, Complete, Drop and Rewatch. The show's status follows its seasons: Watching if any season is, then Plan to Watch, otherwise the highest season's status (so finishing S1 and dropping S2 shows Dropped). The tracking buttons and card menus record the same history: for example, Watching starts the next unfinished season, or a rewatch of season 1 once everything is completed. Status tabs include matching seasons, so S1 completed / S2 planned appears under both Completed and Plan to Watch. Due for a rewatch's Watch again starts a new viewing of season 1, keeping the earlier one.
