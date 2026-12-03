"use server";

// Library server actions (Phase 6.2): adding, Backfill, removing and
// restoring, rating, liking and the Plan to Watch queue. Status changes are
// recorded as viewings: see ./progress.ts.
import { revalidatePath } from "next/cache";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { prisma } from "@/lib/prisma";
import { moveToTopOfQueue } from "@/lib/queue";
import { getDramaDetailsByTmdbId, type DramaSuggestion } from "@/lib/tmdb";
import { replaceDramaCredits } from "@/lib/library-sync";
import { monthYearToDate } from "@/lib/date";
import { WatchStatus } from "@/generated/prisma/enums";
import * as progress from "@/lib/progress";
import type { Prisma } from "@/generated/prisma/client";
import { ActionError, runAction, type ActionResult } from "@/lib/action-result";
import { enrichFromTmdb, newDramaData, nextSortOrder, sleep, validBoolean, validId, validStatus, validSuggestion } from "@/lib/library-write";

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
    revalidatePath("/", "layout");
  });
}

export async function moveDramaToTopOfQueue(id: string) {
  return runAction("moveDramaToTopOfQueue", async () => {
    validId(id);
    await prisma.$transaction(tx => moveToTopOfQueue(tx, id));
    revalidatePath("/", "layout");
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
    revalidatePath("/", "layout");
  });
}

export async function setDramaLiked(id: string, liked: boolean) {
  return runAction("setDramaLiked", async () => {
    validId(id); validBoolean(liked);
    await prisma.drama.update({
      where: { id },
      data: { liked },
    });
    revalidatePath("/", "layout");
  });
}

/** Phase 5.5: the season to start when adding as Watching, and when you finished when adding as Watched. */
export interface AddOptions {
  seasonNumber?: number;
  finished?: progress.FinishChoice;
}

/**
 * Adds a TMDB title. An active title already in the library is never changed:
 * the result says so instead. A removed title is restored with the requested
 * status and a fresh queue position (the end, or the top with `topOfQueue`).
 */

export async function addDramaFromTmdb(
  suggestion: DramaSuggestion,
  status: typeof WatchStatus.PLAN_TO_WATCH | typeof WatchStatus.WATCHING | typeof WatchStatus.COMPLETED,
  liked?: boolean,
  topOfQueue = false,
  options: AddOptions = {},
): Promise<ActionResult<AddDramaResult>> {
  return runAction("addDramaFromTmdb", async () => {
    validSuggestion(suggestion); validStatus(status);
    if ((status as WatchStatus) === WatchStatus.DROPPED) throw new ActionError("Invalid add status");
    if (liked !== undefined) validBoolean(liked);
    validBoolean(topOfQueue);
    if (topOfQueue && status !== WatchStatus.PLAN_TO_WATCH) throw new ActionError("Only watchlist titles can be prioritized");
    if (!options || typeof options !== "object") throw new ActionError("Invalid add options");
    if (options.seasonNumber !== undefined) {
      if (status !== WatchStatus.WATCHING) throw new ActionError("Only Watching takes a season");
      progress.validSeasonNumber(options.seasonNumber);
    }
    if (options.finished !== undefined && status !== WatchStatus.COMPLETED) throw new ActionError("Only Watched takes a finish date");
    const finish = options.finished !== undefined ? progress.finishChoiceOptions(options.finished) : undefined;
    // Watching starts the chosen season, or the current one (season 1 for a new show).
    const applyStatus = async (tx: Prisma.TransactionClient, id: string) => {
      if (status === WatchStatus.WATCHING && options.seasonNumber !== undefined) await progress.startViewing(tx, id, options.seasonNumber);
      else await progress.setShowStatus(tx, id, status, finish);
    };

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
        await applyStatus(tx, id);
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
        // "Watched": Completed viewings for every aired season, the highest finished
        // on the chosen date (today, approximate, when none is given). "Watching": the chosen season.
        if (status !== WatchStatus.PLAN_TO_WATCH) await applyStatus(tx, id);
      }
      if (topOfQueue) await moveToTopOfQueue(tx, id);
      return { alreadyInLibrary: false, id, restored: Boolean(current) };
    });

    if (!result.alreadyInLibrary) revalidatePath("/", "layout");
    return result;
  });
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
 * Paste List tabs alike): every entry here has already been
 * confirmed by the user rather than trusting a top search result.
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
        const enriched = known ? null : await getDramaDetailsByTmdbId(entry.suggestion);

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

export async function getRemovedDramas() {
  return runAction("getRemovedDramas", async () => {
    return prisma.drama.findMany({ where: { removedAt: { not: null } }, orderBy: { removedAt: "desc" } });
  });
}
