import { beforeEach, describe, expect, test, vi } from "vitest";
import { YOUTUBE_SERVICE } from "#app/constants/services.ts";
import { prisma } from "#app/utils/db.server.ts";
import { getYouTubeVideoDetails } from "#app/utils/youtube-search.server.ts";
import { importTrackDirectly } from "./service-import.server.ts";

vi.mock("#app/utils/youtube-search.server.ts", () => ({
  getYouTubeVideoDetails: vi.fn(),
}));

vi.mock("#app/features/audio-archive/worker.server.ts", () => ({
  scheduleQueueTick: vi.fn(),
}));

function randomVideoId() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
  return Array.from({ length: 11 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

function mockYouTubeVideo(videoId: string) {
  vi.mocked(getYouTubeVideoDetails).mockResolvedValue({
    id: videoId,
    title: "Song Title (Official Video) [HD]",
    artist: `YouTube Channel ${videoId}`,
    duration: 241,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    serviceUrl: `https://youtube.com/watch?v=${videoId}`,
    publishedAt: "2009-10-25T06:57:33Z",
  });
}

async function ensureYouTubeService() {
  return prisma.service.upsert({
    where: { name: YOUTUBE_SERVICE.NAME },
    update: {},
    create: {
      name: YOUTUBE_SERVICE.NAME,
      displayName: YOUTUBE_SERVICE.DISPLAY_NAME,
      baseUrl: YOUTUBE_SERVICE.BASE_URL,
      isActive: true,
    },
  });
}

describe("importTrackDirectly (database)", () => {
  beforeEach(() => {
    vi.mocked(getYouTubeVideoDetails).mockReset();
  });

  test("importing a new URL creates the Track from YouTube metadata and queues an ArchiveJob", async () => {
    await ensureYouTubeService();
    const videoId = randomVideoId();
    mockYouTubeVideo(videoId);

    const result = await importTrackDirectly(`https://www.youtube.com/watch?v=${videoId}`);

    expect(result).toMatchObject({ success: true, action: "created" });
    const track = await prisma.track.findUniqueOrThrow({
      where: { id: result.trackId! },
      select: {
        title: true,
        duration: true,
        externalId: true,
        serviceUrl: true,
        releaseDate: true,
        artist: { select: { name: true } },
        archiveJob: { select: { status: true } },
      },
    });
    expect(track).toMatchObject({
      title: "Song Title (Official Video) [HD]",
      duration: 241,
      externalId: videoId,
      serviceUrl: `https://youtube.com/watch?v=${videoId}`,
      artist: { name: `YouTube Channel ${videoId}` },
      archiveJob: { status: "pending" },
    });
    expect(track.releaseDate?.toISOString()).toBe("2009-10-25T06:57:33.000Z");
  });

  test("importing a URL whose Track was edited keeps its title, artist and duration and still ensures an ArchiveJob", async () => {
    const service = await ensureYouTubeService();
    const videoId = randomVideoId();
    const curatedArtist = await prisma.artist.create({
      data: { name: `Curated Artist ${videoId}`, normalizedName: `curated artist ${videoId}` },
    });
    const releaseDate = new Date("2001-01-01T00:00:00.000Z");
    const existing = await prisma.track.create({
      data: {
        title: "Curated Title",
        duration: 100,
        releaseDate,
        artistId: curatedArtist.id,
        serviceId: service.id,
        externalId: videoId,
        serviceUrl: `https://youtube.com/watch?v=${videoId}`,
      },
      select: { id: true, updatedAt: true },
    });
    mockYouTubeVideo(videoId);

    const result = await importTrackDirectly(`https://youtu.be/${videoId}`);

    expect(result).toMatchObject({ success: true, action: "unchanged", trackId: existing.id });
    const track = await prisma.track.findUniqueOrThrow({
      where: { id: existing.id },
      select: {
        title: true,
        duration: true,
        releaseDate: true,
        artistId: true,
        updatedAt: true,
        archiveJob: { select: { status: true } },
      },
    });
    expect(track).toEqual({
      title: "Curated Title",
      duration: 100,
      releaseDate,
      artistId: curatedArtist.id,
      updatedAt: existing.updatedAt,
      archiveJob: { status: "pending" },
    });
    // The YouTube channel did not become a new Artist row.
    expect(await prisma.artist.count({ where: { name: `YouTube Channel ${videoId}` } })).toBe(0);
  });

  test("re-importing a URL leaves an existing ArchiveJob as it was", async () => {
    await ensureYouTubeService();
    const videoId = randomVideoId();
    mockYouTubeVideo(videoId);

    const first = await importTrackDirectly(videoId);
    await prisma.archiveJob.update({
      where: { trackId: first.trackId! },
      data: { status: "failed" },
    });

    const second = await importTrackDirectly(videoId);

    expect(second).toMatchObject({ success: true, action: "unchanged", trackId: first.trackId });
    expect(await prisma.archiveJob.count({ where: { trackId: first.trackId! } })).toBe(1);
    const job = await prisma.archiveJob.findUniqueOrThrow({
      where: { trackId: first.trackId! },
      select: { status: true },
    });
    expect(job.status).toBe("failed");
  });
});
