-- AlterTable
ALTER TABLE "Drama" ADD COLUMN "asianWikiId" TEXT;
ALTER TABLE "Drama" ADD COLUMN "linksFetchedAt" DATETIME;
ALTER TABLE "Drama" ADD COLUMN "mdlId" TEXT;

-- AlterTable
ALTER TABLE "Person" ADD COLUMN "asianWikiId" TEXT;
ALTER TABLE "Person" ADD COLUMN "linksFetchedAt" DATETIME;
ALTER TABLE "Person" ADD COLUMN "mdlId" TEXT;

-- CreateTable
CREATE TABLE "PersonCache" (
    "personId" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "data" TEXT NOT NULL,
    "fetchedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "PersonCache_fetchedAt_idx" ON "PersonCache"("fetchedAt");
