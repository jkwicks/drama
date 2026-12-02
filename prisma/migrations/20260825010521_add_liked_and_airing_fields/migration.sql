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
    "nextEpisodeAirDate" DATETIME,
    "nextEpisodeNumber" INTEGER,
    "lastEpisodeAirDate" DATETIME,
    "seasonEpisodeCount" INTEGER,
    "tmdbShowStatus" TEXT,
    "airingSyncedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Drama" ("backdropPath", "cast", "country", "createdAt", "genres", "id", "lastWatched", "originalTitle", "overview", "posterPath", "rating", "releaseYear", "status", "title", "tmdbId", "updatedAt") SELECT "backdropPath", "cast", "country", "createdAt", "genres", "id", "lastWatched", "originalTitle", "overview", "posterPath", "rating", "releaseYear", "status", "title", "tmdbId", "updatedAt" FROM "Drama";
DROP TABLE "Drama";
ALTER TABLE "new_Drama" RENAME TO "Drama";
CREATE UNIQUE INDEX "Drama_tmdbId_key" ON "Drama"("tmdbId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
