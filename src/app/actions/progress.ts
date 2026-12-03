"use server";

/**
 * Watch-history actions (Phase 3). The rules live in src/lib/progress.ts;
 * each action validates its input and runs one transaction.
 */
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { ActionError, runAction, type ActionResult } from "@/lib/action-result";
import * as progress from "@/lib/progress";
import type { EpisodeResult, FinishChoice, ShowState } from "@/lib/progress";
import { VIEWING_STATUSES, type ViewingStatus } from "@/lib/progress-rules";
import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

function write<T>(name: string, body: (tx: Tx) => Promise<T>): Promise<ActionResult<T>> {
  return runAction(name, async () => {
    const result = await prisma.$transaction(body);
    revalidatePath("/", "layout");
    return result;
  });
}

function validStatus(value: unknown): asserts value is ViewingStatus {
  if (!VIEWING_STATUSES.includes(value as ViewingStatus)) throw new ActionError("Invalid status");
}
/** `undefined` → unchanged, `null` → cleared, "YYYY-MM-DD" → that date. */
function optionalDate(value: unknown, field: string): Date | null | undefined {
  if (value === undefined || value === null) return value;
  return progress.parseDateOnly(value, field);
}

/** Marks one episode. Send the episode you expect to mark: a repeat returns the current state. */
export async function markEpisode(dramaId: string, seasonNumber: number, episodeNumber: number): Promise<ActionResult<EpisodeResult>> {
  return write("markEpisode", async (tx) => {
    progress.validRecordId(dramaId, "drama ID");
    return progress.markEpisode(tx, dramaId, seasonNumber, episodeNumber);
  });
}

/** Undo: removes the viewing's latest episode, only if it is still `expectedEpisode` when that is given. */
export async function unmarkLatestEpisode(viewingId: string, expectedEpisode?: number): Promise<ActionResult<EpisodeResult>> {
  return write("unmarkLatestEpisode", async (tx) => {
    progress.validRecordId(viewingId, "viewing ID");
    return progress.unmarkLatestEpisode(tx, viewingId, expectedEpisode);
  });
}

/** "I'm already on episode `upTo`." */
export async function setEpisodeProgress(viewingId: string, upTo: number): Promise<ActionResult<EpisodeResult>> {
  return write("setEpisodeProgress", async (tx) => {
    progress.validRecordId(viewingId, "viewing ID");
    return progress.setEpisodeProgress(tx, viewingId, upTo);
  });
}

/** "I've watched up to episode `watched`": fills in missing episodes, completing the season on its last one. */
export async function setWatchedThrough(viewingId: string, watched: number): Promise<ActionResult<EpisodeResult>> {
  return write("setWatchedThrough", async (tx) => {
    progress.validRecordId(viewingId, "viewing ID");
    return progress.setWatchedThrough(tx, viewingId, watched);
  });
}

export async function startViewing(dramaId: string, seasonNumber: number): Promise<ActionResult<ShowState>> {
  return write("startViewing", async (tx) => {
    progress.validRecordId(dramaId, "drama ID");
    return progress.startViewing(tx, dramaId, seasonNumber);
  });
}

export async function planSeason(dramaId: string, seasonNumber: number): Promise<ActionResult<ShowState>> {
  return write("planSeason", async (tx) => {
    progress.validRecordId(dramaId, "drama ID");
    return progress.planSeason(tx, dramaId, seasonNumber);
  });
}

export async function unplanSeason(dramaId: string, seasonNumber: number): Promise<ActionResult<ShowState>> {
  return write("unplanSeason", async (tx) => {
    progress.validRecordId(dramaId, "drama ID");
    return progress.unplanSeason(tx, dramaId, seasonNumber);
  });
}

/** Completes the season's open viewing, or records a new Completed viewing (season dropdowns). */
export async function completeSeason(dramaId: string, seasonNumber: number): Promise<ActionResult<ShowState>> {
  return write("completeSeason", async (tx) => {
    progress.validRecordId(dramaId, "drama ID");
    return progress.completeSeason(tx, dramaId, seasonNumber);
  });
}

/** Drops the season's open viewing, or records a new Dropped viewing (season dropdowns). */
export async function dropSeason(dramaId: string, seasonNumber: number): Promise<ActionResult<ShowState>> {
  return write("dropSeason", async (tx) => {
    progress.validRecordId(dramaId, "drama ID");
    return progress.dropSeason(tx, dramaId, seasonNumber);
  });
}

/** Marks a viewing done without logging every episode. `finishedAt` is "YYYY-MM-DD"; default today. */
export async function completeViewing(viewingId: string, finishedAt?: string): Promise<ActionResult<ShowState>> {
  return write("completeViewing", async (tx) => {
    progress.validRecordId(viewingId, "viewing ID");
    return progress.completeViewing(tx, viewingId, optionalDate(finishedAt, "finish date") ?? undefined);
  });
}

export async function dropViewing(viewingId: string): Promise<ActionResult<ShowState>> {
  return write("dropViewing", async (tx) => {
    progress.validRecordId(viewingId, "viewing ID");
    return progress.dropViewing(tx, viewingId);
  });
}

/** Corrects a viewing's dates ("YYYY-MM-DD", or null to clear). */
export async function editViewing(viewingId: string, dates: { startedAt?: string | null; finishedAt?: string | null }): Promise<ActionResult<ShowState>> {
  return write("editViewing", async (tx) => {
    progress.validRecordId(viewingId, "viewing ID");
    if (!dates || typeof dates !== "object") throw new ActionError("Invalid dates");
    return progress.editViewing(tx, viewingId, {
      startedAt: optionalDate(dates.startedAt, "start date"),
      finishedAt: optionalDate(dates.finishedAt, "finish date"),
    });
  });
}

/** For entries made by mistake. The interface asks for confirmation first. */
export async function deleteViewing(viewingId: string): Promise<ActionResult<ShowState>> {
  return write("deleteViewing", async (tx) => {
    progress.validRecordId(viewingId, "viewing ID");
    return progress.deleteViewing(tx, viewingId);
  });
}

/** The status buttons and menus. `finished` (Watched only) says when you finished (Phase 5.5). */
export async function setShowStatus(dramaId: string, status: ViewingStatus, finished?: FinishChoice): Promise<ActionResult<ShowState>> {
  return write("setShowStatus", async (tx) => {
    progress.validRecordId(dramaId, "drama ID");
    validStatus(status);
    if (finished !== undefined && status !== "COMPLETED") throw new ActionError("Only Watched takes a finish date");
    return progress.setShowStatus(tx, dramaId, status, finished !== undefined ? progress.finishChoiceOptions(finished) : undefined);
  });
}
