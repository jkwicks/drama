import axios from "axios";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { tmdbApiKey } from "@/lib/env";
import { createTmdbRequester } from "@/lib/tmdb-request";
import { seasonsFromTmdb, type TmdbSeasonEntry } from "@/lib/tmdb-seasons";
import { originCountryFrom, serializeAltTitles } from "@/lib/titles";
import { STAND_IN_REGION, standInEntries } from "@/lib/stand-ins";

// Throws at import (and at startup, via src/instrumentation.ts) if the key is missing.
export const TMDB_API_KEY = tmdbApiKey();

const faultRate = Number(process.env.TMDB_FAULT_RATE) || 0;
// TMDB_FAULT_PATH (a regular expression) picks other requests to fail, e.g. "^/discover/tv" for the home rails.
const faultPath = process.env.TMDB_FAULT_PATH ? new RegExp(process.env.TMDB_FAULT_PATH) : undefined;
if (faultRate > 0) console.warn(`TMDB_FAULT_RATE=${faultRate}: failing that share of ${faultPath ? `requests matching ${faultPath}` : "watch-provider requests"} on purpose.`);

// Every request through this client gets retries, backoff and the
// 8-requests-at-once limit (see tmdb-request.ts). The timeout is per attempt.
export const tmdb = axios.create({
  timeout: 10000,
  baseURL: "https://api.themoviedb.org/3",
  params: {
    api_key: TMDB_API_KEY,
  },
  adapter: createTmdbRequester(axios.getAdapter(axios.defaults.adapter), { faultRate, faultPath }),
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
  /** Airing signal from the same response; null on the non-strict fallback. */
  airing: AiringInfo | null;
  /** Numbered seasons (for Drama.tmdbSeasons); null on the non-strict fallback. */
  tmdbSeasons: TmdbSeasonEntry[] | null;
  /** Pipe-separated alternative titles (for Drama.altTitles). */
  altTitles: string | null;
  /** TMDB's first origin country, e.g. "TW" (for Drama.originCountry). */
  originCountry: string | null;
  /** TMDB's current English name; refresh uses it to replace a non-Latin title. */
  tmdbName: string | null;
  /** Top cast with TMDB person IDs (for DramaCredit); null on the non-strict fallback. */
  credits: CreditEntry[] | null;
}

export interface CreditEntry {
  personId: number;
  name: string;
  profilePath: string | null;
  character: string | null;
  order: number;
  episodeCount: number | null;
}

/** How many cast members are stored per title (by TMDB billing order). */
export const MAX_STORED_CREDITS = 20;

/**
 * The top cast from /tv/{id}/aggregate_credits, in billing order, one entry
 * per person. A person with several roles is listed under the role they
 * played in the most episodes. Main and supporting roles aren't told apart.
 */
export function creditsFromTmdb(
  cast: TmdbAggregateCastMember[] | undefined | null,
  limit = MAX_STORED_CREDITS,
): CreditEntry[] {
  const seen = new Set<number>();
  const credits: CreditEntry[] = [];
  for (const member of [...(cast ?? [])].sort((a, b) => a.order - b.order)) {
    if (!Number.isSafeInteger(member.id) || member.id <= 0 || !member.name || seen.has(member.id)) continue;
    seen.add(member.id);
    const role = [...(member.roles ?? [])].sort((a, b) => (b.episode_count ?? 0) - (a.episode_count ?? 0))[0];
    // TMDB's total is sometimes 0; the roles' own counts are the fallback.
    const episodes = member.total_episode_count ||
      (member.roles ?? []).reduce((sum, r) => sum + (r.episode_count ?? 0), 0);
    credits.push({
      personId: member.id,
      name: member.name,
      profilePath: member.profile_path ?? null,
      character: role?.character?.trim() || null,
      order: Number.isSafeInteger(member.order) ? member.order : credits.length,
      episodeCount: Number.isSafeInteger(episodes) && (episodes as number) > 0 ? episodes : null,
    });
    if (credits.length >= limit) break;
  }
  return credits;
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
 * Fetches everything a library record needs for a known TMDB id in one
 * request (details, cast, alternative titles and availability; see
 * fetchTvBundle), used when adding a title picked from search and by
 * refresh. Without `strict` it never throws: it falls back to a bare record
 * (still carrying the id/title/country from the suggestion) so a mid-add
 * TMDB hiccup doesn't block the add. Refresh callers use strict mode to
 * propagate failures instead of overwriting stored data with fallback values.
 */
export async function getDramaDetailsByTmdbId(
  suggestion: DramaSuggestion,
  options: { strict?: boolean; region?: string } = {},
): Promise<EnrichedDramaData> {
  try {
    const bundle = await fetchTvBundle(suggestion.tmdbId);
    const region = options.region ?? (await getStreamingPreferences()).region;
    return enrichFromBundle(bundle, suggestion, region);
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
      airing: null,
      tmdbSeasons: null,
      altTitles: null,
      originCountry: null,
      tmdbName: null,
      credits: null,
    };
  }
}

/** What TMDB's /tv/{id} returns with DETAILS_APPEND. */
interface TmdbTvBundle extends TmdbTvDetails {
  id: number;
  name: string;
  origin_country?: string[];
  original_language?: string;
  aggregate_credits?: { cast?: TmdbAggregateCastMember[] };
  alternative_titles?: { results?: TmdbAlternativeTitle[] };
  "watch/providers"?: TmdbWatchProvidersResponse;
}

export interface TmdbAggregateCastMember {
  id: number;
  name: string;
  profile_path: string | null;
  order: number;
  total_episode_count?: number | null;
  roles?: { character?: string | null; episode_count?: number | null }[];
}

interface TmdbAlternativeTitle {
  iso_3166_1: string;
  title: string;
  type?: string;
}

// One request instead of four: details, cast across all seasons (with TMDB
// person IDs), alternative titles and availability.
const DETAILS_APPEND = "aggregate_credits,alternative_titles,watch/providers";

/**
 * Fetches /tv/{id} with cast, alternative titles and availability appended.
 * Always throws on failure. A response missing an appended part counts as a
 * failure too, so a refresh never clears stored data because of a partial reply.
 */
export async function fetchTvBundle(tmdbId: number): Promise<TmdbTvBundle> {
  const { data } = await tmdb.get<TmdbTvBundle>(`/tv/${tmdbId}`, {
    params: { append_to_response: DETAILS_APPEND },
  });
  if (!data?.aggregate_credits || !data.alternative_titles || !data["watch/providers"]) {
    throw new Error(`TMDB response for tv/${tmdbId} is missing appended data`);
  }
  return data;
}

function topCastNames(cast: { name: string; order: number }[] | undefined, count: number): string[] {
  return [...(cast ?? [])]
    .sort((a, b) => a.order - b.order)
    .slice(0, count)
    .map((member) => member.name);
}

function enrichFromBundle(
  bundle: TmdbTvBundle,
  base: Pick<DramaSuggestion, "tmdbId" | "title" | "originalTitle" | "posterPath" | "releaseYear" | "country">,
  region: string,
): EnrichedDramaData {
  const topCast = topCastNames(bundle.aggregate_credits?.cast, 5);
  return {
    tmdbId: base.tmdbId,
    title: base.title,
    originalTitle: bundle.original_name ?? base.originalTitle,
    country: base.country,
    overview: bundle.overview || null,
    posterPath: bundle.poster_path ?? base.posterPath,
    backdropPath: bundle.backdrop_path,
    releaseYear: bundle.first_air_date
      ? Number(bundle.first_air_date.slice(0, 4))
      : base.releaseYear,
    genres: bundle.genres?.length
      ? bundle.genres.map((g) => g.name).join(", ")
      : null,
    cast: topCast.length ? topCast.join(", ") : null,
    watchProviders: providersForRegion(bundle["watch/providers"], region),
    airing: airingFromDetails(bundle),
    tmdbSeasons: seasonsFromTmdb(bundle.seasons),
    altTitles: serializeAltTitles(bundle.alternative_titles?.results, [base.title, bundle.name, bundle.original_name]),
    originCountry: originCountryFrom(bundle.origin_country),
    tmdbName: bundle.name || null,
    credits: creditsFromTmdb(bundle.aggregate_credits?.cast),
  };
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
 * The raw TMDB signal used to estimate when a currently-airing show will
 * finish, taken from a /tv/{id} response.
 */
export function airingFromDetails(data: TmdbTvDetails): AiringInfo {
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
}

export interface WatchProvider {
  id: number;
  name: string;
  logoPath: string | null;
  /** Set on a stand-in listing from another region: Viki or iQIYI from the US (Phase 4.10). */
  region?: string;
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
 * Subscription, free and ad-supported services for one region, deduplicated,
 * plus Viki and iQIYI from the US listing when the region has no entry for
 * them (Phase 4.10, marked `region: "US"`). Same response, no extra request.
 */
function providersForRegion(data: TmdbWatchProvidersResponse | undefined, watchRegion: string): WatchProvider[] {
  return [
    ...ownProviders(data, watchRegion),
    ...standInEntries(data?.results, watchRegion).map(entry => ({ id: entry.provider_id, name: entry.provider_name, logoPath: entry.logo_path, region: STAND_IN_REGION })),
  ];
}

function ownProviders(data: TmdbWatchProvidersResponse | undefined, watchRegion: string): WatchProvider[] {
  const region = data?.results?.[watchRegion];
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
    return providersForRegion(data, watchRegion);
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
    // Availability is a separate request so its failure can be shown on its own.
    const [{ data: details }, watchProviders] = await Promise.all([
      tmdb.get<TmdbTvDetails & { name: string; original_name?: string; aggregate_credits?: { cast?: TmdbAggregateCastMember[] } }>(
        `/tv/${tmdbId}`, { params: { append_to_response: "aggregate_credits" } },
      ),
      getWatchProviders(tmdbId, { strict: true }).catch((err) => {
        console.warn(
          `TMDB watch-providers fetch failed for tv/${tmdbId}:`,
          err instanceof Error ? err.message : err,
        );
        return null;
      }),
    ]);

    const topCast = topCastNames(details.aggregate_credits?.cast, 8);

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
    airing: null,
    tmdbSeasons: null,
    altTitles: null,
    originCountry: null,
    tmdbName: null,
    credits: null,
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

    const bundle = await fetchTvBundle(topMatch.id);
    return enrichFromBundle(
      bundle,
      { tmdbId: topMatch.id, title, originalTitle: null, posterPath: topMatch.poster_path, releaseYear: null, country },
      (await getStreamingPreferences()).region,
    );
  } catch (err) {
    console.warn(
      `TMDB enrichment failed for "${title}", storing bare record:`,
      err instanceof Error ? err.message : err,
    );
    return bareDrama(title, country);
  }
}
