# Data sources, terms and credits: periodic review

This document records every external data source the app uses, the terms that apply to each, the credits the app must display, the data it stores, and known data-quality limits. **Review it every 6 months**, and never leave more than 12 months between reviews. Terms change, APIs change, and cached data must stay within TMDB's 6-month limit.

| | |
|---|---|
| Last reviewed | 2 December 2026 (initial version, written alongside the v2 plan) |
| **Next review due** | **2 June 2027** (no later than 2 December 2027) |
| Owner | The app's single user |

> **Data age:** every title was refreshed on 2–3 Dec 2026. From Phase 6.8 the background refresh also refreshes the 10 oldest titles (synced over 30 days ago, removed titles included) on each run, so nothing should approach TMDB's 6-month limit (see [§2.1](#21-tmdb-the-movie-database)) while the app is in use. Check with `npm run data:review` ([§4.3](#43-freshness-queries)). If the app goes unused for months, run Settings › Advanced › Refresh library → "Refresh all titles".

---

## 1. Review checklist

Work through this list at each review, then add a row to the [review log](#7-review-log).

1. **Terms.** Re-read each source's terms at the URLs in [§2](#2-sources-and-terms) in a normal browser. Note any change in the source's "Last checked" column. If a change affects the app, add a task to the current plan.
2. **Unverified items.** Try again to verify anything marked **UNVERIFIED** in §2.
3. **Credits.** Confirm the credits in [§3](#3-required-credits) are visible in the running app and the wording still matches each source's current requirement.
4. **Data age.** Run the queries in [§4.3](#43-freshness-queries). No TMDB-derived row may be more than 6 months old. Refresh anything older than 5 months.
5. **Health.** Run the checks in [§5](#5-operational-health-checks): API key, error rates, background refresh, backups.
6. **Known issues.** Reread [§6](#6-known-data-limitations-accepted). Remove any that are fixed, and add new ones.
7. **Dependencies.** Check TMDB's API changelog for deprecations to endpoints listed in §2.1. Run `npm outdated` and plan updates.
8. **Next date.** Set "Last reviewed" and "Next review due" at the top of this document.

---

## 2. Sources and terms

### 2.1 TMDB (The Movie Database)

| | |
|---|---|
| Role | The main source for show metadata, artwork, seasons, airing dates, cast and person data, and streaming availability (supplied to TMDB by JustWatch) |
| Access | API v3 at `https://api.themoviedb.org/3` with an API key (`TMDB_API_KEY`, server-side only). Images from `https://image.tmdb.org/t/p/…`. |
| Terms | https://www.themoviedb.org/api-terms-of-use. The page said "last updated October 20, 2023" when read on 2 Dec 2026. |
| Last checked | 2 Dec 2026 (the terms page was read directly) |
| Status | **Allowed for this app**: personal and non-commercial use, with the obligations below |

**Clauses that apply** (quoted from the terms as read on 2 Dec 2026):

| Topic | Clause | What it means for this app |
|---|---|---|
| Caching | You may not "Cache, for longer than 6 months, any information obtained through or from TMDB or the TMDB APIs." | Every TMDB-derived value stored in the database must be refreshed within 6 months. See [§4](#4-what-is-stored-and-how-long). |
| Termination | On termination you must "promptly delete or otherwise purge all TMDB Content, including any cached content." | If API access is withdrawn, follow the purge procedure in [§4.4](#44-purge-procedure-if-tmdb-access-ends). |
| Attribution | You must use the TMDB logo and the notice "This [website, program, service, application, product] uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB." | Display it as in [§3](#3-required-credits). |
| Commercial use | The licence is non-commercial; "Commercial use requires a commercial agreement." | Fine for this personal app. Re-check if it is ever shared, monetised or made public. |
| Load | You must not use "an excessive amount of bandwidth" or degrade the service. | Requests are limited to 8 at a time with backoff, and 429 responses are honoured (Phase 2.1). There are no bulk crawls. |
| Machine learning | Using TMDB content "in connection with, including for training, a machine learning" system is prohibited. | Don't feed library or TMDB data into AI or ML features. Re-check before adding any AI-powered feature. |
| Derivatives | The restrictions include "Make derivatives of the TMDB APIs or TMDB Content." | Storing, reshaping and displaying data for the app is normal API use. Re-read this clause if the app starts publishing or exporting TMDB data to anyone else. |

**Rate limits:** the terms give no number. TMDB's developer documentation is the place to check current limits (**UNVERIFIED**: not checked on 2 Dec 2026).

**Endpoints used:**

| Endpoint | Used for | Status |
|---|---|---|
| `/search/tv` | Search page, Browse search, Backfill, Replace match | In use |
| `/tv/{id}` with `append_to_response=aggregate_credits,alternative_titles,watch/providers` | Add, refresh and replace match: details, airing data, cast, alternative titles and availability in **one request per title** (Phase 2.3) | In use |
| `/tv/{id}` with `append_to_response=aggregate_credits` | Title pages: details, seasons and the live cast for titles not in the library (Phase 4.3). The same request lists the seasons for the Watching season picker in Search and Browse (Phase 5.5); nothing from it is stored before the title is added | In use |
| `/tv/{id}/credits` | Top-billed cast of recommendation candidates (titles not in the library), matched to your library's cast by TMDB person ID (Phase 6.8). Not stored. | In use by recommendations only. Library titles use `aggregate_credits` since Phase 2.3. |
| `/tv/{id}/watch/providers` | Streaming availability (JustWatch data) for Browse cards and title pages; library titles get it appended to `/tv/{id}`. Every region in the response is used: your region, plus Viki and iQIYI from US (Phase 4.10) | In use |
| `/discover/tv` | Browse (with `watch_region=US` for Viki/iQIYI), Upcoming, recommendations, home rails (Phase 4.4) | In use |
| `/genre/tv/list` | Recommender; Browse genre filter (cached a week) | In use |
| `/watch/providers/regions`, `/watch/providers/tv` | Settings › My services and Advanced; the US list supplies Viki and iQIYI's names and logos (Phase 4.10) | In use |
| `/tv/{id}/alternative_titles` | Library search by other titles | In use since Phase 2.6, appended to `/tv/{id}` |
| `/tv/{id}/aggregate_credits` | Cast with TMDB person IDs (top 20 per library title, stored in `Person`/`DramaCredit`) and the Show details cast | In use since Phase 2.8, appended to `/tv/{id}` |
| `/tv/{id}/recommendations`, `/tv/{id}/similar` | "Similar" on title pages (similar only when there are no recommendations) | In use since Phase 4.3 |
| `/person/{id}` with `append_to_response=tv_credits,external_ids` | Actor pages, cached in `PersonCache` | In use since Phase 4.8 |

### 2.2 JustWatch (streaming availability, via TMDB)

| | |
|---|---|
| Role | Streaming availability: which services offer a title for subscription, free, with ads, rent or buy, per region. Default region is **AU**. |
| Access | **Indirect only**: TMDB's `/watch/providers` endpoints. The app never contacts JustWatch. |
| Terms | TMDB's watch-provider documentation requires crediting JustWatch as the source of this data. **UNVERIFIED**: this comes from the developer's knowledge of TMDB's documentation and was not re-read on 2 Dec 2026. Confirm the exact wording at the next review. |
| Status | Allowed through TMDB, with JustWatch credited |
| Limits | No prices. No direct links into streaming apps (only TMDB's watch-page link). No "date added to service". Data can be incomplete or out of date. |
| US listings as a stand-in (Phase 4.10) | TMDB has no Australian data for Rakuten Viki (344) or iQIYI (581). Their **US** entries, from the same `/watch/providers` response, stand in and are stored and shown marked "US" ("Probably available (US listing)"). An entry in your own region is used instead when TMDB has one. Same JustWatch credit. Checked 3 Dec 2026 on a refreshed copy of the library: 157 titles on Viki, 5 on iQIYI. |

`justwatch.com` was looked at on 2 Dec 2026 **only as a design reference** for the Phase 4 interface. No content, branding or layout is copied, and nothing is fetched from it.

### 2.3 Wikidata (in use since Phase 4.8)

| | |
|---|---|
| Role | Find a show's or actor's MyDramaList and AsianWiki IDs from their TMDB ID, so the app can link to those sites. Possibly also native-script names (Korean, Chinese). |
| Access | The SPARQL query service (`https://query.wikidata.org/sparql`), one request per person or title (`src/lib/wikidata.ts`), 8-second timeout. IDs are stored on `Person`/`Drama` rows and re-checked after 6 months; for people and shows not in the library, cached for a week. |
| Properties | TMDB person ID **P4985**; TMDB TV series ID **P4983**; MyDramaList people ID **P3862**; MyDramaList title ID **P3868**; AsianWiki ID **P10275**. All five confirmed on Wikidata on 3 Dec 2026, with their URL formats: `mydramalist.com/people/$1`, `mydramalist.com/$1`, `asianwiki.com/index.php?curid=$1` (an AsianWiki page ID). |
| User-Agent | `MyDramas/1.0 (personal non-commercial app; drama tracker)`, with **no contact details** (owner's choice, 3 Dec 2026). |
| Terms | Wikidata's structured data is CC0 (public domain dedication): no attribution required; the app credits it on Settings › About. Wikimedia's User-Agent policy asks automated clients to send a descriptive User-Agent. **UNVERIFIED**: the licence and policy pages were not re-read on 3 Dec 2026. |
| Status | In use, subject to the User-Agent policy |
| Limits | Not every actor or show has these IDs. Link buttons only appear where Wikidata has them. |

### 2.4 MyDramaList

| | |
|---|---|
| Role | **Link-out only.** "View on MyDramaList" text links on actor and title pages (since Phase 4.8), using IDs from Wikidata. No logo. |
| Access | **None.** The app must not fetch, scrape or proxy MyDramaList pages or APIs, including through unofficial scraper APIs. |
| Terms | https://mydramalist.com/terms. **UNVERIFIED**: it returned HTTP 403 to an automated request on 2 Dec 2026. |
| robots.txt (checked 2 Dec 2026) | Blocks AI and training crawlers (GPTBot, ClaudeBot, CCBot, Google-Extended and others) completely. For all other crawlers it allows `/` but disallows paths including `/v1/*` (apparently its API), `/edit/*`, `/add/*`, `/admin/*`. |
| Official API | **UNVERIFIED**: the API pages returned HTTP 403. Check in a browser whether an official API exists and on what terms. |
| Status | **Link-out only.** Do not pull data unless an official API with suitable terms is confirmed and recorded here. |
| Why | The terms are unknown. The content (biographies, ratings, reviews) is the site's own. Bot protection blocks server requests anyway, so scraping would be fragile as well as risky. |

### 2.5 AsianWiki

| | |
|---|---|
| Role | **Link-out only.** "View on AsianWiki" text links (since Phase 4.8), using IDs from Wikidata (P10275, a page ID). No logo. |
| Access | **None.** No fetching or scraping. |
| Terms and licence | **UNVERIFIED**: the home page, `robots.txt` and `api.php` all returned HTTP 403 to automated requests on 2 Dec 2026. Check the site footer in a browser for its copyright or licence. |
| Status | **Link-out only.** Reconsider only if its licence is confirmed to allow reuse (for example a Creative Commons licence) and an allowed access method is recorded here. |

### 2.6 Other external resources

| Resource | Use | Notes |
|---|---|---|
| Google Fonts (Geist; Barlow Condensed since Phase 4.1) via `next/font` | Fonts | Downloaded at build time and served by the app itself; no requests at runtime. Both are licensed under the SIL Open Font License. |
| TMDB logo (`public/tmdb-logo.svg`) | Attribution | TMDB's "Primary short (blue)" SVG from https://www.themoviedb.org/about/logos-attribution, downloaded 3 Dec 2026, unmodified. |
| npm packages | Code dependencies | Licences checked as part of dependency updates. |

---

## 3. Required credits

Where they appear: the app footer on every page and **Settings › About** (since Phase 4.2). Title pages also repeat the JustWatch credit under Where to watch.

| Source | Required wording | Logo | Status |
|---|---|---|---|
| TMDB | "This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB." | TMDB logo, as required by the terms: the official "Primary short" asset from TMDB's logos page | ☑ Shown (footer, Settings › About), since Phase 4.2 |
| JustWatch | "Streaming availability data provided by JustWatch." (confirm the exact wording against TMDB's watch-provider documentation) | Not required as far as is known; confirm | ☑ Shown (footer, Settings › About, title pages), since Phase 4.2 |
| Wikidata | Optional: "Links to MyDramaList and AsianWiki via Wikidata." | No | ☑ Shown (Settings › About), since Phase 4.8 |
| MyDramaList, AsianWiki | None needed for plain links. Don't use their logos without permission; text links are fine. | No | n/a |

---

## 4. What is stored, and how long

### 4.1 TMDB-derived data in the database

| Data | Where | Freshness timestamp | Refreshed by |
|---|---|---|---|
| Title, original title, overview, poster, backdrop, year, genres, origin country | `Drama` (the comma-separated `cast` names column was dropped in Phase 6.8; cast is in `DramaCredit`) | `watchProvidersSyncedAt` (refresh updates metadata and providers together) | Manual Refresh, and the background refresh: Watching titles, titles still catching up (another region, or no cast), and since Phase 6.8 the 10 oldest titles over 30 days old on every run, removed titles included. |
| Streaming availability (JSON, tagged with region; Viki/iQIYI US entries marked `region: "US"`, and `standIns: "US"` once looked up) | `Drama.watchProviders` | `watchProvidersSyncedAt` | Same |
| Airing data (next and last episode, episode count, TMDB status) | `Drama.*Episode*`, `tmdbShowStatus` | `airingSyncedAt` | Refresh (Watching titles only); background every 12 h (Phase 2.5) |
| Season list | `Drama.tmdbSeasons` (Phase 2.4) | `watchProvidersSyncedAt` | Same as metadata |
| Alternative titles | `Drama.altTitles` (Phase 2.6) | `watchProvidersSyncedAt` | Same |
| Cast with person IDs | `Person`, `DramaCredit` (Phase 2.8) | `Person.fetchedAt`; the credits follow the drama's sync | Add, refresh and the background job. `Person` rows no title credits any more are deleted by the background job (Phase 6.8). |
| Actor filmographies and biographies | `PersonCache` (Phase 4.8) | `fetchedAt` | Fetched when an actor page is opened, cached 7 days. Rows over 6 months old are deleted after an actor page is opened and by every background run (Phase 6.8). |
| MyDramaList and AsianWiki IDs | `Person` / `Drama` link fields (Phase 4.8) | `linksFetchedAt` | Wikidata (CC0, so not subject to the TMDB limit), re-checked every 6 months |

**Rule:** no TMDB-derived row may be older than 6 months. The background refresh keeps titles current while the app is used (Phase 6.8), and `npm run data:review` reports data age. If it reports titles over 5 months old, run a manual "Refresh all".

### 4.2 Other copies of TMDB data

| Copy | Retention | Note |
|---|---|---|
| In-memory provider cache (`catalog.ts`) | 6 hours, at most 2,000 titles (Phase 6.4) | Fine |
| Next.js data cache (`unstable_cache`, on disk under `.next/cache/fetch-cache`) | Home rails, upcoming and recommendations 1 hour; Browse pages 10 minutes; service list 6 hours; genre list 1 week; Wikidata answers 1 week | Fine. Failures aren't cached. An entry nobody requests again stays on disk; `npm run data:review` reports the oldest file. |
| Next.js image cache (`.next/cache/images`, optimised TMDB artwork) | Until the folder is deleted | `npm run data:review` reports the oldest file. Delete the folder if it holds files over 5 months old; the app rebuilds it. |
| In-memory genre cache (`recommender.ts`) | 1 week (Phase 2.1) | Fine. Before Phase 2 it lasted as long as the server process. |
| Nightly SQLite backups (iCloud Drive `DramaBackups`, or `DRAMA_BACKUP_DIR`) | 30 days (Phase 0.3) | Fine |
| Manual JSON exports (Backup & recovery) | Kept for as long as you keep the files | Delete or replace exports more than 6 months old, or re-export after a refresh. |
| `.run/drama-before-recovery-2026-10-05.db` | Indefinite | Delete once Phase 0 backups exist, and **by 25 Feb 2027 at the latest**. |

### 4.3 Freshness queries

`npm run data:review` (Phase 6.8) runs all of this, read-only, and also reports the cast, actor-page and Wikidata timestamps, cache sizes and the newest backup. It exits with code 1 when something needs action. Use `-- --db /path/to/copy.db` to check another file. The raw queries:

Timestamps are stored as ISO text (e.g. `2026-08-25T01:45:36.008+00:00`), so compare against `strftime('%Y-%m-%dT%H:%M:%S', …)`. Run against the live database (read-only):

```sh
DB=/absolute/path/to/dev.db

# Oldest and newest metadata/provider sync among active titles
sqlite3 "$DB" "select min(watchProvidersSyncedAt), max(watchProvidersSyncedAt) from Drama where removedAt is null and tmdbId is not null;"

# Titles over 5 months old (refresh these now)
sqlite3 "$DB" "select count(*) from Drama where tmdbId is not null and (watchProvidersSyncedAt is null or watchProvidersSyncedAt < strftime('%Y-%m-%dT%H:%M:%S','now','-5 months'));"

# Removed titles keep TMDB data too: refresh them, or clear their TMDB fields, if over 5 months old
sqlite3 "$DB" "select count(*) from Drama where removedAt is not null and watchProvidersSyncedAt < strftime('%Y-%m-%dT%H:%M:%S','now','-5 months');"
```

Baseline on 2 Dec 2026: 328 rows, oldest sync `2026-08-25`, newest `2026-10-06`.

### 4.4 Purge procedure if TMDB access ends

1. Back up the database.
2. Clear TMDB-derived fields: overview, artwork paths, genres, providers, airing data, seasons and alternative titles on `Drama`; the `Person`, `DramaCredit` and `PersonCache` tables.
3. **Keep your own data:** status, ratings, likes, dates, viewings and episodes. Titles and TMDB IDs are needed to identify shows; if the termination notice requires removing them too, keep your own titles instead.
4. Delete exports and backups that contain TMDB content, or keep only a version with that content removed.
5. Record what was done in the review log.

---

## 5. Operational health checks

| Check | How | Healthy |
|---|---|---|
| API key valid | Load Browse | Results appear. (A 401 means the key was revoked or changed; rotate it in TMDB account settings and `.env`.) |
| TMDB errors | `grep -c "TMDB" .run/server.log` and look at recent lines | No sustained 429s or timeouts |
| Background refresh running (Phase 2.5) | Watching titles' `airingSyncedAt` | Within 24 h |
| Data age, caches, backups (Phase 6.8) | `npm run data:review` | "Nothing needs action" |
| Backups | `ls -lt ~/Library/Mobile\ Documents/com~apple~CloudDocs/DramaBackups \| head` | Last night's backup exists and is not empty |
| Availability region | Settings shows **AU**; cards show AU availability | No titles stuck with "availability hidden" from another region |
| Link-outs (Phase 4.8) | Open 3 actor pages | MyDramaList and AsianWiki buttons, where present, open the right page |

---

## 6. Known data limitations (accepted)

These are known and accepted. Recheck at review whether any have become worse or have been fixed.

| Area | Limitation | Handling |
|---|---|---|
| Cast | Partial casts, especially for older or smaller C-dramas. Missing photos. Empty or English-only biographies. Occasional duplicate person records. Inconsistent romanization. | Accepted. Placeholders for missing photos. **No main/supporting distinction** (owner's decision); cast is shown in TMDB's billing order. |
| Filmographies | Include variety shows, talk shows and cameo appearances | Hidden by genre by default, with "Show all" |
| Availability | Can be incomplete or out of date. No prices. No links into streaming apps. No date added to a service. | Each card shows when its data was last synced. "Recent on your services" is labelled as approximate. |
| Origin | Country comes from the first `origin_country` value (or language). Co-productions may show as "Other". | `Drama.originCountry` (Phase 2.6) keeps the raw code, so the Library can split "Chinese" into Mainland China, Taiwan and Hong Kong. Titles show only under "Chinese" until their first refresh. |
| Titles | C-drama titles may be in Chinese script when TMDB has no English translation | Alternative-titles search; refresh updates titles with no Latin letters (Phase 2.6) |
| Seasons | Announced seasons often report 0 episodes | Treated as "unknown"; never completes a viewing automatically (Phase 3) |
| Airing estimate | TMDB episode counts can reflect episodes aired so far rather than the final total | The finish date is labelled as an estimate (`~`) |
| Link-outs | Many people and titles have no MyDramaList or AsianWiki IDs on Wikidata | Links are hidden when missing |
| Viki and iQIYI | Shown from US listings (Phase 4.10). Viki licenses shows region by region, so a US listing means probably available in Australia, not certainly. iQIYI's data is thin everywhere. | Marked "US" and listed separately as "Probably available (US listing)" |

---

## 7. Review log

| Date | Reviewer | Summary | Follow-ups |
|---|---|---|---|
| 3 Dec 2026 | Claude Code (Phase 6.8, **partial**: checklist steps 4, 5 and 7 only) | **Data age** (`npm run data:review` on a read-only copy): 328 active titles synced 2–3 Dec 2026, no removed titles, 3,196 people, no cached actor pages; nothing over 5 months. Image cache oldest file 25 Aug 2026 (99 days). **Health:** newest backup an hour old (12 kept); `.run/server.log` has 2 TMDB timeouts and no 401/429. **Dependencies:** Next 16.4.6, React 19.3.1, Prisma 7.10.1 (Phase 6.5); still behind: Next 16.5, Prisma 8 (RC), TypeScript 7, ESLint 10, `@types/node` 26, dotenv 18; `npm audit`: `effect` (via `@prisma/config`, CLI only) needs a breaking update. **Changes this phase:** `Drama.cast` names column dropped; recommendation candidates' `/tv/{id}/credits` now matched by person ID; background refresh keeps every title under 30 days old while the app is used and prunes old actor pages and unused people. | Owner, in a browser: steps 1–3 (re-read TMDB, JustWatch, Wikidata/Wikimedia, MyDramaList and AsianWiki terms; check the credits in the running app), then set "Last reviewed". Delete `.run/drama-before-recovery-2026-10-05.db` by 25 Feb 2027. Delete `.next/cache/images` if `data:review` reports files over 5 months old. |
| 3 Dec 2026 | Claude Code (Phase 5, not a full review) | No new sources or stored TMDB data. Existing endpoints gained uses: `/tv/{id}` for the Watching season picker, `/search/tv` for Replace match through a server action. Watch history and the Activity page are your own data. | None. |
| 3 Dec 2026 | Claude Code (Phase 4, not a full review) | TMDB and JustWatch credits now shown (footer, Settings › About), with the official TMDB logo. Wikidata in use for link-outs; P4983 and the other four properties verified, with their URL formats; User-Agent has no contact details (owner's choice). Endpoints for title pages, actor pages and recommendations/similar in use. Viki and iQIYI shown from US listings. New caches listed in §4.2. | Still to verify in a browser: the JustWatch wording, Wikimedia's User-Agent policy and Wikidata licence pages, and the MyDramaList and AsianWiki terms. |
| 2 Dec 2026 | Owner (prepared with Claude Code) | First version. TMDB terms verified. MyDramaList and AsianWiki terms unreadable (HTTP 403); both set to link-out only. Wikidata properties confirmed except P4983. Oldest TMDB sync 25 Aug 2026. TMDB credit not yet shown. | Refresh all titles by 25 Feb 2027. Add the TMDB credit (Phase 4.2). Verify the JustWatch wording, P4983, Wikimedia policy, and the MyDramaList and AsianWiki terms in a browser. Give the genre cache a TTL. Delete `.run/drama-before-recovery-2026-10-05.db` by 25 Feb 2027. |
