import { prisma } from "@/lib/prisma";
import { syncDramaFromTmdb, type SyncableDrama } from "@/lib/library-sync";
import { hasStandInListings, watchProvidersRegion } from "@/lib/watch-providers";
import { WatchStatus } from "@/generated/prisma/enums";
import { purgeOldPeople, purgeUnusedPeople } from "@/lib/person";

/**
 * Background refresh, started after a Library page render (Phase 2.5).
 *
 * Each run refreshes, one TMDB request per title and with the same strict
 * commit rules as the manual Refresh (syncDramaFromTmdb):
 * 1. up to 10 Watching titles whose airing data is over 12 hours old,
 *    oldest first, so airing dates stay current without a manual refresh;
 * 2. then up to 20 titles that still need catching up, oldest sync first:
 *    availability stored for another region (legacy arrays count as US),
 *    or stored before Viki and iQIYI's US listings were added (Phase 4.10),
 *    or no cast with TMDB person IDs yet (Phase 2.8);
 * 3. then up to 10 titles last synced over 30 days ago, oldest first,
 *    removed titles included (Phase 6.8). This keeps every title's TMDB data
 *    well inside TMDB's 6-month limit without a manual "Refresh all": at 10
 *    per run, the whole library cycles in a few days of normal use.
 * A failure leaves that title's stored data untouched and moves on.
 *
 * Afterwards it deletes cached actor pages over 6 months old and Person rows
 * no title credits any more (Phase 6.8).
 *
 * Only one run at a time, and runs start at least 10 minutes apart. The
 * manual "Refresh all titles" still does the whole library in one go.
 */

export const WATCHING_STALE_AFTER_MS = 12 * 60 * 60 * 1000;
export const MIN_RUN_INTERVAL_MS = 10 * 60 * 1000;
export const MAX_WATCHING_PER_RUN = 10;
export const MAX_CATCH_UP_PER_RUN = 20;
export const MAX_OLDEST_PER_RUN = 10;
export const REFRESH_OLDEST_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const PAUSE_BETWEEN_TITLES_MS = 100;

export interface BackgroundRefreshResult {
  watching: number;
  catchUp: number;
  oldest: number;
  updated: number;
  failed: number;
  /** Cached actor pages and unused Person rows deleted. */
  purged: number;
}

export interface RefreshCandidate extends SyncableDrama {
  airingSyncedAt: Date | null;
  watchProvidersSyncedAt: Date | null;
  watchProviders: string | null;
  creditCount: number;
  removedAt: Date | null;
}

const time = (date: Date | null) => date?.getTime() ?? 0;

/** Which titles a run refreshes, in order. Pure, for testing. */
export function pickRefreshTitles(
  candidates: RefreshCandidate[],
  region: string,
  now: number,
): { watching: RefreshCandidate[]; catchUp: RefreshCandidate[]; oldest: RefreshCandidate[] } {
  const active = candidates.filter((d) => !d.removedAt);
  const watching = active
    .filter((d) => d.status === WatchStatus.WATCHING && now - time(d.airingSyncedAt) > WATCHING_STALE_AFTER_MS)
    .sort((a, b) => time(a.airingSyncedAt) - time(b.airingSyncedAt))
    .slice(0, MAX_WATCHING_PER_RUN);
  const chosen = new Set(watching.map((d) => d.id));
  const catchUp = active
    .filter((d) => !chosen.has(d.id) &&
      (d.creditCount === 0 || !d.watchProviders || watchProvidersRegion(d.watchProviders) !== region || !hasStandInListings(d.watchProviders, region)))
    .sort((a, b) => time(a.watchProvidersSyncedAt) - time(b.watchProvidersSyncedAt))
    .slice(0, MAX_CATCH_UP_PER_RUN);
  for (const d of catchUp) chosen.add(d.id);
  const oldest = candidates
    .filter((d) => !chosen.has(d.id) && now - time(d.watchProvidersSyncedAt) > REFRESH_OLDEST_AFTER_MS)
    .sort((a, b) => time(a.watchProvidersSyncedAt) - time(b.watchProvidersSyncedAt))
    .slice(0, MAX_OLDEST_PER_RUN);
  return { watching, catchUp, oldest };
}

async function loadCandidates(): Promise<RefreshCandidate[]> {
  const rows = await prisma.drama.findMany({
    // Removed titles too: they keep TMDB data, so the oldest-first step refreshes them.
    where: { tmdbId: { not: null } },
    select: {
      id: true, tmdbId: true, title: true, originalTitle: true, posterPath: true, releaseYear: true,
      country: true, status: true, airingSyncedAt: true, watchProvidersSyncedAt: true, watchProviders: true, removedAt: true,
      _count: { select: { credits: true } },
    },
  });
  return rows.map(({ _count, ...row }) => ({ ...row, creditCount: _count.credits }));
}

export async function runBackgroundRefresh(
  region: string,
  options: { now?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<BackgroundRefreshResult> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now();
  const { watching, catchUp, oldest } = pickRefreshTitles(await loadCandidates(), region, now);
  let updated = 0;
  let failed = 0;
  for (const drama of [...watching, ...catchUp, ...oldest]) {
    try {
      await syncDramaFromTmdb(drama, region);
      updated++;
    } catch (err) {
      failed++;
      console.warn(`Background refresh failed for "${drama.title}":`, err instanceof Error ? err.message : err);
    }
    await sleep(PAUSE_BETWEEN_TITLES_MS);
  }
  let purged = 0;
  try {
    purged = await purgeOldPeople(prisma, new Date(now)) + await purgeUnusedPeople(prisma);
  } catch (err) {
    console.warn("Background refresh: pruning cached people failed:", err instanceof Error ? err.message : err);
  }
  if (updated || failed || purged) {
    console.info(`Background refresh: ${updated} updated, ${failed} failed (${watching.length} Watching, ${catchUp.length} catching up, ${oldest.length} oldest); ${purged} cached people deleted.`);
  }
  return { watching: watching.length, catchUp: catchUp.length, oldest: oldest.length, updated, failed, purged };
}

let running: Promise<BackgroundRefreshResult> | null = null;
let lastRunAt = Number.NEGATIVE_INFINITY;

/**
 * Starts a run unless one is in progress or the last one started under 10
 * minutes ago. Returns the run, or null when skipped. Never rejects.
 */
export function startBackgroundRefresh(region: string, now = Date.now()): Promise<BackgroundRefreshResult | null> | null {
  if (running || now - lastRunAt < MIN_RUN_INTERVAL_MS) return null;
  lastRunAt = now;
  const run = runBackgroundRefresh(region, { now });
  running = run;
  return run
    .catch((err) => {
      console.warn("Background refresh stopped:", err instanceof Error ? err.message : err);
      return null;
    })
    .finally(() => { running = null; });
}
