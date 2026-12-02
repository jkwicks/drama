import { prisma } from "@/lib/prisma";
import { tmdb, inferCountry } from "@/lib/tmdb";
import { WatchStatus, Country } from "@/generated/prisma/enums";
import type { Drama } from "@/generated/prisma/client";

const HIGH_RATING_THRESHOLD = 7;
const MAX_RESULTS = 10;
const MAX_PAGES = 3;
const RESULTS_PER_PAGE = 20;

interface TmdbGenre {
  id: number;
  name: string;
}

interface TmdbDiscoverItem {
  id: number;
  name: string;
  original_name?: string;
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  first_air_date: string | null;
  vote_average: number;
  genre_ids: number[];
  origin_country?: string[];
  original_language?: string;
}

interface TmdbDiscoverResponse {
  results: TmdbDiscoverItem[];
}

interface TmdbCastMember {
  name: string;
  order: number;
}

interface TmdbCreditsResponse {
  cast: TmdbCastMember[];
}

export interface Recommendation {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  overview: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear: number | null;
  voteAverage: number;
  country: "KR" | "CN" | "OTHER";
  genres: string[];
  cast: string[];
  reasons: string[];
  /** The library title behind the genre match, for "Because you liked …" (Phase 4.4). */
  because: string | null;
}

function tally(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const raw of values) {
    const key = raw.trim();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function topEntries(counts: Map<string, number>, n: number): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key]) => key);
}

function splitField(value: string | null): string[] {
  return (value ?? "").split(",").map((v) => v.trim()).filter(Boolean);
}

function bestDramaTitleForGenre(genre: string, dramas: Drama[]): string | null {
  const matches = dramas
    .filter((d) => splitField(d.genres).includes(genre))
    .sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
  return matches[0]?.title ?? null;
}

function preferredLanguage(dramas: Drama[]): "ko" | "zh" | undefined {
  let kr = 0;
  let cn = 0;
  for (const d of dramas) {
    if (d.country === Country.KR) kr++;
    else if (d.country === Country.CN) cn++;
  }
  if (kr === 0 && cn === 0) return undefined;
  return kr >= cn ? "ko" : "zh";
}

// TMDB data may not be cached for more than 6 months, and the server can run
// for months, so the genre list expires after a week.
const GENRE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let genreCache: { idToName: Map<number, string>; nameToId: Map<string, number>; fetchedAt: number } | null = null;

async function getGenreMaps() {
  if (genreCache && Date.now() - genreCache.fetchedAt < GENRE_CACHE_TTL_MS) return genreCache;

  try {
    const { data } = await tmdb.get<{ genres: TmdbGenre[] }>("/genre/tv/list");
    genreCache = {
      idToName: new Map(data.genres.map((g) => [g.id, g.name] as const)),
      nameToId: new Map(data.genres.map((g) => [g.name.toLowerCase(), g.id] as const)),
      fetchedAt: Date.now(),
    };
  } catch (err) {
    console.warn("TMDB genre list fetch failed:", err instanceof Error ? err.message : err);
    throw err;
  }

  return genreCache;
}

async function fetchDiscoverCandidates(
  params: Record<string, string | number | undefined>,
  existingTmdbIds: Set<number>
): Promise<TmdbDiscoverItem[]> {
  const collected: TmdbDiscoverItem[] = [];

  for (let page = 1; page <= MAX_PAGES && collected.length < MAX_RESULTS; page++) {
    let results: TmdbDiscoverItem[] = [];
    try {
      const { data } = await tmdb.get<TmdbDiscoverResponse>("/discover/tv", {
        params: { ...params, page },
      });
      results = data.results ?? [];
    } catch (err) {
      console.warn(
        `TMDB discover fetch failed (page ${page}):`,
        err instanceof Error ? err.message : err
      );
      throw err;
    }

    for (const item of results) {
      if (existingTmdbIds.has(item.id)) continue;
      collected.push(item);
      if (collected.length >= MAX_RESULTS) break;
    }

    if (results.length < RESULTS_PER_PAGE) break;
  }

  return collected;
}

/**
 * Builds personalized TV recommendations from the user's completed, highly
 * rated dramas (falling back to all completed dramas if none are rated).
 * Service failures propagate; empty results mean no candidates or watch history.
 */
export async function getRecommendations(): Promise<Recommendation[]> {
  const dramas = await prisma.drama.findMany({ where: { removedAt: null } });

  const highRated = dramas.filter(
    (d) =>
      d.status === WatchStatus.COMPLETED &&
      d.rating !== null &&
      d.rating >= HIGH_RATING_THRESHOLD
  );
  const completed = dramas.filter((d) => d.status === WatchStatus.COMPLETED);
  const baseSet = highRated.length > 0 ? highRated : completed;

  if (baseSet.length === 0) return [];

  const topGenres = topEntries(tally(baseSet.flatMap((d) => splitField(d.genres))), 3);
  const topActors = topEntries(tally(baseSet.flatMap((d) => splitField(d.cast))), 5);
  const genreSourceTitles = new Map(
    topGenres.map((genre) => [genre, bestDramaTitleForGenre(genre, baseSet)] as const)
  );

  const { idToName, nameToId } = await getGenreMaps();
  const genreIds = topGenres
    .map((name) => nameToId.get(name.toLowerCase()))
    .filter((id): id is number => id !== undefined);

  const existingTmdbIds = new Set(
    dramas.map((d) => d.tmdbId).filter((id): id is number => id !== null)
  );

  const candidates = await fetchDiscoverCandidates(
    {
      with_genres: genreIds.length ? genreIds.join("|") : undefined,
      with_original_language: preferredLanguage(baseSet),
      "vote_average.gte": 7.5,
      "vote_count.gte": 100,
      sort_by: "popularity.desc",
    },
    existingTmdbIds
  );

  return Promise.all(
    candidates.map(async (item) => {
      // A failed cast lookup only loses the "Features …" reason.
      let castNames: string[] = [];
      try {
        const { data: credits } = await tmdb.get<TmdbCreditsResponse>(
          `/tv/${item.id}/credits`
        );
        castNames = [...(credits.cast ?? [])]
          .sort((a, b) => a.order - b.order)
          .slice(0, 5)
          .map((m) => m.name);
      } catch (err) {
        console.warn(
          `TMDB credits fetch failed for tv/${item.id}:`,
          err instanceof Error ? err.message : err
        );
      }

      const genreNames = item.genre_ids
        .map((id) => idToName.get(id))
        .filter((name): name is string => Boolean(name));

      const reasons: string[] = [];

      const matchedGenre = topGenres.find((g) => genreNames.includes(g));
      const because = matchedGenre ? genreSourceTitles.get(matchedGenre) ?? null : null;
      if (matchedGenre) {
        const sourceTitle = because;
        reasons.push(
          sourceTitle
            ? `Because you liked ${sourceTitle} & ${matchedGenre}`
            : `Because you enjoy ${matchedGenre}`
        );
      }

      const matchedActor = topActors.find((actor) =>
        castNames.some((name) => name.toLowerCase() === actor.toLowerCase())
      );
      if (matchedActor) {
        reasons.push(`Features ${matchedActor}`);
      }

      return {
        tmdbId: item.id,
        title: item.name,
        originalTitle: item.original_name ?? null,
        overview: item.overview || null,
        posterPath: item.poster_path,
        backdropPath: item.backdrop_path,
        releaseYear: item.first_air_date
          ? Number(item.first_air_date.slice(0, 4))
          : null,
        voteAverage: item.vote_average,
        country: inferCountry(item),
        genres: genreNames,
        cast: castNames,
        reasons,
        because,
      };
    })
  );
}
