# Phase 2: Sync resilience

**Goal:** a slow or failed TMDB request affects one item, not a whole page. Airing data for Watching shows stays current without a manual refresh. Titles are searchable by their English and original names. Australia becomes the default streaming region. Cast is stored with TMDB person IDs, ready for actor pages.
**Depends on:** Phase 0. Phase 3 needs 2.4; Phase 4 needs 2.2, 2.4, 2.7 and 2.8. **Size:** M. **Resolves:** P0-8, P1-8, P1-10.

## Why

- [`catalog.ts`](../../../src/lib/catalog.ts) runs about 20 strict provider lookups through `Promise.all`. A single timeout or 429 turns Browse into a 502.
- [`recommender.ts`](../../../src/lib/recommender.ts) (cast lookups) and `getShowDetails` (providers) fail the same way.
- The axios client in [`tmdb.ts`](../../../src/lib/tmdb.ts) has a timeout but no retry, no backoff, no 429 handling and no concurrency limit. `.run/server.log` already shows show-details timeouts.
- Airing data and providers update only through the manual Refresh dialog.
- Refresh fetches `/tv/{id}` twice for Watching shows.

## Tasks

### 2.1 Retry, backoff and a concurrency limit in one place
Add `src/lib/tmdb-request.ts`, used by every TMDB call:
- **Retries:** network errors, timeouts, 5xx and 429, up to 3 attempts.
- **Backoff:** exponential with jitter (about 300 ms, then 900 ms). For 429, honour `Retry-After`, capped at 10 s.
- **Concurrency:** at most 8 requests in flight. Write a small in-house queue; no new dependency is needed.
- **Never retry** 401 or 404. A 401 means the API key is wrong; log it once, clearly.
- Unit-test this with a fake transport: retry on 503, honour `Retry-After`, give up after 3 attempts, no retry on 404, never more than 8 requests at once.
- Give the in-memory genre cache in `recommender.ts` a 1-week expiry. Today it lasts as long as the server process, which can run for months; see [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md) §4.2.

### 2.2 Failures stay local
- **Catalog:** use `Promise.allSettled` for providers. A failed lookup becomes `providers: null`, and the card shows "Availability unknown" rather than "Not on your services". When the availability filter is active, keep unknown items rather than wrongly excluding them.
- **Recommendations:** a failed cast lookup gives `cast: []`. The recommendation is still shown, just without the "Features …" reason.
- **Show details:** a failed providers call gives `watchProviders: null` with `providersError: true`. The dialog renders the details with "Couldn't load streaming info · Retry".
- Do not cache failures (this matches the current behaviour).

### 2.3 One details request per refresh
- Make one `/tv/{id}` request return both the enrichment fields and the `AiringInfo` (`next_episode_to_air`, `last_episode_to_air`, `seasons`, `status`). Remove the separate `getDramaAiringInfo` call from `refreshLibrary`.
- Fetch details, credits and alternative titles (2.6) in one request with `append_to_response=credits,alternative_titles`. Confirm the response shape against TMDB's TV details documentation, and keep separate calls if it differs.

### 2.4 Season cache on `Drama` (required by Phase 3)
- Migration: `ALTER TABLE Drama ADD COLUMN tmdbSeasons TEXT`. It holds JSON `[{ "n": 1, "episodes": 16, "airDate": "2026-01-03", "name": "Season 1" }]` and excludes season 0.
- Fill it on add, refresh and replace-match from the same details response.
- Add a validator and parser in `src/lib/tmdb-seasons.ts`. Treat `episode_count` 0 or null as "unknown" (`episodes: null`), because announced seasons often report 0.
- Include it in backup export and import. The backup stays version 1, since the column is nullable and older backups simply lack it.

### 2.5 Refresh Watching shows automatically
- Read `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`.
- On Library render, call `after()` to refresh Watching titles whose `airingSyncedAt` is older than 12 hours: at most 10 titles per run, oldest first.
- Allow only one run at a time: a module-level promise plus a `lastRunAt` guard of at least 10 minutes.
- Use the same strict commit rules as the manual Refresh. A failure leaves the stored data untouched.
- Show "Updated 3h ago" in the Library tools. The manual Refresh dialog stays for refreshing everything.

