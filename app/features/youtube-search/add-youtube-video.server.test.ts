import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { YOUTUBE_SERVICE } from "#app/constants/services.ts";
import { scheduleQueueTick } from "#app/features/audio-archive/worker.server.ts";
import {
  downloadExternalImage,
  findOrCreateCoverImage,
} from "#app/utils/cover-management.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import {
  YouTubeNetworkError,
  YouTubeNotFoundError,
  YouTubeQuotaError,
} from "#app/utils/youtube-errors.ts";
import { getYouTubeVideoDetails } from "#app/utils/youtube-search.server.ts";
import { type VideoData } from "#app/utils/youtube-utils.ts";
import { createUser } from "#tests/db-utils.ts";
import { consoleError, consoleWarn } from "#tests/setup/setup-test-env.ts";
import { addYouTubeVideoToLibrary } from "./add-youtube-video.server.ts";
import { cacheYouTubeVideos } from "./youtube-video-cache.server.ts";

vi.mock("#app/utils/youtube-search.server.ts", () => ({
  getYouTubeVideoDetails: vi.fn(),
  searchYouTubeVideos: vi.fn(),
}));

vi.mock("#app/features/audio-archive/worker.server.ts", () => ({
  scheduleQueueTick: vi.fn(),
}));

// No network or object storage: the thumbnail "downloads" as its URL's bytes and
// the cover row is deduped by that content, like the real helper.
vi.mock("#app/utils/cover-management.server.ts", () => ({
  cleanupFailedCoverUpload: vi.fn(),
  downloadExternalImage: vi.fn(),
  findOrCreateCoverImage: vi.fn(),
}));

const detailsMock = vi.mocked(getYouTubeVideoDetails);
const tickMock = vi.mocked(scheduleQueueTick);
const downloadMock = vi.mocked(downloadExternalImage);
const coverMock = vi.mocked(findOrCreateCoverImage);

const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
/** A fresh 11-char video id: the SQLite cache file outlives a test run. */
function newVideoId(): string {
  return Array.from({ length: 11 }, () => ID_CHARS[Math.floor(Math.random() * 64)]).join("");
}

function video(id: string, overrides: Partial<VideoData> = {}): VideoData {
  return {
    id,
    title: `Raw Title (Official Video) [HD] ${id}`,
    artist: `Channel ${id}`,
    duration: 213,
    thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    serviceUrl: `https://youtube.com/watch?v=${id}`,
    publishedAt: "2020-05-01T00:00:00Z",
    ...overrides,
  };
}

async function ensureYouTubeService() {
  await prisma.service.upsert({
    where: { id: YOUTUBE_SERVICE.ID },
    update: {},
    create: {
      id: YOUTUBE_SERVICE.ID,
      name: YOUTUBE_SERVICE.NAME,
      displayName: YOUTUBE_SERVICE.DISPLAY_NAME,
      baseUrl: YOUTUBE_SERVICE.BASE_URL,
      isActive: true,
    },
  });
}

async function catalogFor(videoId: string) {
  const tracks = await prisma.track.findMany({
    where: { serviceId: YOUTUBE_SERVICE.ID, externalId: videoId },
    include: { artist: true, archiveJob: true, userTracks: true },
  });
  return tracks;
}

