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

- [ ] `git log` shows the baseline commit, and `git status` is clean apart from intentional changes.
- [ ] A backup exists in `~/DramaBackups`, and `select count(*) from Drama` matches the live database.
- [ ] `rm -rf node_modules src/generated && npm ci && npm run build` succeeds.
- [ ] With `DATABASE_URL` unset or pointing at a missing file, the server refuses to start with a clear message, and **no new file is created**.
- [ ] With `TMDB_API_KEY` unset, startup fails with a clear message.
- [ ] After a reboot or after `kill`, the launchd service restarts. The phone reaches `http://<mac-ip>:3000`.
- [ ] Running the backup agent manually (`launchctl kickstart`) produces a new file.
