import "dotenv/config";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { WatchStatus } from "../src/generated/prisma/enums.ts";
import { searchAndEnrichDrama } from "../src/lib/tmdb.ts";
import { serializeWatchProviders } from "../src/lib/watch-providers.ts";

const adapter = new PrismaBetterSqlite3({
  url: (process.env.DATABASE_URL ?? "file:./dev.db").replace(/^file:/, ""),
});

const prisma = new PrismaClient({ adapter });

interface WatchHistoryEntry {
  title: string;
  status: WatchStatus;
  lastWatched: Date | null;
}

// Fixed local test fixture — the user's actual watch history. Not sourced
// from TMDB or any other external/dynamic listing.
const watchHistory: WatchHistoryEntry[] = [
  { title: "our beloved summer", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-02-26") },
  { title: "business proposal", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-04-20") },
  { title: "love to hate you", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-04-27") },
  { title: "what's wrong with secretary Kim", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-04-23") },
  { title: "love scout", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-02-01") },
  { title: "study group", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-01-01") },
  { title: "be melodramatic", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-01-01") },
  { title: "beauty inside", status: WatchStatus.COMPLETED, lastWatched: new Date("2024-12-01") },
  { title: "potato lab", status: WatchStatus.COMPLETED, lastWatched: new Date("2025-04-01") },
  { title: "crash landing on you", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "her private life", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Mr queen", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Moving", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Twinkling Watermelon", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Flower of Evil", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Marry My Husband", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Lovely Runner", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Alchemy of souls", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Hospital Playlist", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Healer", status: WatchStatus.COMPLETED, lastWatched: null },
  { title: "Happiness", status: WatchStatus.COMPLETED, lastWatched: null },
];

// Safety net: this seed is a fixed local test fixture, not a catalog import.
// If the list above ever grows far past its expected size, refuse to run
// rather than silently hammering TMDB for a bulk import that was never scoped.
if (watchHistory.length > 50) {
  throw new Error(
    `Seed list has ${watchHistory.length} entries, which exceeds the expected size for a watch-history fixture — refusing to run.`,
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log(`Seeding ${watchHistory.length} dramas...`);

  for (const entry of watchHistory) {
    const enriched = await searchAndEnrichDrama(entry.title);

    const data = {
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
      watchProviders: serializeWatchProviders(enriched.watchProviders),
      watchProvidersSyncedAt: enriched.tmdbId ? new Date() : null,
      status: entry.status,
      lastWatched: entry.lastWatched,
    };

    if (enriched.tmdbId !== null) {
      await prisma.drama.upsert({
        where: { tmdbId: enriched.tmdbId },
        update: data,
        create: data,
      });
    } else {
      // No TMDB match, so there's no unique tmdbId to upsert on — fall back
      // to a title lookup to keep re-runs idempotent.
      const existing = await prisma.drama.findFirst({
        where: { title: enriched.title },
      });
      if (existing) {
        await prisma.drama.update({ where: { id: existing.id }, data });
      } else {
        await prisma.drama.create({ data });
      }
    }

    console.log(
      enriched.tmdbId
        ? `  ✓ ${entry.title} (tmdb ${enriched.tmdbId})`
        : `  ✓ ${entry.title} (no TMDB match — stored bare)`,
    );

    await sleep(250);
  }

  console.log("Seed complete.");
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
