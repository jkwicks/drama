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
- the database file doesn't exist; or
- `TMDB_API_KEY` is missing.

A missing database file is never created: an empty new library would hide the real one.

`npm ci` runs `prisma generate` automatically (`postinstall`). npm only runs dependency install scripts listed under `allowScripts` in `package.json`. After upgrading `better-sqlite3`, `prisma`, `@prisma/engines` or `unrs-resolver`, approve the new version with `npm install-scripts approve <pkg>`.

```sh
npx prisma migrate deploy   # back up first: npm run db:backup
npm run server:start        # dev server on http://localhost:3001
```

This is a personal app with no account or authentication layer. It is meant for the home network only: **never port-forward it**.

## Running on the Mac (production)

The app runs as a launchd service (`com.drama.server`). The service runs `next start -H 0.0.0.0 -p 3000` from this folder with `NODE_ENV=production`, restarts automatically if it stops, and starts at login. Logs go to `.run/server.log`.

- **First install:** `npm ci && npm run build && scripts/launchd/install.sh`. This installs and loads both the server and the daily backup agent in `~/Library/LaunchAgents`.
- **Deploy a change:** `npm run deploy` (`scripts/deploy-local.sh`). It stops at the first failure:
  1. backs up the library;
  2. runs `npm ci`;
  3. runs `prisma migrate deploy`;
  4. converts the old season data into watch history (`npm run db:migrate-history`; only the first deploy of Phase 3 does anything, and it stops the deploy without writing if any title's status or date would change);
  5. runs `npm run build`;
  6. restarts the service and waits until it answers.

  Pages may error for about a minute while it installs and builds.
- **Stop, start, check:**
  - `launchctl bootout gui/$(id -u)/com.drama.server` stops it.
  - `scripts/launchd/install.sh server` starts it again.
  - `launchctl print gui/$(id -u)/com.drama.server` shows its status.
  - `scripts/launchd/install.sh uninstall` removes both agents.
- **Phone access:** `http://<mac-ip>:3000`. Reserve the Mac's IP address in the router's DHCP settings so bookmarks keep working. The app is reachable while the Mac is awake. To keep it serving with the display off, turn on System Settings › Battery › Options › "Prevent automatic sleeping on power adapter when the display is off". A closed lid still sleeps the Mac unless an external display is connected.

The plist templates live in `scripts/launchd/`. `install.sh` fills in this folder's path and the path to `node`, so re-run it after moving the repo or changing Node installs.

## Using the library

- Add Drama is available on Library, Browse and Upcoming. Show details also offer Add to library or Start watching.
- Adding never changes a title you already track. Search results you already have show "In library · Completed" (or another status) instead of add buttons. If a title was added elsewhere in the meantime, you see "Already in your library (…)" and nothing is written. Adding a removed title restores it at the end of the queue, keeping its rating, like and completion date.
- Browse cards show a Watching or Dropped badge instead of add buttons for those titles. "Plan to Watch" on Browse keeps your like.
- Every season you watch is recorded as a viewing, and a rewatch is a new viewing, so earlier ones are kept. Cards show the latest completion, e.g. "Completed 1 Mar 2026"; Edit / remove changes that date. Dates carried over from before this history existed, and month/year backfill dates, are marked approximate.
- Backfill skips titles already in your library ("Already in library: edit its date from the card"). A removed title is restored with the date you enter, or its old date if you leave the date blank.
- When a change fails, the message says why (for example, a TMDB outage or "Backup row 12: …") and offers Retry.
- Library has separate country/status filters, counts and title/rating/completion-date sorting. Searches, filters, sort and pagination are stored in the URL for bookmarking and browser navigation.
- In Plan to Watch with all countries and no search, use the drag handle to reorder. Focus the handle, press Space, move with arrows, then Space to save or Escape to cancel.
- Edit / remove on a card corrects completion dates or replaces a TMDB match. Replacing a match keeps your rating, likes, status, date and watch history, but resets airing data for the old show. A match already used by another title is rejected.
- Removal keeps the record and offers Undo. Library tools → Backup & recovery lists removed titles for later restoration.
- Library tools contains Backfill, Refresh, recommendations and discovery. Refresh reports incremental progress and failed titles; retry only failures. Failed TMDB requests preserve existing data.
- **Background refresh:** opening the Library also refreshes, after the page has loaded, up to 10 Watching shows whose airing data is over 12 hours old, then up to 20 titles that need catching up (availability for another region, or no cast yet). It runs at most once every 10 minutes. Library tools shows when your Watching shows were last updated. Refresh all titles still does the whole library at once.
- Streaming settings select the country and subscription services. The default is **Australia** with Netflix, Prime Video, Disney+, SBS On Demand and ABC iview. Settings are stored on the server, so every device shares them. After a region change, availability for the other region is hidden until each title is refreshed, which the background refresh does over the next few visits. TMDB availability can be incomplete or outdated; Rakuten Viki and iQIYI have no Australian data in TMDB.
- Library search matches the title, the original title and TMDB's alternative titles (for example, a C-drama's English title). The Country filter splits Chinese titles into Mainland China, Taiwan and Hong Kong once they have been refreshed.
- Discover → Restore dismissed discoveries resets dismissals in this browser. Discovery dismissals use local storage.

