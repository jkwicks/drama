import { tmdb } from "@/lib/tmdb";
import { groupStreamingProviders } from "@/lib/services";
import { STAND_IN_REGION, isStandInProvider, usesStandIns } from "@/lib/stand-ins";

export interface RegionOption { code: string; name: string }
export interface ServiceOption {
  id: number; name: string; logoPath: string | null; providerIds: number[];
  /** "US" for Viki and iQIYI when they come from US listings (Phase 4.10). */
  region?: string;
}

interface TmdbProviderEntry { provider_id: number; provider_name: string; logo_path: string | null; display_priorities?: Record<string, number> }

/**
 * TMDB's watch regions and the TV services for one region, grouped so each
 * service appears once (e.g. Netflix with its ad tier). Outside the US,
 * Viki and iQIYI are added from the US list, marked `region: "US"`, when the
 * region's list lacks them (Phase 4.10). Throws when TMDB fails.
 */
export async function getStreamingOptions(region: string): Promise<{ regions: RegionOption[]; services: ServiceOption[] }> {
  const [{ data: regions }, { data: providers }, us] = await Promise.all([
    tmdb.get<{ results: { iso_3166_1: string; english_name: string }[] }>("/watch/providers/regions"),
    tmdb.get<{ results: TmdbProviderEntry[] }>("/watch/providers/tv", { params: { watch_region: region } }),
    usesStandIns(region) ? tmdb.get<{ results: TmdbProviderEntry[] }>("/watch/providers/tv", { params: { watch_region: STAND_IN_REGION } }) : null,
  ]);
  const own = new Set((providers.results ?? []).map(p => p.provider_id));
  const standIns = (us?.data.results ?? []).filter(p => isStandInProvider(p.provider_id) && !own.has(p.provider_id))
    .map(p => ({ id: p.provider_id, name: p.provider_name, logoPath: p.logo_path, providerIds: [p.provider_id], region: STAND_IN_REGION }));
  return {
    regions: (regions.results ?? [])
      .map(r => ({ code: r.iso_3166_1, name: r.english_name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    services: groupStreamingProviders((providers.results ?? []).map(p => ({ id: p.provider_id, name: p.provider_name, logoPath: p.logo_path })))
      .concat(standIns)
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
