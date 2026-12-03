import { cache } from "react";
import { tmdb, inferCountry, creditsFromTmdb, type CreditEntry, type TmdbAggregateCastMember } from "@/lib/tmdb";
import { groupAvailabilityWithStandIns, type TitleAvailability, type TmdbRegionOffers } from "@/lib/availability";

export interface TitleSeason {
  seasonNumber: number;
  name: string;
  episodeCount: number | null;
  airYear: number | null;
  /** "YYYY-MM-DD", or null when not announced. */
  airDate: string | null;
  posterPath: string | null;
}

export interface TitleDetails {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  overview: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear: number | null;
  country: "KR" | "CN" | "OTHER";
  originCountry: string | null;
  genres: string[];
  voteAverage: number;
  voteCount: number;
  /** TMDB's airing status, e.g. "Returning Series" or "Ended". */
  status: string | null;
  numberOfSeasons: number | null;
  numberOfEpisodes: number | null;
  seasons: TitleSeason[];
  /** Live TMDB cast, in billing order (used for titles not in your library). */
  cast: CreditEntry[];
}

interface TmdbTitleResponse {
  id: number;
  name: string;
  original_name?: string;
  overview?: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  first_air_date?: string | null;
  origin_country?: string[];
  original_language?: string;
  genres?: { name: string }[];
  vote_average?: number;
  vote_count?: number;
  status?: string;
  number_of_seasons?: number;
  number_of_episodes?: number;
  seasons?: { season_number: number; name?: string; episode_count?: number; air_date?: string | null; poster_path?: string | null }[];
  aggregate_credits?: { cast?: TmdbAggregateCastMember[] };
}

function isNotFound(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 404;
}

/**
 * Details and cast for the title page, in one request (Phase 4.3).
 * Null when TMDB has no such show; throws on other failures. Cached for the
 * request, so metadata and the page share it.
 */
export const getTitleDetails = cache(async (tmdbId: number): Promise<TitleDetails | null> => {
  let data: TmdbTitleResponse;
  try {
    ({ data } = await tmdb.get<TmdbTitleResponse>(`/tv/${tmdbId}`, { params: { append_to_response: "aggregate_credits" } }));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  return {
    tmdbId,
    title: data.name,
    originalTitle: data.original_name && data.original_name !== data.name ? data.original_name : null,
    overview: data.overview || null,
    posterPath: data.poster_path,
    backdropPath: data.backdrop_path,
    releaseYear: data.first_air_date ? Number(data.first_air_date.slice(0, 4)) : null,
    country: inferCountry(data),
    originCountry: data.origin_country?.[0] ?? null,
    genres: data.genres?.map(g => g.name) ?? [],
    voteAverage: data.vote_average ?? 0,
    voteCount: data.vote_count ?? 0,
    status: data.status ?? null,
    numberOfSeasons: data.number_of_seasons ?? null,
    numberOfEpisodes: data.number_of_episodes ?? null,
    seasons: (data.seasons ?? [])
      .filter(s => s.season_number > 0)
      .sort((a, b) => a.season_number - b.season_number)
      .map(s => ({
        seasonNumber: s.season_number,
        name: s.name || `Season ${s.season_number}`,
        // Announced seasons often report 0 episodes: unknown, not zero.
        episodeCount: s.episode_count || null,
        airYear: s.air_date ? Number(s.air_date.slice(0, 4)) : null,
        airDate: s.air_date && /^\d{4}-\d{2}-\d{2}$/.test(s.air_date) ? s.air_date : null,
        posterPath: s.poster_path ?? null,
      })),
    cast: creditsFromTmdb(data.aggregate_credits?.cast, 30),
  };
});

/**
 * Where to watch in `region` (JustWatch data via TMDB), grouped by offer
 * type with your services first. Throws on failure, so the page can say
 * "Availability unknown" rather than "not available".
 */
export async function getTitleAvailability(tmdbId: number, region: string, selectedIds: number[]): Promise<TitleAvailability> {
  const { data } = await tmdb.get<{ results?: Record<string, TmdbRegionOffers> }>(`/tv/${tmdbId}/watch/providers`);
  return groupAvailabilityWithStandIns(data.results, region, selectedIds);
}

export interface TitleCardData {
  tmdbId: number;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear: number | null;
  country: "KR" | "CN" | "OTHER";
  voteAverage: number;
  overview: string | null;
}

export interface TmdbListItem {
  id: number;
  name: string;
  original_name?: string;
  overview?: string | null;
  poster_path: string | null;
  backdrop_path?: string | null;
  first_air_date?: string | null;
  vote_average?: number;
  origin_country?: string[];
  original_language?: string;
  genre_ids?: number[];
}

export function toTitleCard(item: TmdbListItem): TitleCardData {
  return {
    tmdbId: item.id,
    title: item.name,
    posterPath: item.poster_path,
    backdropPath: item.backdrop_path ?? null,
    releaseYear: item.first_air_date ? Number(item.first_air_date.slice(0, 4)) : null,
    country: inferCountry(item),
    voteAverage: item.vote_average ?? 0,
    overview: item.overview || null,
  };
}

/** "Similar" on the title page: TMDB recommendations, or similar titles when there are none. Throws on failure. */
export async function getSimilarTitles(tmdbId: number): Promise<TitleCardData[]> {
  const { data } = await tmdb.get<{ results?: TmdbListItem[] }>(`/tv/${tmdbId}/recommendations`);
  let results = data.results ?? [];
  if (!results.length) results = (await tmdb.get<{ results?: TmdbListItem[] }>(`/tv/${tmdbId}/similar`)).data.results ?? [];
  return results.filter(item => item.id !== tmdbId).slice(0, 20).map(toTitleCard);
}
