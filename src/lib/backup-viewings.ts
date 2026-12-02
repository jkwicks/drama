/**
 * Viewings in backup format v2 (Phase 3): nested under each drama as
 * `viewings: [{ …, episodes: [{ episodeNumber, watchedAt }] }]`.
 */
import { VIEWING_STATUSES, isOpenStatus, type ViewingStatus } from "./progress-rules.ts";

export interface BackupViewing {
  seasonNumber: number;
  status: ViewingStatus;
  isRewatch: boolean;
  startedAt: Date | null;
  finishedAt: Date | null;
  episodeCount: number | null;
  datesApproximate: boolean;
  createdAt: Date | null;
  episodes: { episodeNumber: number; watchedAt: Date | null }[];
}

interface StoredViewing {
  seasonNumber: number; status: string; isRewatch: boolean; startedAt: Date | null; finishedAt: Date | null;
  episodeCount: number | null; datesApproximate: boolean; createdAt: Date;
  episodes: { episodeNumber: number; watchedAt: Date | null }[];
}

/** A drama's viewings for export, oldest first, without database IDs. */
export function viewingsForBackup(viewings: StoredViewing[]) {
  return [...viewings].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).map((v) => ({
    seasonNumber: v.seasonNumber, status: v.status, isRewatch: v.isRewatch,
    startedAt: v.startedAt, finishedAt: v.finishedAt, episodeCount: v.episodeCount,
    datesApproximate: v.datesApproximate, createdAt: v.createdAt,
    episodes: [...v.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber)
      .map((e) => ({ episodeNumber: e.episodeNumber, watchedAt: e.watchedAt })),
  }));
}

const positive = (value: unknown, max: number) => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= max;

function optionalDate(value: unknown, problem: string): Date | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error(problem);
  return new Date(value);
}

/**
 * Validates a backup row's `viewings`. Throws an Error whose message names the
 * problem, e.g. "viewing 2: episode 3 appears twice".
 */
export function parseBackupViewings(raw: unknown): BackupViewing[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 1000) throw new Error("viewings must be a list");
  const openSeasons = new Set<number>();
  return raw.map((value, index) => {
    const fail = (problem: string): never => { throw new Error(`viewing ${index + 1}: ${problem}`); };
    if (!value || typeof value !== "object") return fail("not a viewing");
    const v = value as Record<string, unknown>;
    if (!positive(v.seasonNumber, 1000)) fail("invalid season number");
    if (!VIEWING_STATUSES.includes(v.status as ViewingStatus)) fail("invalid status");
    for (const key of ["isRewatch", "datesApproximate"]) {
      if (v[key] !== undefined && typeof v[key] !== "boolean") fail(`invalid ${key}`);
    }
    if (v.episodeCount != null && !positive(v.episodeCount, 10000)) fail("invalid episode count");
    const status = v.status as ViewingStatus;
    const seasonNumber = v.seasonNumber as number;
    const startedAt = optionalDate(v.startedAt, `viewing ${index + 1}: invalid startedAt`);
    const finishedAt = optionalDate(v.finishedAt, `viewing ${index + 1}: invalid finishedAt`);
    const createdAt = optionalDate(v.createdAt, `viewing ${index + 1}: invalid createdAt`);
    if (startedAt && finishedAt && finishedAt < startedAt) fail("finishedAt is before startedAt");
    if (isOpenStatus(status)) {
      if (finishedAt) fail("a planned or watching viewing has no finish date");
      if (openSeasons.has(seasonNumber)) fail(`season ${seasonNumber} has more than one open viewing`);
      openSeasons.add(seasonNumber);
    }
    if (v.episodes !== undefined && (!Array.isArray(v.episodes) || v.episodes.length > 10000)) fail("episodes must be a list");
    const seen = new Set<number>();
    const episodes = ((v.episodes as unknown[] | undefined) ?? []).map((episode) => {
      const e = (episode ?? {}) as Record<string, unknown>;
      if (!positive(e.episodeNumber, 10000)) fail("invalid episode number");
      if (seen.has(e.episodeNumber as number)) fail(`episode ${e.episodeNumber} appears twice`);
      seen.add(e.episodeNumber as number);
      return { episodeNumber: e.episodeNumber as number, watchedAt: optionalDate(e.watchedAt, `viewing ${index + 1}: invalid watchedAt`) };
    });
    return {
      seasonNumber, status, startedAt, finishedAt, createdAt, episodes,
      isRewatch: (v.isRewatch as boolean | undefined) ?? false,
      datesApproximate: (v.datesApproximate as boolean | undefined) ?? false,
      episodeCount: (v.episodeCount as number | null | undefined) ?? null,
    };
  });
}