### 2.6 Titles and origin
- On add and refresh, fetch `/tv/{id}/alternative_titles` (it can go through `append_to_response`). Store a deduplicated, pipe-separated `altTitles` column (new nullable column, in the same migration as 2.4).
- Library search matches `title`, `originalTitle` and `altTitles`.
- If the stored `title` contains no Latin letters and TMDB now returns an English `name`, update the `title` on refresh. Titles cannot be edited by hand, so nothing you typed is lost.
- **Optional:** add a nullable `originCountry` column (raw ISO code) so the Library can offer Taiwan and Hong Kong under "Chinese". Do this only if you want that breakdown, because it adds a filter option.

### 2.7 Australia by default; preferences stored on the server
Today the default is the US, with US provider IDs, in `DEFAULT_STREAMING` ([`streaming-preferences.ts`](../../../src/lib/streaming-preferences.ts)). Preferences live in a per-browser cookie, so the phone, tablet and laptop can each have different settings.
- **Default region `AU`.**
  - Choose the default subscriptions from TMDB's `/watch/providers/tv?watch_region=AU` list. Do **not** reuse the US IDs: some services use different IDs in different regions (Amazon Prime Video, for example).
  - Likely candidates to check: Netflix, Disney+, Amazon Prime Video, Stan, Binge, Apple TV+, Rakuten Viki, iQIYI, SBS On Demand, ABC iview. SBS On Demand and Viki carry many K-dramas.
- **One set of preferences for every device.**
  - Add a `Setting` table (`key` text primary key, `value` JSON text, `updatedAt`). Read and write the streaming preferences there instead of the cookie.
  - On the first read, if there is no database row and the browser still has the old cookie, save the cookie's value to the database, then stop using the cookie.
  - Include settings in the backup export as an optional `settings` field; older backups without it still import.
- **Bring stored availability over to the new region.**
  - Titles whose stored availability is tagged with another region (legacy arrays count as US) are currently hidden until refreshed.
  - Extend the 2.5 background job: after the Watching refresh, refresh providers for up to 20 mismatched titles per run, so the library catches up on its own. A manual "Refresh all" still does it in one go.
- The UI for changing the region stays where it is for now. Phase 4 moves it to Settings › Advanced (low priority).

### 2.8 Cast with TMDB person IDs (for actor pages)
Today the cast is stored as the top 5 names in one comma-separated text field (`Drama.cast`), with no TMDB person IDs. Actor pages (Phase 4.8) need the IDs.
- Migration:
  ```prisma
  model Person {
    id          Int           @id // TMDB person ID
    name        String
    profilePath String?
    fetchedAt   DateTime
    credits     DramaCredit[]
  }

  model DramaCredit {
    dramaId      String
    personId     Int
    character    String?
    order        Int        // TMDB billing order
    episodeCount Int?
    drama        Drama      @relation(fields: [dramaId], references: [id], onDelete: Cascade)
    person       Person     @relation(fields: [personId], references: [id])

    @@id([dramaId, personId])
    @@index([personId])
  }
  ```
- Fill from `/tv/{id}/aggregate_credits`, which covers all seasons and includes episode counts. Fetch it in the same request as the details (2.3).
  - Keep the **top 20** cast members by billing order.
  - Don't distinguish main from supporting roles, and accept partial casts (your decisions).
- On add and refresh, replace the drama's credits in one transaction and upsert the `Person` rows.
- Fill the existing library through the 2.5 background job: up to 20 titles with no credits per run, so the library is covered after normal use within about a day. Refresh all does it in one go.
- Keep `Drama.cast` filled until Phase 6, when the cards and recommender switch to `DramaCredit`.
- Credits are not included in backups. They are TMDB data and are rebuilt by refresh; record this in the README backup section.
- The credits follow the drama's sync date for TMDB's 6-month limit; see [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md) §4.

## Manual checks

- [ ] After a few background runs, `select count(distinct dramaId) from DramaCredit` approaches the number of library titles with TMDB IDs.
- [ ] With no preferences saved, the app shows "AU" availability, and the default services exist in TMDB's Australian provider list.
- [ ] Change your services on the phone; the laptop shows the same selection after a reload.
- [ ] After switching the region, the library's availability fills back in over the next few page loads, or straight away with Refresh all.
- [ ] Block `api.themoviedb.org` for provider calls only (for example, inject failures behind a dev-only `TMDB_FAULT_RATE` environment variable). Browse still renders, with some cards showing "Availability unknown".
- [ ] Show details for a title whose providers call fails still shows synopsis, cast and seasons.
- [ ] Set a Watching title's `airingSyncedAt` to 2 days ago and load the Library. Within a minute, `airingSyncedAt` is current.
- [ ] Search the Library by a C-drama's English alternative title and find it.

