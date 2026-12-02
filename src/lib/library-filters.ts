import { matchesCountryFilter, matchesTitleSearch } from "@/lib/titles";
import { seasonStatusesFromViewings, type ViewingStatus } from "@/lib/progress-rules";

export const STATUS_TABS = [
  { key: "ALL", label: "All" },
  { key: "WATCHING", label: "Watching" },
  { key: "PLAN_TO_WATCH", label: "Plan to Watch" },
  { key: "COMPLETED", label: "Completed" },
  { key: "DROPPED", label: "Dropped" },
  { key: "LIKED", label: "Liked" },
] as const;
export type StatusTab = (typeof STATUS_TABS)[number]["key"];

export const LIBRARY_SORTS = [
  { key: "queue", label: "Queue" },
  { key: "title", label: "Title" },
  { key: "rating", label: "My rating" },
  { key: "recent", label: "Recently completed" },
] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number]["key"];

export interface LibraryFilters {
  q: string;
  status: StatusTab;
  country: string;
  /** Service keys (main provider IDs as text): titles on any of them. */
  services: string[];
  sort: LibrarySort;
  /** TMDB person ID: "Shows with [actor]" (Phase 4.8). */
  person: number | null;
}

export interface FilterableDrama {
  title: string;
  originalTitle: string | null;
  altTitles?: string | null;
  country: string;
  originCountry?: string | null;
  status: string;
  liked: boolean;
  rating: number | null;
  sortOrder: number;
  lastWatched: Date | null;
  viewings: { id: string; seasonNumber: number; status: ViewingStatus; createdAt: Date }[];
  /** Service keys this title is on (from stored availability). */
  serviceKeys: string[];
  /** TMDB person IDs in its stored cast. */
  personIds?: number[];
}

/** A status tab includes titles where any season has that status (e.g. a show with season 2 planned is under Plan to Watch). */
export function matchesStatus(drama: FilterableDrama, status: StatusTab): boolean {
  if (status === "ALL") return true;
  if (status === "LIKED") return drama.liked;
  return drama.status === status || Object.values(seasonStatusesFromViewings(drama.viewings)).includes(status);
}

export function matchesLibraryFilters(drama: FilterableDrama, filters: LibraryFilters): boolean {
  return matchesStatus(drama, filters.status)
    && matchesCountryFilter(drama, filters.country)
    && (!filters.services.length || drama.serviceKeys.some(key => filters.services.includes(key)))
    && (!filters.person || Boolean(drama.personIds?.includes(filters.person)))
    && matchesTitleSearch(drama, filters.q);
}

export function sortLibrary<T extends FilterableDrama>(dramas: T[], sort: LibrarySort): T[] {
  const byTitle = (a: T, b: T) => a.title.localeCompare(b.title);
  const planned = (d: T) => d.status === "PLAN_TO_WATCH" ? 0 : 1;
  return [...dramas].sort((a, b) =>
    sort === "queue" ? planned(a) - planned(b) || (planned(a) === 0 && planned(b) === 0 ? a.sortOrder - b.sortOrder : 0) || byTitle(a, b)
    : sort === "rating" ? (b.rating ?? 0) - (a.rating ?? 0) || byTitle(a, b)
    : sort === "recent" ? (b.lastWatched?.getTime() ?? 0) - (a.lastWatched?.getTime() ?? 0) || byTitle(a, b)
    : byTitle(a, b));
}

/**
 * Why the Plan to Watch queue can't be reordered with these filters, or null
 * when it can. Reordering shows every title whose overall status is Plan to
 * Watch, so only filters that would hide some of them block it. (Before
 * Phase 4.6, any other title with a planned season blocked it.)
 */
export function reorderBlocked(filters: LibraryFilters): string | null {
  const ok = filters.status === "PLAN_TO_WATCH" && filters.country === "ALL" && !filters.q.trim()
    && !filters.services.length && !filters.person && filters.sort === "queue";
  return ok ? null : "Reordering is available with Plan to Watch · All countries · No search · Queue order · No service filter";
}
