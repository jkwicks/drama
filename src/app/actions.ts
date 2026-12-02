"use server";

import { cookies } from "next/headers";
import { getStreamingPreferences, validateStreamingPreferences, STREAMING_COOKIE, type StreamingPreferences } from "@/lib/streaming-preferences";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { moveToTopOfQueue } from "@/lib/queue";
import {
  getDramaAiringInfo,
  getDramaDetailsByTmdbId,
  type DramaSuggestion,
} from "@/lib/tmdb";
import { monthYearToDate } from "@/lib/date";
import { serializeWatchProviders } from "@/lib/watch-providers";
import { serializeWatchedSeasons, parseSeasonStatuses, validateSeasonStatuses, seasonSummaryStatus, type SeasonStatus } from "@/lib/watched-seasons";
import { WatchStatus } from "@/generated/prisma/enums";

function validId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !id.trim() || id.length > 200) throw new Error("Invalid drama ID");
}
function validStatus(status: unknown) {
  if (!Object.values(WatchStatus).includes(status as WatchStatus)) throw new Error("Invalid status");
}
function validBoolean(value: unknown) {
  if (typeof value !== "boolean") throw new Error("Invalid boolean");
}
function validSuggestion(value: DramaSuggestion) {
  if (!value || !Number.isSafeInteger(value.tmdbId) || value.tmdbId <= 0 ||
      typeof value.title !== "string" || !value.title.trim() || value.title.length > 500 ||
      !["KR", "CN", "OTHER"].includes(value.country) ||
      ![value.originalTitle, value.posterPath].every(v => v === null || (typeof v === "string" && v.length <= 1000)) ||
      !(value.releaseYear === null || (Number.isInteger(value.releaseYear) && value.releaseYear >= 1800 && value.releaseYear <= 3000))) {
    throw new Error("Invalid TMDB suggestion");
  }
}

async function nextSortOrder(): Promise<number> {
  const { _max } = await prisma.drama.aggregate({ _max: { sortOrder: true } });
  return (_max.sortOrder ?? -1) + 1;
}

export async function reorderPlanToWatch(orderedIds: string[]) {
  if (!Array.isArray(orderedIds) || orderedIds.length > 10000 || new Set(orderedIds).size !== orderedIds.length) throw new Error("Invalid ordering IDs");
  orderedIds.forEach(validId);
  await prisma.$transaction(async (tx) => {
    // Conditional writes validate eligibility inside the same transaction.
    for (const [index, id] of orderedIds.entries()) {
      const result = await tx.drama.updateMany({
        where: { id, status: WatchStatus.PLAN_TO_WATCH, removedAt: null },
        data: { sortOrder: index },
      });
      if (result.count !== 1) throw new Error("Only active watchlist titles can be reordered");
    }
    const total = await tx.drama.count({ where: { status: WatchStatus.PLAN_TO_WATCH, removedAt: null } });
    if (total !== orderedIds.length) throw new Error("Queue changed. Refresh and retry.");
  });
  revalidatePath("/");
}

export async function moveDramaToTopOfQueue(id: string) {
  validId(id);
  await prisma.$transaction(tx => moveToTopOfQueue(tx, id));
  revalidatePath("/");
}

export async function setDramaStatus(id: string, status: WatchStatus) {
  validId(id); validStatus(status);
  await prisma.drama.update({
    where: { id },
    data: {
      status,
      lastWatched: status === WatchStatus.COMPLETED ? new Date() : undefined,
    },
  });
  revalidatePath("/");
}

export async function setDramaRating(id: string, rating: number | null) {
  validId(id);
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) throw new Error("Rating must be from 1 to 10");
  await prisma.drama.update({
    where: { id },
    data: { rating },
  });
  revalidatePath("/");
}

export async function setDramaLiked(id: string, liked: boolean) {
  validId(id); validBoolean(liked);
  await prisma.drama.update({
    where: { id },
    data: { liked },
  });
  revalidatePath("/");
}

export async function setDramaStatusAndLiked(id: string, status: WatchStatus, liked: boolean) {
  validId(id); validStatus(status); validBoolean(liked);
  await prisma.drama.update({
    where: { id },
    data: {
      status,
      liked,
      lastWatched: status === WatchStatus.COMPLETED ? new Date() : undefined,
    },
  });
  revalidatePath("/");
}

export async function setSeasonWatched(dramaId: string, seasonNumber: number, watched: boolean) {
  validBoolean(watched);
  return setSeasonStatus(dramaId, seasonNumber, watched ? "COMPLETED" : null);
}