beforeEach(async () => {
  await ensureYouTubeService();
  vi.stubEnv("AUDIO_ARCHIVE_ENABLED", "true");
  detailsMock.mockImplementation(async (id) => video(id));
  downloadMock.mockImplementation(async (url) => Buffer.from(url));
  coverMock.mockImplementation(async ({ imageBuffer }) => {
    const contentHash = imageBuffer.toString("hex");
    return prisma.coverImage.upsert({
      where: { contentHash },
      update: {},
      create: { contentHash, objectKey: `covers/${contentHash}.jpg` },
      select: { id: true, objectKey: true },
    });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("addYouTubeVideoToLibrary", () => {
  test("a new video is created once with raw YouTube metadata, queued and added; re-adds and cached metadata spend no quota", async () => {
    const alice = await prisma.user.create({ data: createUser() });
    const bob = await prisma.user.create({ data: createUser() });
    const id = newVideoId();

    const first = await addYouTubeVideoToLibrary({ userId: alice.id, videoId: id });
    expect(first).toMatchObject({ status: "added", created: true });
    if (first.status !== "added") throw new Error("expected added");
    expect(detailsMock).toHaveBeenCalledTimes(1);
    expect(tickMock).toHaveBeenCalledTimes(1);

    let [track] = await catalogFor(id);
    expect(track).toMatchObject({
      id: first.trackId,
      title: video(id).title,
      serviceUrl: video(id).serviceUrl,
      duration: 213,
      releaseDate: new Date("2020-05-01T00:00:00Z"),
    });
    expect(track!.artist.name).toBe(video(id).artist);
    // The thumbnail is stored as the new Track's cover through the shared helpers.
    expect(downloadMock).toHaveBeenCalledExactlyOnceWith(video(id).thumbnailUrl);
    expect(track!.coverImageId).not.toBeNull();
    const firstCoverId = track!.coverImageId;
    expect(track!.archiveJob).toMatchObject({ status: "pending", priority: false });
    expect(track!.userTracks).toEqual([
      expect.objectContaining({ userId: alice.id, isActive: true }),
    ]);

    // Double add by the same user, then a second user: still one Track and one job.
    expect(await addYouTubeVideoToLibrary({ userId: alice.id, videoId: id })).toEqual({
      status: "added",
      trackId: first.trackId,
      created: false,
    });
    expect(await addYouTubeVideoToLibrary({ userId: bob.id, videoId: id })).toEqual({
      status: "added",
      trackId: first.trackId,
      created: false,
    });
    const catalog = await catalogFor(id);
    expect(catalog).toHaveLength(1);
    track = catalog[0];
    expect(track!.userTracks.map((ut) => ut.userId).sort()).toEqual([alice.id, bob.id].sort());
    expect(track!.userTracks.every((ut) => ut.isActive)).toBe(true);
    expect(track!.coverImageId).toBe(firstCoverId);
    expect(downloadMock).toHaveBeenCalledTimes(1);
    expect(await prisma.archiveJob.count({ where: { trackId: first.trackId } })).toBe(1);
    expect(detailsMock).toHaveBeenCalledTimes(1);
    expect(tickMock).toHaveBeenCalledTimes(1);

    // A video already in the id-keyed cache (written by the search) costs no YouTube call.
    const cachedId = newVideoId();
    await cacheYouTubeVideos([video(cachedId, { title: "Cached title" })]);
    const cached = await addYouTubeVideoToLibrary({ userId: alice.id, videoId: cachedId });
    expect(cached).toMatchObject({ status: "added", created: true });
    expect(detailsMock).toHaveBeenCalledTimes(1);
    expect((await catalogFor(cachedId))[0]!.title).toBe("Cached title");
  });

  test("an existing Track keeps its curator-edited metadata and cover, gets its job ensured and is re-added for a user who removed it", async () => {
    const user = await prisma.user.create({ data: createUser() });
    const id = newVideoId();
    const releaseDate = new Date("1999-01-01T00:00:00Z");
    const curatedCover = await prisma.coverImage.create({
      data: { contentHash: `curated-${id}`, objectKey: `covers/curated-${id}.jpg` },
    });
    const track = await prisma.track.create({
      data: {
        title: "Curated title",
        coverImage: { connect: { id: curatedCover.id } },
        duration: 99,
        releaseDate,
        externalId: id,
        service: { connect: { id: YOUTUBE_SERVICE.ID } },
        artist: { create: { name: `Curated ${id}`, normalizedName: `curated ${id}` } },
      },
    });
    await prisma.userTrack.create({
      data: { userId: user.id, trackId: track.id, isActive: false, deletedAt: new Date() },
    });

    const result = await addYouTubeVideoToLibrary({ userId: user.id, videoId: id });
    expect(result).toEqual({ status: "added", trackId: track.id, created: false });
    expect(detailsMock).not.toHaveBeenCalled();
    expect(downloadMock).not.toHaveBeenCalled();

    const [after] = await catalogFor(id);
    expect(after).toMatchObject({
      title: "Curated title",
      coverImageId: curatedCover.id,
      artistId: track.artistId,
      duration: 99,
      releaseDate,
      updatedAt: track.updatedAt,
    });
    expect(after!.archiveJob).toMatchObject({ status: "pending" });
    expect(after!.userTracks).toEqual([
      expect.objectContaining({ userId: user.id, isActive: true, deletedAt: null }),
    ]);
    expect(tickMock).toHaveBeenCalledTimes(1);
  });

  test("a create that loses a true race to another committer retries once and adds the winner's Track", async () => {
    const user = await prisma.user.create({ data: createUser() });
    const id = newVideoId();
    const artist = await prisma.artist.create({
      data: { name: `Winner ${id}`, normalizedName: `winner ${id}` },
    });
    const data = {
      title: "Winner's track",
      externalId: id,
      serviceId: YOUTUBE_SERVICE.ID,
      artistId: artist.id,
    };
    let winnerId = "";
    const txSpy = vi.spyOn(prisma, "$transaction").mockImplementationOnce((async () => {
      // A concurrent add commits the Track first, then this create hits the unique key
      // with the real P2002 error.
      winnerId = (await prisma.track.create({ data })).id;
      throw await prisma.track.create({ data }).catch((e: unknown) => e);
    }) as never);

    try {
      const result = await addYouTubeVideoToLibrary({ userId: user.id, videoId: id });
      expect(result).toEqual({ status: "added", trackId: winnerId, created: false });
    } finally {
      txSpy.mockRestore();
    }

    const catalog = await catalogFor(id);
    expect(catalog).toHaveLength(1);
    expect(catalog[0]!.title).toBe("Winner's track");
    expect(await prisma.archiveJob.count({ where: { trackId: winnerId } })).toBe(1);
    expect(catalog[0]!.userTracks).toEqual([
      expect.objectContaining({ userId: user.id, isActive: true }),
    ]);
  });

  test("two users adding the same new video at once get one Track and one ArchiveJob", async () => {
    const users = await Promise.all(
      [1, 2, 3].map(() => prisma.user.create({ data: createUser() })),
    );
    const id = newVideoId();
    detailsMock.mockImplementation(async (videoId) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return video(videoId);
    });

    const results = await Promise.all(
      users.map((u) => addYouTubeVideoToLibrary({ userId: u.id, videoId: id })),
    );
    for (const r of results) expect(r.status).toBe("added");
    const trackIds = new Set(results.map((r) => (r.status === "added" ? r.trackId : null)));
    expect(trackIds.size).toBe(1);

    const catalog = await catalogFor(id);
    expect(catalog).toHaveLength(1);
    expect(catalog[0]!.userTracks).toHaveLength(users.length);
    expect(await prisma.archiveJob.count({ where: { trackId: catalog[0]!.id } })).toBe(1);
  });

  test("a thumbnail that cannot be stored leaves the new Track without a cover but still added", async () => {
    const user = await prisma.user.create({ data: createUser() });

    // Download gives nothing (bad status, not an image, too large...).
    const unreachable = newVideoId();
    downloadMock.mockResolvedValueOnce(null);
    const first = await addYouTubeVideoToLibrary({ userId: user.id, videoId: unreachable });
    expect(first).toMatchObject({ status: "added", created: true });
    expect(coverMock).not.toHaveBeenCalled();

    // Storing the cover throws (sharp or object storage down).
    const broken = newVideoId();
    consoleWarn.mockImplementation(() => {});
    coverMock.mockRejectedValueOnce(new Error("storage down"));
    const second = await addYouTubeVideoToLibrary({ userId: user.id, videoId: broken });
    expect(second).toMatchObject({ status: "added", created: true });
    expect(consoleWarn).toHaveBeenCalled();

    for (const id of [unreachable, broken]) {
      const [track] = await catalogFor(id);
      expect(track!.coverImageId).toBeNull();
      expect(track!.archiveJob).toMatchObject({ status: "pending" });
      expect(track!.userTracks).toEqual([
        expect.objectContaining({ userId: user.id, isActive: true }),
      ]);
    }
  });

  test("refusals and YouTube failures write nothing and are not cached", async () => {
    const user = await prisma.user.create({ data: createUser() });
    const tracksBefore = await prisma.track.count();

    // Downloads off: refused before any lookup, even for a valid id.
    vi.stubEnv("AUDIO_ARCHIVE_ENABLED", "false");
    expect(await addYouTubeVideoToLibrary({ userId: user.id, videoId: newVideoId() })).toEqual({
      status: "disabled",
    });
    vi.stubEnv("AUDIO_ARCHIVE_ENABLED", "true");

    for (const bad of [
      "",
      "short",
      "dQw4w9WgXcQx",
      "dQw4w9WgX!Q",
      "https://youtu.be/dQw4w9WgXcQ",
    ]) {
      expect(await addYouTubeVideoToLibrary({ userId: user.id, videoId: bad })).toEqual({
        status: "invalid",
      });
    }
    expect(detailsMock).not.toHaveBeenCalled();

    // Gone video: not-found, not cached (the next add asks YouTube again).
    const goneId = newVideoId();
    detailsMock.mockRejectedValueOnce(new YouTubeNotFoundError("Video"));
    expect(await addYouTubeVideoToLibrary({ userId: user.id, videoId: goneId })).toEqual({
      status: "not-found",
    });
    detailsMock.mockRejectedValueOnce(new YouTubeQuotaError());
    expect(await addYouTubeVideoToLibrary({ userId: user.id, videoId: goneId })).toEqual({
      status: "limit-reached",
      reason: "quota",
    });
    detailsMock.mockRejectedValueOnce(new YouTubeNetworkError());
    expect(await addYouTubeVideoToLibrary({ userId: user.id, videoId: goneId })).toEqual({
      status: "unavailable",
    });
    consoleError.mockImplementation(() => {});
    detailsMock.mockRejectedValueOnce(new Error("boom"));
    expect(await addYouTubeVideoToLibrary({ userId: user.id, videoId: goneId })).toEqual({
      status: "unavailable",
    });
    expect(consoleError).toHaveBeenCalled();
    expect(detailsMock).toHaveBeenCalledTimes(4);

    expect(await prisma.track.count()).toBe(tracksBefore);
    expect(await prisma.userTrack.count({ where: { userId: user.id } })).toBe(0);
    expect(tickMock).not.toHaveBeenCalled();

    // Once YouTube answers, the same id is added normally.
    expect(await addYouTubeVideoToLibrary({ userId: user.id, videoId: goneId })).toMatchObject({
      status: "added",
      created: true,
    });
  });
});
