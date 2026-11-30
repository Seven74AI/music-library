import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { getInstanceInfo } from "#app/utils/litefs.server.ts";
import {
  deleteExpiredPlaylists,
  PLAYLIST_RETENTION_DAYS,
  startPlaylistRetentionSweeper,
  stopPlaylistRetentionSweeper,
} from "./playlist-retention-sweeper.server.ts";

vi.mock("#app/utils/db.server.ts", () => ({
  prisma: { userPlaylist: { deleteMany: vi.fn() } },
}));
vi.mock("#app/utils/litefs.server.ts", () => ({ getInstanceInfo: vi.fn() }));

describe("playlist retention sweeper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.userPlaylist.deleteMany).mockResolvedValue({ count: 2 } as never);
  });
  afterEach(() => stopPlaylistRetentionSweeper());

  test("retention is 7 days", () => {
    expect(PLAYLIST_RETENTION_DAYS).toBe(7);
  });

  test("deletes only rows soft-deleted before now - 7 days", async () => {
    const now = new Date("2026-11-30T00:00:00.000Z");
    const count = await deleteExpiredPlaylists(now);
    expect(count).toBe(2);
    expect(prisma.userPlaylist.deleteMany).toHaveBeenCalledWith({
      where: { deletedAt: { lt: new Date("2026-11-23T00:00:00.000Z") } },
    });
  });

  test("sweeps on the LiteFS primary", async () => {
    vi.mocked(getInstanceInfo).mockResolvedValue({ currentIsPrimary: true } as never);
    startPlaylistRetentionSweeper(1_000_000);
    await vi.waitFor(() => expect(prisma.userPlaylist.deleteMany).toHaveBeenCalledTimes(1));
  });

  test("does nothing on a replica", async () => {
    vi.mocked(getInstanceInfo).mockResolvedValue({ currentIsPrimary: false } as never);
    startPlaylistRetentionSweeper(1_000_000);
    await vi.waitFor(() => expect(getInstanceInfo).toHaveBeenCalled());
    expect(prisma.userPlaylist.deleteMany).not.toHaveBeenCalled();
  });

  test("start is idempotent", async () => {
    vi.mocked(getInstanceInfo).mockResolvedValue({ currentIsPrimary: true } as never);
    startPlaylistRetentionSweeper(1_000_000);
    startPlaylistRetentionSweeper(1_000_000);
    await vi.waitFor(() => expect(prisma.userPlaylist.deleteMany).toHaveBeenCalled());
    expect(getInstanceInfo).toHaveBeenCalledTimes(1);
  });
});
