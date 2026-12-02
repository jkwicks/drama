# My Dramas

A personal K-drama and C-drama library with TMDB search, ratings, likes, watch status, season completion, streaming preferences, recommendations and upcoming premieres. Built with Next.js 16, React 19, Base UI, Tailwind CSS 4, Prisma 7 and SQLite.

## Local setup

Use Node.js 20.19+ or a supported newer LTS release and npm. Install dependencies with `npm ci`.

Create `.env` in the project root:

```dotenv
DATABASE_URL="file:./dev.db"
TMDB_API_KEY="your-tmdb-api-key"
```

Obtain an API key from your TMDB account settings. The key remains on the server. SQLite paths resolve from the project working directory; use an absolute `file:/...` path when running elsewhere. Keep `.env`, database files and backups private.

```sh
npx prisma migrate deploy
npx prisma generate
npm run dev
```

Open http://localhost:3000. For production, run `npm run build` and `npm start` from the project directory. `npm run build -- --webpack` is also supported. Host the app where it can write to persistent SQLite storage; ephemeral serverless storage will not retain the library. This is a personal app with no account or authentication layer: keep access restricted to trusted users.

## Using the library

- Add Drama is available on Library, Browse and Upcoming. Show details also offer Add to library or Start watching.
- Library has separate country/status filters, counts and title/rating/completion-date sorting. Searches, filters, sort and pagination are stored in the URL for bookmarking and browser navigation.
- In Plan to Watch with all countries and no search, use the drag handle to reorder. Focus the handle, press Space, move with arrows, then Space to save or Escape to cancel.
- Edit / remove on a card corrects completion dates or replaces a TMDB match. Replacing a match keeps your rating, likes, status and date, but resets season/airing data for the old show. A match already used by another title is rejected.
- Removal keeps the record and offers Undo. Library tools → Backup & recovery lists removed titles for later restoration.
- Library tools contains Backfill, Refresh, recommendations and discovery. Refresh reports incremental progress and failed titles; retry only failures. Failed TMDB requests preserve existing data.
- Streaming settings select the country and subscription providers. Legacy provider data is US; availability for a different region stays hidden until refreshed. TMDB availability can be incomplete or outdated.
- Discover → Restore dismissed discoveries resets dismissals in this browser. Preferences use a cookie; discovery dismissals use local storage.

## Backup and recovery

Library tools → Backup & recovery exports a versioned JSON file including removed records, metadata and tracking data. Export before importing. Import accepts backups up to 10 MB / 10,000 records, validates all records, and commits atomically. Skip duplicates preserves existing titles; Replace duplicates restores backup fields by library ID or TMDB ID. Contradictory identities or invalid data fail without partial writes. Browser streaming preferences and discovery dismissals are separate from the library backup.

For a full database backup, stop the server before copying the SQLite file, or use SQLite's backup API while running. Keep the backup outside the repository. To recover the full database, stop the server, preserve the current database, restore the backup to the configured path, apply pending migrations, and restart.

Before applying migrations to an existing library, back up the database. The recovery migration adds `removedAt` and removes the unused `TMDBConfig` table; API configuration now uses `TMDB_API_KEY` only. Drama rows are preserved. Do not use `prisma migrate reset` on your library.

## Maintenance and verification

```sh
node --test scripts/*.test.mjs
npm run lint
npx tsc --noEmit
npx prisma validate
npm run build -- --webpack
```

Schema changes belong in `prisma/migrations`; run `prisma generate` after applying them. Optional `prisma/seed.ts` / `prisma/backfill.ts` scripts contain project-specific history data: review them before use. Prefer the confirmation-based Backfill UI for imports.

`npm run server:start`, `server:stop`, `server:restart` and `server:status` manage a background local server, with logs in `.run/server.log`. For production mode use `scripts/server.sh start prod` after building. LAN development origins are configured in `next.config.ts`; adjust them for your network.

TMDB requests have a 10-second timeout. Catalog/upcoming failures offer retries. Search filters and sorts can apply to the current upstream TMDB page; pagination remains available even when a filtered page is empty. Physical touch gestures still need device verification.

Season tracking: open a show’s details and choose Unplanned, Plan to Watch, Watching, Completed or Dropped for each season. Cards show season summaries; status filters include matching seasons, so S1 completed / S2 planned appears in both Completed and Plan to Watch. Season updates set the current show status (Watching first, then planned, completed, dropped). Existing watched-season checks remain completed; new seasons stay unplanned.
