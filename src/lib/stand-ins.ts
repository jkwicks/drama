/**
 * Viki and iQIYI from US listings (Phase 4.10). TMDB has no Australian data
 * for either, so their US entries stand in, marked with the region they came
 * from. A US listing means a title is probably, not certainly, available
 * here. If TMDB ever lists either service in your own region, that entry is
 * used and the US one is skipped. Nothing is fetched from Viki or iQIYI.
 */
export const STAND_IN_REGION = "US";
/** Rakuten Viki (344) and iQIYI (581). */
export const STAND_IN_PROVIDER_IDS = [344, 581] as const;
export const STAND_IN_NOTE = "From US listings: may not all be available in Australia";

export function usesStandIns(region: string): boolean {
  return region !== STAND_IN_REGION;
}

export function isStandInProvider(id: number): boolean {
  return (STAND_IN_PROVIDER_IDS as readonly number[]).includes(id);
}

interface OfferEntry { provider_id: number; provider_name: string; logo_path: string | null }
type RegionOffers = { flatrate?: OfferEntry[]; free?: OfferEntry[]; ads?: OfferEntry[] } | undefined;

/**
 * The stand-in services' entries from the US results (subscription, free or
 * with ads), unless the region's own results already list that service.
 */
export function standInEntries(results: Record<string, RegionOffers> | undefined, region: string): OfferEntry[] {
  if (!usesStandIns(region)) return [];
  const own = results?.[region];
  const ownIds = new Set([...(own?.flatrate ?? []), ...(own?.free ?? []), ...(own?.ads ?? [])].map(e => e.provider_id));
  const us = results?.[STAND_IN_REGION];
  const seen = new Set<number>();
  return [...(us?.flatrate ?? []), ...(us?.free ?? []), ...(us?.ads ?? [])].filter(e =>
    isStandInProvider(e.provider_id) && !ownIds.has(e.provider_id) && !seen.has(e.provider_id) && seen.add(e.provider_id));
}
