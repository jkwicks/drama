/**
 * Watch history on the database (Phase 3): viewings, episodes, and the cached
 * `Drama.status` / `Drama.lastWatched` derived from them. Every function takes
 * a transaction client and must run inside the transaction that writes the
 * viewing, so `recomputeDrama` sees the write.
 *
 * Imports are relative with `.ts` extensions so scripts/migrate-history.ts can
 * load this file with plain `node`.
 *
 * Dates: `startedAt` and `finishedAt` are date-only values (the Mac's calendar
 * date at UTC midnight, see date.ts), like `Drama.lastWatched`. `watchedAt` on
 * an episode is a full timestamp.
 */
import type { Prisma } from "../generated/prisma/client.ts";
import { ActionError } from "./action-result.ts";
import { localDateString, monthYearToDate, todayDateOnly } from "./date.ts";
import { parseTmdbSeasons, type TmdbSeasonEntry } from "./tmdb-seasons.ts";
import { parseSeasonStatuses } from "./watched-seasons.ts";
import {
  byNewest, currentSeason, deriveShowStatus, isOpenStatus, latestCompletion, nextEpisodeNumber,
  seasonStatesFromViewings, seasonStatusesFromViewings, trackerFor,
  type EpisodeTracker, type SeasonState, type ViewingStatus, type WatchingProgress,
} from "./progress-rules.ts";

type Tx = Prisma.TransactionClient;

export interface ShowState {
  dramaId: string;
  status: ViewingStatus;
  lastWatched: Date | null;
  seasons: Record<number, SeasonState>;
}

export interface ViewingProgress {
  viewingId: string;
  seasonNumber: number;
  status: ViewingStatus;
  isRewatch: boolean;
  /** Highest episode watched, 0 for none. */
  lastEpisode: number;
  nextEpisode: number;
  episodeCount: number | null;
}

export interface EpisodeResult {
  viewing: ViewingProgress;
  show: ShowState;
}

/** How long a repeated tap on an already-completed viewing's last episode counts as a double tap. */
const DOUBLE_TAP_WINDOW_MS = 10 * 60 * 1000;

const SEASON_LABEL: Record<ViewingStatus, string> = {
  PLAN_TO_WATCH: "planned", WATCHING: "in progress", COMPLETED: "completed", DROPPED: "dropped",
};

// ─── Validation ─────────────────────────────────────────────────────────────

export function validSeasonNumber(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0 || (value as number) > 1000) throw new ActionError("Invalid season number");
}
export function validEpisodeNumber(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0 || (value as number) > 10000) throw new ActionError("Invalid episode number");
}
export function validRecordId(value: unknown, what = "ID"): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 200) throw new ActionError(`Invalid ${what}`);
}
/** "YYYY-MM-DD" → date-only value. */
export function parseDateOnly(value: unknown, field: string): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ActionError(`Invalid ${field}`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ActionError(`Invalid ${field}`);
  return date;
}

// ─── Reading ────────────────────────────────────────────────────────────────

async function activeDrama(tx: Tx, dramaId: string, allowRemoved = false) {
  const drama = await tx.drama.findUnique({ where: { id: dramaId }, select: { id: true, removedAt: true, tmdbSeasons: true } });
  if (!drama) throw new ActionError("This title is no longer in your library. Refresh the page.");
  if (drama.removedAt && !allowRemoved) throw new ActionError("This title has been removed from your library.");
  return drama;
}

async function viewingsOf(tx: Tx, dramaId: string) {
  return tx.viewing.findMany({ where: { dramaId } });
}

async function viewingWithDrama(tx: Tx, viewingId: string) {
  const viewing = await tx.viewing.findUnique({ where: { id: viewingId }, include: { episodes: { select: { episodeNumber: true, watchedAt: true } } } });
  if (!viewing) throw new ActionError("That viewing no longer exists. Refresh the page.");
  const drama = await activeDrama(tx, viewing.dramaId);
  return { viewing, drama };
}

function episodeCountFor(seasons: TmdbSeasonEntry[], seasonNumber: number): number | null {
  return seasons.find((s) => s.n === seasonNumber)?.episodes ?? null;
}

async function openViewing(tx: Tx, dramaId: string, seasonNumber: number) {
  return tx.viewing.findFirst({ where: { dramaId, seasonNumber, status: { in: ["PLAN_TO_WATCH", "WATCHING"] } } });
}

