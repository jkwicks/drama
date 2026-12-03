/*
  Warnings:

  - You are about to drop the column `seasonStatuses` on the `Drama` table. All the data in the column will be lost.
  - You are about to drop the column `watchedSeasons` on the `Drama` table. All the data in the column will be lost.

*/

-- Phase 6.1 guard (hand-written). Refuses to run on a database whose watch
-- history was never converted to viewings (for example a SQLite backup from
-- before 3 Dec 2026), because dropping the columns would lose its season
-- progress. Such a database fails here with "CHECK constraint failed:
-- run_phase_5_migrate_history_first" and nothing is changed. Convert it with
-- the Phase 5 code first (see README, "Restoring an old SQLite backup"), then
-- `npx prisma migrate resolve --rolled-back 20261203051221_drop_legacy_season_columns`.
CREATE TEMP TABLE "phase6_history_guard" (
    "ok" INTEGER NOT NULL CONSTRAINT "run_phase_5_migrate_history_first" CHECK ("ok" = 1)
);
INSERT INTO "phase6_history_guard" ("ok")
SELECT CASE
    WHEN EXISTS (SELECT 1 FROM "Setting" WHERE "key" = 'migration.history') THEN 1
    WHEN EXISTS (
        SELECT 1 FROM "Drama"
        WHERE ("watchedSeasons" IS NOT NULL AND "watchedSeasons" <> '') OR "seasonStatuses" IS NOT NULL
    ) THEN 0
    ELSE 1
END;
DROP TABLE "phase6_history_guard";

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
    "cast" TEXT,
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
INSERT INTO "new_Drama" ("airingSyncedAt", "altTitles", "asianWikiId", "backdropPath", "cast", "country", "createdAt", "genres", "id", "lastEpisodeAirDate", "lastWatched", "liked", "linksFetchedAt", "mdlId", "nextEpisodeAirDate", "nextEpisodeNumber", "originCountry", "originalTitle", "overview", "posterPath", "rating", "releaseYear", "removedAt", "seasonEpisodeCount", "sortOrder", "status", "title", "tmdbId", "tmdbSeasons", "tmdbShowStatus", "updatedAt", "watchProviders", "watchProvidersSyncedAt") SELECT "airingSyncedAt", "altTitles", "asianWikiId", "backdropPath", "cast", "country", "createdAt", "genres", "id", "lastEpisodeAirDate", "lastWatched", "liked", "linksFetchedAt", "mdlId", "nextEpisodeAirDate", "nextEpisodeNumber", "originCountry", "originalTitle", "overview", "posterPath", "rating", "releaseYear", "removedAt", "seasonEpisodeCount", "sortOrder", "status", "title", "tmdbId", "tmdbSeasons", "tmdbShowStatus", "updatedAt", "watchProviders", "watchProvidersSyncedAt" FROM "Drama";
DROP TABLE "Drama";
ALTER TABLE "new_Drama" RENAME TO "Drama";
CREATE UNIQUE INDEX "Drama_tmdbId_key" ON "Drama"("tmdbId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
