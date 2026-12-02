import { prisma } from "@/lib/prisma";
import { tmdb, inferCountry } from "@/lib/tmdb";
import { localDateString } from "@/lib/date";

const ORIGIN_COUNTRIES = "KR|CN|TW|HK";
const MAX_TMDB_PAGE = 500;

interface TmdbDiscoverItem {
  id: number;
  name: string;
  original_name?: string;
  overview: string | null;
  poster_path: string | null;
  first_air_date: string | null;
  vote_average: number;
  origin_country?: string[];
  original_language?: string;
}

interface TmdbDiscoverResponse {
  results: TmdbDiscoverItem[];
  total_pages?: number;
}

export interface DiscoverItem {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  overview: string | null;
  posterPath: string | null;
  releaseYear: number | null;
  // Raw TMDB "YYYY-MM-DD" first_air_date, i.e. TMDB's current best estimate
  // of when this not-yet-aired show premieres. Format for display with
  // formatEstimatedDate — TMDB doesn't distinguish a confirmed date from a
  // provisional one, so treat it as an estimate that can shift.
  estimatedFirstAirDate: string | null;
  voteAverage: number;
  country: "KR" | "CN" | "OTHER";
  inLibrary: boolean;
}

/**
 * Upcoming K/C-drama premieres, ordered by date with upstream pagination.
 * The undated view includes null dates upstream and filters each page locally.
 *
 * By default (includeTracked: false) shows already in the DB are excluded
 * entirely — the behavior the "Discover" dialog wants, since its whole point
 * is surfacing shows the user hasn't seen yet. Pass includeTracked: true for
 * a general "what's upcoming" view (e.g. a release-date page), where a show
 * the user already added to Plan to Watch is exactly what they want to see —
 * it's tagged via inLibrary instead of being dropped.
 */
export interface DiscoverPage { discoveries: DiscoverItem[]; page: number; totalPages: number }

export async function getUpcomingPage(
  opts: { includeTracked?: boolean; page?: number; undated?: boolean } = {},
): Promise<DiscoverPage> {
  const page = Math.min(Math.max(Math.trunc(opts.page ?? 1) || 1, 1), MAX_TMDB_PAGE);
  const includeTracked = opts.includeTracked ?? false;
  const dramas = await prisma.drama.findMany({ where: { removedAt: null }, select: { tmdbId: true } });
  const existing = new Set(
    dramas.map((d) => d.tmdbId).filter((id): id is number => id !== null),
  );
  // The local calendar date. toISOString() gives the UTC date, which is still
  // yesterday during the morning in Australia.
  const today = localDateString();

  try {
    const { data } = await tmdb.get<TmdbDiscoverResponse>("/discover/tv", {
      params: {
        with_origin_country: ORIGIN_COUNTRIES,
        "first_air_date.gte": today,
        sort_by: opts.undated ? "popularity.desc" : "first_air_date.asc",
        include_null_first_air_dates: opts.undated ?? false,
        page,
      },
    });

    const discoveries = (data.results ?? [])
      .filter(item => opts.undated ? !item.first_air_date : Boolean(item.first_air_date))
      .filter((item) => includeTracked || !existing.has(item.id))
      .map((item) => ({
        tmdbId: item.id,
        title: item.name,
        originalTitle: item.original_name ?? null,
        overview: item.overview || null,
        posterPath: item.poster_path,
        releaseYear: item.first_air_date
          ? Number(item.first_air_date.slice(0, 4))
          : null,
        estimatedFirstAirDate: item.first_air_date,
        voteAverage: item.vote_average,
        country: inferCountry(item),
        inLibrary: existing.has(item.id),
      }));
    return { discoveries, page, totalPages: Math.min(Math.max(data.total_pages ?? 1, 1), MAX_TMDB_PAGE) };
  } catch (err) {
    console.warn(
      "TMDB discover-upcoming fetch failed:",
      err instanceof Error ? err.message : err,
    );
    throw err;
  }
}

// Lightweight first-page picks for other consumers.
export async function getUpcomingDiscoveries(opts: { includeTracked?: boolean } = {}): Promise<DiscoverItem[]> {
  return (await getUpcomingPage(opts)).discoveries;
}
