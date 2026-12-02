-- CreateTable
CREATE TABLE "Viewing" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dramaId" TEXT NOT NULL,
    "seasonNumber" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "isRewatch" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "episodeCount" INTEGER,
    "datesApproximate" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Viewing_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "EpisodeWatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "viewingId" TEXT NOT NULL,
    "episodeNumber" INTEGER NOT NULL,
    "watchedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EpisodeWatch_viewingId_fkey" FOREIGN KEY ("viewingId") REFERENCES "Viewing" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Viewing_dramaId_seasonNumber_idx" ON "Viewing"("dramaId", "seasonNumber");

-- CreateIndex
CREATE INDEX "Viewing_status_idx" ON "Viewing"("status");

-- CreateIndex
CREATE INDEX "EpisodeWatch_watchedAt_idx" ON "EpisodeWatch"("watchedAt");

-- CreateIndex
CREATE UNIQUE INDEX "EpisodeWatch_viewingId_episodeNumber_key" ON "EpisodeWatch"("viewingId", "episodeNumber");

-- Rule 1 (Phase 3): at most one open (planned or watching) viewing per season.
-- Partial index written by hand; Prisma's schema can't express it.
CREATE UNIQUE INDEX "Viewing_one_open_per_season" ON "Viewing"("dramaId", "seasonNumber") WHERE "status" IN ('PLAN_TO_WATCH', 'WATCHING');
