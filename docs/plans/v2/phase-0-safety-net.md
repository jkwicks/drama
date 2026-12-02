# Phase 0: Safety net

**Goal:** make the code and the library recoverable, make misconfiguration fail loudly, and run the app as a stable production service.
**Depends on:** nothing. **Size:** S. **Resolves:** P0-1, P0-2, P0-9.

## Why

- Only the create-next-app scaffold is committed to git. All later work exists only in the working tree.
- `dev.db` (325 titles) is gitignored. Its only snapshot is `.run/drama-before-recovery-2026-10-05.db`.
- [`src/lib/prisma.ts`](../../../src/lib/prisma.ts) falls back to the relative path `file:./dev.db`, and better-sqlite3 creates a missing file. Starting from another directory therefore opens a new, empty library. The 0-byte `prisma/dev.db` suggests this has already happened once.
- Nothing runs `prisma generate`, and `src/generated/prisma` is gitignored, so a clean `npm ci && npm run build` fails.
- The daily server runs `next dev`. It crashed 10 times with `PrismaClientValidationError` after a migration, because it kept using the old generated client (see `.run/server.log`).

## Tasks

### 0.1 Commit the current work
- Review `git status`. Make sure `.env`, `*.db` and `.run/` stay ignored; add `/prisma/*.db` to `.gitignore`.
- Commit the current tree as the v2 baseline. Decide whether to commit `typography-queue.patch` or delete it.

### 0.2 Snapshot the library now
- `sqlite3 dev.db ".backup '$HOME/DramaBackups/drama-$(date +%F).db'"`. Use SQLite's backup command rather than `cp`, because it is safe while the server is running.
- Confirm the row count: `sqlite3 <backup> "select count(*) from Drama"`.

### 0.3 Automated backups
- Add `scripts/backup-db.sh`:
  - Back up `DATABASE_URL`'s file into `$DRAMA_BACKUP_DIR` (default `~/DramaBackups`, outside the repo; ideally a folder covered by iCloud Drive or Time Machine).
  - Use timestamped names and keep the last 30 daily backups.
  - Exit non-zero if the backup is empty or `PRAGMA integrity_check` fails.
- Add `"db:backup": "scripts/backup-db.sh"` to `package.json`.
- Schedule it daily with a launchd agent (`~/Library/LaunchAgents/com.drama.backup.plist`, `StartCalendarInterval`). Keep a copy of the plist in `scripts/launchd/`.

### 0.4 Validate configuration at startup
- Add `src/lib/env.ts`, imported by `prisma.ts` and `tmdb.ts`:
  - `DATABASE_URL` is required, and must be an absolute `file:/…` path when `NODE_ENV=production`.
  - `TMDB_API_KEY` is required outside tests. Replace the current `console.warn` with a thrown error, which tells you what is wrong at startup instead of every TMDB call returning "Couldn't load TMDB data".
- In `prisma.ts`, pass `fileMustExist: true` to `PrismaBetterSqlite3`. The adapter accepts better-sqlite3 `Options`.
- Set `.env` to an absolute path. Delete the 0-byte `prisma/dev.db` after confirming it is empty.
- Update the test harness's `process.env` mock if `env.ts` is loaded by tested modules.

### 0.5 Reproducible builds
- Add `"postinstall": "prisma generate"`.
- Add `"verify"`: `node --test scripts/*.test.mjs && npm run lint && npx tsc --noEmit && npx prisma validate && next build`.

### 0.6 Run in production mode as a background service on the Mac
- Read `node_modules/next/dist/docs/01-app/02-guides/self-hosting.md` first.
- Add `scripts/deploy-local.sh`, which runs these steps in order and stops at the first failure:
  1. `npm run db:backup`
  2. `npm ci`
  3. `npx prisma migrate deploy`
  4. `npm run build`
  5. Restart the service.
- Add a launchd agent `com.drama.server.plist` (in `scripts/launchd/`):
  - `RunAtLoad` and `KeepAlive`.
  - `WorkingDirectory` set to the repo.
  - Runs `next start -H 0.0.0.0 -p 3000`.
  - Logs to `.run/server.log`.
- Keep `scripts/server.sh` for development only, and update the README to match.
- The laptop stays the host; there is no plan to move. The app is reachable whenever the Mac is awake. To keep it serving while plugged in with the display off, turn on System Settings › Battery › Options › "Prevent automatic sleeping on power adapter when the display is off". A closed lid still sleeps the Mac unless an external display is connected.
- Give the Mac a reserved IP address in the router's DHCP settings, so the phone's bookmark (and home-screen app, from Phase 4) keeps working.

## Verification

