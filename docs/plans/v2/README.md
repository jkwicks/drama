# My Dramas v2: implementation plan

Created 2 December 2026, from the reliability and UX audit of the same date. Audit findings are referenced by ID (P0-1 … P0-10, P1-1 … P1-10). Each phase file restates what it needs, so the audit is not required reading.

## Goals

1. **No silent data loss.** Adding, backfilling, changing status or importing never overwrites existing tracking data without an explicit choice.
2. **Fast daily tracking.** Marking the next episode watched takes one tap on a phone.
3. **Detailed watch history.** Every episode watched is recorded with its date. Every rewatch is kept as a separate viewing.
4. **An interface built around artwork and streaming availability**, with qualities similar to JustWatch and Plex Discover:
   - a home page of horizontal rows ("rails");
   - your streaming services shown up front;
   - full title pages with "where to watch";
   - one consistent row of tracking buttons.
5. **Australian availability by default.**

## Decisions

| Topic | Decision | Consequence |
|---|---|---|
| Users | Single person | No accounts or per-user tables. Progress belongs to `Drama`; preferences are stored once, on the server. |
| Access | Home network only | No authentication in v2. **Never port-forward the app.** If remote access is wanted later, add a private network (e.g. Tailscale) *and* authentication first. |
| Hosting | The Mac laptop stays the host. It runs in production mode as a launchd service with automatic restart (Phase 0). | No move to another device is planned. The app is reachable while the Mac is awake. |
| Streaming region | Default **Australia (AU)** (Phase 2.7). Changeable under Settings › Advanced (Phase 4, low priority). | Default services are picked from TMDB's AU provider list. Stored availability from the US default is refreshed automatically. |
| Interface | Use JustWatch and Plex Discover as **pattern** references only. The app keeps its own name, colours and visual identity. | TMDB gives offer types but not prices, and no links straight into streaming apps. The redesign states these limits instead of faking them. TMDB and JustWatch are credited. |
| Watch history | New `Viewing` and `EpisodeWatch` tables (Phase 3). `Drama.status` becomes derived. | The JSON season columns are migrated in Phase 3 and dropped in Phase 6. |
| Statuses | Viewings reuse the existing `WatchStatus` enum | No "On hold" status in v2. |
| Actors | TMDB cast stored with person IDs for library shows (Phase 2.8). Actor pages show each actor's other TV work (Phase 4.8). | No main/supporting split; partial casts are accepted. |
| Other sources | MyDramaList and AsianWiki are **link-out only**, using IDs looked up on Wikidata. The app never requests anything from either site. | Their terms couldn't be verified (both block automated requests). Details in [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md). |

## Phases

| Phase | Goal | Depends on | Size | Resolves |
|---|---|---|---|---|
| [0](phase-0-safety-net.md) | Safety net: version control, backups, startup checks, production service on the Mac | — | S | P0-1, P0-2, P0-9 |
| [1](phase-1-stop-data-loss.md) | Stop silent overwrites and fix date handling | 0 | M | P0-3, P0-4, P0-6 (interim), P0-7, P0-10, part of P0-5 |
| [2](phase-2-sync-resilience.md) | Fault-tolerant TMDB syncing, automatic refresh, Australia as default, preferences on the server, cast with person IDs | 0 | M | P0-8, P1-8, P1-10 |
| [3](phase-3-watch-history-model.md) | Episode and rewatch history: data model, actions, migration | 1, 2 | L | P0-5, P0-6 (final), P1-1 (backend) |
| [4](phase-4-interface-redesign.md) | Interface redesign: home rails, title pages, actor pages, service filters, search, settings | 1, 2 | L | P1-3 … P1-7, P1-10 (UI) |
| [5](phase-5-tracking-ux.md) | One-tap +1 episode, Undo, season progress, History tab, add as Watching | 3, 4 | M | P1-1, P1-2, P1-9 |
| [6](phase-6-cleanup-and-tests.md) | Remove legacy code, split modules, update dependencies, end-to-end tests, docs | 5 | M | Remaining cleanup |

```
0 ──► 1 ──┬──► 3 ──┐
0 ──► 2 ──┤        ├──► 5 ──► 6
          └──► 4 ──┘
```

**Recommended order:** 0 → 1 → 2 → 3 → 4 → 5 → 6.
- Phases 3 and 4 are independent of each other. Either can go first, or they can overlap.
- Do 4 first if the new look matters more to you than history.

Sizes: **S** is about a day or less, **M** a few days, **L** a week or more of part-time work.

## Rules for every phase

- **Back up before any migration**: `npm run db:backup` (added in Phase 0). Never run `prisma migrate reset` or `prisma db push` against the real library.
- **Read the bundled docs first.** Next.js 16 differs from older versions. Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (see `AGENTS.md`). The Prisma skills in `.claude/skills/` cover migrations and the client API.
- **Deploy with `scripts/deploy-local.sh`** (Phase 0). It takes a backup, runs migrations, builds, and restarts the launchd service.
- **Keep the data-sources document current.** Any change that adds a data source, stores new TMDB data or changes the credits updates [`docs/data-sources-and-terms.md`](../../data-sources-and-terms.md) in the same branch. That document is reviewed every 6 months (never more than 12).
- **Use one branch per phase**, and merge only after verification passes.
- **Remember the test harness.** `scripts/*.test.mjs` load source files through a `vm` loader with an explicit dependency map. Every new `import` in a tested module must be added to that map, or the tests fail with `Unexpected dependency`.
- **Definition of done** for each phase:
  1. `npm run verify` passes (tests, lint, typecheck, `prisma validate`, production build).
  2. The phase's manual checks pass on a phone and on desktop.
  3. `ARCHITECTURE.md` and `README.md` describe the new behaviour.
  4. The phase is ticked below.

## Progress

- [ ] Phase 0: Safety net
- [ ] Phase 1: Stop data loss
- [ ] Phase 2: Sync resilience and AU default
- [ ] Phase 3: Watch history model
- [ ] Phase 4: Interface redesign
- [ ] Phase 5: Tracking UX
- [ ] Phase 6: Cleanup and tests

`change-queue.md` is superseded by this plan. Its item 22 (episode progress) was never implemented and is delivered by Phases 3 and 5.