export async function setSeasonStatus(dramaId: string, seasonNumber: number, status: SeasonStatus | null) {
  validId(dramaId);
  if (status !== null) validStatus(status);
  if (!Number.isSafeInteger(seasonNumber) || seasonNumber <= 0) throw new Error("Invalid season number");
  for (let attempt = 0; attempt < 20; attempt++) {
    const drama = await prisma.drama.findUniqueOrThrow({ where: { id: dramaId } });
    if (drama.removedAt) throw new Error("Show is removed");
    const statuses = parseSeasonStatuses(drama.seasonStatuses, drama.watchedSeasons);
    if (status === null) delete statuses[seasonNumber];
    else statuses[seasonNumber] = status;
    const result = await prisma.drama.updateMany({
      where: { id: dramaId, removedAt: null, watchedSeasons: drama.watchedSeasons, seasonStatuses: drama.seasonStatuses ?? null },
      data: {
        seasonStatuses: JSON.stringify(statuses),
        watchedSeasons: serializeWatchedSeasons(Object.entries(statuses).filter(([, value]) => value === "COMPLETED").map(([number]) => Number(number))),
        status: seasonSummaryStatus(statuses),
        lastWatched: status === "COMPLETED" ? new Date() : undefined,
      },
    });
    if (result.count) {
      revalidatePath("/", "layout");
      return statuses;
    }
  }
  throw new Error("Season progress changed repeatedly. Please retry.");
}

