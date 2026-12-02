import axios from "axios";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { tmdbApiKey } from "@/lib/env";
import { createTmdbRequester } from "@/lib/tmdb-request";

// Throws at import (and at startup, via src/instrumentation.ts) if the key is missing.
export const TMDB_API_KEY = tmdbApiKey();

const faultRate = Number(process.env.TMDB_FAULT_RATE) || 0;
if (faultRate > 0) console.warn(`TMDB_FAULT_RATE=${faultRate}: failing that share of watch-provider requests on purpose.`);

// Every request through this client gets retries, backoff and the
// 8-requests-at-once limit (see tmdb-request.ts). The timeout is per attempt.
export const tmdb = axios.create({
  timeout: 10000,
  baseURL: "https://api.themoviedb.org/3",
  params: {
    api_key: TMDB_API_KEY,
  },
  adapter: createTmdbRequester(axios.getAdapter(axios.defaults.adapter), { faultRate }),
});

export interface EnrichedDramaData {
  tmdbId: number | null;
  title: string;
  originalTitle: string | null;
  country: "KR" | "CN" | "OTHER";
  overview: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear: number | null;
  genres: string | null;
  cast: string | null;
  watchProviders: WatchProvider[];
}

interface TmdbSearchResultItem {
  id: number;
  name: string;
  original_name?: string;
  poster_path: string | null;
  first_air_date: string | null;
  origin_country?: string[];
  original_language?: string;
}

interface TmdbSearchResponse {
  results: TmdbSearchResultItem[];
}

export interface DramaSuggestion {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  posterPath: string | null;
  releaseYear: number | null;
  country: "KR" | "CN" | "OTHER";
}

export function inferCountry(item: {
  origin_country?: string[];
  original_language?: string;
}): "KR" | "CN" | "OTHER" {
  const origin = item.origin_country?.[0];
  if (origin === "KR") return "KR";
  if (origin === "CN" || origin === "TW" || origin === "HK") return "CN";

  if (item.original_language === "ko") return "KR";
  if (item.original_language === "zh") return "CN";

  return "OTHER";
}

/**
 * Live-search TV shows on TMDB for the Quick Add autocomplete. Unlike
 * searchAndEnrichDrama, this returns several lightweight candidates instead
 * of enriching a single top match, and propagates service failures so callers can distinguish outages from no matches.
 */
export async function searchTvShows(query: string): Promise<DramaSuggestion[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  try {
    const { data } = await tmdb.get<TmdbSearchResponse>("/search/tv", {
      params: { query: trimmed },
    });

    return (data.results ?? []).slice(0, 8).map((item) => ({
      tmdbId: item.id,
      title: item.name,
      originalTitle: item.original_name ?? null,
      posterPath: item.poster_path,
      releaseYear: item.first_air_date
        ? Number(item.first_air_date.slice(0, 4))
        : null,
      country: inferCountry(item),
    }));
  } catch (err) {
    throw err;
  }
}

/**
 * Fetches full TV details + top cast for a known TMDB id, used when adding a
 * drama picked from the Quick Add autocomplete. Never throws: falls back to
 * a bare record (still carrying the id/title/country from the suggestion)
 * so a mid-add TMDB hiccup doesn't block the add. Refresh callers use strict
 * mode to propagate failures instead of overwriting stored data with fallback values.
 */
export async function getDramaDetailsByTmdbId(
  suggestion: DramaSuggestion,
  options: { strict?: boolean } = {},
): Promise<EnrichedDramaData> {
  try {
    const [{ data: details }, { data: credits }, watchProviders] = await Promise.all([
      tmdb.get<TmdbTvDetails>(`/tv/${suggestion.tmdbId}`),
      tmdb.get<TmdbCreditsResponse>(`/tv/${suggestion.tmdbId}/credits`),
      getWatchProviders(suggestion.tmdbId, options),
    ]);

    const topCast = [...(credits.cast ?? [])]
      .sort((a, b) => a.order - b.order)
      .slice(0, 5)
      .map((member) => member.name);

    return {
      tmdbId: suggestion.tmdbId,
      title: suggestion.title,
      originalTitle: details.original_name ?? suggestion.originalTitle,
      country: suggestion.country,
      overview: details.overview || null,
      posterPath: details.poster_path ?? suggestion.posterPath,
      backdropPath: details.backdrop_path,
      releaseYear: details.first_air_date
        ? Number(details.first_air_date.slice(0, 4))
        : suggestion.releaseYear,
      genres: details.genres?.length
        ? details.genres.map((g) => g.name).join(", ")
        : null,
      cast: topCast.length ? topCast.join(", ") : null,
      watchProviders,
    };
  } catch (err) {
    if (options.strict) throw err;
    console.warn(
      `TMDB detail lookup failed for tmdb id ${suggestion.tmdbId}, storing bare record:`,
      err instanceof Error ? err.message : err,
    );
    return {
      tmdbId: suggestion.tmdbId,
      title: suggestion.title,
      originalTitle: suggestion.originalTitle,
      country: suggestion.country,
      overview: null,
      posterPath: suggestion.posterPath,
      backdropPath: null,
      releaseYear: suggestion.releaseYear,
      genres: null,
      cast: null,
      watchProviders: [],
    };
  }
}

