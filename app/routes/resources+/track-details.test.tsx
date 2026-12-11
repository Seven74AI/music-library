import { describe, expect, test, vi, beforeEach } from "vitest";
import { requireUserId } from "#app/utils/auth.server.ts";
import { userIsCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { loader } from "./track-details.tsx";

vi.mock("#app/utils/auth.server.ts", () => ({
  requireUserId: vi.fn(),
}));

vi.mock("#app/utils/permissions.server.ts", () => ({
  userIsCuratorOrAdmin: vi.fn(),
}));

vi.mock("#app/utils/db.server.ts", () => ({
  prisma: {
    track: {
      findUnique: vi.fn(),
    },
  },
}));

function makeRequest(searchParams?: string) {
  return new Request(
    `http://localhost/resources/track-details${searchParams ? `?${searchParams}` : ""}`,
    { method: "GET" },
  );
}

describe("track-details loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireUserId).mockResolvedValue("user-1");
    vi.mocked(userIsCuratorOrAdmin).mockResolvedValue(false);
  });

  test("returns 401 when unauthenticated", async () => {
    vi.mocked(requireUserId).mockRejectedValue(new Response("Unauthorized", { status: 401 }));

    try {
      await loader({ request: makeRequest("trackId=track-1") } as never);
      expect.unreachable("loader should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(Response);
      expect((e as Response).status).toBe(401);
    }
  });

  test("returns 400 when trackId is missing", async () => {
    try {
      await loader({ request: makeRequest() } as never);
      expect.unreachable("loader should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(Response);
      expect((e as Response).status).toBe(400);
    }
  });

  test("returns 404 for nonexistent track", async () => {
    vi.mocked(prisma.track.findUnique).mockResolvedValue(null);

    try {
      await loader({ request: makeRequest("trackId=nonexistent") } as never);
      expect.unreachable("loader should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(Response);
      expect((e as Response).status).toBe(404);
    }
  });

  test("returns track details for valid track", async () => {
    const mockTrack = {
      id: "track-1",
      title: "Test Song",
      artist: { id: "artist-1", name: "Test Artist" },
      albumRecord: null,
      duration: 180,
      createdAt: new Date("2025-01-01"),
      releaseDate: new Date("2009-10-25T06:57:33.000Z"),
      originalDate: null,
      coverImage: { objectKey: "covers/test.jpg" },
      service: { displayName: "YouTube" },
      serviceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      genre: null,
      year: null,
      trackNumber: null,
      albumArtist: null,
      bpm: null,
      label: null,
      isrc: null,
      originalYear: null,
      totalTracks: null,
      totalDiscs: null,
      lyrics: null,
      videoFile: { fileName: "clip.mp4", fileSize: 10, format: "mp4" },
    };
    vi.mocked(prisma.track.findUnique).mockResolvedValue(mockTrack as any);

    const response = await loader({
      request: makeRequest("trackId=track-1"),
    } as never);

    expect(response.data).toEqual({
      track: { ...mockTrack, youtubeVideoUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
      isCurator: false,
      notesCount: 0,
      currentUserId: "user-1",
    });
    expect(prisma.track.findUnique).toHaveBeenCalledWith({
      where: { id: "track-1" },
      select: expect.objectContaining({
        id: true,
        title: true,
        artist: { select: { id: true, name: true } },
        duration: true,
        createdAt: true,
        releaseDate: true,
        originalDate: true,
        coverImage: { select: { objectKey: true } },
        service: { select: { displayName: true } },
        serviceUrl: true,
        videoFile: { select: { fileName: true, fileSize: true, format: true } },
      }),
    });
  });

  test("returns track with null service fields", async () => {
    const mockTrack = {
      id: "track-1",
      title: "Local Track",
      artist: { id: "artist-1", name: "Artist" },
      albumRecord: null,
      duration: null,
      createdAt: new Date("2025-01-01"),
      releaseDate: null,
      originalDate: null,
      coverImage: null,
      service: null,
      serviceUrl: null,
      genre: null,
      year: null,
      trackNumber: null,
      albumArtist: null,
      bpm: null,
      label: null,
      isrc: null,
      originalYear: null,
      totalTracks: null,
      totalDiscs: null,
      lyrics: null,
      videoFile: null,
    };
    vi.mocked(prisma.track.findUnique).mockResolvedValue(mockTrack as any);

    const response = await loader({
      request: makeRequest("trackId=track-1"),
    } as never);

    expect(response.data).toEqual({
      track: { ...mockTrack, youtubeVideoUrl: null },
      isCurator: false,
      notesCount: 0,
      currentUserId: "user-1",
    });

    // Only a canonical YouTube watch link is offered as the track's own video.
    for (const serviceUrl of [
      "",
      "https://soundcloud.com/artist/song",
      "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
    ]) {
      vi.mocked(prisma.track.findUnique).mockResolvedValue({ ...mockTrack, serviceUrl } as any);
      const other = await loader({ request: makeRequest("trackId=track-1") } as never);
      expect(other.data.track.youtubeVideoUrl).toBeNull();
    }
  });
});
