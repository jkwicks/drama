# Phase 1: Stop data loss

**Goal:** no action overwrites existing tracking data (status, likes, completion dates) unless you explicitly choose to, and errors reach the screen in production.
**Depends on:** Phase 0. **Size:** M. **Resolves:** P0-3, P0-4, P0-6 (interim fix), P0-7, P0-10, the destructive part of P0-5, and the date bugs.

Phase 3 replaces the status and season logic entirely. This phase fixes only what destroys data today. Keep the changes small.

## Tasks

### 1.1 Adding never overwrites an active title (P0-3)
Today, `addDramaFromTmdb` in [`src/app/actions.ts`](../../../src/app/actions.ts) runs an `upsert` whose update branch always sets `status`, and sets `lastWatched` to now for "Watched".
- If an **active** record exists for the `tmdbId`, make no changes and return `{ alreadyInLibrary: true, id, status }`.
- If a **removed** record exists, restore it, apply the requested status, and give it a fresh `sortOrder`: the end of the queue, or the top when `topOfQueue` is set. Today it keeps its old position.
- Wrap `nextSortOrder()` and the write in the same transaction.
- Callers: Quick Add, Browse card, Upcoming card, Discover, Recommendations, and Show details. Each shows "Already in your library (Completed)" instead of reporting success.

### 1.2 Backfill skips titles already in the library (P0-4)
Today, `bulkCommitBackfill` forces `COMPLETED`, and sets `lastWatched` to the entered date or `null`.
- Leave existing active records untouched, and report them as `skippedIds`.
- In the backfill dialog, show those titles as "Already in library: edit its date from the card".
- Removed records follow the restore rule in 1.1, with status `COMPLETED` and the entered date.

### 1.3 Keep the first completion date (P0-6, interim)
Today, `setDramaStatus` and `setDramaStatusAndLiked` set `lastWatched = now` every time the status becomes `COMPLETED`.
- Set `lastWatched` only if it is currently `null`. You can still change the date in Edit.
- Phase 3 replaces this with history: each completed viewing keeps its own `finishedAt`.

### 1.4 Clearing seasons never downgrades a show (P0-5, destructive part)
Today, when `setSeasonStatus` removes the last season entry, `seasonSummaryStatus({})` returns `PLAN_TO_WATCH`.
- When the season map becomes empty, keep the current `drama.status`.
- Add a regression test: a show marked Completed, with Season 1 set and then cleared, is still Completed.

### 1.5 Browse cards keep your likes and show your status (P0-7)
- In [`catalog-card.tsx`](../../../src/components/catalog-card.tsx), the "Plan to Watch" action must not send `liked: false`. Make the `liked` argument optional and leave it unchanged when omitted.
- `actionFromLibrary` returns `null` for Watching and Dropped titles. Show a "Watching" or "Dropped" badge on those cards instead of the add buttons.

### 1.6 One date convention
Date-only values (completion dates, air dates) are stored as **UTC midnight** and shown with `timeZone: "UTC"`.
- [`date.ts`](../../../src/lib/date.ts): `monthYearToDate` becomes `new Date(Date.UTC(year, month - 1, 1))`. Add `formatDateOnly(date, options)`, which always passes `timeZone: "UTC"`.
- Apply it in `setCompletionDate`, the Edit dialog (which reads dates back with `toISOString`, already UTC), the Rewatch dialog, the card tooltips, and `formatEstimatedDate`.
- [`discover.ts`](../../../src/lib/discover.ts): compute "today" from the local calendar date, not `toISOString()`.
- Existing rows: check a sample before and after (`select title, lastWatched from Drama where lastWatched is not null limit 20`). Values created at local midnight in a US time zone already fall on the correct UTC date, so no data migration is expected. Confirm this rather than assume it.

### 1.7 Actions return errors instead of throwing (P0-10)
In production, Next.js strips the message from errors thrown in server actions.
- Add `type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: string }` in `src/lib/action-result.ts`.
- Validation and business failures return `{ ok: false, error }` with a message written for you to read, e.g. "Backup row 12: invalid date". Unexpected exceptions are caught, logged on the server, and returned as a generic message.
- Change `useMutationFeedback` to show the returned message. Its fixed text "Your previous state is restored" is wrong for add failures.
- Change every caller. TypeScript will list them all once the return types change.

## Tests (add to `scripts/`)

- Re-adding an active Completed title with "Watchlist" leaves status, `lastWatched` and `liked` unchanged, and returns `alreadyInLibrary`.
- Re-adding a removed title restores it at the end of the queue.
- Backfill on an existing title with no date leaves `lastWatched` as it was.
- Completed → Watching → Completed keeps the original `lastWatched`.
- Clearing the only season of a Completed show keeps it Completed.
- `monthYearToDate(3, 2026)` formats as "March 2026" when the process time zone is `America/Los_Angeles` and when it is `Asia/Seoul` (set `TZ` in the test).
- An import with a bad row returns `{ ok: false }` and an error naming the row.

## Manual checks

- [ ] Quick Add: search for a title you've completed. It shows "In library · Completed", and no add buttons write anything.
- [ ] Browse: a liked, completed show tapped "Plan to Watch" keeps its heart.
- [ ] Edit a completion date to the 1st of a month. The card, the Rewatch dialog and the Edit dialog all show the same date.
- [ ] With the production build running, import a corrupted backup. The specific error appears in the dialog.

## Progress

- [x] 1.1 Adding never overwrites an active title (`b5db86b`)
- [x] 1.2 Backfill skips titles already in the library (`1116320`)
- [x] 1.3 Keep the first completion date (`4eda36a`)
- [x] 1.4 Clearing seasons never downgrades a show (`2cae856`)
- [x] 1.5 Browse cards keep your likes and show your status (`ec69586`)
- [x] 1.6 One date convention (`b846bf3`)
- [x] 1.7 Actions return errors instead of throwing (`cf6a0ef`)
- [ ] Manual checks (below)

