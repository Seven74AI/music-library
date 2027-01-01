import { describe, expect, test, vi, beforeEach } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import {
  fetchPlaybackTracks,
  parsePlaybackIds,
  PLAYBACK_TRACK_SELECT,
} from "./queue-playback.server.ts";

vi.mock("#app/utils/db.server.ts", () => ({
  prisma: {
    track: {
      findMany: vi.fn(),
    },
  },
}));

describe("parsePlaybackIds", () => {
  test("parses comma-separated ids", () => {
    expect(parsePlaybackIds("a,b,c")).toEqual({
      ok: true,
      value: ["a", "b", "c"],
    });
  });

  test("trims whitespace around ids", () => {
    expect(parsePlaybackIds(" a , b ")).toEqual({
      ok: true,
      value: ["a", "b"],
    });
  });

  test("rejects missing, empty, and oversized id lists", () => {
    const tooMany = Array.from({ length: 201 }, (_, i) => `id-${i}`).join(",");
    for (const idsParam of [null, "", tooMany]) {
      expect(parsePlaybackIds(idsParam)).toEqual({
        ok: false,
        error: expect.any(String),
      });
    }
  });
});

describe("fetchPlaybackTracks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("returns accessible tracks with full playback projection", async () => {
    const playbackTrack = {
      id: "track-1",
      title: "Song One",
      duration: 180,
      artist: { id: "artist-1", name: "Artist One" },
      coverImage: { objectKey: "images/tracks/track-1/cover/hash.jpg" },
      audioFiles: [
        {
          id: "audio-1",
          format: "mp3",
          objectKey: "audio/tracks/youtube/track-1.mp3",
        },
      ],
    };
    vi.mocked(prisma.track.findMany).mockResolvedValue([playbackTrack] as never);

    const result = await fetchPlaybackTracks("user-1", ["track-1"]);

    expect(prisma.track.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: ["track-1"] },
          OR: [
            {
              userTracks: {
                some: {
                  userId: "user-1",
                  isActive: true,
                  deletedAt: null,
                },
              },
            },
            {
              servicePlaylistTracks: {
                some: {
                  isDeleted: false,
                  deletedAt: null,
                  playlist: {
                    ownerId: "user-1",
                    isActive: true,
                  },
                },
              },
            },
            {
              playlists: {
                some: {
                  playlist: {
                    OR: [
                      { ownerId: "user-1", deletedAt: null },
                      { visibility: { in: ["PUBLIC", "UNLISTED"] }, deletedAt: null },
                    ],
                  },
                },
              },
            },
          ],
        },
        select: PLAYBACK_TRACK_SELECT,
      }),
    );
    expect(result).toEqual({ tracks: [playbackTrack] });
  });

  test("preserves requested track order", async () => {
    const trackA = {
      id: "track-a",
      title: "A",
      duration: 100,
      artist: { id: "artist-a", name: "Artist A" },
      coverImage: null,
      audioFiles: [],
    };
    const trackB = {
      id: "track-b",
      title: "B",
      duration: 200,
      artist: { id: "artist-b", name: "Artist B" },
      coverImage: null,
      audioFiles: [],
    };
    vi.mocked(prisma.track.findMany).mockResolvedValue([trackB, trackA] as never);

    const result = await fetchPlaybackTracks("user-1", ["track-a", "track-b"]);

    expect(result.tracks.map((track) => track.id)).toEqual(["track-a", "track-b"]);
  });

  test("returns empty tracks when none are accessible", async () => {
    vi.mocked(prisma.track.findMany).mockResolvedValue([]);

    const result = await fetchPlaybackTracks("user-1", ["track-1"]);

    expect(result).toEqual({ tracks: [] });
  });
});