## Backup and recovery

Library tools → Backup & recovery exports a versioned JSON file (version 2) including removed records, metadata and tracking data, with each title's viewings and episodes. Version 1 backups still import: their season choices are converted the same way as the Phase 3 migration. Export before importing. Import accepts backups up to 10 MB / 10,000 records, validates all records, and commits atomically. Skip duplicates preserves existing titles; Replace duplicates restores backup fields by library ID or TMDB ID. Contradictory identities or invalid data fail without partial writes. Streaming preferences are included as an optional `settings` field (older backups without it still import; Skip keeps the saved preferences). Discovery dismissals are not included. **Cast credits (`Person`, `DramaCredit`) are not in the backup:** they are TMDB data and are rebuilt by refresh.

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
4. Run `npx prisma migrate deploy`, then `npm run db:migrate-history` (converts a backup from before Phase 3; does nothing otherwise; needs a backup from today, which step 2's copy isn't, so run `npm run db:backup` first).
5. Start the service: `scripts/launchd/install.sh server`.

Before applying migrations to an existing library, back up the database. The recovery migration adds `removedAt` and removes the unused `TMDBConfig` table; API configuration now uses `TMDB_API_KEY` only. Drama rows are preserved. Do not use `prisma migrate reset` on your library.

## Maintenance and verification

```sh
npm run verify   # tests, lint, tsc, prisma validate, production build
```

`verify` builds into `.next-verify` (via `NEXT_DIST_DIR`), so it never overwrites the `.next` build the running service uses. `npm run build -- --webpack` is also supported.

Schema changes belong in `prisma/migrations`; run `prisma generate` after applying them. Optional `prisma/seed.ts` / `prisma/backfill.ts` scripts contain project-specific history data: review them before use. Prefer the confirmation-based Backfill UI for imports.

`npm run server:start`, `server:stop`, `server:restart` and `server:status` manage a background **development** server on port 3001 (`DEV_PORT`), logging to `.run/dev.log`. It can run alongside the production service. LAN development origins are configured in `next.config.ts`; adjust them for your network.

TMDB requests have a 10-second timeout per attempt. Network errors, timeouts, 5xx and 429 responses are retried up to 3 attempts with backoff (honouring `Retry-After`), and at most 8 requests run at once. A rejected API key (401) is logged once. To test failure handling, set `TMDB_FAULT_RATE` (0 to 1) to fail that share of per-title availability lookups; leave it unset normally. A failed availability lookup affects only its own Browse card ("Availability unknown") or the Show details streaming section. Catalog/upcoming failures offer retries. Search filters and sorts can apply to the current upstream TMDB page; pagination remains available even when a filtered page is empty. Physical touch gestures still need device verification.

Season tracking: open a show’s details and choose Unplanned, Plan to Watch, Watching, Completed or Dropped for each season. Each choice is recorded in the show's watch history; choosing Unplanned for a finished season asks before deleting that record. The show's status follows its seasons: Watching if any season is, then Plan to Watch, otherwise the highest season's status (so finishing S1 and dropping S2 shows Dropped). The card's status menu records the same history: for example, Watching starts the next unfinished season, or a rewatch of season 1 once everything is completed. Cards show season badges when a show has several seasons or a season differs from the show's status; status filters include matching seasons, so S1 completed / S2 planned appears in both Completed and Plan to Watch. Rewatch's Watch Again starts a new viewing of season 1. Episode-by-episode tracking is recorded by the server already; its buttons arrive with the redesigned screens (Phase 5).
