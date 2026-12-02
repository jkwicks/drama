import { tmdb } from "@/lib/tmdb";
import { groupStreamingProviders } from "@/lib/services";

export interface RegionOption { code: string; name: string }
export interface ServiceOption { id: number; name: string; logoPath: string | null; providerIds: number[] }

interface TmdbProviderEntry { provider_id: number; provider_name: string; logo_path: string | null; display_priorities?: Record<string, number> }

/**
 * TMDB's watch regions and the TV services for one region, grouped so each
 * service appears once (e.g. Netflix with its ad tier). Throws when TMDB fails.
 */
export async function getStreamingOptions(region: string): Promise<{ regions: RegionOption[]; services: ServiceOption[] }> {
  const [{ data: regions }, { data: providers }] = await Promise.all([
    tmdb.get<{ results: { iso_3166_1: string; english_name: string }[] }>("/watch/providers/regions"),
    tmdb.get<{ results: TmdbProviderEntry[] }>("/watch/providers/tv", { params: { watch_region: region } }),
  ]);
  return {
    regions: (regions.results ?? [])
      .map(r => ({ code: r.iso_3166_1, name: r.english_name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    services: groupStreamingProviders((providers.results ?? []).map(p => ({ id: p.provider_id, name: p.provider_name, logoPath: p.logo_path })))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
