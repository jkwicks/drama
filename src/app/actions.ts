"use server";

import { cookies } from "next/headers";
import { getStreamingPreferences, saveStreamingPreferencesToDatabase, validateStreamingPreferences, STREAMING_COOKIE, STREAMING_SETTING_KEY, type StreamingPreferences } from "@/lib/streaming-preferences";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { moveToTopOfQueue } from "@/lib/queue";
import {
  getDramaDetailsByTmdbId,
  type DramaSuggestion,
} from "@/lib/tmdb";
import { replaceDramaCredits, syncDramaFromTmdb } from "@/lib/library-sync";
import { monthYearToDate, todayDateOnly } from "@/lib/date";
import { serializeWatchProviders } from "@/lib/watch-providers";
import { serializeTmdbSeasons, validateTmdbSeasons } from "@/lib/tmdb-seasons";
import { serializeWatchedSeasons, parseSeasonStatuses, validateSeasonStatuses, seasonSummaryStatus, type SeasonStatus, type SeasonStatuses } from "@/lib/watched-seasons";
import { WatchStatus } from "@/generated/prisma/enums";
import * as progress from "@/lib/progress";
import { parseBackupViewings, viewingsForBackup, type BackupViewing } from "@/lib/backup-viewings";
import type { Prisma } from "@/generated/prisma/client";
import { ActionError, runAction, type ActionResult } from "@/lib/action-result";

function validId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !id.trim() || id.length > 200) throw new ActionError("Invalid drama ID");
}
function validStatus(status: unknown) {
  if (!Object.values(WatchStatus).includes(status as WatchStatus)) throw new ActionError("Invalid status");
}
function validBoolean(value: unknown) {
  if (typeof value !== "boolean") throw new ActionError("Invalid boolean");
}
function validSuggestion(value: DramaSuggestion) {
  if (!value || !Number.isSafeInteger(value.tmdbId) || value.tmdbId <= 0 ||
      typeof value.title !== "string" || !value.title.trim() || value.title.length > 500 ||
      !["KR", "CN", "OTHER"].includes(value.country) ||
      ![value.originalTitle, value.posterPath].every(v => v === null || (typeof v === "string" && v.length <= 1000)) ||
      !(value.releaseYear === null || (Number.isInteger(value.releaseYear) && value.releaseYear >= 1800 && value.releaseYear <= 3000))) {
    throw new ActionError("Invalid TMDB suggestion");
  }
}

/** Strict TMDB enrichment, reported to the user as a TMDB problem when it fails. */
async function enrichFromTmdb(suggestion: DramaSuggestion) {
  try {
    return await getDramaDetailsByTmdbId(suggestion, { strict: true });
  } catch (error) {
    console.warn(`TMDB lookup failed for "${suggestion.title}":`, error instanceof Error ? error.message : error);
    throw new ActionError("Couldn’t load this title from TMDB. Please retry.");
  }
}

/** The end of the queue. Call it inside the transaction that writes the title. */
async function nextSortOrder(tx: Prisma.TransactionClient): Promise<number> {
  const { _max } = await tx.drama.aggregate({ _max: { sortOrder: true } });
  return (_max.sortOrder ?? -1) + 1;
}

type EnrichedDrama = Awaited<ReturnType<typeof getDramaDetailsByTmdbId>>;

/** Metadata columns for a new library record. */
function newDramaData(enriched: EnrichedDrama, region: string) {
  // Airing data is stored only for Watching titles, by refresh.
  return {
    tmdbId: enriched.tmdbId,
    title: enriched.title,
    originalTitle: enriched.originalTitle,
    country: enriched.country,
    overview: enriched.overview,
    posterPath: enriched.posterPath,
    backdropPath: enriched.backdropPath,
    releaseYear: enriched.releaseYear,
    genres: enriched.genres,
    cast: enriched.cast,
    watchProviders: serializeWatchProviders(enriched.watchProviders, region),
    watchProvidersSyncedAt: new Date(),
    tmdbSeasons: serializeTmdbSeasons(enriched.tmdbSeasons),
    altTitles: enriched.altTitles ?? null,
    originCountry: enriched.originCountry ?? null,
  };
}

