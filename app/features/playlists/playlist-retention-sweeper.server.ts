/**
 * In-process retention for soft-deleted playlists. Same LiteFS-primary
 * interval pattern as the security event sweeper. Hard-deletes playlists
 * soft-deleted more than 7 days ago; tracks cascade.
 */
import { prisma } from "#app/utils/db.server.ts";
import { getInstanceInfo } from "#app/utils/litefs.server.ts";

export const PLAYLIST_RETENTION_DAYS = 7;
export const PLAYLIST_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

let intervalHandle: ReturnType<typeof setInterval> | null = null;

export async function deleteExpiredPlaylists(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PLAYLIST_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const result = await prisma.userPlaylist.deleteMany({
    where: { deletedAt: { lt: cutoff } },
  });
  return result.count;
}

export function startPlaylistRetentionSweeper(intervalMs = PLAYLIST_SWEEP_INTERVAL_MS): void {
  if (intervalHandle) return;

  const runTick = async () => {
    try {
      const { currentIsPrimary } = await getInstanceInfo();
      if (!currentIsPrimary) return;
      const deleted = await deleteExpiredPlaylists();
      if (deleted > 0) {
        console.log(`Playlist retention purged ${deleted} soft-deleted playlist(s)`);
      }
    } catch (error) {
      console.error("Playlist retention sweep failed", error);
    }
  };

  void runTick();
  intervalHandle = setInterval(runTick, intervalMs);
}

export function stopPlaylistRetentionSweeper(): void {
  if (intervalHandle !== null) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
}
