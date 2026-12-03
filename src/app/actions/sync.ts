"use server";

// TMDB sync server actions (Phase 6.2): refreshing titles and replacing a
// title's TMDB match.
import { revalidatePath } from "next/cache";
import { getStreamingPreferences } from "@/lib/streaming-preferences";
import { prisma } from "@/lib/prisma";
import type { DramaSuggestion } from "@/lib/tmdb";
import { replaceDramaCredits, syncDramaFromTmdb } from "@/lib/library-sync";
import { serializeWatchProviders } from "@/lib/watch-providers";
import { serializeTmdbSeasons } from "@/lib/tmdb-seasons";
import { ActionError, runAction, type ActionResult } from "@/lib/action-result";
import { enrichFromTmdb, sleep, validId, validSuggestion } from "@/lib/library-write";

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

    revalidatePath("/", "layout");
    return { updated, failed, total: dramas.length, failures };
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

export async function getRefreshTitles() {
  return runAction("getRefreshTitles", async () => {
    return prisma.drama.findMany({ where: { removedAt: null, tmdbId: { not: null } }, select: { id: true, title: true }, orderBy: { title: "asc" } });
  });
}
