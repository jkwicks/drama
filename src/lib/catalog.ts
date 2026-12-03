import { unstable_cache } from "next/cache";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { prisma } from "@/lib/prisma";
import { tmdb, inferCountry, getWatchProviders, type WatchProvider } from "@/lib/tmdb";
import { groupStreamingProviders, subscriptionProviderIds } from "@/lib/services";
import { DEFAULT_FILTERS, type BrowseFilters } from "@/lib/browse-filters";
import { localDateString } from "@/lib/date";
import { WatchStatus } from "@/generated/prisma/enums";
import { STAND_IN_REGION, isStandInProvider, usesStandIns } from "@/lib/stand-ins";
import { LruCache } from "@/lib/lru-cache";

const ALL_ORIGINS = ["KR", "CN", "TW", "HK"];
const MAX_TMDB_PAGE = 500;
const PROVIDER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/** Discover and search pages are cached briefly, so "Load more" (which re-renders every loaded page) stays cheap. */
const PAGE_CACHE_SECONDS = 10 * 60;

interface TmdbCatalogItem {
  id: number;
  name: string;
  original_name?: string;
  overview: string | null;
  poster_path: string | null;
  first_air_date: string | null;
  vote_average: number;
  vote_count?: number;
  popularity?: number;
  origin_country?: string[];
  original_language?: string;
  genre_ids?: number[];
}

interface TmdbCatalogResponse {
  results: TmdbCatalogItem[];
  total_pages?: number;
}

/** A service logo on a Browse card. */
export interface CatalogService { id: number; name: string; logoPath: string | null; region?: string }

export interface CatalogItem {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  overview: string | null;
  posterPath: string | null;
  releaseYear: number | null;
  firstAirDate: string | null;
  voteAverage: number;
  country: "KR" | "CN" | "OTHER";
  originCountry: string | null;
  /** Null when the availability lookup failed: shown as "Availability unknown". */
  providers: WatchProvider[] | null;
  /** Your services that carry it. */
  services: CatalogService[];
  /** Your library record for this title, so the card shows (and changes) its real state. */
  library: { id: string; status: WatchStatus; liked: boolean } | null;
}

export interface CatalogPage {
  items: CatalogItem[];
  page: number;
  /** Upstream TMDB pages, kept even when local filters empty a page. */
  totalPages: number;
}

// TMDB TV genre ids for non-scripted formats (reality, talk, news, documentary):
// left out of "Dramas". Discover and search results carry genre_ids, so this
// needs no per-show details request.
const NON_DRAMA_GENRE_IDS = new Set([10764, 10767, 10763, 99]);

// Floor for "Top rated", so a title with a handful of 10/10 votes doesn't outrank well-reviewed shows.
const MIN_VOTES_FOR_RATING_SORT = 50;

// In-memory, resets on server restart: a browse cache, not the durable per-title sync.
// Capped (Phase 6.4) so a long-running server doesn't keep every title it has shown.
const PROVIDER_CACHE_MAX_ENTRIES = 2000;
const providerCache = new LruCache<WatchProvider[]>(PROVIDER_CACHE_MAX_ENTRIES, PROVIDER_CACHE_TTL_MS);

async function getCachedWatchProviders(tmdbId: number, region: string): Promise<WatchProvider[]> {
  const key = `${region}:${tmdbId}`;
  const cached = providerCache.get(key);
  if (cached) return cached;
  const providers = await getWatchProviders(tmdbId, { region });
  providerCache.set(key, providers);
  return providers;
}

const fetchTmdbPage = unstable_cache(async (path: string, params: Record<string, string | number | boolean>) => {
  const { data } = await tmdb.get<TmdbCatalogResponse>(path, { params });
  return { results: data.results ?? [], totalPages: Math.min(data.total_pages ?? 1, MAX_TMDB_PAGE) };
}, ["browse-page"], { revalidate: PAGE_CACHE_SECONDS });

