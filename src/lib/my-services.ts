import { unstable_cache } from "next/cache";
import { getStreamingOptions, type ServiceOption } from "@/lib/streaming-options";
import { groupStreamingProviders, mainProviderId, subscriptionProviderIds } from "@/lib/services";
import { parseWatchProviders, watchProvidersRegion } from "@/lib/watch-providers";
import type { StreamingPreferences } from "@/lib/streaming-preferences";

export interface MyService extends ServiceOption {
  /** The service's main TMDB ID as text: its key in URLs (`?services=8,119`). */
  key: string;
  /** Set for a stand-in listing from another region (Phase 4.10). */
  region?: string;
}

/** A service logo on a card. */
export interface ServiceBadge { id: number; name: string; logoPath: string | null; region?: string }

// TMDB's service list changes rarely: cache it for 6 hours (Next.js data cache).
const cachedOptions = unstable_cache(getStreamingOptions, ["streaming-options"], { revalidate: 6 * 60 * 60 });

/**
 * Your services (Settings › My services) with names and logos, in TMDB's
 * alphabetical order. If TMDB can't be reached, they're listed by ID with no logo.
 */
export async function getMyServices(preferences: StreamingPreferences): Promise<MyService[]> {
  const selected = new Set(subscriptionProviderIds(preferences.providerIds));
  try {
    const { services } = await cachedOptions(preferences.region);
    return services.filter(s => s.providerIds.some(id => selected.has(id))).map(s => ({ ...s, key: String(s.id) }));
  } catch (error) {
    console.warn("TMDB service list failed:", error instanceof Error ? error.message : error);
    return [...new Set(preferences.providerIds.map(mainProviderId))].map(id => ({
      id, key: String(id), name: `Service ${id}`, logoPath: null, providerIds: subscriptionProviderIds([id]),
    }));
  }
}

/**
 * The services among yours that carry a library title, from its stored
 * availability. Availability stored for another region is ignored.
 */
export function yourServicesFor(watchProviders: string | null, region: string, providerIds: number[]): ServiceBadge[] {
  if (!watchProviders || watchProvidersRegion(watchProviders) !== region) return [];
  const selected = new Set(subscriptionProviderIds(providerIds));
  return groupStreamingProviders(parseWatchProviders(watchProviders))
    .filter(p => p.providerIds.some(id => selected.has(id)))
    .map(p => ({ id: p.id, name: p.name, logoPath: p.logoPath, ...(p.region && { region: p.region }) }));
}