export type AddDramaResult =
  | { alreadyInLibrary: false; id: string; restored: boolean }
  | { alreadyInLibrary: true; id: string; status: WatchStatus };

export async function reorderPlanToWatch(orderedIds: string[]) {
  return runAction("reorderPlanToWatch", async () => {
    if (!Array.isArray(orderedIds) || orderedIds.length > 10000 || new Set(orderedIds).size !== orderedIds.length) throw new ActionError("Invalid ordering IDs");
    orderedIds.forEach(validId);
    await prisma.$transaction(async (tx) => {
      // Conditional writes validate eligibility inside the same transaction.
      for (const [index, id] of orderedIds.entries()) {
        const result = await tx.drama.updateMany({
          where: { id, status: WatchStatus.PLAN_TO_WATCH, removedAt: null },
          data: { sortOrder: index },
        });
        if (result.count !== 1) throw new ActionError("Only active watchlist titles can be reordered");
      }
      const total = await tx.drama.count({ where: { status: WatchStatus.PLAN_TO_WATCH, removedAt: null } });
      if (total !== orderedIds.length) throw new ActionError("Queue changed. Refresh and retry.");
    });
    revalidatePath("/");
  });
}

export async function moveDramaToTopOfQueue(id: string) {
  return runAction("moveDramaToTopOfQueue", async () => {
    validId(id);
    await prisma.$transaction(tx => moveToTopOfQueue(tx, id));
    revalidatePath("/");
  });
}

/**
 * Records today as the completion date only if the title has none, so
 * finishing a rewatch keeps the first completion date. Edit can still change it.
 */
async function stampFirstCompletion(tx: Prisma.TransactionClient, id: string) {
  await tx.drama.updateMany({ where: { id, lastWatched: null }, data: { lastWatched: todayDateOnly() } });
}

export async function setDramaStatus(id: string, status: WatchStatus) {
  return runAction("setDramaStatus", async () => {
    validId(id); validStatus(status);
    await prisma.$transaction(async (tx) => {
      await tx.drama.update({ where: { id }, data: { status } });
      if (status === WatchStatus.COMPLETED) await stampFirstCompletion(tx, id);
    });
    revalidatePath("/");
  });
}

export async function setDramaRating(id: string, rating: number | null) {
  return runAction("setDramaRating", async () => {
    validId(id);
    if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) throw new ActionError("Rating must be from 1 to 10");
    await prisma.drama.update({
      where: { id },
      data: { rating },
    });
    revalidatePath("/");
  });
}

export async function setDramaLiked(id: string, liked: boolean) {
  return runAction("setDramaLiked", async () => {
    validId(id); validBoolean(liked);
    await prisma.drama.update({
      where: { id },
      data: { liked },
    });
    revalidatePath("/");
  });
}

/** Sets the status, and `liked` only when given: omitting it leaves your like unchanged. */
export async function setDramaStatusAndLiked(id: string, status: WatchStatus, liked?: boolean) {
  return runAction("setDramaStatusAndLiked", async () => {
    validId(id); validStatus(status);
    if (liked !== undefined) validBoolean(liked);
    await prisma.$transaction(async (tx) => {
      await tx.drama.update({ where: { id }, data: { status, ...(liked !== undefined && { liked }) } });
      if (status === WatchStatus.COMPLETED) await stampFirstCompletion(tx, id);
    });
    revalidatePath("/");
  });
}

export async function setSeasonWatched(dramaId: string, seasonNumber: number, watched: boolean): Promise<ActionResult<SeasonStatuses>> {
  if (typeof watched !== "boolean") return { ok: false, error: "Invalid boolean" };
  return setSeasonStatus(dramaId, seasonNumber, watched ? "COMPLETED" : null);
}

