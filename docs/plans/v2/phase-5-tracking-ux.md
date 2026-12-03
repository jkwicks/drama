# Phase 5: Tracking UX

**Goal:** daily episode tracking takes one tap on a phone, and watch history can be seen and corrected.
**Depends on:** Phase 3 (the history model and its actions) and Phase 4 (the screens and components). **Size:** M. **Resolves:** P1-1, plus the tracking parts of P1-2 and P1-9.

Phase 4 builds the screens. This phase adds tracking to them: `BackdropCard`, the Continue watching rail, the title page's Seasons tab, Search, and the card menu.

## Target journeys (measure before and after)

| Journey | Before v2 | Target |
|---|---|---|
| Mark the next episode watched | Not possible | **1 tap** from Home or Library, plus Undo |
| Start a show you've just found | Add → find card → status dropdown → Watching (4+ taps) | Search → **Watching** (2 taps; season picker only for multi-season shows) |
| See a show's history | Not possible | Title page → History tab (2 taps) |
| Correct a mistaken completion date | Edit dialog (date may display a day off) | History tab → edit the viewing |

## Tasks

### 5.1 One-tap episode tracking
- `BackdropCard`, and Watching `PosterCard`s in the Library, show progress such as "S2 · E7 / 16" with a progress bar.
- A large **"+1 Ep"** button, at least 44px tall:
  - Calls `markEpisode` with the episode number it expects to mark.
  - Updates the card immediately and rolls back if the save fails.
- After each mark, show a toast "Marked S2 E8 · Undo" for 6 seconds. Undo calls `unmarkLatestEpisode`.
  - Use one shared toast component (`src/components/toast.tsx`), which also replaces the navigation bar's "Title removed · Undo" notice.
- When the last episode finishes a season, the toast says "Season 2 complete". It offers "Start Season 3" if that season has aired.
- The Continue watching rail on Home is ordered by most recent `watchedAt`.

### 5.2 Card menu actions
- The "⋯" menu on cards gets:
  - **Set episode…**: a number input that calls `setEpisodeProgress`;
  - **Start rewatch** (Completed titles);
  - **Move to top of queue** (Plan to Watch);
  - **History**: opens the title page on the History tab.

### 5.3 Seasons tab: status and progress
- Each season card shows its status and "E7 / 16", with actions: Start, Plan, Complete, Drop, Rewatch. These call the Phase 3 actions.
- The season shown in the hero is the one in progress; for a show not yet started, it is the next season to watch.
- The hero ActionBar's Watchlist / Watching / Watched call `setShowStatus`.