## Progress

- [x] 2.1 Retry, backoff and a concurrency limit in one place (`56804ee`)
- [x] 2.2 Failures stay local (`4ee4fbe`)
- [x] 2.3 One details request per refresh (`8ce36f1`)
- [x] 2.4 Season cache on `Drama` (`04212dd`)
- [x] 2.5 Refresh Watching shows automatically (`a07b0e7`)
- [x] 2.6 Titles and origin, including the optional `originCountry` (`b0ebcd2`)
- [x] 2.7 Australia by default; preferences stored on the server (`343bb95`)
- [x] 2.8 Cast with TMDB person IDs (`072305e`)
- [ ] Manual checks (above)

## Session notes

### 2 December 2026

Branch `v2-phase-2`, based on `main` (which already contains Phases 0 and 1). Not merged. `npm run verify` passes: 98 tests, lint, tsc, `prisma validate` and the build.

**Order:** 2.1 → 2.2 → 2.3 → 2.4 → 2.6 → 2.8 → 2.7 → 2.5. The background job (2.5) came last, so it was built once with all three of its jobs.

**Done**
- **2.1:** `src/lib/tmdb-request.ts` wraps the Axios adapter of the shared `tmdb` client, so every TMDB call gets retries, backoff and the limit without call-site changes.
  - Up to 3 attempts for network errors, timeouts, 5xx and 429. Backoff is about 300 ms, then 900 ms, with jitter; `Retry-After` is honoured, capped at 10 s.
  - At most 8 requests in flight. A slot is held only while a request is on the wire, not during backoff.
  - Other 4xx are never retried. A 401 is logged once.
  - `TMDB_FAULT_RATE` (0–1) fails that share of per-title `/watch/providers` requests with a fake 503, which goes through the normal retries.
  - The recommender's genre cache expires after 1 week.
  - Tested with a fake transport, and once against a local HTTP server with real Axios.
- **2.2:**
  - Browse uses `Promise.allSettled`. A failed lookup gives `providers: null` and the card says "Availability unknown"; the availability filter keeps those titles.
  - A failed recommendation cast lookup gives `cast: []`.
  - Show details returns `watchProviders: null` with `providersError: true`. The dialog shows "Couldn't load streaming info · Retry", and Retry reloads the details in place.
- **2.3:** add, backfill, refresh and replace match use one request: `/tv/{id}?append_to_response=aggregate_credits,alternative_titles,watch/providers`.
  - The shape was checked against a live response.
  - A reply missing an appended part counts as a failure, so nothing is cleared.
  - `getDramaAiringInfo` is gone, replaced by `airingFromDetails` on the same response.
  - The commit logic lives in `src/lib/library-sync.ts` (`syncDramaFromTmdb`), shared by manual and background refresh.
- **2.4:** `Drama.tmdbSeasons` (`src/lib/tmdb-seasons.ts`) is filled on add, backfill, refresh and replace match, and included in backup export/import with validation. Backups stay version 1.
- **2.5:** the Library page calls `after(() => startBackgroundRefresh(region))` (`src/lib/background-refresh.ts`).
  - Each run refreshes up to 10 Watching titles over 12 h old, then up to 20 catch-up titles, oldest first. A catch-up title has availability for another region (legacy arrays count as US), or no credits.
  - One run at a time, at least 10 minutes apart.
  - Library tools shows "· Watching shows updated 3h ago".
- **2.6:**
  - `altTitles` and `originCountry` are stored on add and refresh.
  - Library search matches title, original title and alternative titles.
  - Refresh replaces a title with no Latin letters with TMDB's English name.
  - The Country filter adds "Chinese · Mainland China / Taiwan / Hong Kong".
- **2.7:**
  - A `Setting` table stores the streaming preferences. Default: AU with Netflix 8, Prime Video 119, Disney+ 337, SBS On Demand 132 and ABC iview 135.
  - An old cookie moves to the database on first read, except a US one, which is ignored (your choice). Saving deletes the cookie.
  - Backups carry an optional `settings` field.
- **2.8:** `Person` and `DramaCredit` hold the top 20 cast from `aggregate_credits`, replaced in the same transaction as the rest of each TMDB write. `Drama.cast` is still filled. Credits aren't in backups (README says so).
- **Migrations** (each created and tested on a copy of the library only; the live `dev.db` was not touched):
  - `20261202053530_tmdb_seasons_alt_titles_origin`: three nullable `Drama` columns.
  - `20261202053819_person_and_drama_credit`
  - `20261202054036_setting`
