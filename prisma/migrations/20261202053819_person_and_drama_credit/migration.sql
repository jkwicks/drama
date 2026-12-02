-- CreateTable
CREATE TABLE "Person" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "profilePath" TEXT,
    "fetchedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "DramaCredit" (
    "dramaId" TEXT NOT NULL,
    "personId" INTEGER NOT NULL,
    "character" TEXT,
    "order" INTEGER NOT NULL,
    "episodeCount" INTEGER,

    PRIMARY KEY ("dramaId", "personId"),
    CONSTRAINT "DramaCredit_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DramaCredit_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DramaCredit_personId_idx" ON "DramaCredit"("personId");
