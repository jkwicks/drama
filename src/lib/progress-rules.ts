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

// ─── Episode tracking on cards and the title page (Phase 5) ────────────────

/** A season as `Drama.tmdbSeasons` lists it (structural, so this file keeps no imports). */
export interface SeasonInfo {
  n: number;
  episodes: number | null;
  airDate: string | null;
}

/** What the "+1 Ep" control needs. `viewingId` is null for a season not started yet (+1 starts it). */
export interface EpisodeTracker {
  dramaId: string;
  viewingId: string | null;
  seasonNumber: number;
  /** Highest episode watched, 0 for none. */
  lastEpisode: number;
  episodeCount: number | null;
  /** The next season after this one that has aired, for "Start Season 3". */
  nextAiredSeason: number | null;
  /** Latest `watchedAt` on this viewing (ms), for ordering Continue watching. */
  lastWatchedAt: number | null;
}

/** A viewing with its episodes, as `trackerFor` reads it. */
export interface TrackedViewing {
  id: string;
  seasonNumber: number;
  status: ViewingStatus;
  createdAt: Date;
  episodeCount: number | null;
  episodes: readonly { episodeNumber: number; watchedAt: Date | null }[];
}

/** The lowest aired season after `after`, or null. `today` is "YYYY-MM-DD". */
export function nextAiredSeason(seasons: readonly SeasonInfo[], after: number, today: string): number | null {
  return seasons.filter((s) => s.n > after && s.airDate !== null && s.airDate <= today).sort((a, b) => a.n - b.n)[0]?.n ?? null;
}

/**
 * The season to track. Its lowest-numbered Watching season; with
 * `includeNext` (the title page's hero), failing that its lowest planned
 * season, and failing that the lowest aired season that has never been
 * completed and whose latest viewing isn't Dropped. Null when there is none.
 */
export function trackerFor(dramaId: string, viewings: readonly TrackedViewing[], seasons: readonly SeasonInfo[], today: string, includeNext = false): EpisodeTracker | null {
  const lowest = (status: ViewingStatus) => viewings.filter((v) => v.status === status).sort((a, b) => a.seasonNumber - b.seasonNumber)[0];
  const tracker = (seasonNumber: number, viewing: TrackedViewing | null): EpisodeTracker => {
    const episodes = viewing?.episodes ?? [];
    const watchedAt = episodes.map((e) => e.watchedAt?.getTime() ?? 0).reduce((a, b) => Math.max(a, b), 0);
    return {
      dramaId, viewingId: viewing?.id ?? null, seasonNumber,
      lastEpisode: nextEpisodeNumber(episodes.map((e) => e.episodeNumber)) - 1,
      episodeCount: viewing?.episodeCount ?? seasons.find((s) => s.n === seasonNumber)?.episodes ?? null,
      nextAiredSeason: nextAiredSeason(seasons, seasonNumber, today),
      lastWatchedAt: watchedAt || null,
    };
  };
  const watching = lowest("WATCHING");
  if (watching) return tracker(watching.seasonNumber, watching);
  if (!includeNext) return null;
  const planned = lowest("PLAN_TO_WATCH");
  if (planned) return tracker(planned.seasonNumber, planned);
  const states = seasonStatesFromViewings(viewings);
  const completed = new Set(viewings.filter((v) => v.status === "COMPLETED").map((v) => v.seasonNumber));
  const next = seasons
    .filter((s) => s.airDate !== null && s.airDate <= today && !completed.has(s.n) && states[s.n]?.status !== "DROPPED")
    .sort((a, b) => a.n - b.n)[0];
  return next ? tracker(next.n, null) : null;
}

/** "S2 · E7 / 16", "S2 · E7", or "S2 · not started". */
export function trackerLabel(tracker: Pick<EpisodeTracker, "seasonNumber" | "lastEpisode" | "episodeCount">): string {
  const season = `S${tracker.seasonNumber}`;
  if (!tracker.lastEpisode) return `${season} · not started${tracker.episodeCount ? ` · ${tracker.episodeCount} eps` : ""}`;
  return `${season} · E${tracker.lastEpisode}${tracker.episodeCount ? ` / ${tracker.episodeCount}` : ""}`;
}

/**
 * "Watching" on a multi-season show asks which season (Phase 5.5). The
 * choices are the aired seasons; the default is the season you'd resume:
 * the lowest planned one, else the lowest one never completed (season 1 for
 * a new show, owner's decision 3 Dec 2026), else season 1 for a rewatch.
 * With fewer than two aired seasons there is nothing to ask.
 */
export function watchingSeasonChoice(viewings: readonly ViewingSummary[], seasons: readonly SeasonInfo[], today: string): { seasons: number[]; defaultSeason: number } {
  const aired = seasons.filter((s) => s.airDate !== null && s.airDate <= today).map((s) => s.n).sort((a, b) => a - b);
  const planned = viewings.filter((v) => v.status === "PLAN_TO_WATCH").map((v) => v.seasonNumber).sort((a, b) => a - b);
  const candidates = [...planned, currentSeason(viewings, seasons.map((s) => s.n))];
  const defaultSeason = candidates.find((n) => aired.includes(n)) ?? aired[0] ?? 1;
  return { seasons: aired, defaultSeason };
}