- [x] `git log` shows the baseline commit, and `git status` is clean apart from intentional changes.
- [x] A backup exists (in iCloud Drive/DramaBackups, not `~/DramaBackups`; see Session notes), and `select count(*) from Drama` matches the live database (328).
- [x] `rm -rf node_modules src/generated && npm ci && npm run build` succeeds.
- [x] With `DATABASE_URL` unset or pointing at a missing file, the server refuses to start with a clear message, and **no new file is created**. (Tested on `next start`, `next dev` and a test launchd service.)
- [x] With `TMDB_API_KEY` unset, startup fails with a clear message.
- [ ] After a reboot or after `kill`, the launchd service restarts. The phone reaches `http://<mac-ip>:3000`. (`kill` restart and LAN access verified on a test service on port 3100 using a copy of the library; the real service isn't installed yet, and reboot and phone are untested.)
- [x] Running the backup agent manually (`launchctl kickstart`) produces a new file.

## Progress

- [x] 0.1 Commit the current work (`bd34a42`)
- [x] 0.2 Snapshot the library (no code; `drama-2026-12-02_152600-initial.db`)
- [x] 0.3 Automated backups (`c24e7f2`)
- [x] 0.4 Validate configuration at startup (`0a01636`)
- [x] 0.5 Reproducible builds (`982af77`)
- [x] 0.6 Production service: code, docs and tests done (`9bb175c`). **Installing the real `com.drama.server` agent is still to do** (see open items).

## Session notes

### 2 December 2026

Branch `v2-phase-0`, not merged. `npm run verify` passes: 45 tests, lint, tsc, `prisma validate` and the build.

**Done**
- **0.1:** The baseline commit `28df087` already existed. This session:
  - committed `docs/`;
  - stopped tracking the empty `prisma/dev.db` and ignored `/prisma/*.db` and SQLite `-wal`/`-shm` files;
  - deleted `typography-queue.patch`. It no longer applied or reversed cleanly; it is still in history at `28df087`.
- **0.2:** Snapshot taken with `sqlite3 .backup`. The live library has **328** titles; the plan said 325.
- **0.3:** `scripts/backup-db.sh` and `npm run db:backup`.
  - It writes to a hidden temporary file, runs `integrity_check` and a row count, then renames the file into place.
  - It refuses missing, empty or corrupt databases and never creates a missing one.
  - It keeps the newest 30 and gives a numeric suffix to backups made in the same second.
  - `com.drama.backup` is **installed and loaded**, running daily at 03:30.
  - `scripts/launchd/install.sh` renders the plist templates and loads them.
  - Tests: `scripts/backup-db.test.mjs`.
- **0.4:** Added `src/lib/env.ts`, used by `prisma.ts` (with `fileMustExist: true`) and `tmdb.ts`.
  - `.env` now uses an absolute path, and the empty `prisma/dev.db` is deleted.
  - Tests load the real `env.ts`; new tests are in `scripts/env.test.mjs`.
- **0.5:** Added `postinstall: prisma generate` and `npm run verify`.
- **0.6:** Added `scripts/deploy-local.sh` (`npm run deploy`) and the `com.drama.server` plist template. `server.sh` is now dev-only. README and ARCHITECTURE are updated.
  - Tested end to end with a temporary `com.drama.server-test` agent on port 3100 using a copy of the library: deploy, restart after `kill`, LAN access, and refusal with a bad `DATABASE_URL`. The test agent has been removed.

**Deviations from the plan**
- **Branch name:** `v2-phase-0`, not `v2/phase-0`. An existing local branch named `v2` stops git creating `v2/…` branches.
- **Backup folder:** iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs/DramaBackups`), not `~/DramaBackups`, as you chose. Time Machine has no backup disk.
- **iCloud pruning:** macOS privacy controls let a launchd job *create* files in iCloud Drive but not list, read, rename over or delete them. The daily run therefore logs a warning and skips pruning; runs from Terminal (`npm run db:backup`, deploys) prune. You chose this over granting `/bin/bash` Full Disk Access.
- **Startup check:** runs in `src/instrumentation.ts` → `instrumentation-node.ts`, which calls `process.exit(1)`. Next.js logs a throwing `register()` but keeps serving 500s, so throwing alone doesn't refuse startup.
- **`verify` build folder:** `verify` builds into `.next-verify` (`distDir` from `NEXT_DIST_DIR`), so it can't overwrite the live service's `.next`. Next added `.next-verify` paths to `tsconfig.json`; ESLint ignores the folder.
- **Install scripts:** npm 11 blocks dependency install scripts by default. `allowScripts` in `package.json` approves `better-sqlite3`, `prisma`, `@prisma/engines` and `unrs-resolver` at exact versions. **They need re-approval after upgrades (Phase 6).**
- **Dev server:** moved to port 3001 with `.run/dev.log`, so it can run alongside the service.
- **Extra npm script:** `npm run deploy`.

**Open items**
1. **Install the real server service.** The permission classifier blocked this step in this session. Run:
   ```sh
   npm run db:backup -- preinstall
   scripts/launchd/install.sh server
   npm run deploy
   ```
   Pending migrations: none; the copy reported "Database schema is up to date".
2. Reserve the Mac's IP address in the router (currently `192.168.86.123`), and set the Battery › "Prevent automatic sleeping…" option.
3. `.run/server.log` and `.run/backup.log` grow without limit. Consider rotation (e.g. `newsyslog`) later.
4. `deploy-local.sh` runs `npm ci` and the build while the old server is live, so pages may error for about a minute. This is documented as accepted.
5. Tick Phase 0 in `README.md` (plans) once the manual checks pass.