async function seasonHasCompletion(tx: Tx, dramaId: string, seasonNumber: number) {
  return (await tx.viewing.count({ where: { dramaId, seasonNumber, status: "COMPLETED" } })) > 0;
}

async function progressOf(tx: Tx, viewingId: string): Promise<ViewingProgress> {
  const viewing = await tx.viewing.findUniqueOrThrow({ where: { id: viewingId }, include: { episodes: { select: { episodeNumber: true } } } });
  const numbers = viewing.episodes.map((e) => e.episodeNumber);
  const next = nextEpisodeNumber(numbers);
  return {
    viewingId: viewing.id, seasonNumber: viewing.seasonNumber, status: viewing.status, isRewatch: viewing.isRewatch,
    lastEpisode: next - 1, nextEpisode: next, episodeCount: viewing.episodeCount,
  };
}

// ─── Rule 3 and 4: the cached show status ───────────────────────────────────

/** Recalculates `Drama.status` and `Drama.lastWatched` from the viewings. */
export async function recomputeDrama(tx: Tx, dramaId: string): Promise<ShowState> {
  const viewings = await viewingsOf(tx, dramaId);
  const seasons = seasonStatesFromViewings(viewings);
  const status = deriveShowStatus(seasonStatusesFromViewings(viewings));
  const lastWatched = latestCompletion(viewings);
  // Only write a change, so `updatedAt` stays meaningful (and a restored backup keeps its own).
  const stored = await tx.drama.findUniqueOrThrow({ where: { id: dramaId }, select: { status: true, lastWatched: true } });
  if (stored.status !== status || stored.lastWatched?.getTime() !== lastWatched?.getTime()) {
    await tx.drama.update({ where: { id: dramaId }, data: { status, lastWatched } });
  }
  return { dramaId, status, lastWatched, seasons };
}

// ─── Writing viewings ───────────────────────────────────────────────────────

interface NewViewing {
  dramaId: string;
  seasonNumber: number;
  status: ViewingStatus;
  isRewatch?: boolean;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  episodeCount?: number | null;
  datesApproximate?: boolean;
}

/**
 * Creates a viewing. Rule 1 is checked here (the partial unique index
 * `Viewing_one_open_per_season` backs it up). `createdAt` is kept strictly
 * after the drama's other viewings, so "most recent" never ties, even for
 * viewings created in the same millisecond.
 */
