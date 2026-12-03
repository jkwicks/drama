/*
  Warnings:

  - You are about to drop the column `cast` on the `Drama` table. All the data in the column will be lost.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Drama" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tmdbId" INTEGER,
    "title" TEXT NOT NULL,
    "originalTitle" TEXT,
    "country" TEXT NOT NULL,
    "overview" TEXT,
    "posterPath" TEXT,
    "backdropPath" TEXT,
    "releaseYear" INTEGER,
    "genres" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PLAN_TO_WATCH',
    "rating" INTEGER,
    "liked" BOOLEAN NOT NULL DEFAULT false,
    "lastWatched" DATETIME,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "nextEpisodeAirDate" DATETIME,
    "nextEpisodeNumber" INTEGER,
    "lastEpisodeAirDate" DATETIME,
    "seasonEpisodeCount" INTEGER,
    "tmdbShowStatus" TEXT,
    "airingSyncedAt" DATETIME,
    "watchProviders" TEXT,
    "watchProvidersSyncedAt" DATETIME,
    "tmdbSeasons" TEXT,
    "altTitles" TEXT,
    "originCountry" TEXT,
    "removedAt" DATETIME,
    "mdlId" TEXT,
    "asianWikiId" TEXT,
    "linksFetchedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Drama" ("airingSyncedAt", "altTitles", "asianWikiId", "backdropPath", "country", "createdAt", "genres", "id", "lastEpisodeAirDate", "lastWatched", "liked", "linksFetchedAt", "mdlId", "nextEpisodeAirDate", "nextEpisodeNumber", "originCountry", "originalTitle", "overview", "posterPath", "rating", "releaseYear", "removedAt", "seasonEpisodeCount", "sortOrder", "status", "title", "tmdbId", "tmdbSeasons", "tmdbShowStatus", "updatedAt", "watchProviders", "watchProvidersSyncedAt") SELECT "airingSyncedAt", "altTitles", "asianWikiId", "backdropPath", "country", "createdAt", "genres", "id", "lastEpisodeAirDate", "lastWatched", "liked", "linksFetchedAt", "mdlId", "nextEpisodeAirDate", "nextEpisodeNumber", "originCountry", "originalTitle", "overview", "posterPath", "rating", "releaseYear", "removedAt", "seasonEpisodeCount", "sortOrder", "status", "title", "tmdbId", "tmdbSeasons", "tmdbShowStatus", "updatedAt", "watchProviders", "watchProvidersSyncedAt" FROM "Drama";
DROP TABLE "Drama";
ALTER TABLE "new_Drama" RENAME TO "Drama";
CREATE UNIQUE INDEX "Drama_tmdbId_key" ON "Drama"("tmdbId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