export async function setSeasonStatus(dramaId: string, seasonNumber: number, status: SeasonStatus | null) {
  return runAction("setSeasonStatus", async () => {
    validId(dramaId);
    if (status !== null) validStatus(status);
    if (!Number.isSafeInteger(seasonNumber) || seasonNumber <= 0) throw new ActionError("Invalid season number");
    for (let attempt = 0; attempt < 20; attempt++) {
      const drama = await prisma.drama.findUniqueOrThrow({ where: { id: dramaId } });
      if (drama.removedAt) throw new ActionError("Show is removed");
      const statuses = parseSeasonStatuses(drama.seasonStatuses, drama.watchedSeasons);
      if (status === null) delete statuses[seasonNumber];
      else statuses[seasonNumber] = status;
      // Keep the first completion date; only an empty one is filled in.
      const stampCompletion = status === "COMPLETED" && !drama.lastWatched;
      const result = await prisma.drama.updateMany({
        where: {
          id: dramaId, removedAt: null, watchedSeasons: drama.watchedSeasons, seasonStatuses: drama.seasonStatuses ?? null,
          ...(stampCompletion && { lastWatched: null }),
        },
        data: {
          seasonStatuses: JSON.stringify(statuses),
          watchedSeasons: serializeWatchedSeasons(Object.entries(statuses).filter(([, value]) => value === "COMPLETED").map(([number]) => Number(number))),
          // With no season entries left there is nothing to summarise: keep the show's status.
          ...(Object.keys(statuses).length > 0 && { status: seasonSummaryStatus(statuses) }),
          lastWatched: stampCompletion ? todayDateOnly() : undefined,
        },
      });
      if (result.count) {
        revalidatePath("/", "layout");
        return statuses;
      }
    }
    throw new ActionError("Season progress changed repeatedly. Please retry.");
  });
}

/**
 * Adds a TMDB title. An active title already in the library is never changed:
 * the result says so instead. A removed title is restored with the requested
 * status and a fresh queue position (the end, or the top with `topOfQueue`).
 */
