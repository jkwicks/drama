import { groupStreamingProviders } from "@/lib/services";
import { STAND_IN_REGION, usesStandIns } from "@/lib/stand-ins";
import type { WatchProvider } from "@/lib/tmdb";

// Streaming catalogs shift over time with no push signal from TMDB, so a
// synced-more-than-this-long-ago record is flagged as possibly outdated
// rather than trusted at face value.
const STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * `standIns: "US"` records that the Viki/iQIYI US listing was looked up too
 * (Phase 4.10), so titles stored before that are caught up by the background refresh.
 */
export function serializeWatchProviders(providers: WatchProvider[], region?: string): string | null {
  if (region) return JSON.stringify(usesStandIns(region) ? { region, providers, standIns: STAND_IN_REGION } : { region, providers });
  return providers.length ? JSON.stringify(providers) : null;
}

export function parseWatchProviders(raw: string | null): WatchProvider[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return groupStreamingProviders(Array.isArray(parsed) ? parsed : Array.isArray(parsed?.providers) ? parsed.providers : []);
  } catch {
    return [];
  }
}

export function isWatchProvidersStale(syncedAt: Date | null): boolean {
  if (!syncedAt) return true;
  return Date.now() - syncedAt.getTime() > STALE_AFTER_MS;
}

// Legacy arrays came from the original US-only lookup.
export function watchProvidersRegion(raw: string | null): string {
  try { return JSON.parse(raw ?? "null")?.region ?? "US"; }
  catch { return "US"; }
}

/** False for availability stored before Viki and iQIYI's US listings were added (Phase 4.10). */
export function hasStandInListings(raw: string | null, region: string): boolean {
  if (!usesStandIns(region)) return true;
  try { return JSON.parse(raw ?? "null")?.standIns === STAND_IN_REGION; }
  catch { return false; }
}
