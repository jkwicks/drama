import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { prisma } from "@/lib/prisma";
import { tmdb, inferCountry, getWatchProviders, type WatchProvider } from "@/lib/tmdb";
import { subscriptionProviderIds, matchedServices, type StreamingService } from "@/lib/services";
import { WatchStatus } from "@/generated/prisma/enums";

const ORIGIN_COUNTRIES = "KR|CN|TW|HK";
const MAX_TMDB_PAGE = 500;
const PROVIDER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

interface TmdbCatalogItem {
  id: number;
  name: string;
  original_name?: string;
  overview: string | null;
  poster_path: string | null;
  first_air_date: string | null;
  vote_average: number;
  vote_count?: number;
  origin_country?: string[];
  original_language?: string;
  genre_ids?: number[];
}

interface TmdbCatalogResponse {
  results: TmdbCatalogItem[];
  total_pages?: number;
}

export interface CatalogItem {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  overview: string | null;
  posterPath: string | null;
  releaseYear: number | null;
  voteAverage: number;
  country: "KR" | "CN" | "OTHER";
  /** Null when the availability lookup failed: shown as "Availability unknown". */
  providers: WatchProvider[] | null;
  services: StreamingService[];
  // Current library record for this title, if the user is already tracking
  // it — lets the browse card reflect (and toggle) its real state instead of
  // just showing a one-time "added" confirmation.
  library: { id: string; status: WatchStatus; liked: boolean } | null;
}

export interface CatalogPage {
  items: CatalogItem[];
  page: number;
  // Count of upstream TMDB pages, retained even when local filters empty a page.
  totalPages: number;
}

export type AvailabilityFilter = "all" | "mine" | "missing";
export type CountryFilter = "ALL" | "KR" | "CN";
export type SortFilter = "popularity" | "rating" | "year";
export type FormatFilter = "dramas" | "all";

// TMDB TV genre ids for non-scripted formats (variety/talk shows, news,
// documentaries) — excluded by default so the "Dramas" format filter doesn't
// require exact per-show "type" data, which TMDB only exposes on the details
// endpoint, not on discover/search result items.
const NON_DRAMA_GENRE_IDS = new Set([10764 /* Reality */, 10767 /* Talk */, 10763 /* News */, 99 /* Documentary */]);

// Floor applied to TMDB's vote_average.desc sort so a title with a handful of
// 10/10 votes doesn't outrank well-reviewed, widely-watched shows.
const MIN_VOTES_FOR_RATING_SORT = 50;

// In-memory, resets on server restart — a personal-use browse cache, not the
// durable per-drama sync that watch-providers.ts backs.
const providerCache = new Map<string, { providers: WatchProvider[]; ts: number }>();

async function getCachedWatchProviders(tmdbId: number, region: string): Promise<WatchProvider[]> {
  const cached = providerCache.get(`${region}:${tmdbId}`);
  if (cached && Date.now() - cached.ts < PROVIDER_CACHE_TTL_MS) return cached.providers;
  const providers = await getWatchProviders(tmdbId, { strict: true, region });
  providerCache.set(`${region}:${tmdbId}`, { providers, ts: Date.now() });
  return providers;
}

function toCatalogItem(
  item: TmdbCatalogItem,
  providers: WatchProvider[] | null,
  library: CatalogItem["library"],
  selectedIds: number[],
): CatalogItem {
  return {
    tmdbId: item.id,
    title: item.name,
    originalTitle: item.original_name ?? null,
    overview: item.overview || null,
    posterPath: item.poster_path,
    releaseYear: item.first_air_date ? Number(item.first_air_date.slice(0, 4)) : null,
    voteAverage: item.vote_average,
    country: inferCountry(item),
    providers,
    services: providers ? matchedServices(providers, selectedIds) : [],
    library,
  };
}

/**
 * Browsable K/C-drama catalog page, backed by TMDB /discover/tv (or
 * /search/tv when a query is given). Availability filtering uses TMDB's
 * with_watch_providers/without_watch_providers discover params directly, so
 * "mine"/"missing" are exact across the whole catalog — except in search
 * mode, where TMDB has no equivalent param and the filter is applied only to
 * the titles already on that page of search results (best-effort, not an
 * exact count). A failed search or discover request propagates to the API
 * retry state; a failed availability lookup affects only its own card
 * (`providers: null`), and is not cached.
 */
