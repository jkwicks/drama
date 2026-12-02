import { groupStreamingProviders, subscriptionProviderIds } from "@/lib/services";
import { STAND_IN_REGION, standInEntries } from "@/lib/stand-ins";

/** One service in TMDB's per-region watch/providers response. */
export interface TmdbOfferEntry {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
  display_priority?: number;
}

/** One region's entry in /tv/{id}/watch/providers (JustWatch data). */
export interface TmdbRegionOffers {
  link?: string;
  flatrate?: TmdbOfferEntry[];
  free?: TmdbOfferEntry[];
  ads?: TmdbOfferEntry[];
  rent?: TmdbOfferEntry[];
  buy?: TmdbOfferEntry[];
}

export type AvailabilityGroupKey = "subscription" | "free" | "ads" | "rentbuy" | "standin";

export interface AvailableService {
  id: number;
  name: string;
  logoPath: string | null;
  /** One of your services (Settings › My services). */
  yours: boolean;
  /** For Rent/Buy: which of the two. */
  offers: ("rent" | "buy")[];
  /** Set for a stand-in listing from another region (Phase 4.10). */
  region?: string;
}

export interface AvailabilityGroup {
  key: AvailabilityGroupKey;
  label: string;
  services: AvailableService[];
}

export interface TitleAvailability {
  region: string;
  /** TMDB's watch page for the title in this region; the only link TMDB provides. */
  link: string | null;
  groups: AvailabilityGroup[];
}

const GROUPS: { key: AvailabilityGroupKey; label: string; offers: ("flatrate" | "free" | "ads" | "rent" | "buy")[] }[] = [
  { key: "subscription", label: "Subscription", offers: ["flatrate"] },
  { key: "free", label: "Free", offers: ["free"] },
  { key: "ads", label: "With ads", offers: ["ads"] },
  { key: "rentbuy", label: "Rent or buy", offers: ["rent", "buy"] },
];

/**
 * Groups one region's offers into Subscription / Free / With ads / Rent or
 * buy (Phase 4.3). Ad tiers fold into their service (Netflix with ads is
 * Netflix). Within a group your services come first, then TMDB's display
 * order. Empty groups are left out.
 */
export function groupAvailability(offers: TmdbRegionOffers | undefined, region: string, selectedIds: number[]): TitleAvailability {
  const selected = new Set(subscriptionProviderIds(selectedIds));
  const groups: AvailabilityGroup[] = [];
  for (const group of GROUPS) {
    const entries = group.offers.flatMap(offer => (offers?.[offer] ?? []).map(entry => ({ entry, offer })));
    const priority = new Map<number, number>();
    const offerTypes = new Map<string, Set<"rent" | "buy">>();
    for (const { entry } of entries) {
      if (!priority.has(entry.provider_id)) priority.set(entry.provider_id, entry.display_priority ?? 999);
    }
    const grouped = groupStreamingProviders(entries.map(({ entry }) => ({ id: entry.provider_id, name: entry.provider_name, logoPath: entry.logo_path })));
    for (const { entry, offer } of entries) {
      if (offer !== "rent" && offer !== "buy") continue;
      const service = grouped.find(g => g.providerIds.includes(entry.provider_id));
      if (!service) continue;
      const set = offerTypes.get(service.name) ?? new Set();
      set.add(offer);
      offerTypes.set(service.name, set);
    }
    const services = grouped.map(service => ({
      id: service.id,
      name: service.name,
      logoPath: service.logoPath,
      yours: service.providerIds.some(id => selected.has(id)),
      offers: [...(offerTypes.get(service.name) ?? [])].sort() as ("rent" | "buy")[],
      priority: Math.min(...service.providerIds.map(id => priority.get(id) ?? 999)),
    }))
      .sort((a, b) => Number(b.yours) - Number(a.yours) || a.priority - b.priority || a.name.localeCompare(b.name))
      .map(({ priority: _priority, ...service }) => { void _priority; return service; });
    if (services.length) groups.push({ key: group.key, label: group.label, services });
  }
  return { region, link: offers?.link ?? null, groups };
}

/**
 * The title page's groups (Phase 4.10): your region's groups, then Viki and
 * iQIYI from the US listing as their own last group, "Probably available
 * (US listing)", when your region has no entry for them.
 */
export function groupAvailabilityWithStandIns(results: Record<string, TmdbRegionOffers> | undefined, region: string, selectedIds: number[]): TitleAvailability {
  const availability = groupAvailability(results?.[region], region, selectedIds);
  const selected = new Set(subscriptionProviderIds(selectedIds));
  const standIns = standInEntries(results, region).map(entry => ({
    id: entry.provider_id, name: entry.provider_name, logoPath: entry.logo_path,
    yours: selected.has(entry.provider_id), offers: [] as ("rent" | "buy")[], region: STAND_IN_REGION,
  })).sort((a, b) => Number(b.yours) - Number(a.yours) || a.name.localeCompare(b.name));
  if (standIns.length) availability.groups.push({ key: "standin", label: `Probably available (${STAND_IN_REGION} listing)`, services: standIns });
  // TMDB's watch page for your region still lists the US services under its own region switcher.
  if (!availability.link && standIns.length) availability.link = results?.[STAND_IN_REGION]?.link ?? null;
  return availability;
}