- **Docs:** README, ARCHITECTURE and `data-sources-and-terms.md` are updated (endpoints, genre cache TTL, origin, freshness note).
- **End-to-end smoke test** (`next dev` on port 3102 against a migrated copy, live TMDB):
  - The first Library load ran the background job: "21 updated, 0 failed (1 Watching, 20 catching up)". That gave 408 credits, 380 people, 21 titles tagged AU, and the Watching show's airing data refreshed.
  - The next load within 10 minutes didn't start another run, and showed "Watching shows updated just now".
  - With `TMDB_FAULT_RATE=1`, Browse returned 200 with all 20 cards unknown, and Show details kept synopsis, cast and seasons with `providersError: true`.

**Deviations from the plan**
- **Branch name:** `v2-phase-2`, matching the earlier phases.
- **Availability in the same request:** refresh appends `watch/providers` as well, so a title is one request rather than two. Show details still fetches availability separately, so it can fail on its own (2.2).
- **Cast from `aggregate_credits` everywhere:** `Drama.cast` (top 5) and the Show details cast (top 8) now come from `aggregate_credits`. The old `/credits` call remains only for recommendation candidates outside the library.
- **The background job refreshes whole titles:** for region and cast catch-up it does a full refresh with the same strict rules, since it's the same single request. Region and missing cast share one budget of 20 per run, not 20 each. Nearly every title needs both, so the library catches up in about 17 runs.
- **"Updated … ago"** shows the oldest `airingSyncedAt` among Watching titles, and is hidden when nothing is Watching.
- **`connection()` in the root layout:** without the cookie read, Next would otherwise prerender pages at build time. All routes are confirmed dynamic (ƒ) in the build.
- **Prime Video grouping:** Prime Video's AU ID (119) joins its US ID and ad tier in `services.ts`.
- **Viki and iQIYI aren't defaults.** You asked for them, but TMDB has no AU entry for either. Filtering AU by them returns 0 K/C-dramas, and the settings dialog couldn't show them to untick. Follow-up (2 Dec 2026): the owner chose TMDB's US listings as a stand-in for both, planned as Phase 4.10.
- **Episode counts:** when TMDB's `total_episode_count` is 0, the count is summed from the person's roles.
- **Restoring a removed title** still makes no TMDB call (Phase 1 rule), so its credits come from the background job.
- **Person IDs:** Prisma generated `Person.id` as `INTEGER PRIMARY KEY AUTOINCREMENT` (its SQLite default for an `Int @id`). It's harmless, because TMDB IDs are always supplied.

**Open items**
1. **Deploy** to apply the three migrations: `npm run deploy` backs up first. Until then, the dev server on port 3001 (which uses the same `dev.db`) fails on the new code. After deploying, the library catches up over about 17 Library visits, or straight away with Refresh all titles.
2. **Leftover `Person` rows:** they remain when a title's cast changes or a match is replaced. They're harmless; clean them up in Phase 6 (and in the §4.4 purge).
3. **Background refresh triggers:** only Library visits trigger it, not Browse or Upcoming.
4. **Kocowa (for interest):** in AU, TMDB lists 783 Korean titles on Kocowa. 560 scripted dramas are on none of your five services: mostly long-running daily or weekend dramas and historical series (Jewel in the Palace, Jumong, High Kick, Giant, Dream High). None are in your library. Phase 4's service filters could offer an "on services I don't have" view.
5. **Carried over:** moving the region setting to Settings › Advanced (Phase 4), the TMDB credit (Phase 4.2), and the open items from Phases 0 and 1.
6. **Plans README:** tick Phase 2 once the manual checks pass.

**How to run the manual checks**
- Fault injection: start any server with `TMDB_FAULT_RATE=1` (every per-title availability lookup fails) or `0.5`.
- Stale Watching title, on the live library after deploying (back up first) or on a copy:
  ```sh
  sqlite3 dev.db "update Drama set airingSyncedAt = strftime('%Y-%m-%dT%H:%M:%S.000+00:00','now','-2 days') where status='WATCHING';"
  ```
  Then load the Library and re-check `airingSyncedAt` after a minute. The 10-minute guard applies per server process: restart the server, or wait 10 minutes, if a run just happened.
- Credit coverage: `select count(distinct dramaId) from DramaCredit;` against `select count(*) from Drama where tmdbId is not null and removedAt is null;`.