export async function getCatalogPage(opts: {
  query?: string;
  page?: number;
  availability?: AvailabilityFilter;
  country?: CountryFilter;
  sort?: SortFilter;
  format?: FormatFilter;
}): Promise<CatalogPage> {
  const preferences = await getStreamingPreferences();
  const providerIds = subscriptionProviderIds(preferences.providerIds);
  const page = Math.min(Math.max(Math.trunc(opts.page ?? 1) || 1, 1), MAX_TMDB_PAGE);
  const query = opts.query?.trim() ?? "";
  const availability = opts.availability ?? "all";
  const country = opts.country ?? "ALL";
  const sort = opts.sort ?? "popularity";
  const format = opts.format ?? "dramas";

  try {
    let results: TmdbCatalogItem[];
    let totalPages: number;

    if (query) {
      const { data } = await tmdb.get<TmdbCatalogResponse>("/search/tv", {
        params: { query, page },
      });
      results = (data.results ?? []).filter((item) => inferCountry(item) !== "OTHER");
      if (country !== "ALL") {
        results = results.filter((item) => inferCountry(item) === country);
      }
      // TMDB's search endpoint has no with_type/without_genres param either,
      // so — like availability/sort below — this filters only this page's
      // results using the genre_ids search already returns per item.
      if (format === "dramas") {
        results = results.filter(
          (item) => !item.genre_ids?.some((id) => NON_DRAMA_GENRE_IDS.has(id)),
        );
      }
      // TMDB's search endpoint has no sort_by param, so — like the
      // availability filter above — a non-default sort is applied only to
      // this page's results, not the whole result set.
      if (sort === "rating") {
        results = [...results].sort((a, b) => b.vote_average - a.vote_average);
      } else if (sort === "year") {
        results = [...results].sort((a, b) =>
          (b.first_air_date ?? "").localeCompare(a.first_air_date ?? ""),
        );
      }
      totalPages = Math.min(data.total_pages ?? 1, MAX_TMDB_PAGE);
    } else {
      const params: Record<string, string | number> = {
        with_origin_country:
          country === "KR" ? "KR" : country === "CN" ? "CN|TW|HK" : ORIGIN_COUNTRIES,
        sort_by:
          sort === "rating"
            ? "vote_average.desc"
            : sort === "year"
              ? "first_air_date.desc"
              : "popularity.desc",
        page,
      };
      if (sort === "rating") {
        params["vote_count.gte"] = MIN_VOTES_FOR_RATING_SORT;
      }
      if (format === "dramas") {
        params.without_genres = [...NON_DRAMA_GENRE_IDS].join(",");
      }
      if (availability === "mine" && providerIds.length) {
        params.with_watch_providers = providerIds.join("|");
        params.watch_region = preferences.region;
      } else if (availability === "missing" && providerIds.length) {
        params.without_watch_providers = providerIds.join("|");
        params.watch_region = preferences.region;
      }

      const { data } = await tmdb.get<TmdbCatalogResponse>("/discover/tv", { params });
      results = data.results ?? [];
      totalPages = Math.min(data.total_pages ?? 1, MAX_TMDB_PAGE);
    }

    const tracked = await prisma.drama.findMany({
      where: { tmdbId: { not: null }, removedAt: null },
      select: { id: true, tmdbId: true, status: true, liked: true },
    });
    const trackedByTmdbId = new Map(
      tracked.map((d) => [d.tmdbId as number, { id: d.id, status: d.status, liked: d.liked }]),
    );

    const lookups = await Promise.allSettled(
      results.map((item) => getCachedWatchProviders(item.id, preferences.region)),
    );
    let items = results.map((item, index) => {
      const lookup = lookups[index];
      if (lookup.status === "rejected") {
        console.warn(
          `TMDB watch-providers lookup failed for tv/${item.id}:`,
          lookup.reason instanceof Error ? lookup.reason.message : lookup.reason,
        );
      }
      return toCatalogItem(
        item,
        lookup.status === "fulfilled" ? lookup.value : null,
        trackedByTmdbId.get(item.id) ?? null,
        preferences.providerIds,
      );
    });

    // Search mode has no server-side availability filter — apply it to this
    // page's results only (see doc comment above). Titles whose availability
    // is unknown are kept rather than wrongly excluded.
    if ((query || !providerIds.length) && availability !== "all") {
      items = items.filter((item) =>
        item.providers === null ||
        (availability === "mine" ? item.services.length > 0 : item.services.length === 0),
      );
    }

    return { items, page, totalPages };
  } catch (err) {
    console.warn("TMDB catalog fetch failed:", err instanceof Error ? err.message : err);
    throw err;
  }
}
