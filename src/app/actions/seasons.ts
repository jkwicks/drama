"use server";

/**
 * Season choices for "Watching" (Phase 5.5). Search results don't carry
 * seasons, so the Watching button asks here before adding a multi-season
 * show. Library titles use their stored season list and history; others the
 * same /tv/{id} details the title page uses (nothing is stored).
 */
import { prisma } from "@/lib/prisma";
import { ActionError, runAction, type ActionResult } from "@/lib/action-result";
import { getTitleDetails } from "@/lib/title-details";
import { parseTmdbSeasons } from "@/lib/tmdb-seasons";
import { localDateString } from "@/lib/date";
import { watchingSeasonChoice, type SeasonInfo } from "@/lib/progress-rules";

export interface SeasonChoice {
  seasons: { n: number; name: string }[];
  defaultSeason: number;
}

export async function getWatchingSeasons(tmdbId: number): Promise<ActionResult<SeasonChoice>> {
  return runAction("getWatchingSeasons", async () => {
    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) throw new ActionError("Invalid TMDB ID");
    const library = await prisma.drama.findFirst({
      where: { tmdbId, removedAt: null },
      select: { tmdbSeasons: true, viewings: { select: { id: true, seasonNumber: true, status: true, createdAt: true } } },
    });
    let seasons: (SeasonInfo & { name: string })[] = parseTmdbSeasons(library?.tmdbSeasons);
    if (!seasons.length) {
      let details;
      try { details = await getTitleDetails(tmdbId); }
      catch { throw new ActionError("Couldn’t load the seasons from TMDB."); }
      seasons = (details?.seasons ?? []).map(s => ({ n: s.seasonNumber, episodes: s.episodeCount, airDate: s.airDate, name: s.name }));
    }
    const choice = watchingSeasonChoice(library?.viewings ?? [], seasons, localDateString());
    return {
      seasons: choice.seasons.map(n => ({ n, name: seasons.find(s => s.n === n)?.name ?? `Season ${n}` })),
      defaultSeason: choice.defaultSeason,
    };
  });
}
