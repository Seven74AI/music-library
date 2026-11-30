import { describe, expect, test, vi, beforeEach } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import {
  addTrackToUserPlaylist,
  createUserPlaylist,
  createUserPlaylistWithTrack,
  normalizeUserPlaylistTitle,
  removeTrackFromUserPlaylist,
  userPlaylistTitleTaken,
} from "./user-playlist.server";

const { prismaMock } = vi.hoisted(() => {
  const mock = {
    userPlaylist: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
      update: vi.fn(),
    },
    userPlaylistTrack: {
      findFirst: vi.fn(),
      aggregate: vi.fn(),
      create: vi.fn(),
      createMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  mock.$transaction.mockImplementation(async (callback: (tx: typeof mock) => unknown) =>
    callback(mock),
  );
  return { prismaMock: mock };
});

vi.mock("#app/utils/db.server.ts", () => ({
  prisma: prismaMock,
}));

describe("normalizeUserPlaylistTitle", () => {
  test("trims and lowercases", () => {
    expect(normalizeUserPlaylistTitle("  Road Trip  ")).toBe("road trip");
  });
});

describe("userPlaylistTitleTaken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("detects case-insensitive duplicate", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([
      { id: "playlist-1", title: "Road Trip" },
    ] as never);

    const result = await userPlaylistTitleTaken({
      userId: "user-1",
      title: "road trip",
    });

    expect(result).toEqual({ taken: true, existingTitle: "Road Trip" });
  });

  test("excludes playlist when renaming", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([
      { id: "playlist-1", title: "Road Trip" },
    ] as never);

    const result = await userPlaylistTitleTaken({
      userId: "user-1",
      title: "Road Trip",
      excludePlaylistId: "playlist-1",
    });

    expect(result).toEqual({ taken: false });
  });
});

describe("createUserPlaylist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("creates playlist when title is unique", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userPlaylist.create).mockResolvedValue({
      id: "playlist-1",
      title: "Road Trip",
      description: null,
      _count: { tracks: 0 },
    } as never);

    const result = await createUserPlaylist({
      userId: "user-1",
      title: "Road Trip",
    });

    expect(result).toEqual({
      status: "success",
      playlist: {
        id: "playlist-1",
        title: "Road Trip",
        description: null,
        _count: { tracks: 0 },
      },
    });
  });

  test("returns duplicate_title for case-insensitive match", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([
      { id: "playlist-1", title: "Road Trip" },
    ] as never);

    const result = await createUserPlaylist({
      userId: "user-1",
      title: "road trip",
    });

    expect(result).toEqual({
      status: "duplicate_title",
      existingTitle: "Road Trip",
    });
    expect(prisma.userPlaylist.create).not.toHaveBeenCalled();
  });

  test("returns invalid_title for empty title", async () => {
    const result = await createUserPlaylist({
      userId: "user-1",
      title: "   ",
    });

    expect(result).toEqual({ status: "invalid_title" });
  });

  test("returns duplicate_title when create hits the unique index (P2002)", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userPlaylist.create).mockRejectedValue({ code: "P2002" });

    const result = await createUserPlaylist({
      userId: "user-1",
      title: "Road Trip",
    });

    expect(result).toEqual({ status: "duplicate_title", existingTitle: "Road Trip" });
  });
});

describe("createUserPlaylistWithTrack", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("creates playlist and adds track", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userPlaylist.create).mockResolvedValue({
      id: "playlist-1",
      title: "Road Trip",
      description: null,
    } as never);
    vi.mocked(prisma.userPlaylistTrack.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userPlaylistTrack.aggregate).mockResolvedValue({
      _max: { position: null },
    } as never);
    vi.mocked(prisma.userPlaylistTrack.createMany).mockResolvedValue({ count: 1 } as never);

    const result = await createUserPlaylistWithTrack({
      userId: "user-1",
      title: "Road Trip",
      trackId: "track-1",
    });

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.userPlaylist.update).toHaveBeenCalledWith({
      where: { id: "playlist-1", ownerId: "user-1", deletedAt: null },
      data: { updatedAt: expect.any(Date) },
    });
    expect(result).toEqual({
      status: "success",
      playlist: {
        id: "playlist-1",
        title: "Road Trip",
        description: null,
        _count: { tracks: 1 },
      },
    });
  });

  test("does not leave an empty playlist when track insert throws", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userPlaylist.create).mockResolvedValue({
      id: "playlist-1",
      title: "Road Trip",
      description: null,
    } as never);
    vi.mocked(prisma.userPlaylistTrack.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userPlaylistTrack.aggregate).mockResolvedValue({
      _max: { position: null },
    } as never);
    vi.mocked(prisma.userPlaylistTrack.createMany).mockRejectedValue({ code: "P2003" });

    await expect(
      createUserPlaylistWithTrack({
        userId: "user-1",
        title: "Road Trip",
        trackId: "missing-track",
      }),
    ).rejects.toEqual({ code: "P2003" });

    expect(prisma.userPlaylist.delete).not.toHaveBeenCalled();
  });

  test("returns duplicate_title when create hits the unique index (P2002)", async () => {
    vi.mocked(prisma.userPlaylist.findMany).mockResolvedValue([]);
    vi.mocked(prisma.userPlaylist.create).mockRejectedValue({ code: "P2002" });

    const result = await createUserPlaylistWithTrack({
      userId: "user-1",
      title: "Road Trip",
      trackId: "track-1",
    });

    expect(result).toEqual({ status: "duplicate_title", existingTitle: "Road Trip" });
  });
});