/** /discover/tv parameters for these filters. Everything except "hide titles in my library" is applied by TMDB. */
export function discoverParams(filters: BrowseFilters, region: string, myProviderIds: number[], page: number): Record<string, string | number> {
  const params: Record<string, string | number> = {
    with_origin_country: (filters.origins.length ? filters.origins : ALL_ORIGINS).join("|"),
    sort_by: filters.sort === "top" ? "vote_average.desc" : filters.sort === "newest" ? "first_air_date.desc" : "popularity.desc",
    page,
  };
  if (filters.sort === "top") params["vote_count.gte"] = MIN_VOTES_FOR_RATING_SORT;
  if (filters.sort === "newest") params["first_air_date.lte"] = localDateString();
  if (filters.format === "dramas") params.without_genres = [...NON_DRAMA_GENRE_IDS].join(",");
  if (filters.genres.length) params.with_genres = filters.genres.join("|");
  if (filters.yearFrom) params["first_air_date.gte"] = `${filters.yearFrom}-01-01`;
  if (filters.yearTo) params["first_air_date.lte"] = `${filters.yearTo}-12-31`;
  if (filters.minScore) { params["vote_average.gte"] = filters.minScore; params["vote_count.gte"] ??= 10; }
  const services = subscriptionProviderIds(filters.services.map(Number));
  if (services.length) params.with_watch_providers = services.join("|");
  if (filters.availability === "missing" && myProviderIds.length) params.without_watch_providers = subscriptionProviderIds(myProviderIds).join("|");
  if (filters.offers.length) params.with_watch_monetization_types = filters.offers.map(o => o === "subscription" ? "flatrate" : o).join("|");
  if (services.length || params.without_watch_providers || filters.offers.length) params.watch_region = region;
  return params;
}

/**
 * Merges discover pages from separate queries (your region, and US listings
 * for Viki/iQIYI, Phase 4.10) in the chosen sort order, without duplicates.
 * Each "Load more" takes the next page of every query, so the order across
 * pages is approximate.
 */
export function mergeDiscoverResults(lists: TmdbCatalogItem[][], sort: BrowseFilters["sort"]): TmdbCatalogItem[] {
  if (lists.length === 1) return lists[0];
  const key = (item: TmdbCatalogItem): number | string =>
    sort === "top" ? item.vote_average : sort === "newest" ? item.first_air_date ?? "" : item.popularity ?? 0;
  const seen = new Set<number>();
  return lists.flat()
    .sort((a, b) => { const ka = key(a), kb = key(b); return ka < kb ? 1 : ka > kb ? -1 : 0; })
    .filter(item => !seen.has(item.id) && seen.add(item.id));
}

/** Search has no server-side filters: they apply to this page of results only. */
function filterSearchPage(results: TmdbCatalogItem[], filters: BrowseFilters): TmdbCatalogItem[] {
  const origins = filters.origins.length ? filters.origins : ALL_ORIGINS;
  let filtered = results.filter(item => {
    const origin = item.origin_country?.[0] ?? (item.original_language === "ko" ? "KR" : item.original_language === "zh" ? "CN" : null);
    if (!origin || !origins.includes(origin)) return false;
    if (filters.format === "dramas" && item.genre_ids?.some(id => NON_DRAMA_GENRE_IDS.has(id))) return false;
    if (filters.genres.length && !item.genre_ids?.some(id => filters.genres.includes(id))) return false;
    const year = item.first_air_date ? Number(item.first_air_date.slice(0, 4)) : null;
    if (filters.yearFrom && (!year || year < filters.yearFrom)) return false;
    if (filters.yearTo && (!year || year > filters.yearTo)) return false;
    if (filters.minScore && item.vote_average < filters.minScore) return false;
    return true;
  });
  if (filters.sort === "top") filtered = [...filtered].sort((a, b) => b.vote_average - a.vote_average);
  else if (filters.sort === "newest") filtered = [...filtered].sort((a, b) => (b.first_air_date ?? "").localeCompare(a.first_air_date ?? ""));
  return filtered;
}

/**
 * One page of Browse (Phase 4.5): TMDB /discover/tv, or /search/tv with a
 * query. Discover applies the filters across the whole catalogue; search
 * can only filter the page it got (the page says so). A failed discover or
 * search propagates; a failed availability lookup affects only its card
 * (`providers: null`) and isn't cached.
 */