export async function addDramaFromTmdb(
  suggestion: DramaSuggestion,
  status: typeof WatchStatus.PLAN_TO_WATCH | typeof WatchStatus.COMPLETED,
  liked?: boolean,
  topOfQueue = false,
): Promise<ActionResult<AddDramaResult>> {
  return runAction("addDramaFromTmdb", async () => {
    validSuggestion(suggestion); validStatus(status);
    if (status !== WatchStatus.PLAN_TO_WATCH && status !== WatchStatus.COMPLETED) throw new ActionError("Invalid add status");
    if (liked !== undefined) validBoolean(liked);
    validBoolean(topOfQueue);
    if (topOfQueue && status !== WatchStatus.PLAN_TO_WATCH) throw new ActionError("Only watchlist titles can be prioritized");

    // Answer "already in library" without TMDB, so it works during an outage.
    const known = await prisma.drama.findUnique({ where: { tmdbId: suggestion.tmdbId }, select: { id: true, status: true, removedAt: true } });
    if (known && !known.removedAt) return { alreadyInLibrary: true as const, id: known.id, status: known.status };
    // Restoring keeps the stored metadata, so only new titles need TMDB.
    const enriched = known ? null : await enrichFromTmdb(suggestion);
    const region = (await getStreamingPreferences()).region;

    const result = await prisma.$transaction(async (tx): Promise<AddDramaResult> => {
      // Re-check inside the transaction: another request may have added it meanwhile.
      const current = await tx.drama.findUnique({ where: { tmdbId: suggestion.tmdbId } });
      if (current && !current.removedAt) return { alreadyInLibrary: true, id: current.id, status: current.status };
      const sortOrder = await nextSortOrder(tx);
      let id: string;
      if (current) {
        await tx.drama.update({
          where: { id: current.id },
          data: { removedAt: null, sortOrder, ...(liked !== undefined && { liked }) },
        });
        id = current.id;
        // Keeps the history: nothing changes if it already has this status.
        await progress.setShowStatus(tx, id, status);
      } else {
        if (!enriched) throw new ActionError("Your library changed while adding. Please retry.");
        ({ id } = await tx.drama.create({
          data: {
            ...newDramaData(enriched, region),
            sortOrder,
            ...(liked !== undefined && { liked }),
          },
        }));
        if (enriched.credits) await replaceDramaCredits(tx, id, enriched.credits, new Date());
        // "Watched": Completed viewings for every aired season, finished today (approximate).
        if (status === WatchStatus.COMPLETED) await progress.setShowStatus(tx, id, status);
      }
      if (topOfQueue) await moveToTopOfQueue(tx, id);
      return { alreadyInLibrary: false, id, restored: Boolean(current) };
    });

    if (!result.alreadyInLibrary) revalidatePath("/", "layout");
    return result;
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BackfillEntry {
  id: string;
  suggestion: DramaSuggestion;
  month: number | null;
  year: number | null;
}

export interface BackfillResult {
  committed: number;
  failed: number;
  skipped: number;
  successfulIds: string[];
  failedIds: string[];
  /** Entries whose title is already active in the library. They are left untouched. */
  skippedIds: string[];
}

/**
 * Bulk-commits confirmed watch-history matches (from Backfill's Search and
 * Paste List tabs alike) — unlike seed.ts, every entry here has already been
 * confirmed by the user rather than blindly trusting a top search result.
 *
 * Titles already active in the library are skipped, never overwritten. A
 * removed title is restored as Completed with the entered date (or its old
 * date when none is entered) and a fresh queue position.
 */
export async function bulkCommitBackfill(
  entries: BackfillEntry[],
): Promise<ActionResult<BackfillResult>> {
  return runAction("bulkCommitBackfill", async () => {
    if (!Array.isArray(entries) || entries.length > 1000) throw new ActionError("Invalid backfill entries");
    entries.forEach(entry => validId(entry?.id));
    if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new ActionError("Duplicate backfill IDs");
    const successfulIds: string[] = [];
    const failedIds: string[] = [];
    const skippedIds: string[] = [];
    const region = (await getStreamingPreferences()).region;

    for (const entry of entries) {
      let calledTmdb = false;
      try {
        validId(entry.id); validSuggestion(entry.suggestion);
        if ((entry.month === null) !== (entry.year === null) ||
            (entry.month !== null && (!Number.isInteger(entry.month) || entry.month < 1 || entry.month > 12)) ||
            (entry.year !== null && (!Number.isInteger(entry.year) || entry.year < 1900 || entry.year > new Date().getFullYear()))) throw new ActionError("Invalid completion date");
        const lastWatched =
          entry.month !== null && entry.year !== null
            ? monthYearToDate(entry.month, entry.year)
            : null;
        const tmdbId = entry.suggestion.tmdbId;

        const known = await prisma.drama.findUnique({ where: { tmdbId }, select: { removedAt: true } });
        if (known && !known.removedAt) { skippedIds.push(entry.id); continue; }
        calledTmdb = !known;
        const enriched = known ? null : await getDramaDetailsByTmdbId(entry.suggestion, { strict: true });

        const outcome = await prisma.$transaction(async (tx) => {
          const current = await tx.drama.findUnique({ where: { tmdbId } });
          if (current && !current.removedAt) return "skipped" as const;
          const sortOrder = await nextSortOrder(tx);
          // Month/year dates are approximate. No date entered: none is recorded.
          if (current) {
            await tx.drama.update({ where: { id: current.id }, data: { removedAt: null, sortOrder } });
            const state = await progress.setShowStatus(tx, current.id, WatchStatus.COMPLETED, { finishedAt: lastWatched, approximate: true });
            // Already completed: an entered date replaces the latest completion date; none keeps it.
            if (lastWatched && state.lastWatched?.getTime() !== lastWatched.getTime()) await progress.setCompletionDate(tx, current.id, lastWatched, true);
          } else {
            if (!enriched) throw new Error("Title disappeared during backfill");
            const { id } = await tx.drama.create({ data: { ...newDramaData(enriched, region), sortOrder } });
            if (enriched.credits) await replaceDramaCredits(tx, id, enriched.credits, new Date());
            await progress.setShowStatus(tx, id, WatchStatus.COMPLETED, { finishedAt: lastWatched, approximate: true });
          }
          return "saved" as const;
        });
        (outcome === "skipped" ? skippedIds : successfulIds).push(entry.id);
      } catch (err) {
        console.warn(
          `Backfill commit failed for "${entry.suggestion?.title ?? entry.id}":`,
          err instanceof Error ? err.message : err,
        );
        failedIds.push(entry.id);
      }
      // Pace TMDB requests.
      if (calledTmdb) await sleep(200);
    }

    if (successfulIds.length) revalidatePath("/", "layout");
    return {
      committed: successfulIds.length, failed: failedIds.length, skipped: skippedIds.length,
      successfulIds, failedIds, skippedIds,
    };
  });
}

/**
 * Re-enriches every drama that has a tmdbId (poster/cast/genres/overview/
 * streaming providers), and for anything currently WATCHING also refreshes
 * the raw airing signal used to estimate a completion date — all from one
 * TMDB request per title (see syncDramaFromTmdb). TMDB gives no push signal
 * when a show leaves a service, so watchProvidersSyncedAt only advances after
 * a successful lookup. Failed refreshes preserve the entire existing record
 * and are counted separately.
 */
export async function refreshLibrary(ids?: string[]): Promise<ActionResult<{
  updated: number;
  failed: number;
  total: number;
  failures: { id: string; title: string }[];
}>> {
  return runAction("refreshLibrary", async () => {
    if (ids !== undefined) { if (!Array.isArray(ids) || ids.length > 10000) throw new ActionError("Invalid IDs"); ids.forEach(validId); }
    const dramas = await prisma.drama.findMany({
      where: { tmdbId: { not: null }, removedAt: null, ...(ids && { id: { in: ids } }) },
    });

    const region = (await getStreamingPreferences()).region;
    const failures: { id: string; title: string }[] = [];
    let updated = 0;
    let failed = 0;
    for (const drama of dramas) {
      try {
        await syncDramaFromTmdb(drama, region);
        updated++;
      } catch (err) {
        console.warn(
          `Library refresh failed for "${drama.title}":`,
          err instanceof Error ? err.message : err,
        );
        failed++;
        failures.push({ id: drama.id, title: drama.title });
      }
      await sleep(200);
    }

    revalidatePath("/");
    return { updated, failed, total: dramas.length, failures };
  });
}

export async function saveStreamingPreferences(value: StreamingPreferences) {
  return runAction("saveStreamingPreferences", async () => {
    let preferences: StreamingPreferences;
    try { preferences = validateStreamingPreferences(value); } catch { throw new ActionError("Invalid streaming preferences"); }
    // Stored once for every device. The old per-browser cookie is no longer used.
    await saveStreamingPreferencesToDatabase(preferences);
    (await cookies()).delete(STREAMING_COOKIE);
    revalidatePath("/", "layout");
  });
}

export async function removeDrama(id: string) {
  return runAction("removeDrama", async () => {
    validId(id);
    await prisma.drama.update({ where: { id }, data: { removedAt: new Date() } });
    revalidatePath("/", "layout");
  });
}
export async function restoreDrama(id: string) {
  return runAction("restoreDrama", async () => {
    validId(id);
    await prisma.drama.update({ where: { id }, data: { removedAt: null } });
    revalidatePath("/", "layout");
  });
}
export async function setCompletionDate(id: string, date: string | null) {
  return runAction("setCompletionDate", async () => {
    validId(id);
    if (date !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) throw new ActionError("Invalid completion date");
    // The latest Completed viewing's finish date (Phase 3).
    await prisma.$transaction(tx => progress.setCompletionDate(tx, id, date ? new Date(`${date}T00:00:00.000Z`) : null));
    revalidatePath("/", "layout");
  });
}
export async function replaceDramaMatch(id: string, suggestion: DramaSuggestion) {
  return runAction("replaceDramaMatch", async () => {
    validId(id); validSuggestion(suggestion);
    const enriched = await enrichFromTmdb(suggestion);
    const { watchProviders, airing: _airing, tmdbName: _tmdbName, tmdbSeasons, credits, ...metadata } = enriched;
    void _airing; void _tmdbName;
    const region = (await getStreamingPreferences()).region;
    const syncedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.drama.update({ where: { id }, data: {
        ...metadata, tmdbSeasons: serializeTmdbSeasons(tmdbSeasons),
        watchProviders: serializeWatchProviders(watchProviders, region),
        watchProvidersSyncedAt: syncedAt,
        // Viewings are kept: they are your tracking, not TMDB data.
        nextEpisodeAirDate: null, nextEpisodeNumber: null, lastEpisodeAirDate: null,
        seasonEpisodeCount: null, tmdbShowStatus: null, airingSyncedAt: null,
      } });
      // The old match's cast belongs to a different show.
      if (credits) await replaceDramaCredits(tx, id, credits, syncedAt);
    });
    revalidatePath("/", "layout");
  });
}
export async function exportLibrary() {
  return runAction("exportLibrary", async () => {
    // Version 2 (Phase 3): each drama carries its viewings and episodes. The
    // old season columns are left out; `status` and `lastWatched` are derived
    // again on import. `settings` is optional (Phase 2.7). Cast credits are
    // TMDB data rebuilt by refresh, so they aren't included.
    const [rows, settings] = await Promise.all([
      prisma.drama.findMany({ include: { viewings: { include: { episodes: true } } } }),
      prisma.setting.findMany(),
    ]);
    const dramas = rows.map(({ watchedSeasons: _w, seasonStatuses: _s, viewings, ...drama }) => {
      void _w; void _s;
      return { ...drama, viewings: viewingsForBackup(viewings) };
    });
    return JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), dramas, settings }, null, 2);
  });
}
export async function getRemovedDramas() {
  return runAction("getRemovedDramas", async () => {
    return prisma.drama.findMany({ where: { removedAt: { not: null } }, orderBy: { removedAt: "desc" } });
  });
}