export async function addDramaFromTmdb(
  suggestion: DramaSuggestion,
  status: typeof WatchStatus.PLAN_TO_WATCH | typeof WatchStatus.COMPLETED,
  liked?: boolean,
  topOfQueue = false,
) {
  validSuggestion(suggestion); validStatus(status);
  if (status !== WatchStatus.PLAN_TO_WATCH && status !== WatchStatus.COMPLETED) throw new Error("Invalid add status");
  if (liked !== undefined) validBoolean(liked);
  validBoolean(topOfQueue);
  if (topOfQueue && status !== WatchStatus.PLAN_TO_WATCH) throw new Error("Only watchlist titles can be prioritized");
  const enriched = await getDramaDetailsByTmdbId(suggestion, { strict: true });
  const region = (await getStreamingPreferences()).region;
  const sortOrder = await nextSortOrder();

  const drama = await prisma.$transaction(async (tx) => {
    const saved = await tx.drama.upsert({
      where: { tmdbId: suggestion.tmdbId },
      update: {
        removedAt: null,
        status,
        lastWatched: status === WatchStatus.COMPLETED ? new Date() : undefined,
        ...(liked !== undefined && { liked }),
      },
      create: {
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
        status,
        lastWatched: status === WatchStatus.COMPLETED ? new Date() : null,
        sortOrder,
        ...(liked !== undefined && { liked }),
      },
    });
    if (topOfQueue) await moveToTopOfQueue(tx, saved.id);
    return saved;
  });

  revalidatePath("/");
  return drama.id;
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

/**
 * Bulk-commits confirmed watch-history matches (from Backfill's Search and
 * Paste List tabs alike) — unlike seed.ts, every entry here has already been
 * confirmed by the user rather than blindly trusting a top search result.
 */
export async function bulkCommitBackfill(
  entries: BackfillEntry[],
): Promise<{ committed: number; failed: number; successfulIds: string[]; failedIds: string[] }> {
  if (!Array.isArray(entries) || entries.length > 1000) throw new Error("Invalid backfill entries");
  entries.forEach(entry => validId(entry?.id));
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error("Duplicate backfill IDs");
  const successfulIds: string[] = [];
  const failedIds: string[] = [];

  for (const entry of entries) {
    try {
      validId(entry.id); validSuggestion(entry.suggestion);
      if ((entry.month === null) !== (entry.year === null) ||
          (entry.month !== null && (!Number.isInteger(entry.month) || entry.month < 1 || entry.month > 12)) ||
          (entry.year !== null && (!Number.isInteger(entry.year) || entry.year < 1900 || entry.year > new Date().getFullYear()))) throw new Error("Invalid completion date");
      const enriched = await getDramaDetailsByTmdbId(entry.suggestion, { strict: true });
      const lastWatched =
        entry.month !== null && entry.year !== null
          ? monthYearToDate(entry.month, entry.year)
          : null;

      await prisma.drama.upsert({
        where: { tmdbId: entry.suggestion.tmdbId },
        update: {
          removedAt: null,
          status: WatchStatus.COMPLETED,
          lastWatched,
        },
        create: {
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
          watchProviders: serializeWatchProviders(enriched.watchProviders, (await getStreamingPreferences()).region),
          watchProvidersSyncedAt: new Date(),
          status: WatchStatus.COMPLETED,
          lastWatched,
        },
      });
      successfulIds.push(entry.id);
    } catch (err) {
      console.warn(
        `Backfill commit failed for "${entry.suggestion?.title ?? entry.id}":`,
        err instanceof Error ? err.message : err,
      );
      failedIds.push(entry.id);
    }
    await sleep(200);
  }

  revalidatePath("/");
  return { committed: successfulIds.length, failed: failedIds.length, successfulIds, failedIds };
}

/**
 * Re-enriches every drama that has a tmdbId (poster/cast/genres/overview/
 * streaming providers), and for anything currently WATCHING also refreshes
 * the raw airing signal used to estimate a completion date. This is the only
 * mechanism that reconfirms streaming availability — TMDB gives no push
 * signal when a show leaves a service, so watchProvidersSyncedAt only
 * advances after a successful lookup. Failed refreshes preserve the entire
 * existing record and are counted separately.
 */
export async function refreshLibrary(ids?: string[]): Promise<{
  updated: number;
  failed: number;
  total: number;
  failures: { id: string; title: string }[];
}> {
  if (ids !== undefined) { if (!Array.isArray(ids) || ids.length > 10000) throw new Error("Invalid IDs"); ids.forEach(validId); }
  const dramas = await prisma.drama.findMany({
    where: { tmdbId: { not: null }, removedAt: null, ...(ids && { id: { in: ids } }) },
  });

  const failures: { id: string; title: string }[] = [];
  let updated = 0;
  let failed = 0;
  for (const drama of dramas) {
    try {
      const enriched = await getDramaDetailsByTmdbId({
        tmdbId: drama.tmdbId!,
        title: drama.title,
        originalTitle: drama.originalTitle,
        posterPath: drama.posterPath,
        releaseYear: drama.releaseYear,
        country: drama.country,
      }, { strict: true });

      const airing =
        drama.status === WatchStatus.WATCHING
          ? await getDramaAiringInfo(drama.tmdbId!)
          : null;
      if (drama.status === WatchStatus.WATCHING && !airing) {
        throw new Error("Airing lookup failed");
      }

      // Commit only after all required lookups succeed. Empty provider lists
      // from successful requests still clear services that no longer carry a show.
      const syncedAt = new Date();
      await prisma.drama.update({
        where: { id: drama.id },
        data: {
          overview: enriched.overview,
          posterPath: enriched.posterPath,
          backdropPath: enriched.backdropPath,
          genres: enriched.genres,
          cast: enriched.cast,
          watchProviders: serializeWatchProviders(enriched.watchProviders, (await getStreamingPreferences()).region),
          watchProvidersSyncedAt: syncedAt,
          ...(airing && { ...airing, airingSyncedAt: syncedAt }),
        },
      });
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
}

export async function saveStreamingPreferences(value: StreamingPreferences) {
  const preferences = validateStreamingPreferences(value);
  (await cookies()).set(STREAMING_COOKIE, JSON.stringify(preferences), {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365,
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/", "layout");
}

export async function removeDrama(id: string) {
  validId(id);
  await prisma.drama.update({ where: { id }, data: { removedAt: new Date() } });
  revalidatePath("/", "layout");
}
export async function restoreDrama(id: string) {
  validId(id);
  await prisma.drama.update({ where: { id }, data: { removedAt: null } });
  revalidatePath("/", "layout");
}
export async function setCompletionDate(id: string, date: string | null) {
  validId(id);
  if (date !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) throw new Error("Invalid completion date");
  await prisma.drama.update({ where: { id }, data: { lastWatched: date ? new Date(date) : null } });
  revalidatePath("/");
}
export async function replaceDramaMatch(id: string, suggestion: DramaSuggestion) {
  validId(id); validSuggestion(suggestion);
  const enriched = await getDramaDetailsByTmdbId(suggestion, { strict: true });
  const { watchProviders, ...metadata } = enriched;
  await prisma.drama.update({ where: { id }, data: {
    ...metadata, watchProviders: serializeWatchProviders(watchProviders, (await getStreamingPreferences()).region),
    watchProvidersSyncedAt: new Date(), watchedSeasons: null, seasonStatuses: null,
    nextEpisodeAirDate: null, nextEpisodeNumber: null, lastEpisodeAirDate: null,
    seasonEpisodeCount: null, tmdbShowStatus: null, airingSyncedAt: null,
  } });
  revalidatePath("/", "layout");
}
export async function exportLibrary() {
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), dramas: await prisma.drama.findMany() }, null, 2);
}
export async function getRemovedDramas() {
  return prisma.drama.findMany({ where: { removedAt: { not: null } }, orderBy: { removedAt: "desc" } });
}

export async function importLibrary(json: string, mode: "skip" | "replace") {
  if (typeof json !== "string" || Buffer.byteLength(json, "utf8") > 10_000_000 || !["skip", "replace"].includes(mode)) throw new Error("Invalid backup");
  const backup = JSON.parse(json);
  if (!backup || backup.version !== 1 || !Array.isArray(backup.dramas) || backup.dramas.length > 10000) throw new Error("Unsupported backup");
  const strings = ["title", "originalTitle", "overview", "posterPath", "backdropPath", "genres", "cast", "tmdbShowStatus", "watchProviders", "watchedSeasons", "seasonStatuses"] as const;
  const dates = ["lastWatched", "nextEpisodeAirDate", "lastEpisodeAirDate", "airingSyncedAt", "watchProvidersSyncedAt", "removedAt", "createdAt", "updatedAt"] as const;
  const numbers = ["tmdbId", "releaseYear", "rating", "sortOrder", "nextEpisodeNumber", "seasonEpisodeCount"] as const;
  const seenIds = new Set<string>(); const seenTmdb = new Set<number>();
  const rows = backup.dramas.map((row: Record<string, unknown>) => {
    validId(row?.id); validStatus(row.status); validBoolean(row.liked);
    if (seenIds.has(row.id) || (row.tmdbId != null && seenTmdb.has(row.tmdbId as number))) throw new Error("Duplicate records in backup");
    seenIds.add(row.id); if (row.tmdbId != null) seenTmdb.add(row.tmdbId as number);
    if (!["KR", "CN", "OTHER"].includes(row.country as string) || typeof row.title !== "string" || !row.title.trim()) throw new Error("Invalid title");
    const data: Record<string, unknown> = { id: row.id, country: row.country, status: row.status, liked: row.liked };
    for (const key of strings) {
      if (row[key] != null && (typeof row[key] !== "string" || (row[key] as string).length > 100000)) throw new Error("Invalid text field");
      data[key] = row[key] ?? null;
    }
    if (row.watchedSeasons != null && row.watchedSeasons !== "" &&
        !/^[1-9]\d*(,[1-9]\d*)*$/.test(row.watchedSeasons as string)) throw new Error("Invalid season progress");
    if (row.seasonStatuses != null) validateSeasonStatuses(JSON.parse(row.seasonStatuses as string));
    if (row.watchProviders != null) {
      const parsed = JSON.parse(row.watchProviders as string);
      const providers = Array.isArray(parsed) ? parsed : parsed?.providers;
      if (!Array.isArray(providers) || (!Array.isArray(parsed) && !/^[A-Z]{2}$/.test(parsed.region)) ||
          providers.some(provider => !provider || !Number.isSafeInteger(provider.id) || provider.id <= 0 || typeof provider.name !== "string" ||
            !(provider.logoPath === null || typeof provider.logoPath === "string"))) throw new Error("Invalid streaming providers");
    }
    for (const key of numbers) {
      const value = row[key];
      if (value != null && (!Number.isSafeInteger(value) || (value as number) < (key === "sortOrder" ? 0 : 1))) throw new Error("Invalid number");
      data[key] = value ?? (key === "sortOrder" ? 0 : null);
    }
    if (row.rating != null && (row.rating as number) > 10) throw new Error("Invalid rating");
    for (const key of dates) {
      if (row[key] != null && (typeof row[key] !== "string" || !Number.isFinite(Date.parse(row[key] as string)))) throw new Error("Invalid date");
      if (row[key] != null) data[key] = new Date(row[key] as string);
      else if (key !== "createdAt" && key !== "updatedAt") data[key] = null;
    }
    return data as unknown as import("@/generated/prisma/client").Prisma.DramaCreateInput;
  });
  const result = await prisma.$transaction(async tx => {
    let imported = 0; let skipped = 0;
    for (const row of rows) {
      const existing = await tx.drama.findFirst({ where: { OR: [{ id: row.id }, ...(row.tmdbId ? [{ tmdbId: row.tmdbId }] : [])] } });
      if (existing && mode === "skip") { skipped++; continue; }
      if (existing) { const { id: _id, ...data } = row; void _id; await tx.drama.update({ where: { id: existing.id }, data }); }
      else await tx.drama.create({ data: row });
      imported++;
    }
    return { imported, skipped };
  }, { timeout: 60000 });
  revalidatePath("/", "layout");
  return result;
}

export async function getRefreshTitles() {
  return prisma.drama.findMany({ where: { removedAt: null, tmdbId: { not: null } }, select: { id: true, title: true }, orderBy: { title: "asc" } });
}
