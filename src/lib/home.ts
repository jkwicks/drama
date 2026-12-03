import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { tmdb } from "@/lib/tmdb";
import { toTitleCard, type TitleCardData, type TmdbListItem } from "@/lib/title-details";
import { getUpcomingPage } from "@/lib/discover";
import { getRecommendations } from "@/lib/recommender";
import { localDateString } from "@/lib/date";
import { WatchStatus } from "@/generated/prisma/enums";
import type { EpisodeTracker } from "@/lib/progress-rules";

/** Origins Browse and the rails cover: Korea, mainland China, Taiwan, Hong Kong. */
export const DRAMA_ORIGINS = "KR|CN|TW|HK";
/** TMDB genres for reality, talk, news and documentary: left out of "Dramas". */
export const NON_DRAMA_GENRES = "10764,10767,10763,99";
/** Home rails cache TMDB answers for an hour (Next.js data cache; failures aren't cached). */
const RAIL_TTL = 60 * 60;

/** One page of /discover/tv as title cards, cached for an hour. */
export const discoverTitles = unstable_cache(async (params: Record<string, string | number>): Promise<TitleCardData[]> => {
  const { data } = await tmdb.get<{ results?: TmdbListItem[] }>("/discover/tv", { params });
  return (data.results ?? []).map(toTitleCard);
}, ["home-discover"], { revalidate: RAIL_TTL });

/** "Recent on your services": the newest K/C-dramas on your services. TMDB has no date added to a service, so this is approximate. */
export function recentOnServicesParams(providerIds: number[], region: string): Record<string, string | number> {
  return {
    with_watch_providers: providerIds.join("|"), watch_region: region,
    with_origin_country: DRAMA_ORIGINS, without_genres: NON_DRAMA_GENRES,
    sort_by: "first_air_date.desc", "first_air_date.lte": localDateString(), "vote_count.gte": 1,
  };
}

/** "Popular … on [service]". */
export function popularOnServiceParams(providerIds: number[], region: string): Record<string, string | number> {
  return {
    with_watch_providers: providerIds.join("|"), watch_region: region,
    with_origin_country: DRAMA_ORIGINS, without_genres: NON_DRAMA_GENRES, sort_by: "popularity.desc",
  };
}

/** The first page of upcoming premieres, including titles you track, cached for an hour. */
export const upcomingPremieres = unstable_cache(async () => (await getUpcomingPage({ includeTracked: true })).discoveries, ["home-upcoming"], { revalidate: RAIL_TTL });

/** Recommendations from the existing recommender, cached for an hour (it makes a dozen TMDB requests). */
export const cachedRecommendations = unstable_cache(getRecommendations, ["home-recommendations"], { revalidate: RAIL_TTL });

/** The library titles the home page needs: Watching, Plan to Watch, and liked Completed titles. */
export async function getHomeLibrary() {
  return prisma.drama.findMany({
    where: { removedAt: null, OR: [{ status: { in: [WatchStatus.WATCHING, WatchStatus.PLAN_TO_WATCH] } }, { status: WatchStatus.COMPLETED, liked: true }] },
    include: { viewings: { select: { seasonNumber: true, status: true, episodeCount: true, updatedAt: true, _count: { select: { episodes: true } } } } },
  });
}
export type HomeDrama = Awaited<ReturnType<typeof getHomeLibrary>>[number];

/**
 * When a Watching show was last watched, for ordering Continue watching
 * (Phase 5.1): its latest episode's `watchedAt`; failing that, when its
 * Watching viewing last changed (started, or set without dates).
 */
export function lastActivity(drama: HomeDrama, tracker?: EpisodeTracker | null): number {
  if (tracker?.lastWatchedAt) return tracker.lastWatchedAt;
  const updated = drama.viewings.filter(v => v.status === WatchStatus.WATCHING).map(v => v.updatedAt.getTime());
  return updated.length ? Math.max(...updated) : drama.updatedAt.getTime();
}

/** Completed, liked, and last finished over six months ago. */
export function dueForRewatch(drama: HomeDrama, now = new Date()): boolean {
  if (drama.status !== WatchStatus.COMPLETED || !drama.liked || !drama.lastWatched) return false;
  const threshold = new Date(now);
  threshold.setMonth(threshold.getMonth() - 6);
  return drama.lastWatched < threshold;
}
