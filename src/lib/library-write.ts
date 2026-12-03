// Shared by the library, sync and backup server actions (Phase 6.2): input
// checks, TMDB enrichment and the columns of a new library record. This is a
// plain module, not a server action file.
import { getDramaDetailsByTmdbId, type DramaSuggestion, type EnrichedDramaData } from "@/lib/tmdb";
import { serializeWatchProviders } from "@/lib/watch-providers";
import { serializeTmdbSeasons } from "@/lib/tmdb-seasons";
import { WatchStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { ActionError } from "@/lib/action-result";

export function validId(id: unknown): asserts id is string {
  if (typeof id !== "string" || !id.trim() || id.length > 200) throw new ActionError("Invalid drama ID");
}

export function validStatus(status: unknown) {
  if (!Object.values(WatchStatus).includes(status as WatchStatus)) throw new ActionError("Invalid status");
}

export function validBoolean(value: unknown) {
  if (typeof value !== "boolean") throw new ActionError("Invalid boolean");
}

export function validSuggestion(value: DramaSuggestion) {
  if (!value || !Number.isSafeInteger(value.tmdbId) || value.tmdbId <= 0 ||
      typeof value.title !== "string" || !value.title.trim() || value.title.length > 500 ||
      !["KR", "CN", "OTHER"].includes(value.country) ||
      ![value.originalTitle, value.posterPath].every(v => v === null || (typeof v === "string" && v.length <= 1000)) ||
      !(value.releaseYear === null || (Number.isInteger(value.releaseYear) && value.releaseYear >= 1800 && value.releaseYear <= 3000))) {
    throw new ActionError("Invalid TMDB suggestion");
  }
}

/** TMDB enrichment, reported to the user as a TMDB problem when it fails. */
export async function enrichFromTmdb(suggestion: DramaSuggestion): Promise<EnrichedDramaData> {
  try {
    return await getDramaDetailsByTmdbId(suggestion);
  } catch (error) {
    console.warn(`TMDB lookup failed for "${suggestion.title}":`, error instanceof Error ? error.message : error);
    throw new ActionError("Couldn’t load this title from TMDB. Please retry.");
  }
}

/** The end of the queue. Call it inside the transaction that writes the title. */
export async function nextSortOrder(tx: Prisma.TransactionClient): Promise<number> {
  const { _max } = await tx.drama.aggregate({ _max: { sortOrder: true } });
  return (_max.sortOrder ?? -1) + 1;
}

/** Metadata columns for a new library record. */
export function newDramaData(enriched: EnrichedDramaData, region: string) {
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

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
