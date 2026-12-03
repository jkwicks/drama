/**
 * The Activity page (Phase 5.7): dated episodes grouped by day, newest
 * first, plus the streak. Pure, so the browser-free tests can load it.
 * Days are calendar dates where this runs (the Mac), as "YYYY-MM-DD".
 */
import { localDateString } from "./date.ts";

export interface ActivityEpisode {
  watchedAt: Date;
  episodeNumber: number;
  seasonNumber: number;
  dramaId: string;
  title: string;
  tmdbId: number | null;
  posterPath: string | null;
  country: string;
}

/** One title's episodes of one season on one day. */
export interface ActivityGroup {
  key: string;
  dramaId: string;
  title: string;
  tmdbId: number | null;
  posterPath: string | null;
  country: string;
  seasonNumber: number;
  episodes: number[];
  /** Latest `watchedAt` in the group (ms). */
  latest: number;
}

export interface ActivityDay {
  day: string;
  total: number;
  groups: ActivityGroup[];
}

/** Groups episodes by day (newest first), then by title and season (most recently watched first). */
export function activityDays(episodes: readonly ActivityEpisode[], dayOf: (date: Date) => string = localDateString): ActivityDay[] {
  const days = new Map<string, Map<string, ActivityGroup>>();
  for (const e of episodes) {
    const day = dayOf(e.watchedAt);
    const groups = days.get(day) ?? new Map<string, ActivityGroup>();
    days.set(day, groups);
    const key = `${e.dramaId}:${e.seasonNumber}`;
    const group = groups.get(key) ?? { key, dramaId: e.dramaId, title: e.title, tmdbId: e.tmdbId, posterPath: e.posterPath, country: e.country, seasonNumber: e.seasonNumber, episodes: [], latest: 0 };
    groups.set(key, group);
    group.episodes.push(e.episodeNumber);
    group.latest = Math.max(group.latest, e.watchedAt.getTime());
  }
  return [...days.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([day, groups]) => {
      const list = [...groups.values()].sort((a, b) => b.latest - a.latest);
      for (const g of list) g.episodes.sort((a, b) => a - b);
      return { day, total: list.reduce((sum, g) => sum + g.episodes.length, 0), groups: list };
    });
}

/** "E1–3, E5" from episode numbers (sorted, de-duplicated). */
export function episodeRanges(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const ranges: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    ranges.push(j === i ? `E${sorted[i]}` : `E${sorted[i]}–${sorted[j]}`);
    i = j;
  }
  return ranges.join(", ");
}

function previousDay(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Consecutive days with at least one episode, ending today; if nothing is
 * watched yet today, ending yesterday (the streak isn't broken until the day is over).
 */
export function streakDays(days: ReadonlySet<string>, today: string): number {
  let day = days.has(today) ? today : previousDay(today);
  let count = 0;
  while (days.has(day)) { count++; day = previousDay(day); }
  return count;
}
