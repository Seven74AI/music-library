-- Merge showTopTracks + showHeavyRotation into showMostPlayed (ADR-046).
-- The stricter choice wins: Most played stays visible only if both were on.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "bio" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ProfilePrivacy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "showMostPlayed" BOOLEAN NOT NULL DEFAULT true,
    "showTopArtists" BOOLEAN NOT NULL DEFAULT true,
    "showTotals" BOOLEAN NOT NULL DEFAULT true,
    "showRecentlyPlayed" BOOLEAN NOT NULL DEFAULT true,
    "showPlaylists" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "ProfilePrivacy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ProfilePrivacy" ("id", "userId", "showMostPlayed", "showTopArtists", "showTotals", "showRecentlyPlayed", "showPlaylists")
SELECT "id", "userId", ("showTopTracks" AND "showHeavyRotation"), "showTopArtists", "showTotals", "showRecentlyPlayed", "showPlaylists" FROM "ProfilePrivacy";
DROP TABLE "ProfilePrivacy";
ALTER TABLE "new_ProfilePrivacy" RENAME TO "ProfilePrivacy";
CREATE UNIQUE INDEX "ProfilePrivacy_userId_key" ON "ProfilePrivacy"("userId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
