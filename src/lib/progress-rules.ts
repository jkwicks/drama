/**
 * Pure watch-history rules (Phase 3), shared by the server, the browser and
 * scripts/migrate-history.ts. No runtime imports, so plain `node` can load it.
 * The database side is in progress.ts.
 */

export type ViewingStatus = "PLAN_TO_WATCH" | "WATCHING" | "COMPLETED" | "DROPPED";
export const VIEWING_STATUSES: readonly ViewingStatus[] = ["PLAN_TO_WATCH", "WATCHING", "COMPLETED", "DROPPED"];
export const OPEN_STATUSES: readonly ViewingStatus[] = ["PLAN_TO_WATCH", "WATCHING"];

export function isOpenStatus(status: ViewingStatus): boolean {
  return status === "PLAN_TO_WATCH" || status === "WATCHING";
}

/** The fields of a viewing that the rules read. */
export interface ViewingSummary {
  id: string;
  seasonNumber: number;
  status: ViewingStatus;
  createdAt: Date;
  finishedAt?: Date | null;
}

export interface SeasonState {
  status: ViewingStatus;
  /** The season's most recent viewing. */
  viewingId: string;
}

/** Newest first: latest `createdAt`, then id, so ties are still deterministic. */
export function byNewest(a: ViewingSummary, b: ViewingSummary): number {
  return b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/**
 * Rule 2: a season's status is the status of its most recent viewing.
 * Seasons with no viewings are absent ("Unplanned").
 */
export function seasonStatesFromViewings(viewings: readonly ViewingSummary[]): Record<number, SeasonState> {
  const seasons: Record<number, SeasonState> = {};
  for (const viewing of [...viewings].sort(byNewest)) {
    if (!seasons[viewing.seasonNumber]) seasons[viewing.seasonNumber] = { status: viewing.status, viewingId: viewing.id };
  }
  return seasons;
}

/** Just the statuses: `{ 1: "COMPLETED", 2: "WATCHING" }`. */
export function seasonStatusesFromViewings(viewings: readonly ViewingSummary[]): Record<number, ViewingStatus> {
  return Object.fromEntries(Object.entries(seasonStatesFromViewings(viewings)).map(([n, s]) => [n, s.status]));
}

/**
 * Season badges for a card, by season number. Empty when they would only
 * repeat the show's status (one season, same status), which is every
 * single-season title, so cards look as they did before Phase 3.
 */
export function seasonBadges(viewings: readonly ViewingSummary[], showStatus: ViewingStatus): [number, ViewingStatus][] {
  const entries = Object.entries(seasonStatusesFromViewings(viewings))
    .map(([n, status]) => [Number(n), status] as [number, ViewingStatus])
    .sort((a, b) => a[0] - b[0]);
  return entries.length > 1 || entries.some(([, status]) => status !== showStatus) ? entries : [];
}

/**
 * Rule 3: the show's status from its season statuses.
 * - No seasons: Plan to Watch.
 * - Any season Watching: Watching; else any Plan to Watch: Plan to Watch.
 * - Otherwise every season is Completed or Dropped, and the highest-numbered
 *   one decides (owner's decision, 2 Dec 2026), so a show dropped after
 *   finishing season 1 shows as Dropped. Completed seasons followed only by
 *   unplanned seasons, aired or not, therefore give Completed.
 */
export function deriveShowStatus(seasonStatuses: Record<number, ViewingStatus>): ViewingStatus {
  const entries = Object.entries(seasonStatuses).map(([n, status]) => [Number(n), status] as const);
  if (!entries.length) return "PLAN_TO_WATCH";
  if (entries.some(([, status]) => status === "WATCHING")) return "WATCHING";
  if (entries.some(([, status]) => status === "PLAN_TO_WATCH")) return "PLAN_TO_WATCH";
  return entries.reduce((highest, entry) => (entry[0] > highest[0] ? entry : highest))[1];
}

/**
 * Rule 4: the cached `Drama.lastWatched`, the latest `finishedAt` among
 * Completed viewings (owner's decision: latest, not first).
 */
export function latestCompletion(viewings: readonly ViewingSummary[]): Date | null {
  let latest: Date | null = null;
  for (const viewing of viewings) {
    if (viewing.status === "COMPLETED" && viewing.finishedAt && (!latest || viewing.finishedAt > latest)) latest = viewing.finishedAt;
  }
  return latest;
}

/**
 * The season `setShowStatus` acts on: the lowest season with no Completed
 * viewing, or season 1 when every season has one. Seasons come from the TMDB
 * list, plus any that already have viewings.
 */
export function currentSeason(viewings: readonly ViewingSummary[], tmdbSeasonNumbers: readonly number[]): number {
  const completed = new Set(viewings.filter((v) => v.status === "COMPLETED").map((v) => v.seasonNumber));
  const seasons = [...new Set([...tmdbSeasonNumbers, ...viewings.map((v) => v.seasonNumber)])].sort((a, b) => a - b);
  return seasons.find((n) => !completed.has(n)) ?? 1;
}

/** Rule 5: the next episode is the highest one watched plus 1. */
export function nextEpisodeNumber(episodeNumbers: readonly number[]): number {
  return episodeNumbers.reduce((max, n) => Math.max(max, n), 0) + 1;
}

/** `{ seasonNumber, watched, total }` for a Watching show's card: its lowest Watching season. */
export interface WatchingProgress {
  seasonNumber: number;
  watched: number;
  total: number | null;
}
