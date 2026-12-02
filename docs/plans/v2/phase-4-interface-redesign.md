# Phase 4: Interface redesign

**Goal:** move from the current single grid of cards to an interface built around artwork and streaming availability, with qualities similar to [JustWatch](https://www.justwatch.com/au) and [Plex Discover](https://watch.plex.tv/en-GB). That means:
- a home page of horizontal rows ("rails");
- your streaming services shown up front;
- full title pages with a "where to watch" section;
- one consistent row of tracking buttons on each title page;
- actor pages listing each actor's other shows.

**Depends on:** Phase 1 (in-library badges, `ActionResult`) and Phase 2 (fault-tolerant provider lookups, the season cache, Australia as the default region, server-side preferences, cast with person IDs). It can run alongside Phase 3. **Size:** L.

Phase 5 then adds episode tracking and history to the screens built here.

## Borrow patterns, not branding

Use the reference sites for structure and behaviour only. Do **not** copy their names, logos, colours, illustrations or page layouts. The app keeps its own visual identity (name, palette, type).

| Quality | Seen on | How it applies here |
|---|---|---|
| Availability first | JustWatch: provider logos on cards; a "Where to watch" section with Subscription / Free tabs | A bar of service logos you can toggle on Browse and Library. Cards show which of *your* services carry the title. Title pages list services grouped by Subscription, Free, With ads, and Rent/Buy. |
| Rails | JustWatch ("Top 10 this week", "New TV shows", per-service picks); Plex category rails | The home page is built from rails, each with "See all". |
| Rich title pages | JustWatch: a strip of section tabs (Where to watch / Episodes / Synopsis / Similar) and season cards. Plex: backdrop hero, Watchlist / Mark as Watched buttons, a cast row with photos | `/title/[tmdbId]` replaces the details pop-up. |
| Filters | JustWatch: genre, release year, rating, production country, a sort dropdown, Reset | Filter chips plus a filter drawer, saved in the URL. |
| Artwork first, dark theme | Both: wide 16:9 backdrops, 2:3 posters | Backdrop cards for in-progress shows, poster cards elsewhere. |

## What TMDB can and cannot provide

TMDB is the only data source, and its limits set what can be built:
- **Rent and buy prices are not available.** TMDB lists *which* services offer a title for subscription, free, with ads, rent or buy, but not prices. Show the offer type only.
- **There are no direct links into Netflix, Stan or other apps.** The provider response includes one `link` per region, which goes to TMDB's watch page for the title. The "Watch" button opens that page.
- **TMDB has no "date added to a service".** A "New on your services" rail can't be exact. Label it **"Recent on your services"** and build it from TMDB discover, filtered to your services and Australia and sorted by first air date.
- **Attribution is required.** The TMDB API terms require a TMDB credit, and TMDB requires availability data to be credited to JustWatch. Put both in the footer and on the Settings page, using the wording recorded in [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md) §3. Update that document's credit status when this ships.

## Tasks

Each task can be shipped and checked on its own. Do them in this order.

### 4.1 Design tokens and shared components
- Read the bundled Next.js docs on images and fonts. Load the `frontend-design` skill for the visual direction.
- Define tokens in `src/app/globals.css`: colours, surface levels, radii, spacing, type scale and motion. Respect `prefers-reduced-motion`.
- The shared `Input` becomes 44px tall on phones (currently 32px).
- Add components in `src/components/media/`:
  - `PosterCard`: 2:3 poster, title, year, up to 3 logos of your services plus "+n", and a library status badge.
  - `BackdropCard`: 16:9 backdrop with a title overlay. Used for in-progress shows; Phase 5 adds progress and +1 to it.
  - `Rail`: horizontal scroll that snaps to cards, with a title, "See all", previous/next buttons on desktop, keyboard scrolling, and a skeleton while loading.
  - `ProviderLogo` and `ProviderBar` (a row of toggleable service logos).
  - `FilterChips` and `FilterDrawer` (a bottom sheet on phones, a side panel on desktop).
  - `ActionBar`: Watchlist / Watching / Watched, Like and Rating. Rating is a compact 1–10 control, replacing the 10-star pop-up that wraps to three rows on phones.
- Image sizes from TMDB: `w342` posters, `w780` backdrops, `w92` provider logos, `w185` cast photos.

### 4.2 App shell and Settings
- Navigation:
  - **Desktop:** top bar with Home, Library, Browse, Upcoming, a search field, and Settings.
  - **Phone:** a fixed bottom tab bar (Home, Library, Search, Upcoming) and a compact top bar.
- Remove the current top strip that says "Streaming region: US".
- A `/settings` page with:
  - **My services** (prominent): the existing service picker, moved here from the dialog.
  - **Advanced** (collapsed): watch region, defaulting to Australia (*low priority*; the region already works through Phase 2.7, this only moves where you change it). Also links to Backup & recovery and Refresh library, moved out of "Library tools".
  - **About**: TMDB and JustWatch credits.
- Add `app/manifest.ts` (standalone display, theme colour, icons) so the app can be added to a phone's home screen. Read `node_modules/next/dist/docs/01-app/02-guides/progressive-web-apps.md` first. No service worker.

### 4.3 Title page `/title/[tmdbId]`
This replaces `ShowDetailsDialog`. Each title gets a real URL, so Back works and you can link to it.
- **Hero:** full-width backdrop with a gradient, poster, title and original title, year, origin country, genres, TMDB score, number of seasons and episodes, and airing status ("Returning Series", "Ended").
- **ActionBar** below the hero. It works for titles in your library and for titles not yet in it; adding uses the Phase 1 rule that never overwrites existing data.
- **Section tabs** that stay at the top while scrolling: Overview · Where to watch · Seasons · Cast · Similar. Phase 5 adds History.
  - **Where to watch (Australia):** services grouped by Subscription / Free / With ads / Rent·Buy. Services you subscribe to are listed first with a "Yours" badge. A "Watch" button opens the TMDB link. If the lookup failed, show "Availability unknown · Retry" (Phase 2.2).
  - **Seasons:** season cards with poster, episode count and air year. Phase 5 adds per-season status and progress.
  - **Cast:** a row of photos with character names, fetched live from TMDB credits (`profile_path`, `character`).
  - **Similar:** a poster rail from `/tv/{id}/recommendations`, falling back to `/similar`.
- Use server rendering with a separate Suspense boundary per section, so a slow TMDB call doesn't hold up the rest of the page.
- Cards everywhere link to the title page instead of opening a pop-up.
- Move "Edit / replace match" and "Remove" to a menu in the hero.

### 4.4 Home page `/`
- The Library grid moves to `/library`. The home page becomes rails, each streamed in behind its own Suspense boundary.
- **Hero:** your most recently watched in-progress show, or a show premiering soon from your Plan to Watch list.
- Rails, in this order (hide any that would be empty):
  1. **Continue watching**: Watching shows as `BackdropCard`s.
  2. **New episodes this week**: Watching shows with `nextEpisodeAirDate` in the next 7 days, from the airing data refreshed in Phase 2.
  3. **Up next in your queue**: the top of the Plan to Watch order.
  4. **Recent on your services**: see "What TMDB can and cannot provide" above.
  5. **Popular K-dramas / C-dramas on [service]**: one rail for each of your top two services, from TMDB discover with `with_watch_providers` and `watch_region=AU`.
  6. **Premiering soon**: the existing upcoming data.
  7. **Because you liked [title]**: from the existing recommender.
- "See all" opens Browse with the same filters already applied (through URL parameters).
- Cache TMDB discover results for rails, for example 1 hour. Read the bundled caching docs for this Next.js version first, because the caching APIs changed in Next 16.

### 4.5 Browse
- A `ProviderBar` at the top: your services as toggles, plus "All services".
- Filter chips for origin (Korean, Chinese, with Taiwan and Hong Kong if Phase 2.6 added them), Dramas / All formats, and offer type (Subscription, Free, With ads).
- The filter drawer adds genre, release-year range, minimum TMDB score and "Hide titles in my library".
- A sort dropdown: Popular, Top rated, Newest.
- The active filters show as removable chips with Reset. Everything stays in the URL through `useUrlState`.
- Replace page-number buttons with "Load more" that appends results. Keep `?page=` in the URL so a reload returns to the same place.
- Keep the existing note that search results can only be filtered within the current page.

### 4.6 Library `/library`
- Use the same filter system as Browse:
  - status tabs: Watching, Plan to Watch, Completed, Dropped, Liked;
  - a `ProviderBar` built from each title's stored availability, with counts;
  - origin chips;
  - sorting by queue, title, rating or recently completed.
- Use `PosterCard`s.
- Reordering Plan to Watch:
  - Only show the drag handle in an explicit reorder mode.
  - When reordering isn't available, say why ("Reordering is available with Plan to Watch · All countries · No search").
  - Today, a show in another list that has a planned season disables reordering for the whole queue. Only check shows whose overall status is Plan to Watch.

### 4.7 Search
- One search, opened from the top bar or the Search tab, replacing the Quick Add dialog.
- Results in two groups:
  - **In your library**: matches on title, original title and alternative titles.
  - **On TMDB**: poster, title, original title, year, country, first line of synopsis, and the Phase 1 in-library badge.
- "More results" loads the next TMDB page.
- Each TMDB result has quick Watchlist and Watched buttons; Phase 5 adds Watching. Tapping the row opens the title page.

### 4.8 Actor pages `/person/[id]`
Needs Phase 2.8. Rules for using outside sources are in [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md) §2.3–2.5.
- **Cast row on title pages:** photo, name and character. Each links to `/person/[id]`.
  - For shows in your library, the row comes from `DramaCredit`.
  - For other shows, it comes from the live TMDB credits.
  - Shown in TMDB billing order, with no main/supporting split.
- **Actor page:**
  - **Header:** photo, name, "also known as" (often includes the name in Korean or Chinese script), birthday, place of birth, and biography if TMDB has one.
  - **In your library:** their shows that you track, with your status, rating and progress. This comes from the local database, so it appears instantly.
  - **Other TV:** from `/person/{id}?append_to_response=tv_credits,external_ids`, newest first, as poster cards with add buttons.
    - Talk, reality and news shows, and appearances of 1–2 episodes, are hidden by default behind "Show all".
    - Streaming logos appear only for titles already in your library. Looking up availability for every credit would mean dozens of TMDB requests.
  - **Links:** "View on MyDramaList" and "View on AsianWiki" as plain text links opening in a new tab, shown only when Wikidata has the IDs. Title pages get the same links.
- **Caching:**
  - Store the TMDB person response in `PersonCache` (`personId`, JSON, `fetchedAt`). Reuse it for 7 days, then refresh it in the background on the next visit.
  - Delete entries older than 6 months (TMDB terms).
- **Wikidata lookup:**
  - **Actors:** TMDB person ID (P4985) gives MyDramaList (P3862) and AsianWiki (P10275).
  - **Shows:** TMDB TV series ID (P4983, verify first) gives MyDramaList title (P3868) and AsianWiki (P10275).
  - Store the IDs on `Person` / `Drama` with `linksFetchedAt`, and check again every 6 months.
  - Send a descriptive User-Agent, as Wikimedia's policy asks.
  - **Never request anything from mydramalist.com or asianwiki.com.**
- **Library filter:** "Shows with [actor]", set from an actor page's "Show in my library" link.
- **Speed:**
  - Cast-row links let Next.js prefetch actor pages.
  - The first visit to an uncached actor makes one TMDB request and one Wikidata request in parallel. The header and "In your library" render immediately; "Other TV" and the links stream in behind Suspense.

### 4.9 Remove what the new screens replace
- Remove: `ShowDetailsDialog`, `QuickAddModal`, the "Library tools" `<details>` section, `StreamingSettings` in the layout, and the separate Discover and Suggest dialogs.
- Their features live on as rails, Settings sections or title-page actions.
- Keep Rewatch as a home rail, "Due for a rewatch". Its "Watch again" button stays as it is until Phase 5 turns it into a real rewatch.

### 4.10 Viki and iQIYI from US listings
Do this after 4.3, 4.5 and 4.6, which build the screens it changes. It can go before 4.9.

**Why.** Viki and iQIYI are important services to the owner, but TMDB has no Australian data for either (Rakuten Viki is ID 344, iQIYI is 581). A check of the 328 library titles on 2 Dec 2026 found:

| Region | On Viki | On iQIYI |
|---|---|---|
| Australia | 0 | 0 |
| US | 157 | 5 |
| Canada | 156 | 4 |

103 of the 328 titles were on none of the owner's Australian services, and 88 of those were on Viki or iQIYI in the US or Canada. The owner chose US listings as the stand-in. Viki licenses shows region by region, so a US listing means a title is *probably* on Viki in Australia, not certainly. iQIYI's data is thin in every region, so expect few iQIYI matches.

**No new data source.** TMDB's `watch/providers` response already includes every region, and library titles already get it in the one request per title from Phase 2. Browse uses the same TMDB discover endpoint with `watch_region=US`. Nothing is fetched from Viki or iQIYI.

- **Storing.** When a title is synced, keep the Australian services as now. Also keep Viki and iQIYI entries from the US results, recorded with the region they came from (`US`).
  - If TMDB ever has Australian data for a title on either service, use that and skip the US entry. This needs no code change later.
  - Titles synced before this task don't have the US entries. Add that to the background refresh's catch-up condition (Phase 2.5), so they fill in over a few Library visits.
- **My services (Settings, 4.2).** List Viki and iQIYI with the note "From US listings: may not all be available in Australia". The owner asked for both as defaults on 2 Dec 2026, so add them to `DEFAULT_STREAMING`. A saved selection isn't changed, so the owner may need to tick them once.
- **Cards and title page.** Show the Viki or iQIYI logo with a small "US" marker. On the title page, list them in their own group, "Probably available (US listing)", below the confirmed Australian services.
- **Library `ProviderBar` (4.6).** Viki and iQIYI get toggles and counts from the stored US entries.
- **Browse `ProviderBar` (4.5).** Viki and iQIYI toggles query discover with `watch_region=US`. **Decide before building:** how Browse combines results when Viki or iQIYI is selected together with Australian services, since that needs two discover queries with separate paging.
- **Credits.** Same JustWatch credit as the rest of the availability data. Note in [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md) §2.2 that US listings stand in for Viki and iQIYI.

## Verification

- [ ] At 375px, 768px and 1280px wide: no horizontal page scroll, rails scroll smoothly, every control is at least 44px, and the filter drawer works as a bottom sheet on a phone.
- [ ] Home loads even when one rail's TMDB request fails: that rail shows "Couldn't load · Retry", and the others render.
- [ ] Title page:
  - shows Australian availability with your services first;
  - "Watch" opens the TMDB watch page;
  - Back returns to the previous scroll position.
- [ ] Browse:
  - selecting Netflix and "Korean" gives a URL that reopens the same view;
  - "See all" from a home rail opens Browse with the matching filters.
- [ ] Every flow from before still works: add (with the in-library badge), status, like, rating, reorder, remove with Undo, backup, refresh.
- [ ] TMDB and JustWatch credits are visible in the footer and on Settings.
- [ ] The app opens full-screen when added to a phone's home screen.
- [ ] Title page → tap an actor:
  - "In your library" appears instantly;
  - "Other TV" follows within a second or two;
  - a second visit is instant.
- [ ] MyDramaList and AsianWiki links open the right pages where present, and are hidden where Wikidata has no ID. The server log shows no requests to either site.
- [ ] Viki and iQIYI (4.10):
  - with both ticked in My services, about 150 library titles show the Viki logo with a "US" marker;
  - their title pages list Viki under "Probably available (US listing)", not with the Australian services;
  - the Library's Viki toggle shows the same count;
  - the Browse Viki toggle returns K-dramas and C-dramas.

## Progress

- [x] 4.1 Design tokens and shared components (`976399c`)
- [x] 4.2 App shell, Settings and manifest (`de79cb1`)
- [x] 4.3 Title page `/title/[tmdbId]` (`1138a64`)
- [x] 4.4 Home page of rails (`ae4af19`)
- [x] 4.5 Browse (`356f4f4`)
- [x] 4.6 Library `/library` (`474f8c2`)
- [x] 4.7 Search (`705a8d3`)
- [x] 4.8 Actor pages `/person/[id]` (`3b1ff77`)
- [x] 4.10 Viki and iQIYI from US listings (`0f94365`)
- [x] 4.9 Remove what the new screens replace (`e8ca6eb`, season status kept `2a8146f`)
- [ ] Deploy (one migration) and the manual checks (above)

## Session notes

### 3 December 2026

Branch `v2/phase-4`, based on `main` at `d5cd903` (Phases 0–3). Not merged. `npm run verify` passes: 147 tests, lint, tsc, `prisma validate` and the build. The live `dev.db` was only ever read (copied with SQLite's backup API, read-only); every migration, refresh and click-through ran against copies.

**Owner's decisions (3 Dec 2026)**
1. **Visual direction:** refine the current look. Dark slate surfaces, violet for Korean titles and primary actions, rose for Chinese titles, amber for ratings and "Yours"; Geist for text and Barlow Condensed for titles.
2. **Browse with Viki/iQIYI plus Australian services:** run both discover queries and merge each page in the sort order (order across pages is approximate).
3. **Wikidata User-Agent:** `MyDramas/1.0 (personal non-commercial app; drama tracker)`, no contact details.
4. **Backfill:** in the Library's "⋯" menu ("Add titles you've watched…").

**Order:** 4.1 → 4.2 → 4.3 → 4.4 → 4.5 → 4.6 → 4.7 → 4.8 → 4.10 → 4.9, as the plan allows.

**Done**
- **4.1:** tokens in `globals.css` (surfaces, accents, type scale, motion; `prefers-reduced-motion` turns motion off). Inputs are 44px everywhere, not just on phones. `src/components/media/`: `PosterCard`, `BackdropCard`, `Rail`, `ProviderLogo`/`ProviderBar`, `FilterChips`/`FilterDrawer` (Base UI drawer, bottom sheet on phones, side panel from 768px), `ActionBar`, `RatingControl` (a 5 × 2 grid of numbers in a popover) and, in 4.5, `QuickAdd`.
- **4.2:** desktop top bar and phone tab bar; the region strip is gone. `/settings` with My services (the old dialog's picker as tiles), Advanced (region, Backup & recovery, Refresh library) and About. TMDB credit with the official logo (`public/tmdb-logo.svg`) and the JustWatch credit in the footer and on Settings. `app/manifest.ts` with icons drawn by `ImageResponse`. A minimal shared toast (`src/components/toast.tsx`) now carries "Removed … · Undo".
- **4.3:** title pages as planned. Where to watch and Similar stream separately; a library title still renders from the database if TMDB fails. Cards everywhere link to the title page.
- **4.4:** Home rails in the planned order; TMDB rails cached an hour and shown as "Couldn't load this row · Retry" on failure. Checked with `TMDB_FAULT_RATE=1 TMDB_FAULT_PATH='^/discover/tv'`: Home returned 200, the five TMDB rails showed Retry, the database rails rendered. Due for a rewatch is hidden on the real library today: no liked Completed title finished more than six months ago (all dates are from the 25 Aug 2026 import).
- **4.5:** Browse as planned, rendered on the server from the URL. Checked: `?services=8&origin=KR&page=2` reloads to the same 40 cards; opening a title and going Back restored the list and the exact scroll position (2600px).
- **4.6:** Library as planned. Reordering no longer depends on other shows' planned seasons.
- **4.7:** `/search` as planned, also server-rendered.
- **4.8:** actor pages, `PersonCache`, Wikidata link-outs on actor and title pages, "Show in my library" (`/library?person=`). Checked: an uncached actor's first byte (header, In your library) at 0.16 s, the rest at 1.15 s; second visit 0.01 s. Park Seo-jun's MyDramaList and AsianWiki IDs were stored on his `Person` row. The server log shows no requests to either site.
- **4.10:** as planned. Checked on a copy after "Refresh all titles" (328 of 328, no failures): 157 titles on Viki and 5 on iQIYI (the plan's 2 Dec counts); the Library's Viki toggle shows 157; a Viki title lists it under "Probably available (US listing)"; Browse with Netflix + Viki merges both.
- **4.9:** removed the details pop-up, Quick Add, the Discover, Suggest next, Recommend next and Rewatch dialogs, the star rating, the like toggle, `/api/tmdb/show`, `/api/recommendations`, `/api/streaming`, and unused UI primitives.
- **Click-through on a copy** (scripted): add to Watchlist from a title page, like, rate 8, Watched (records a viewing, keeps the like), Remove, Undo: all passed. Setting S2 of A Shop for Killers to Watching from its title page recorded the viewing and made the show Watching.
- **Layout checks** in headless Chrome with device emulation: no horizontal scroll at 375, 768 and 1280px on Home, Library, Browse, Search, Settings, a title page, an actor page and Upcoming. The filter drawer opens as a bottom sheet at 375px and a side panel at 1280px. Controls flagged under 44px were fixed, except inline text links in sentences (e.g. "JustWatch") and the "Hide titles in my library" checkbox, whose whole 44px label is the target. Touch, swipe and real-device behaviour still need the manual checks.
- **Docs:** ARCHITECTURE, README and `data-sources-and-terms.md` updated (endpoints, credits now shown, Wikidata in use, P4983 verified, US listings, new caches, the new font and the TMDB logo, a review-log row).

**Deviations from the plan**
- **Caching:** `unstable_cache`, not `"use cache"`. The bundled docs tie `"use cache"` to `cacheComponents: true`, which would change how every page renders.
- **Browse and Search render on the server from the URL** instead of fetching in the browser. That is what makes Back restore results and scroll position without workarounds.
- **Done early:** the Library moved to `/library` in 4.2, so the new navigation had somewhere to go; `/search` forwarded to Browse until 4.7. `StreamingSettings` and the old navigation were removed in 4.2, when they were replaced.
- **Season status kept:** the details pop-up's per-season status menus moved to the title page's season cards for library titles, so nothing was lost before Phase 5.3 adds season actions.
- **Library cards:** the status dropdown, like and rating buttons on each card are replaced by a "⋯" menu (status, move to top of queue, edit / remove). Like and rating are on the title page.
- **Browse filters:** origin chips are multi-select (Korean, Mainland China, Taiwan, Hong Kong; none = all four). "Dramas / All formats" is one "All formats" chip. The old "Not available" tab is "Not on my services" in the drawer. Old `?country=`, `?sort=rating|year` and `?availability=` links still work.
- **Rail titles:** "Popular dramas on Netflix" (shorter than "Popular K-dramas / C-dramas on …"). The top two services are the ones carrying the most library titles.
- **Removed with no direct replacement:** Discover's per-browser dismissals and Suggest next's random pick (Up next in your queue covers it).
- **`TMDB_FAULT_PATH`** added for the "one rail fails" check.
- **Wikidata IDs** are stored on `Person` rows only for people already in your library's cast (the TMDB refresh doesn't create `Person` rows); others are cached for a week.
- **Upcoming** got the new page heading instead of its back arrow; otherwise unchanged.
- **Generated types:** `next typegen` regenerated `.next/types` and `.next-verify/types` (types only; the running service's build wasn't touched), and the stale `.next/dev/types` from 2 Dec was deleted so `tsc` didn't fail on removed routes. `next dev` recreates it.

**Open items**
1. **Deploy** with `npm run deploy` (it backs up first). It applies one additive migration, `20261202231150_person_cache_and_links` (tested on a copy only). Until then the dev server on port 3001, which uses the live `dev.db`, fails on this branch's code.
2. **After deploying**, run Settings › Advanced › Refresh library → "Refresh all titles" so every title gets its Viki/iQIYI US entries (or let the background refresh catch up over about 17 visits). The live library had no saved services row on 3 Dec, so the new defaults (including Viki and iQIYI) apply without ticking anything; if you save services before deploying, tick both.
3. **Manual checks** above, on a phone and desktop. In particular: the filter drawer as a bottom sheet, rail swiping, reorder by touch, and adding to the home screen.
4. **`data-sources-and-terms.md`:** the "Action due" note still says titles were last synced Aug–Oct 2026, but Phase 3's notes record "Refresh all titles" on 2 Dec. Update it at the next review. Still unverified: the JustWatch wording, Wikimedia's User-Agent policy and Wikidata licence pages, and the MyDramaList/AsianWiki terms.
5. **Phase 5:** +1 episode on `BackdropCard` and Watching cards, the Watching season picker in `ActionBar` and Search, Undo for episodes in the toast, card menu items, and the History tab.
6. **Fonts in this sandbox:** a background `next dev` couldn't reach Google Fonts and fell back to system fonts; every `next build` downloaded them. Not an app problem, but check the titles use the condensed face after deploying.
7. Tick Phase 4 in the plans `README.md` once the manual checks pass.