describe("addTrackToUserPlaylist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("adds track when playlist exists and track is not a duplicate", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({
      id: "playlist-1",
      title: "My Playlist",
    } as never);
    vi.mocked(prisma.userPlaylistTrack.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userPlaylistTrack.aggregate).mockResolvedValue({
      _max: { position: 2 },
    } as never);
    vi.mocked(prisma.userPlaylistTrack.createMany).mockResolvedValue({ count: 1 } as never);

    const result = await addTrackToUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(result).toEqual({
      status: "success",
      playlistTitle: "My Playlist",
    });
    expect(prisma.userPlaylistTrack.createMany).toHaveBeenCalled();
  });

  test("bumps playlist updatedAt when a track is added", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({
      id: "playlist-1",
      title: "My Playlist",
    } as never);
    vi.mocked(prisma.userPlaylistTrack.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userPlaylistTrack.aggregate).mockResolvedValue({
      _max: { position: 2 },
    } as never);
    vi.mocked(prisma.userPlaylistTrack.createMany).mockResolvedValue({ count: 1 } as never);

    const result = await addTrackToUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(result).toEqual({ status: "success", playlistTitle: "My Playlist" });
    expect(prisma.userPlaylist.update).toHaveBeenCalledWith({
      where: { id: "playlist-1", ownerId: "user-1", deletedAt: null },
      data: { updatedAt: expect.any(Date) },
    });
  });

  test("returns not_found when playlist does not belong to user", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue(null);

    const result = await addTrackToUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(result).toEqual({ status: "not_found" });
  });

  test("returns duplicate when track already exists in playlist", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({
      id: "playlist-1",
      title: "My Playlist",
    } as never);
    vi.mocked(prisma.userPlaylistTrack.findFirst).mockResolvedValue({
      id: "existing",
    } as never);

    const result = await addTrackToUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(result).toEqual({
      status: "duplicate",
      playlistId: "playlist-1",
      playlistTitle: "My Playlist",
    });
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.userPlaylistTrack.createMany).not.toHaveBeenCalled();
  });

  test("checks duplicates inside the same transaction as the insert", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({
      id: "playlist-1",
      title: "My Playlist",
    } as never);
    vi.mocked(prisma.userPlaylistTrack.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.userPlaylistTrack.aggregate).mockResolvedValue({
      _max: { position: 0 },
    } as never);
    vi.mocked(prisma.userPlaylistTrack.createMany).mockResolvedValue({ count: 1 } as never);

    await addTrackToUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.userPlaylistTrack.findFirst).toHaveBeenCalledWith({
      where: { playlistId: "playlist-1", trackId: "track-1" },
    });
    expect(prisma.userPlaylistTrack.createMany).toHaveBeenCalled();
  });
});

describe("removeTrackFromUserPlaylist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("removes all matching track entries and bumps updatedAt", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({
      id: "playlist-1",
      title: "My Playlist",
    } as never);
    vi.mocked(prisma.userPlaylistTrack.deleteMany).mockResolvedValue({ count: 2 } as never);

    const result = await removeTrackFromUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(result).toEqual({
      status: "success",
      playlistTitle: "My Playlist",
      removedCount: 2,
    });
    expect(prisma.userPlaylistTrack.deleteMany).toHaveBeenCalledWith({
      where: { playlistId: "playlist-1", trackId: "track-1" },
    });
    expect(prisma.userPlaylist.update).toHaveBeenCalledWith({
      where: { id: "playlist-1", ownerId: "user-1", deletedAt: null },
      data: { updatedAt: expect.any(Date) },
    });
  });

  test("returns not_found when playlist does not belong to user", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue(null);

    const result = await removeTrackFromUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(result).toEqual({ status: "not_found" });
    expect(prisma.userPlaylistTrack.deleteMany).not.toHaveBeenCalled();
  });

  test("returns not_in_playlist when track is not in the playlist", async () => {
    vi.mocked(prisma.userPlaylist.findFirst).mockResolvedValue({
      id: "playlist-1",
      title: "My Playlist",
    } as never);
    vi.mocked(prisma.userPlaylistTrack.deleteMany).mockResolvedValue({ count: 0 } as never);

    const result = await removeTrackFromUserPlaylist({
      userId: "user-1",
      playlistId: "playlist-1",
      trackId: "track-1",
    });

    expect(result).toEqual({
      status: "not_in_playlist",
      playlistTitle: "My Playlist",
    });
    expect(prisma.userPlaylist.update).not.toHaveBeenCalled();
  });
});