## Session notes

### 2 December 2026

Branch `v2-phase-1`, based on the unmerged `v2-phase-0`. Not merged. `npm run verify` passes: 59 tests, lint, tsc, `prisma validate` and the build.

**Order:** tasks were done 1.7 → 1.6 → 1.1 → 1.2 → 1.3 → 1.4 → 1.5, so every caller was rewritten once for the new return types.

**Done**
- **1.7:** `src/lib/action-result.ts` provides `ActionResult`, `ActionError`, `runAction`, `unwrap` and `errorMessage`.
  - Every exported action returns `ActionResult`.
  - Unexpected errors are logged and reported generically. Prisma P2025 ("no longer in your library") and P2002 ("already in your library") get readable messages.
  - A TMDB failure during add or replace says it was TMDB.
  - Backup import names the row and title, e.g. `Backup row 2 (“Title b”): invalid date in lastWatched`, and reports invalid JSON separately.
  - `useMutationFeedback().fail(retry, error)` shows the returned message. All callers unwrap their results, including ones that previously ignored them (Edit, Rewatch, Suggest next, Backup & recovery, Refresh, Streaming settings, the Undo bar).
- **1.6:** `date.ts` provides `monthYearToDate` (UTC), `formatDateOnly`, `todayDateOnly`, `localDateString` and a UTC-based `formatEstimatedDate`.
  - Applied in `setCompletionDate`, Rewatch, the airing estimate and `discover.ts`.
  - Tests run under Los Angeles, Seoul and Sydney `TZ`, in child processes.
- **1.1:** An active title is never changed (`{ alreadyInLibrary: true, id, status }`). This is checked before TMDB, so it also works during an outage, and checked again in the transaction.
  - A removed title is restored with a fresh `sortOrder`, computed in the write transaction, and keeps its metadata, like and date.
  - All six callers show "Already in your library (…)". Show details reloads the saved record.
- **1.2:** `skippedIds` / `skipped` added to the backfill result.
  - The dialog shows "Already in library: edit its date from the card" for tracked search results, skipped confirms and skipped Paste List entries.
- **1.3:** `lastWatched` is filled only when empty, by `setDramaStatus`, `setDramaStatusAndLiked` and `setSeasonStatus`. The check is in the write's `where`, so it is atomic.
- **1.4:** An empty season map leaves `status` unwritten. Regression test included.
- **1.5:** `liked` is optional in `setDramaStatusAndLiked`. Browse shows Watching/Dropped badges.
- **Docs:** `ARCHITECTURE.md` and `README.md` updated. No new data source or stored TMDB data, so `data-sources-and-terms.md` is unchanged.
- **Smoke test:** a dev server on port 3101 against a copy of the library served `/`, `/browse` and `/upcoming`. Search returned library status, and cards showed completion dates. No server errors.

**Deviations from the plan**
- **Time zone:** the Mac runs on AEDT (UTC+11), not a US time zone. The data check on a copy of the library (`select title, lastWatched …`) found 210 dated titles:
  - 202 are afternoon timestamps from the 25 Aug 2026 import, plus one from 5 Oct 2026;
  - 8 are already UTC midnight;
  - none are local midnight.
  Under UTC display all show the intended day, so **no data migration was needed**. Before and after are identical because nothing was rewritten.
- **"Today" completion dates** are stored as the Mac's local calendar date at UTC midnight (`todayDateOnly`), not `new Date()`. Otherwise a show finished at 9am on 3 Dec AEDT would display as 2 Dec.
- **Season completion:** `setSeasonStatus` had the same "set to now every time" bug as 1.3, and gets the same fix.
- **Restore during Backfill:** with no date entered, a removed title keeps its old date rather than clearing it.
- **Card date (your choice):** cards now show "Completed 1 Mar 2026"; there was no date on the card before.
- **Search badges (your choice):** `/api/tmdb/search` adds each result's active library record, so Quick Add and Backfill show the status before you tap. If that database lookup fails, results still come back without badges, and the server-side check still prevents overwrites.
- **Date format:** date-only values use day-month order (`en-AU`), e.g. "1 Mar 2026" and "5 January 2030", where they were "Mar 1, 2026" before. The streaming "as of" tooltip is a timestamp and still uses `en-US`.
- **Revalidation:** adds and backfills now revalidate the layout (`revalidatePath("/", "layout")`), so Browse and Upcoming also refresh.
- **Unchanged on purpose:** the `prisma/seed.ts` dates already use UTC midnight.

**Open items**
1. Run the manual checks below. The production-mode import check needs a production build. Without touching the live library, you can do it with:
   ```sh
   sqlite3 dev.db ".backup /tmp/drama-check.db"
   npm run verify   # leaves a production build in .next-verify
   DATABASE_URL=file:/tmp/drama-check.db NEXT_DIST_DIR=.next-verify npx next start -H 0.0.0.0 -p 3100
   ```
   Then open `http://<mac-ip>:3100` on the phone.
2. Setting a season (e.g. S1 Watching) still changes the show's status, as an explicit choice. Clearing it afterwards keeps that new status; it can't return to the earlier one without history. Phase 3 resolves this.
3. Browse's "Watched" button still sends `liked: false`, as an explicit "watched, not liked" choice; only "Plan to Watch" was changed. Phase 4 replaces these buttons.
4. Phase 0's open items still apply, in particular installing the real `com.drama.server` agent.
5. Tick Phase 1 in the plans `README.md` once the manual checks pass.