### 5.4 History tab on the title page
- A timeline of viewings, newest first, e.g. "Season 1 · Rewatch · 3 Jan – 2 Feb 2026 · 16 / 16 eps". Approximate dates show as "~Mar 2024".
- Expanding a viewing lists its episodes and their dates, or "date unknown" for catch-up entries.
- Actions:
  - edit start and finish dates (this replaces the Edit dialog's completion-date field);
  - delete a viewing (asks for confirmation);
  - start a rewatch.
- The home rail "Due for a rewatch": its "Watch again" button now calls `startViewing`, so the earlier viewing is kept.

### 5.5 Add with a status (P1-2)
- Search results and title pages offer **Watchlist**, **Watching** and **Watched**.
  - **Watching** on a multi-season show asks which season, defaulting to the latest aired one.
  - **Watched** optionally asks when you finished: month and year, or "don't remember". Month-and-year dates are stored as approximate.
- Titles already in your library open their title page instead of being added again (Phase 1 rule).

### 5.6 Replacing a match shows enough to choose (P1-9)
- In the hero menu's "Replace match", show candidates in the same rows as Search: poster, year, country, original title, synopsis line.
- Show the current match at the top for comparison.

### 5.7 Activity page (stretch)
- `/activity`: episodes watched, grouped by day (newest first), with this month's totals and a streak count.
- Built from `EpisodeWatch` rows where `watchedAt` is set.

## Verification

- [ ] Time the four target journeys on a phone; they meet the targets above.
- [ ] Tap +1 five times quickly: exactly five episodes are recorded, and Undo removes only the last.
- [ ] Finishing a season moves it to Completed. The History tab shows correct start and finish dates.
- [ ] Starting a rewatch keeps the first viewing unchanged in History.
- [ ] Every new control is at least 44px at 375px wide.

## Progress

- [x] 5.1 One-tap episode tracking (`2f22ba2`)
- [x] 5.2 Card menu actions (`a653bd9`)
- [x] 5.3 Seasons tab: status and progress (`e926168`)
- [x] 5.4 History tab on the title page (`f298518`)
- [x] 5.5 Add with a status (`3b43c02`)
- [x] 5.6 Replacing a match shows enough to choose (`d543198`)
- [x] 5.7 Activity page (stretch) (`8296438`)
- [ ] Manual checks on a phone and desktop (see Verification)

## Session notes

### 3 December 2026

Branch `v2/phase-5`, based on `main` at `89e6bde`. Not merged. `npm run verify` passes: 162 tests, lint, tsc, `prisma validate` and the build. Phase 5 has **no migrations**. The live `dev.db` was only read (copied with SQLite's backup API, read-only); every click-through ran against the copy. Afterwards it still had 0 episodes and the same status counts (220 / 104 / 3 / 1).

**Before starting:** the owner's uncommitted changes on `main` (README service commands, `package.json` without `server:*`, `scripts/server.sh` deleted) were committed there as `89e6bde`, with the owner's OK.

**Owner's decisions (3 Dec 2026)**
1. Quick add in Search and Browse is **Watchlist / Watching / Watched**. The watched-and-liked heart is gone; Like is on the title page.
2. Watching on a multi-season show defaults to **the first season not completed** (a planned season first), so a new show starts at season 1. This differs from the plan's "latest aired".
3. **Watched asks when you finished:** Just finished (today, exact), month and year (approximate), or I don't remember (no date). Watched is therefore two taps.
4. **Activity page built**, linked from the Library "⋯" menu and each title's History section, not from the tab bar.

**Done**
- **5.1:** `EpisodeTracker` (`src/components/tracking/`) on Continue watching and on Watching cards in the Library:
  - shows "S2 · E7 / 16" with a progress bar and a 44px **+1 Ep** button;
  - taps are queued and sent in order, each naming its episode;
  - toasts: "Marked S2 E8 · Undo", or "Season 2 complete" with Undo and "Start Season 3" (when aired);
  - Continue watching is ordered by the latest `watchedAt`.

  The toast takes several actions and shows the real error when one fails.
- **5.2:** the card menu has Set episode… (Watching), Start rewatch (Completed), Move to top of queue (Plan to Watch), History (`/title/…#history`) and Edit / remove.
- **5.3:** season cards show status and "E7 / 16", with one main action and a menu: Start, Plan, Complete, Drop, Rewatch, Plan a rewatch, Remove from plan. The hero shows the season in progress, or the next one to watch, with +1 Ep. ActionBar's Watchlist / Watching / Watched already called `setShowStatus`.
- **5.4:** the History section lists every viewing, newest first, e.g. "Season 1 · Completed · Rewatch · 3 Jan – 2 Feb 2026 · 16 / 16 eps", with approximate dates as "~Mar 2024".
  - Expanding a viewing lists its episodes with date and time, or "date unknown".
  - Each viewing's menu has Edit dates, Rewatch this season and Delete viewing… (confirmed).
  - The Edit dialog's completion-date field is gone.
  - Due for a rewatch's Watch again already called `startViewing` (Phase 3).
- **5.5:** Watchlist / Watching / Watched in Search, Browse and on title pages, with the season and finish pickers above. Each add is one transaction. A title someone else added in the meantime opens its title page.
- **5.6:** Replace match shows the current match at the top, then candidates in Search rows (poster, year, country, original title, synopsis line). The query starts as the title. Titles already in the library can't be picked.
- **5.7:** `/activity` shows the last 90 days by day, grouped by title and season ("S1 · E1–13"), with this month's episodes and titles and a streak.
- **Checked in headless Chrome against the copy** (375px and 1280px):
  - five quick +1 taps recorded exactly E1–E5, and Undo removed only E5;
  - finishing season 1 of A Bona Fide Killer made it Completed (finished today) and took it off Continue watching; Undo reopened it;
  - Set episode, starting and planning seasons from season cards, and editing a start date in History all work;
  - Search → Watching adds a single-season show straight away (Mr. Sunshine) and shows the season picker for D.P. (marked removed in the copy, so this also tested restoring);
  - Search → Watched with Mar 2024 stored `2024-03-01`, approximate;
  - Replace match and Activity render;
  - no page scrolls horizontally, and no control outside running text is under 44px;
  - the production build (`next start`) returned 200 for 10 routes with no server errors.

**Deviations from the plan**
- **Undo checks the episode:** `unmarkLatestEpisode(viewingId, expectedEpisode?)` refuses unless that episode is still the highest ("Episode 8 was already undone" / "Episode 9 is now the latest"). A repeated or late Undo can't remove the wrong episode.
- **Set episode** uses a new `setWatchedThrough(viewingId, n)` instead of `setEpisodeProgress`. `setEpisodeProgress(upTo)` records only episodes 1 to upTo−1 and can't finish a season. The new one fills 1…n without dates, starts a planned viewing, completes the season at its last episode, and refuses to lower progress.
- **Fast taps:** the episode each tap sends is counted in refs, not render state. The first headless run, with five synchronous clicks, recorded only E1 until this was fixed.
- **History is a section** (`#history`), since the title page's "tabs" are scroll anchors. `SectionTabs` scrolls to the hash after mount, because the browser's own jump happens before the page has streamed in.
- **The hero's "Up next"** also covers a Completed show whose next season has aired, and a planned show that hasn't started ("S1 · not started"; +1 starts it). Dropped shows have no hero tracker.
- **Completing from a season card** doesn't ask for confirmation. A mistake can be deleted in History.
- **Just finished is exact:** `setShowStatus` marks the viewing it creates or closes as exact only for a "today" choice. Other seasons created by Watched stay approximate with no date, as before.
- **New server actions:**
  - `getWatchingSeasons` (`src/app/actions/seasons.ts`) gives the Watching picker in Search and Browse its seasons. If it fails, the button starts the default season instead of blocking.
  - `searchMatches` (`src/app/actions/matches.ts`) is used by Replace match. `/api/tmdb/search` now serves only Backfill.

  Both live in their own files, so the test harness's dependency maps for `actions.ts` didn't change.
- **Small refactors:**
  - `TitleSeason` gained `airDate` (same TMDB response, not stored);
  - `firstLine` moved to `src/lib/text.ts` (re-exported from `search.ts`) so client code can use it;
  - `ResultRow` takes an optional `href` and a `label`;
  - `LibraryDrama.progress` became `tracker`.
- **Kept for Phase 6:**
  - the `setCompletionDate` action (tested; no UI uses it now);
  - `setEpisodeProgress` (no UI uses it);
  - `watchingProgress`: the actor page's text label still uses it, and actor pages have no +1.
- **Docs:** ARCHITECTURE (new "Tracking UI" section, routes, tests), README (tracking) and `data-sources-and-terms.md` (one row and a review-log entry; no new data stored).

**Open items**
1. **Deploy** with `npm run deploy`. There are no migrations; `migrate-history` does nothing, as before.
2. **Manual checks** below, on a phone and desktop. In particular: real touch on +1 (quick taps and double taps), the popovers near the bottom of the screen above the tab bar, and native month/year selects on iOS.
3. Tick Phase 5 in the plans `README.md` once they pass.
4. Titles without a TMDB match have no title page, so their dates can't be edited (the copy had none).
5. Undo after "Start Season 3" in the season-complete toast is refused ("newer viewing"), by the Phase 3 rule. Undo there, or use History.
6. **Phase 6 candidates:**
   - remove `setCompletionDate`, `setEpisodeProgress` and `watchingProgress` if still unused;
   - fold `/api/tmdb/search` (Backfill) into a server action;
   - add the +1, History and Watching-picker journeys to the Playwright suite (6.6 already lists them).