export async function createViewing(tx: Tx, data: NewViewing) {
  if (isOpenStatus(data.status)) {
    const open = await openViewing(tx, data.dramaId, data.seasonNumber);
    if (open) throw new ActionError(`Season ${data.seasonNumber} is already ${SEASON_LABEL[open.status]}.`);
  }
  const latest = await tx.viewing.findFirst({ where: { dramaId: data.dramaId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  const now = Date.now();
  const createdAt = new Date(latest && latest.createdAt.getTime() >= now ? latest.createdAt.getTime() + 1 : now);
  return tx.viewing.create({ data: { isRewatch: false, datesApproximate: false, ...data, createdAt } });
}

/** Starts (or resumes) watching a season. Rule 7: a season with a Completed viewing gets a rewatch. */
async function startSeasonRaw(tx: Tx, dramaId: string, seasonNumber: number, tmdbSeasons: TmdbSeasonEntry[]) {
  const open = await openViewing(tx, dramaId, seasonNumber);
  const episodeCount = episodeCountFor(tmdbSeasons, seasonNumber);
  if (open?.status === "WATCHING") {
    // Keep the count current while watching: TMDB fills it in as episodes are announced.
    if (episodeCount === null || episodeCount === open.episodeCount) return open;
    return tx.viewing.update({ where: { id: open.id }, data: { episodeCount } });
  }
  if (open) {
    return tx.viewing.update({ where: { id: open.id }, data: {
      status: "WATCHING", startedAt: open.startedAt ?? todayDateOnly(), episodeCount: episodeCount ?? open.episodeCount,
    } });
  }
  return createViewing(tx, {
    dramaId, seasonNumber, status: "WATCHING", startedAt: todayDateOnly(), episodeCount,
    isRewatch: await seasonHasCompletion(tx, dramaId, seasonNumber),
  });
}

/** Plans a season. A season in progress goes back to planned, keeping its episodes. */
async function planSeasonRaw(tx: Tx, dramaId: string, seasonNumber: number) {
  const open = await openViewing(tx, dramaId, seasonNumber);
  if (open?.status === "PLAN_TO_WATCH") return open;
  if (open) return tx.viewing.update({ where: { id: open.id }, data: { status: "PLAN_TO_WATCH" } });
  return createViewing(tx, {
    dramaId, seasonNumber, status: "PLAN_TO_WATCH",
    isRewatch: await seasonHasCompletion(tx, dramaId, seasonNumber),
  });
}

async function closeViewingRaw(tx: Tx, viewing: { id: string; status: ViewingStatus; startedAt: Date | null; seasonNumber: number },
  status: "COMPLETED" | "DROPPED", finishedAt: Date | null, datesApproximate?: boolean) {
  if (!isOpenStatus(viewing.status)) {
    throw new ActionError(`Season ${viewing.seasonNumber} is already ${SEASON_LABEL[viewing.status]}.`);
  }
  if (finishedAt && viewing.startedAt && finishedAt < viewing.startedAt) throw new ActionError("The finish date is before the start date.");
  return tx.viewing.update({ where: { id: viewing.id }, data: {
    status, finishedAt, ...(datesApproximate !== undefined && { datesApproximate }),
  } });
}

// ─── Operations used by the server actions ─────────────────────────────────
// Each one writes, then recalculates the show in the same transaction.

export async function startViewing(tx: Tx, dramaId: string, seasonNumber: number): Promise<ShowState> {
  validSeasonNumber(seasonNumber);
  const drama = await activeDrama(tx, dramaId);
  await startSeasonRaw(tx, dramaId, seasonNumber, parseTmdbSeasons(drama.tmdbSeasons));
  return recomputeDrama(tx, dramaId);
}

export async function planSeason(tx: Tx, dramaId: string, seasonNumber: number): Promise<ShowState> {
  validSeasonNumber(seasonNumber);
  await activeDrama(tx, dramaId);
  await planSeasonRaw(tx, dramaId, seasonNumber);
  return recomputeDrama(tx, dramaId);
}

/** Removes a season's planned (or just-started, with no episodes) viewing. */
export async function unplanSeason(tx: Tx, dramaId: string, seasonNumber: number): Promise<ShowState> {
  validSeasonNumber(seasonNumber);
  await activeDrama(tx, dramaId);
  const open = await openViewing(tx, dramaId, seasonNumber);
  if (!open) throw new ActionError(`Season ${seasonNumber} isn’t planned.`);
  if (await tx.episodeWatch.count({ where: { viewingId: open.id } })) {
    throw new ActionError(`Season ${seasonNumber} has watched episodes. Drop it, or delete the viewing.`);
  }
  await tx.viewing.delete({ where: { id: open.id } });
  return recomputeDrama(tx, dramaId);
}

/** Marks a viewing done without logging every episode. Missing episodes are not created. */
export async function completeViewing(tx: Tx, viewingId: string, finishedAt?: Date): Promise<ShowState> {
  const { viewing } = await viewingWithDrama(tx, viewingId);
  await closeViewingRaw(tx, viewing, "COMPLETED", finishedAt ?? todayDateOnly(), false);
  return recomputeDrama(tx, viewing.dramaId);
}

export async function dropViewing(tx: Tx, viewingId: string): Promise<ShowState> {
  const { viewing } = await viewingWithDrama(tx, viewingId);
  await closeViewingRaw(tx, viewing, "DROPPED", todayDateOnly());
  return recomputeDrama(tx, viewing.dramaId);
}

/** Completes the season's open viewing, or records a new Completed viewing finished today. */
export async function completeSeason(tx: Tx, dramaId: string, seasonNumber: number): Promise<ShowState> {
  validSeasonNumber(seasonNumber);
  await activeDrama(tx, dramaId);
  const open = await openViewing(tx, dramaId, seasonNumber);
  if (open) await closeViewingRaw(tx, open, "COMPLETED", todayDateOnly(), false);
  else await createViewing(tx, {
    dramaId, seasonNumber, status: "COMPLETED", finishedAt: todayDateOnly(),
    isRewatch: await seasonHasCompletion(tx, dramaId, seasonNumber),
  });
  return recomputeDrama(tx, dramaId);
}

/** Drops the season's open viewing, or records a new Dropped viewing. */
export async function dropSeason(tx: Tx, dramaId: string, seasonNumber: number): Promise<ShowState> {
  validSeasonNumber(seasonNumber);
  await activeDrama(tx, dramaId);
  const open = await openViewing(tx, dramaId, seasonNumber);
  if (open) await closeViewingRaw(tx, open, "DROPPED", todayDateOnly());
  else await createViewing(tx, {
    dramaId, seasonNumber, status: "DROPPED", finishedAt: todayDateOnly(),
    isRewatch: await seasonHasCompletion(tx, dramaId, seasonNumber),
  });
  return recomputeDrama(tx, dramaId);
}

/** Corrects dates. `undefined` leaves a date unchanged; `null` clears it. Clears `datesApproximate`. */
export async function editViewing(tx: Tx, viewingId: string, dates: { startedAt?: Date | null; finishedAt?: Date | null }): Promise<ShowState> {
  const { viewing } = await viewingWithDrama(tx, viewingId);
  const startedAt = dates.startedAt === undefined ? viewing.startedAt : dates.startedAt;
  const finishedAt = dates.finishedAt === undefined ? viewing.finishedAt : dates.finishedAt;
  if (finishedAt && isOpenStatus(viewing.status)) throw new ActionError("Only a completed or dropped viewing has a finish date.");
  if (startedAt && finishedAt && finishedAt < startedAt) throw new ActionError("The finish date is before the start date.");
  await tx.viewing.update({ where: { id: viewingId }, data: { startedAt, finishedAt, datesApproximate: false } });
  return recomputeDrama(tx, viewing.dramaId);
}

export async function deleteViewing(tx: Tx, viewingId: string): Promise<ShowState> {
  const { viewing } = await viewingWithDrama(tx, viewingId);
  await tx.viewing.delete({ where: { id: viewingId } });
  return recomputeDrama(tx, viewing.dramaId);
}

/** The Edit dialog's completion date: the latest Completed viewing's `finishedAt`. */
export async function setCompletionDate(tx: Tx, dramaId: string, finishedAt: Date | null, approximate = false): Promise<ShowState> {
  await activeDrama(tx, dramaId);
  const completed = (await tx.viewing.findMany({ where: { dramaId, status: "COMPLETED" } })).sort(byNewest)[0];
  if (!completed) throw new ActionError("Only a completed show has a completion date.");
  if (finishedAt && completed.startedAt && finishedAt < completed.startedAt) throw new ActionError("The completion date is before the start date.");
  await tx.viewing.update({ where: { id: completed.id }, data: { finishedAt, datesApproximate: approximate } });
  return recomputeDrama(tx, dramaId);
}

// ─── Episodes (rules 5 and 6) ───────────────────────────────────────────────

/**
 * Marks one episode, starting the season (or a rewatch) when needed and
 * completing the viewing on its last episode. Idempotent: marking an episode
 * that is already recorded returns the current state instead of skipping on.
 */
export async function markEpisode(tx: Tx, dramaId: string, seasonNumber: number, episodeNumber: number, now = new Date()): Promise<EpisodeResult> {
  validSeasonNumber(seasonNumber); validEpisodeNumber(episodeNumber);
  const drama = await activeDrama(tx, dramaId);
  const tmdbSeasons = parseTmdbSeasons(drama.tmdbSeasons);

  let open = await openViewing(tx, dramaId, seasonNumber);
  if (!open) {
    // A repeated tap after the last episode completed the viewing: report that viewing.
    const latest = (await tx.viewing.findMany({ where: { dramaId, seasonNumber }, include: { episodes: true } })).sort(byNewest)[0];
    const repeat = latest?.episodes.find((e) => e.episodeNumber === episodeNumber);
    if (repeat?.watchedAt && now.getTime() - repeat.watchedAt.getTime() < DOUBLE_TAP_WINDOW_MS) {
      return { viewing: await progressOf(tx, latest.id), show: await recomputeDrama(tx, dramaId) };
    }
    if (episodeNumber !== 1) throw new ActionError(`Season ${seasonNumber} isn’t in progress. Start from episode 1, or set your progress.`);
  }
  open = await startSeasonRaw(tx, dramaId, seasonNumber, tmdbSeasons);

  const episodes = (await tx.episodeWatch.findMany({ where: { viewingId: open.id }, select: { episodeNumber: true } })).map((e) => e.episodeNumber);
  if (!episodes.includes(episodeNumber)) {
    const next = nextEpisodeNumber(episodes);
    if (episodeNumber > next) throw new ActionError(`Episode ${next} is next. Refresh the page, or set your progress.`);
    if (open.episodeCount !== null && episodeNumber > open.episodeCount) throw new ActionError(`Season ${seasonNumber} has ${open.episodeCount} episodes.`);
    await tx.episodeWatch.create({ data: { viewingId: open.id, episodeNumber, watchedAt: now } });
    // Rule 5: the last episode completes the viewing. An unknown count never does.
    if (open.episodeCount !== null && Math.max(episodeNumber, ...episodes) >= open.episodeCount) {
      await tx.viewing.update({ where: { id: open.id }, data: { status: "COMPLETED", finishedAt: todayDateOnly(now) } });
    }
  }
  return { viewing: await progressOf(tx, open.id), show: await recomputeDrama(tx, dramaId) };
}

/**
 * Undo: deletes the viewing's highest episode, reopening the viewing if that
 * episode completed it. With `expectedEpisode` (the toast's Undo), it refuses
 * unless that episode is still the highest, so a repeated or late Undo never
 * removes a different episode.
 */
export async function unmarkLatestEpisode(tx: Tx, viewingId: string, expectedEpisode?: number): Promise<EpisodeResult> {
  if (expectedEpisode !== undefined) validEpisodeNumber(expectedEpisode);
  const { viewing } = await viewingWithDrama(tx, viewingId);
  if (!viewing.episodes.length) throw new ActionError("There’s no episode to undo.");
  const highest = Math.max(...viewing.episodes.map((e) => e.episodeNumber));
  if (expectedEpisode !== undefined && highest !== expectedEpisode) {
    throw new ActionError(highest < expectedEpisode ? `Episode ${expectedEpisode} was already undone.` : `Episode ${highest} is now the latest. Refresh the page.`);
  }
  const reopen = viewing.status === "COMPLETED" && viewing.episodeCount !== null && highest >= viewing.episodeCount;
  if (reopen) {
    const open = await openViewing(tx, viewing.dramaId, viewing.seasonNumber);
    if (open) throw new ActionError(`Season ${viewing.seasonNumber} has a newer viewing ${SEASON_LABEL[open.status]}. Undo there instead.`);
  }
  await tx.episodeWatch.delete({ where: { viewingId_episodeNumber: { viewingId, episodeNumber: highest } } });
  if (reopen) await tx.viewing.update({ where: { id: viewingId }, data: { status: "WATCHING", finishedAt: null } });
  return { viewing: await progressOf(tx, viewingId), show: await recomputeDrama(tx, viewing.dramaId) };
}

/** "I'm already on episode 9": records episodes 1–8 that are missing, with no date. */
export async function setEpisodeProgress(tx: Tx, viewingId: string, upTo: number): Promise<EpisodeResult> {
  validEpisodeNumber(upTo);
  const { viewing } = await viewingWithDrama(tx, viewingId);
  if (!isOpenStatus(viewing.status)) throw new ActionError(`Season ${viewing.seasonNumber} is already ${SEASON_LABEL[viewing.status]}.`);
  if (viewing.episodeCount !== null && upTo > viewing.episodeCount) throw new ActionError(`Season ${viewing.seasonNumber} has ${viewing.episodeCount} episodes.`);
  const have = new Set(viewing.episodes.map((e) => e.episodeNumber));
  const missing = Array.from({ length: upTo - 1 }, (_, i) => i + 1).filter((n) => !have.has(n));
  if (missing.length) await tx.episodeWatch.createMany({ data: missing.map((episodeNumber) => ({ viewingId, episodeNumber, watchedAt: null })) });
  if (viewing.status === "PLAN_TO_WATCH") {
    await tx.viewing.update({ where: { id: viewingId }, data: { status: "WATCHING", startedAt: viewing.startedAt ?? todayDateOnly() } });
  }
  return { viewing: await progressOf(tx, viewingId), show: await recomputeDrama(tx, viewing.dramaId) };
}

/**
 * The card menu's "Set episode…" (Phase 5.2): "I've watched up to episode
 * `watched`". Records the missing episodes 1…watched with no date, starts a
 * planned viewing, and completes the viewing when `watched` is its last
 * episode. It never removes episodes: lowering is refused (use Undo or History).
 */
export async function setWatchedThrough(tx: Tx, viewingId: string, watched: number): Promise<EpisodeResult> {
  validEpisodeNumber(watched);
  const { viewing } = await viewingWithDrama(tx, viewingId);
  if (!isOpenStatus(viewing.status)) throw new ActionError(`Season ${viewing.seasonNumber} is already ${SEASON_LABEL[viewing.status]}.`);
  if (viewing.episodeCount !== null && watched > viewing.episodeCount) throw new ActionError(`Season ${viewing.seasonNumber} has ${viewing.episodeCount} episodes.`);
  const highest = nextEpisodeNumber(viewing.episodes.map((e) => e.episodeNumber)) - 1;
  if (highest > watched) throw new ActionError(`You’ve already watched episode ${highest}. Use Undo, or remove episodes from the title’s History.`);
  const have = new Set(viewing.episodes.map((e) => e.episodeNumber));
  const missing = Array.from({ length: watched }, (_, i) => i + 1).filter((n) => !have.has(n));
  if (missing.length) await tx.episodeWatch.createMany({ data: missing.map((episodeNumber) => ({ viewingId, episodeNumber, watchedAt: null })) });
  const done = viewing.episodeCount !== null && watched >= viewing.episodeCount;
  if (done || viewing.status === "PLAN_TO_WATCH") {
    await tx.viewing.update({ where: { id: viewingId }, data: {
      status: done ? "COMPLETED" : "WATCHING",
      startedAt: viewing.startedAt ?? todayDateOnly(),
      ...(done && { finishedAt: todayDateOnly() }),
    } });
  }
  return { viewing: await progressOf(tx, viewingId), show: await recomputeDrama(tx, viewing.dramaId) };
}

// ─── Show status (the card dropdown) ────────────────────────────────────────

export interface ShowStatusOptions {
  /**
   * Finish date for viewings this closes or creates. Omitted: today, on every
   * one. Given (backfill, migration): the highest season gets it and other
   * newly created ones get none.
   */
  finishedAt?: Date | null;
  /** Marks created and closed viewings as having approximate dates. */
  approximate?: boolean;
}

function airedSeasonNumbers(seasons: TmdbSeasonEntry[], today = localDateString()): number[] {
  return seasons.filter((s) => s.airDate !== null && s.airDate <= today).map((s) => s.n);
}

/**
 * Moves the show to `target` (the `setShowStatus` table in the Phase 3 plan),
 * without recalculating. Nothing happens when the show already has that status.
 * Afterwards the derived status always equals `target`.
 */
async function applyShowStatusRaw(tx: Tx, dramaId: string, target: ViewingStatus, options: ShowStatusOptions = {}, allowRemoved = false) {
  const drama = await activeDrama(tx, dramaId, allowRemoved);
  const tmdbSeasons = parseTmdbSeasons(drama.tmdbSeasons);
  const viewings = await viewingsOf(tx, dramaId);
  if (deriveShowStatus(seasonStatusesFromViewings(viewings)) === target) return;

  const explicitDate = options.finishedAt !== undefined;
  const closeDate = explicitDate ? (options.finishedAt ?? null) : todayDateOnly();
  const approximate = options.approximate;
  const open = viewings.filter((v) => isOpenStatus(v.status)).sort((a, b) => a.seasonNumber - b.seasonNumber);
  const current = currentSeason(viewings, tmdbSeasons.map((s) => s.n));
  // For a closed status with nothing open: the current season, or the highest
  // season with history if that is later (it decides the status, rule 3).
  const closingSeason = Math.max(current, ...viewings.map((v) => v.seasonNumber));

  if (target === "WATCHING") {
    // Nothing is Watching (the status would already match), so resume the first planned season.
    await startSeasonRaw(tx, dramaId, open[0]?.seasonNumber ?? current, tmdbSeasons);
  } else if (target === "PLAN_TO_WATCH") {
    // Seasons in progress go back to planned, keeping their episodes.
    for (const viewing of open) if (viewing.status === "WATCHING") await tx.viewing.update({ where: { id: viewing.id }, data: { status: "PLAN_TO_WATCH" } });
    if (!open.length) await planSeasonRaw(tx, dramaId, current);
  } else if (open.length) {
    for (const viewing of open) await closeViewingRaw(tx, viewing, target, closeDate, approximate);
  } else if (target === "COMPLETED") {
    const completed = new Set(viewings.filter((v) => v.status === "COMPLETED").map((v) => v.seasonNumber));
    const aired = airedSeasonNumbers(tmdbSeasons).filter((n) => !completed.has(n));
    const seasons = aired.length ? aired : [closingSeason];
    const highest = Math.max(...seasons);
    for (const seasonNumber of seasons) {
      await createViewing(tx, {
        dramaId, seasonNumber, status: "COMPLETED", isRewatch: completed.has(seasonNumber),
        finishedAt: explicitDate && seasonNumber !== highest ? null : closeDate,
        // Only a date you chose exactly ("Just finished") is exact, and only on the highest season.
        datesApproximate: !(approximate === false && seasonNumber === highest),
      });
    }
  } else {
    const seasonNumber = closingSeason;
    await createViewing(tx, {
      dramaId, seasonNumber, status: "DROPPED", finishedAt: closeDate, datesApproximate: approximate ?? false,
      isRewatch: await seasonHasCompletion(tx, dramaId, seasonNumber),
    });
  }

  // Closed seasons: the highest-numbered one decides (rule 3). If an earlier
  // step left a different status on top, record the target there too.
  const after = await viewingsOf(tx, dramaId);
  if (deriveShowStatus(seasonStatusesFromViewings(after)) !== target && !isOpenStatus(target)) {
    const seasonNumber = Math.max(...after.map((v) => v.seasonNumber));
    await createViewing(tx, {
      dramaId, seasonNumber, status: target, finishedAt: closeDate, datesApproximate: true,
      isRewatch: await seasonHasCompletion(tx, dramaId, seasonNumber),
    });
  }
}

/**
 * "When did you finish?" from the Watched button (Phase 5.5): just now
 * (today, exact), a month and year (approximate), or not remembered (no date).
 */
export type FinishChoice = { kind: "today" } | { kind: "month"; month: number; year: number } | { kind: "unknown" };

/** Validates a FinishChoice from the browser and turns it into setShowStatus options. */
export function finishChoiceOptions(choice: unknown, now = new Date()): ShowStatusOptions {
  const kind = (choice as { kind?: unknown } | null)?.kind;
  if (kind === "today") return { finishedAt: todayDateOnly(now), approximate: false };
  if (kind === "unknown") return { finishedAt: null, approximate: true };
  if (kind === "month") {
    const { month, year } = choice as { month: unknown; year: unknown };
    if (!Number.isInteger(month) || (month as number) < 1 || (month as number) > 12 || !Number.isInteger(year) || (year as number) < 1950) throw new ActionError("Invalid finish month");
    if ((year as number) * 12 + (month as number) > now.getFullYear() * 12 + now.getMonth() + 1) throw new ActionError("The finish month is in the future.");
    return { finishedAt: monthYearToDate(month as number, year as number), approximate: true };
  }
  throw new ActionError("Invalid finish date");
}

export async function setShowStatus(tx: Tx, dramaId: string, target: ViewingStatus, options?: ShowStatusOptions): Promise<ShowState> {
  await applyShowStatusRaw(tx, dramaId, target, options);
  return recomputeDrama(tx, dramaId);
}

// ─── Converting old season data (migration and v1 backups) ─────────────────

export interface LegacyProgress {
  id: string;
  status: ViewingStatus;
  lastWatched: Date | null;
  watchedSeasons: string | null;
  seasonStatuses: string | null;
}

/**
 * Creates viewings for a drama from the pre-Phase 3 columns, then recalculates.
 * The drama must have no viewings yet; removed titles are converted too. Used
 * by scripts/migrate-history.ts and by v1 backup import, so both give the same result.
 *
 * - Each season entry becomes one viewing with that status (dates approximate).
 * - No entries: one season-1 viewing with the show's status, or none for Plan to Watch.
 * - If the entries derive a different status than the stored one (the card
 *   dropdown was used after the season dropdowns), `setShowStatus` logic is
 *   applied on top so the status is kept.
 * - `lastWatched` goes on the highest Completed season, or failing that the
 *   highest Dropped one. A Watching or planned show with a date but no
 *   Completed season gets an earlier Completed viewing, so the date is kept and
 *   the open one is a rewatch.
 */
export async function convertLegacyProgress(tx: Tx, legacy: LegacyProgress): Promise<ShowState> {
  const { id: dramaId, status, lastWatched } = legacy;
  if (await tx.viewing.count({ where: { dramaId } })) throw new Error(`Drama ${dramaId} already has viewings`);
  const map = parseSeasonStatuses(legacy.seasonStatuses, legacy.watchedSeasons);
  const entries = Object.entries(map).map(([n, s]) => [Number(n), s as ViewingStatus] as const).sort((a, b) => a[0] - b[0]);
  if (!entries.length && status !== "PLAN_TO_WATCH") entries.push([1, status]);

  const hasCompletedEntry = entries.some(([, s]) => s === "COMPLETED");
  const rewatchSeason = lastWatched && isOpenStatus(status) && !hasCompletedEntry ? (entries[0]?.[0] ?? 1) : null;
  if (rewatchSeason !== null) {
    await createViewing(tx, { dramaId, seasonNumber: rewatchSeason, status: "COMPLETED", finishedAt: lastWatched, datesApproximate: true });
    if (!entries.length) entries.push([rewatchSeason, status]);
  }
  for (const [seasonNumber, seasonStatus] of entries) {
    await createViewing(tx, {
      dramaId, seasonNumber, status: seasonStatus, datesApproximate: true, isRewatch: seasonNumber === rewatchSeason,
    });
  }
  if (deriveShowStatus(seasonStatusesFromViewings(await viewingsOf(tx, dramaId))) !== status) {
    await applyShowStatusRaw(tx, dramaId, status, { finishedAt: null, approximate: true }, true);
  }

  if (lastWatched && rewatchSeason === null) {
    const viewings = await viewingsOf(tx, dramaId);
    const pick = (s: ViewingStatus) => viewings.filter((v) => v.status === s)
      .sort((a, b) => b.seasonNumber - a.seasonNumber || byNewest(a, b))[0];
    const holder = pick("COMPLETED") ?? pick("DROPPED");
    if (holder) await tx.viewing.update({ where: { id: holder.id }, data: { finishedAt: lastWatched } });
  }
  // Every viewing here was reconstructed, including any the status step added.
  await tx.viewing.updateMany({ where: { dramaId }, data: { datesApproximate: true } });
  return recomputeDrama(tx, dramaId);
}

// ─── Library page ───────────────────────────────────────────────────────────

/**
 * "+1 Ep" trackers for the given titles that are Watching: each title's
 * lowest-numbered Watching season, with its episodes (Phase 5.1).
 */
export async function episodeTrackers(db: Tx, dramaIds: readonly string[], today = localDateString()): Promise<Map<string, EpisodeTracker>> {
  const trackers = new Map<string, EpisodeTracker>();
  if (!dramaIds.length) return trackers;
  const viewings = await db.viewing.findMany({
    where: { dramaId: { in: [...dramaIds] }, status: "WATCHING" },
    select: {
      id: true, dramaId: true, seasonNumber: true, status: true, createdAt: true, episodeCount: true,
      episodes: { select: { episodeNumber: true, watchedAt: true } },
      drama: { select: { tmdbSeasons: true } },
    },
  });
  const byDrama = Map.groupBy(viewings, (v) => v.dramaId);
  for (const [dramaId, list] of byDrama) {
    const tracker = trackerFor(dramaId, list, parseTmdbSeasons(list[0].drama.tmdbSeasons), today);
    if (tracker) trackers.set(dramaId, tracker);
  }
  return trackers;
}

/** Card progress for a Watching show: its lowest-numbered Watching season. */
export function watchingProgress(viewings: readonly { seasonNumber: number; status: ViewingStatus; episodeCount: number | null; _count: { episodes: number } }[]): WatchingProgress | null {
  const watching = viewings.filter((v) => v.status === "WATCHING").sort((a, b) => a.seasonNumber - b.seasonNumber)[0];
  return watching ? { seasonNumber: watching.seasonNumber, watched: watching._count.episodes, total: watching.episodeCount } : null;
}
