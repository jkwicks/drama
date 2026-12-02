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