export async function importLibrary(json: string, mode: "skip" | "replace") {
  return runAction("importLibrary", async () => {
    if (typeof json !== "string" || !["skip", "replace"].includes(mode)) throw new ActionError("Invalid backup request");
    if (Buffer.byteLength(json, "utf8") > 10_000_000) throw new ActionError("The backup is larger than 10 MB.");
    let backup;
    try { backup = JSON.parse(json); } catch { throw new ActionError("The backup file isn’t valid JSON."); }
    if (!backup || (backup.version !== 1 && backup.version !== 2) || !Array.isArray(backup.dramas)) throw new ActionError("This isn’t a supported My Dramas backup (version 1 or 2).");
    const version: 1 | 2 = backup.version;
    if (backup.dramas.length > 10000) throw new ActionError("The backup has more than 10,000 titles.");
    const settings = parseBackupSettings(backup.settings);
    const strings = ["title", "originalTitle", "overview", "posterPath", "backdropPath", "genres", "cast", "tmdbShowStatus", "watchProviders", "watchedSeasons", "seasonStatuses", "tmdbSeasons", "altTitles", "originCountry"] as const;
    const dates = ["lastWatched", "nextEpisodeAirDate", "lastEpisodeAirDate", "airingSyncedAt", "watchProvidersSyncedAt", "removedAt", "createdAt", "updatedAt"] as const;
    const numbers = ["tmdbId", "releaseYear", "rating", "sortOrder", "nextEpisodeNumber", "seasonEpisodeCount"] as const;
    const seenIds = new Set<string>(); const seenTmdb = new Set<number>();
    const rows = backup.dramas.map((row: Record<string, unknown>, index: number) => {
      const fail = (problem: string): never => {
        const title = typeof row?.title === "string" && row.title.trim() ? ` (“${row.title.trim().slice(0, 80)}”)` : "";
        throw new ActionError(`Backup row ${index + 1}${title}: ${problem}`);
      };
      const parseField = (key: string) => { try { return JSON.parse(row[key] as string); } catch { return fail(`${key} isn’t valid JSON`); } };
      if (!row || typeof row !== "object") return fail("not a title record");
      if (typeof row.id !== "string" || !row.id.trim() || row.id.length > 200) fail("invalid ID");
      if (!Object.values(WatchStatus).includes(row.status as WatchStatus)) fail("invalid status");
      if (typeof row.liked !== "boolean") fail("invalid liked value");
      if (seenIds.has(row.id as string)) fail("same ID as an earlier row");
      if (row.tmdbId != null && seenTmdb.has(row.tmdbId as number)) fail("same TMDB ID as an earlier row");
      seenIds.add(row.id as string); if (row.tmdbId != null) seenTmdb.add(row.tmdbId as number);
      if (typeof row.title !== "string" || !row.title.trim()) fail("missing title");
      if (!["KR", "CN", "OTHER"].includes(row.country as string)) fail("invalid country");
      const data: Record<string, unknown> = { id: row.id, country: row.country, status: row.status, liked: row.liked };
      for (const key of strings) {
        if (row[key] != null && (typeof row[key] !== "string" || (row[key] as string).length > 100000)) fail(`invalid ${key}`);
        data[key] = row[key] ?? null;
      }
      if (row.watchedSeasons != null && row.watchedSeasons !== "" &&
          !/^[1-9]\d*(,[1-9]\d*)*$/.test(row.watchedSeasons as string)) fail("invalid season progress");
      if (row.seasonStatuses != null) {
        try { validateSeasonStatuses(parseField("seasonStatuses")); } catch (error) { if (error instanceof ActionError) throw error; fail("invalid season statuses"); }
      }
      if (row.tmdbSeasons != null) {
        try { validateTmdbSeasons(parseField("tmdbSeasons")); } catch (error) { if (error instanceof ActionError) throw error; fail("invalid TMDB season list"); }
      }
      if (row.originCountry != null && !/^[A-Z]{2}$/.test(row.originCountry as string)) fail("invalid originCountry");
      if (row.watchProviders != null) {
        const parsed = parseField("watchProviders");
        const providers = Array.isArray(parsed) ? parsed : parsed?.providers;
        if (!Array.isArray(providers) || (!Array.isArray(parsed) && !/^[A-Z]{2}$/.test(parsed.region)) ||
            providers.some(provider => !provider || !Number.isSafeInteger(provider.id) || provider.id <= 0 || typeof provider.name !== "string" ||
              !(provider.logoPath === null || typeof provider.logoPath === "string"))) fail("invalid streaming providers");
      }
      for (const key of numbers) {
        const value = row[key];
        if (value != null && (!Number.isSafeInteger(value) || (value as number) < (key === "sortOrder" ? 0 : 1))) fail(`invalid ${key}`);
        data[key] = value ?? (key === "sortOrder" ? 0 : null);
      }
      if (row.rating != null && (row.rating as number) > 10) fail("invalid rating");
      // Version 1 keeps progress in the old season columns, converted like the
      // Phase 3 migration. They aren't written: nothing reads them any more.
      const legacy = version === 1 ? { watchedSeasons: data.watchedSeasons as string | null, seasonStatuses: data.seasonStatuses as string | null } : null;
      delete data.watchedSeasons; delete data.seasonStatuses;
      let viewings: BackupViewing[] = [];
      if (version === 2) { try { viewings = parseBackupViewings(row.viewings); } catch (error) { fail((error as Error).message); } }
      for (const key of dates) {
        if (row[key] != null && (typeof row[key] !== "string" || !Number.isFinite(Date.parse(row[key] as string)))) fail(`invalid date in ${key}`);
        if (row[key] != null) data[key] = new Date(row[key] as string);
        else if (key !== "createdAt" && key !== "updatedAt") data[key] = null;
      }
      return { row: data as unknown as Prisma.DramaCreateInput, legacy, viewings };
    });
    const result = await prisma.$transaction(async tx => {
      let imported = 0; let skipped = 0;
      for (const { row, legacy, viewings } of rows as { row: Prisma.DramaCreateInput & { id: string }; legacy: { watchedSeasons: string | null; seasonStatuses: string | null } | null; viewings: BackupViewing[] }[]) {
        const existing = await tx.drama.findFirst({ where: { OR: [{ id: row.id }, ...(row.tmdbId ? [{ tmdbId: row.tmdbId }] : [])] } });
        if (existing && mode === "skip") { skipped++; continue; }
        let id = row.id;
        if (existing) {
          const { id: _id, ...data } = row; void _id;
          await tx.drama.update({ where: { id: existing.id }, data });
          id = existing.id;
          // "Replace" replaces the drama's history as a whole.
          await tx.viewing.deleteMany({ where: { dramaId: id } });
        } else await tx.drama.create({ data: row });
        if (legacy) {
          await progress.convertLegacyProgress(tx, {
            id, status: row.status as WatchStatus, lastWatched: (row.lastWatched as Date | null) ?? null, ...legacy,
          });
        } else {
          for (const [index, { episodes, createdAt, ...viewing }] of viewings.entries()) {
            await tx.viewing.create({ data: {
              ...viewing, dramaId: id,
              // Order decides each season's status, so keep it even without dates.
              createdAt: createdAt ?? new Date(Date.UTC(2000, 0, 1) + index),
              episodes: { create: episodes },
            } });
          }
          await progress.recomputeDrama(tx, id);
        }
        imported++;
      }
      // Settings follow the same rule: "skip" keeps what is already saved.
      for (const setting of settings) {
        const existing = await tx.setting.findUnique({ where: { key: setting.key } });
        if (existing && mode === "skip") continue;
        await tx.setting.upsert({ where: { key: setting.key }, create: setting, update: { value: setting.value } });
      }
      return { imported, skipped };
    }, { timeout: 60000 });
    revalidatePath("/", "layout");
    return result;
  });
}

/** Validates a backup's optional `settings` rows. Only known keys are accepted. */
function parseBackupSettings(raw: unknown): { key: string; value: string }[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 100) throw new ActionError("Backup settings aren’t valid.");
  const seen = new Set<string>();
  return raw.map((setting, index) => {
    const fail = (problem: string): never => { throw new ActionError(`Backup setting ${index + 1}: ${problem}`); };
    if (!setting || typeof setting !== "object" || typeof setting.key !== "string" || typeof setting.value !== "string") return fail("not a setting record");
    if (setting.key !== STREAMING_SETTING_KEY) return fail(`unknown setting “${setting.key.slice(0, 40)}”`);
    if (seen.has(setting.key)) return fail("duplicate setting");
    seen.add(setting.key);
    try { validateStreamingPreferences(JSON.parse(setting.value)); } catch { return fail("invalid streaming preferences"); }
    return { key: setting.key, value: setting.value };
  });
}

export async function getRefreshTitles() {
  return runAction("getRefreshTitles", async () => {
    return prisma.drama.findMany({ where: { removedAt: null, tmdbId: { not: null } }, select: { id: true, title: true }, orderBy: { title: "asc" } });
  });
}