interface TmdbGenre {
  name: string;
}

interface TmdbEpisodeRef {
  air_date: string | null;
  episode_number: number;
  season_number: number;
}

interface TmdbSeason {
  season_number: number;
  episode_count: number;
  name?: string;
  air_date?: string | null;
  poster_path?: string | null;
}

interface TmdbTvDetails {
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  first_air_date: string | null;
  original_name?: string;
  genres: TmdbGenre[];
  next_episode_to_air: TmdbEpisodeRef | null;
  last_episode_to_air: TmdbEpisodeRef | null;
  number_of_episodes: number | null;
  number_of_seasons?: number;
  vote_average?: number;
  in_production: boolean;
  status: string;
  seasons: TmdbSeason[];
}

export interface AiringInfo {
  nextEpisodeAirDate: Date | null;
  nextEpisodeNumber: number | null;
  lastEpisodeAirDate: Date | null;
  seasonEpisodeCount: number | null;
  tmdbShowStatus: string | null;
}

/**
 * Fetches the raw TMDB signal needed to estimate when a currently-airing
 * show will finish — used by the "Refresh my library" action for dramas
 * with status = WATCHING. Never throws, matching the rest of this file.
 */
export async function getDramaAiringInfo(
  tmdbId: number,
): Promise<AiringInfo | null> {
  try {
    const { data } = await tmdb.get<TmdbTvDetails>(`/tv/${tmdbId}`);

    const seasonNum =
      data.next_episode_to_air?.season_number ??
      data.last_episode_to_air?.season_number;
    const season = data.seasons?.find((s) => s.season_number === seasonNum);

    return {
      nextEpisodeAirDate: data.next_episode_to_air?.air_date
        ? new Date(data.next_episode_to_air.air_date)
        : null,
      nextEpisodeNumber: data.next_episode_to_air?.episode_number ?? null,
      lastEpisodeAirDate: data.last_episode_to_air?.air_date
        ? new Date(data.last_episode_to_air.air_date)
        : null,
      seasonEpisodeCount: season?.episode_count ?? data.number_of_episodes ?? null,
      tmdbShowStatus: data.status ?? null,
    };
  } catch (err) {
    console.warn(
      `TMDB airing info fetch failed for tv/${tmdbId}:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

interface TmdbCastMember {
  name: string;
  order: number;
}

interface TmdbCreditsResponse {
  cast: TmdbCastMember[];
}

export interface WatchProvider {
  id: number;
  name: string;
  logoPath: string | null;
}



interface TmdbWatchProviderEntry {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
}

interface TmdbWatchProvidersResponse {
  results: Record<
    string,
    {
      flatrate?: TmdbWatchProviderEntry[];
      free?: TmdbWatchProviderEntry[];
      ads?: TmdbWatchProviderEntry[];
    }
  >;
}

/**
 * Fetches where a show can be streamed (subscription/free/ad-supported —
 * not purchase/rental) for the selected region. Never throws, matching the rest of
 * this file: a lookup failure degrades to [] rather than blocking whatever
 * enrichment call it's part of. Strict mode propagates failures so refresh
 * callers can distinguish a failed lookup from confirmed empty availability.
 */
export async function getWatchProviders(
  tmdbId: number,
  options: { strict?: boolean; region?: string } = {},
): Promise<WatchProvider[]> {
  try {
    const { data } = await tmdb.get<TmdbWatchProvidersResponse>(
      `/tv/${tmdbId}/watch/providers`,
    );
    const watchRegion = options.region ?? (await getStreamingPreferences()).region;
    const region = data.results?.[watchRegion];
    const entries = [
      ...(region?.flatrate ?? []),
      ...(region?.free ?? []),
      ...(region?.ads ?? []),
    ];

    const seen = new Set<number>();
    const providers: WatchProvider[] = [];
    for (const entry of entries) {
      if (seen.has(entry.provider_id)) continue;
      seen.add(entry.provider_id);
      providers.push({
        id: entry.provider_id,
        name: entry.provider_name,
        logoPath: entry.logo_path,
      });
    }
    return providers;
  } catch (err) {
    if (options.strict) throw err;
    console.warn(
      `TMDB watch-providers fetch failed for tv/${tmdbId}:`,
      err instanceof Error ? err.message : err,
    );
    return [];
  }
}

export interface ShowSeason {
  seasonNumber: number;
  name: string;
  episodeCount: number;
  airYear: number | null;
  posterPath: string | null;
}

export interface ShowDetails {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  overview: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear: number | null;
  genres: string[];
  cast: string[];
  voteAverage: number;
  tmdbShowStatus: string | null;
  seasons: ShowSeason[];
  /** Null when the availability lookup failed; the rest of the details still load. */
  watchProviders: WatchProvider[] | null;
  providersError: boolean;
  watchRegion: string;
}

/**
 * Fetches the full detail payload shown in the show-details dialog: overview,
 * genres, top cast, watch providers, and the season list (used to drive the
 * per-season watched checklist). Excludes season 0 (TMDB's "Specials") from
 * the season list since those aren't part of a show's numbered run. A failed
 * details or credits request propagates to the API retry state; a failed
 * availability lookup gives `watchProviders: null` with `providersError`.
 */
export async function getShowDetails(tmdbId: number): Promise<ShowDetails | null> {
  try {
    const [{ data: details }, { data: credits }, watchProviders] = await Promise.all([
      tmdb.get<TmdbTvDetails & { name: string; original_name?: string }>(`/tv/${tmdbId}`),
      tmdb.get<TmdbCreditsResponse>(`/tv/${tmdbId}/credits`),
      getWatchProviders(tmdbId, { strict: true }).catch((err) => {
        console.warn(
          `TMDB watch-providers fetch failed for tv/${tmdbId}:`,
          err instanceof Error ? err.message : err,
        );
        return null;
      }),
    ]);

    const topCast = [...(credits.cast ?? [])]
      .sort((a, b) => a.order - b.order)
      .slice(0, 8)
      .map((member) => member.name);

    const seasons = (details.seasons ?? [])
      .filter((s) => s.season_number > 0)
      .sort((a, b) => a.season_number - b.season_number)
      .map((s) => ({
        seasonNumber: s.season_number,
        name: s.name || `Season ${s.season_number}`,
        episodeCount: s.episode_count,
        airYear: s.air_date ? Number(s.air_date.slice(0, 4)) : null,
        posterPath: s.poster_path ?? null,
      }));

    return {
      tmdbId,
      title: details.name,
      originalTitle: details.original_name ?? null,
      overview: details.overview || null,
      posterPath: details.poster_path,
      backdropPath: details.backdrop_path,
      releaseYear: details.first_air_date
        ? Number(details.first_air_date.slice(0, 4))
        : null,
      genres: details.genres?.map((g) => g.name) ?? [],
      cast: topCast,
      voteAverage: details.vote_average ?? 0,
      tmdbShowStatus: details.status ?? null,
      seasons,
      watchProviders,
      providersError: watchProviders === null,
      watchRegion: (await getStreamingPreferences()).region,
    };
  } catch (err) {
    console.warn(
      `TMDB show-details fetch failed for tv/${tmdbId}:`,
      err instanceof Error ? err.message : err,
    );
    throw err;
  }
}

function bareDrama(title: string, country: "KR" | "CN"): EnrichedDramaData {
  return {
    tmdbId: null,
    title,
    originalTitle: null,
    country,
    overview: null,
    posterPath: null,
    backdropPath: null,
    releaseYear: null,
    genres: null,
    cast: null,
    watchProviders: [],
  };
}

/**
 * Looks up a single TV show on TMDB and enriches it with details + top cast.
 * Only ever uses the single top-ranked /search/tv result — never paginates
 * or falls back to bulk-listing endpoints (discover/popular/trending).
 * Never throws: any lookup failure (no match, network error, bad response)
 * degrades to a bare title/country record so seeding never aborts mid-run.
 */
export async function searchAndEnrichDrama(
  title: string,
  country: "KR" | "CN" = "KR",
): Promise<EnrichedDramaData> {
  try {
    const { data: search } = await tmdb.get<TmdbSearchResponse>("/search/tv", {
      params: { query: title },
    });

    const topMatch = search.results?.[0];
    if (!topMatch) {
      return bareDrama(title, country);
    }

    const [{ data: details }, { data: credits }, watchProviders] = await Promise.all([
      tmdb.get<TmdbTvDetails>(`/tv/${topMatch.id}`),
      tmdb.get<TmdbCreditsResponse>(`/tv/${topMatch.id}/credits`),
      getWatchProviders(topMatch.id),
    ]);

    const topCast = [...(credits.cast ?? [])]
      .sort((a, b) => a.order - b.order)
      .slice(0, 5)
      .map((member) => member.name);

    return {
      tmdbId: topMatch.id,
      title,
      originalTitle: details.original_name ?? null,
      country,
      overview: details.overview || null,
      posterPath: details.poster_path,
      backdropPath: details.backdrop_path,
      releaseYear: details.first_air_date
        ? Number(details.first_air_date.slice(0, 4))
        : null,
      genres: details.genres?.length
        ? details.genres.map((g) => g.name).join(", ")
        : null,
      cast: topCast.length ? topCast.join(", ") : null,
      watchProviders,
    };
  } catch (err) {
    console.warn(
      `TMDB enrichment failed for "${title}", storing bare record:`,
      err instanceof Error ? err.message : err,
    );
    return bareDrama(title, country);
  }
}
