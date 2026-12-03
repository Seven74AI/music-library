-- AlterTable
ALTER TABLE "UserPlaylist" ADD COLUMN "deletedAt" DATETIME;

-- CreateIndex
CREATE INDEX "UserPlaylist_deletedAt_idx" ON "UserPlaylist"("deletedAt");
