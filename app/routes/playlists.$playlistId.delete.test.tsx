import { beforeEach, describe, expect, test, vi } from "vitest";
import { recordUsageEvent } from "#app/features/usage-analytics/record-usage.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { action, loader } from "./playlists.$playlistId.tsx";

vi.mock("#app/utils/auth.server.ts", () => ({
  requireUserId: vi.fn(),
  getUserIdOrNull: vi.fn().mockResolvedValue("user-1"),
}));

vi.mock("#app/utils/db.server.ts", () => ({
  prisma: {
    userPlaylist: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("#app/features/usage-analytics/record-usage.server.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#app/features/usage-analytics/record-usage.server.ts")>()),
  recordUsageEvent: vi.fn(),
}));

function deleteRequest() {
  const fd = new FormData();
  fd.append("intent", "delete");
  return new Request("http://localhost/playlists/playlist-1", { method: "POST", body: fd });
}

describe("playlists.$playlistId delete action (soft delete)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireUserId).mockResolvedValue("user-1");
  });

  test("sets deletedAt instead of removing the row, and records playlist_deleted", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({ title: "My Mix" } as never);
    vi.mocked(prisma.userPlaylist.update).mockResolvedValue({} as never);

    const res = (await action({
      request: deleteRequest(),
      params: { playlistId: "playlist-1" },
    } as never)) as Response;

    expect(prisma.userPlaylist.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "playlist-1", ownerId: "user-1", deletedAt: null },
      }),
    );
    expect(prisma.userPlaylist.update).toHaveBeenCalledWith({
      where: { id: "playlist-1", ownerId: "user-1", deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
    expect(recordUsageEvent).toHaveBeenCalledWith({
      type: "playlist_deleted",
      userId: "user-1",
      meta: { playlistId: "playlist-1", title: "My Mix" },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/playlists");
  });

  test("already-deleted or unowned playlist redirects without update or event", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue(null);

    const res = (await action({
      request: deleteRequest(),
      params: { playlistId: "playlist-1" },
    } as never)) as Response;

    expect(prisma.userPlaylist.update).not.toHaveBeenCalled();
    expect(recordUsageEvent).not.toHaveBeenCalled();
    expect(res.headers.get("Location")).toBe("/playlists");
  });

  test("P2025 from a concurrent delete still redirects", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({ title: "x" } as never);
    vi.mocked(prisma.userPlaylist.update).mockRejectedValue({ code: "P2025" });

    const res = (await action({
      request: deleteRequest(),
      params: { playlistId: "playlist-1" },
    } as never)) as Response;

    expect(recordUsageEvent).not.toHaveBeenCalled();
    expect(res.headers.get("Location")).toBe("/playlists");
  });

  test("loader 404s a soft-deleted playlist (filters deletedAt: null)", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue(null);

    await expect(
      loader({
        request: new Request("http://localhost/playlists/playlist-1"),
        params: { playlistId: "playlist-1" },
      } as never),
    ).rejects.toMatchObject({ status: 404 });
    expect(prisma.userPlaylist.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "playlist-1", deletedAt: null } }),
    );
  });
});