export async function getCatalogPage(opts: Partial<BrowseFilters> & { page?: number } = {}): Promise<CatalogPage> {
  const filters: BrowseFilters = { ...DEFAULT_FILTERS, ...opts };
  const preferences = await getStreamingPreferences();
  const page = Math.min(Math.max(Math.trunc(opts.page ?? 1) || 1, 1), MAX_TMDB_PAGE);
  const query = filters.q.trim();
  const selected = new Set(subscriptionProviderIds(preferences.providerIds));

  try {
    let results: TmdbCatalogItem[];
    let totalPages: number;
    if (query) {
      const data = await fetchTmdbPage("/search/tv", { query, page });
      results = filterSearchPage(data.results, filters);
      totalPages = data.totalPages;
    } else {
      // Viki and iQIYI are found through US listings (Phase 4.10): with other
      // services selected too, both queries run and their pages are merged.
      const standIns = usesStandIns(preferences.region) ? filters.services.filter(key => isStandInProvider(Number(key))) : [];
      const own = filters.services.filter(key => !standIns.includes(key));
      const queries = [
        ...(!standIns.length || own.length ? [discoverParams({ ...filters, services: own }, preferences.region, preferences.providerIds, page)] : []),
        ...(standIns.length ? [discoverParams({ ...filters, services: standIns }, STAND_IN_REGION, [], page)] : []),
      ];
      const pages = await Promise.all(queries.map(params => fetchTmdbPage("/discover/tv", params)));
      results = mergeDiscoverResults(pages.map(p => p.results), filters.sort);
      totalPages = Math.max(...pages.map(p => p.totalPages));
    }

    const tracked = await prisma.drama.findMany({
      where: { tmdbId: { in: results.map(r => r.id) }, removedAt: null },
      select: { id: true, tmdbId: true, status: true, liked: true },
    });
    const trackedByTmdbId = new Map(tracked.map(d => [d.tmdbId as number, { id: d.id, status: d.status, liked: d.liked }]));
    if (filters.hideLibrary) results = results.filter(r => !trackedByTmdbId.has(r.id));

    const lookups = await Promise.allSettled(results.map(item => getCachedWatchProviders(item.id, preferences.region)));
    let items: CatalogItem[] = results.map((item, index) => {
      const lookup = lookups[index];
      if (lookup.status === "rejected") {
        console.warn(`TMDB watch-providers lookup failed for tv/${item.id}:`, lookup.reason instanceof Error ? lookup.reason.message : lookup.reason);
      }
      const providers = lookup.status === "fulfilled" ? lookup.value : null;
      return {
        tmdbId: item.id,
        title: item.name,
        originalTitle: item.original_name && item.original_name !== item.name ? item.original_name : null,
        overview: item.overview || null,
        posterPath: item.poster_path,
        releaseYear: item.first_air_date ? Number(item.first_air_date.slice(0, 4)) : null,
        firstAirDate: item.first_air_date || null,
        voteAverage: item.vote_average,
        country: inferCountry(item),
        originCountry: item.origin_country?.[0] ?? null,
        providers,
        services: providers ? groupStreamingProviders(providers).filter(p => p.providerIds.some(id => selected.has(id))).map(p => ({ id: p.id, name: p.name, logoPath: p.logoPath, ...(p.region && { region: p.region }) })) : [],
        library: trackedByTmdbId.get(item.id) ?? null,
      };
    });

    // Search has no availability parameters: filter this page by its own lookups,
    // keeping titles whose availability is unknown rather than wrongly hiding them.
    if (query && (filters.services.length || filters.availability === "missing")) {
      const wanted = new Set(subscriptionProviderIds(filters.services.map(Number)));
      items = items.filter(item => item.providers === null || (filters.availability === "missing"
        ? item.services.length === 0
        : groupStreamingProviders(item.providers).some(p => p.providerIds.some(id => wanted.has(id)))));
    }

    return { items, page, totalPages };
  } catch (err) {
    console.warn("TMDB catalog fetch failed:", err instanceof Error ? err.message : err);
    throw err;
  }
}

/** TMDB's TV genres for the filter drawer, cached for a week. Empty if TMDB fails. */
export const getTvGenres = unstable_cache(async (): Promise<{ id: number; name: string }[]> => {
  const { data } = await tmdb.get<{ genres?: { id: number; name: string }[] }>("/genre/tv/list");
  return (data.genres ?? []).filter(g => !NON_DRAMA_GENRE_IDS.has(g.id)).sort((a, b) => a.name.localeCompare(b.name));
}, ["tv-genres"], { revalidate: 7 * 24 * 60 * 60 });
