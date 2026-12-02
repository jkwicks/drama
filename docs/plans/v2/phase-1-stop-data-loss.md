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
