export interface StreamingService {
  key: string;
  label: string;
  providerIds: number[];
}

// Keep TMDB tier IDs for availability queries, but show one subscription per service.
// Prime Video's ID depends on the region: 9 in the US, 119 in Australia.
const PROVIDER_VARIANTS: Record<number, number[]> = { 8: [8, 1796], 9: [9, 119, 2100, 613] };
const SERVICE_NAMES: Record<number, string> = { 8: "Netflix", 9: "Amazon Prime Video" };

export function mainProviderId(id: number): number {
  return Number(Object.keys(PROVIDER_VARIANTS).find(key => PROVIDER_VARIANTS[Number(key)].includes(id)) ?? id);
}

function mainServiceName(name: string): string {
  return name.replace(/\s+(?:with ads|with advertisements|basic with ads|standard with ads|ad-supported|ads)\s*$/i, "").trim();
}

export function groupStreamingProviders<T extends { id: number; name: string }>(providers: T[]): (T & { providerIds: number[] })[] {
  const groups = new Map<string, T & { providerIds: number[] }>();
  for (const provider of providers) {
    const id = mainProviderId(provider.id);
    const name = SERVICE_NAMES[id] ?? mainServiceName(provider.name);
    const key = name.toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.providerIds = [...new Set([...existing.providerIds, provider.id])];
      // Prefer the main service's logo and ID when it is present.
      if (provider.name === name) Object.assign(existing, provider, { id, name });
    } else {
      groups.set(key, { ...provider, id, name, providerIds: [provider.id] });
    }
  }
  return [...groups.values()];
}

export function subscriptionProviderIds(ids: number[]): number[] {
  return [...new Set(ids.flatMap(id => PROVIDER_VARIANTS[mainProviderId(id)] ?? [id]))];
}

export function matchedServices(providers: { id: number; name: string }[], selectedIds: number[]): StreamingService[] {
  const selected = new Set(subscriptionProviderIds(selectedIds));
  return groupStreamingProviders(providers)
    .filter(p => p.providerIds.some(id => selected.has(id)))
    .map(p => ({ key: String(p.id), label: p.name, providerIds: p.providerIds }));
}
