import { prisma } from "@/lib/prisma";
import { getDramaDetailsByTmdbId, type CreditEntry } from "@/lib/tmdb";
import { serializeWatchProviders } from "@/lib/watch-providers";
import { serializeTmdbSeasons } from "@/lib/tmdb-seasons";
import { titleAfterRefresh } from "@/lib/titles";
import { WatchStatus } from "@/generated/prisma/enums";
import type { Drama, Prisma } from "@/generated/prisma/client";

export type SyncableDrama = Pick<
  Drama,
  "id" | "tmdbId" | "title" | "originalTitle" | "posterPath" | "releaseYear" | "country" | "status"
>;

/**
 * Refreshes one library title from TMDB: metadata, cast, availability for
 * `region`, seasons, alternative titles, origin country and (for Watching
 * titles) the airing signal, from a single request. The cast (DramaCredit)
 * is replaced in the same transaction. A title with no Latin
 * letters is replaced by TMDB's English name when there now is one. Used by the manual Refresh and the background refresh alike.
 *
 * Strict: the record is written only after the lookup fully succeeds. Any
 * failure throws and leaves the stored record untouched. An empty provider
 * list from a successful lookup does clear services that no longer carry the show.
 */
export async function syncDramaFromTmdb(drama: SyncableDrama, region: string): Promise<void> {
  if (drama.tmdbId === null) throw new Error("Title has no TMDB ID");
  const enriched = await getDramaDetailsByTmdbId({
    tmdbId: drama.tmdbId,
    title: drama.title,
    originalTitle: drama.originalTitle,
    posterPath: drama.posterPath,
    releaseYear: drama.releaseYear,
    country: drama.country,
  }, { strict: true, region });
  if (!enriched.airing) throw new Error("Airing data missing from TMDB response");

  const syncedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.drama.update({
      where: { id: drama.id },
      data: {
        title: titleAfterRefresh(drama.title, enriched.tmdbName),
        overview: enriched.overview,
        posterPath: enriched.posterPath,
        backdropPath: enriched.backdropPath,
        genres: enriched.genres,
        cast: enriched.cast,
        watchProviders: serializeWatchProviders(enriched.watchProviders, region),
        watchProvidersSyncedAt: syncedAt,
        tmdbSeasons: serializeTmdbSeasons(enriched.tmdbSeasons),
        altTitles: enriched.altTitles,
        originCountry: enriched.originCountry,
        ...(drama.status === WatchStatus.WATCHING && { ...enriched.airing, airingSyncedAt: syncedAt }),
      },
    });
    if (enriched.credits) await replaceDramaCredits(tx, drama.id, enriched.credits, syncedAt);
  });
}

/**
 * Replaces a title's cast with `credits` and upserts their Person rows. Call
 * it inside the transaction that writes the rest of the title's TMDB data.
 */
export async function replaceDramaCredits(
  tx: Prisma.TransactionClient,
  dramaId: string,
  credits: CreditEntry[],
  fetchedAt: Date,
): Promise<void> {
  for (const credit of credits) {
    const person = { name: credit.name, profilePath: credit.profilePath, fetchedAt };
    await tx.person.upsert({ where: { id: credit.personId }, create: { id: credit.personId, ...person }, update: person });
  }
  await tx.dramaCredit.deleteMany({ where: { dramaId } });
  if (credits.length) {
    await tx.dramaCredit.createMany({
      data: credits.map((credit) => ({
        dramaId,
        personId: credit.personId,
        character: credit.character,
        order: credit.order,
        episodeCount: credit.episodeCount,
      })),
    });
  }
}
