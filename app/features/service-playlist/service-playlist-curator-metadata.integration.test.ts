import { beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "#app/utils/db.server";
import { createUser } from "#tests/db-utils";
import { type ArchiveEnqueueAdapter } from "./archive-enqueue-adapter.server";
import { createServicePlaylistService } from "./service-playlist.server";

const { mockGetPlaylist, mockGetPlaylistItems, mockCheckVideosExist, mockResolveToken } =
  vi.hoisted(() => ({
    mockGetPlaylist: vi.fn(),
    mockGetPlaylistItems: vi.fn(),
    mockCheckVideosExist: vi.fn(),
    mockResolveToken: vi.fn(),
  }));

vi.mock("#app/features/service-connection/service-connection.server", () => ({
  resolveServiceAccessToken: mockResolveToken,
}));

vi.mock("#app/utils/youtube.server", () => ({
  createYouTubeService: vi.fn(() => ({
    getPlaylist: mockGetPlaylist,
    getPlaylistItems: mockGetPlaylistItems,
    checkVideosExist: mockCheckVideosExist,
  })),
}));

const ytItem = (id: string, videoId: string, title: string, channel: string) => ({
  id,
  snippet: {
    title,
    resourceId: { videoId },
    videoOwnerChannelTitle: channel,
  },
  contentDetails: { videoPublishedAt: "2019-05-01T00:00:00Z" },
});

function recordingArchiveAdapter() {
  const calls: string[][] = [];
  const adapter: ArchiveEnqueueAdapter = {
    async enqueueArchiveJobs(_tx, trackIds) {
      calls.push(trackIds);
      return false;
    },
  };
  return { adapter, calls };
}

describe("playlist sync and curator-edited Track metadata", () => {
  let userId: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    await prisma.servicePlaylistTrack.deleteMany();
    await prisma.servicePlaylist.deleteMany();
    await prisma.track.deleteMany();
    await prisma.connection.deleteMany();
    await prisma.user.deleteMany();
    userId = (await prisma.user.create({ data: createUser() })).id;
    mockResolveToken.mockResolvedValue({ access_token: "token" });
    mockGetPlaylist.mockResolvedValue({
      id: "PLcurated",
      snippet: { title: "Curated", channelId: "c", channelTitle: "C", thumbnails: {} },
      contentDetails: { itemCount: 0 },
    });
    mockCheckVideosExist.mockResolvedValue(new Set<string>());
  });

  test("a new video is created with the raw YouTube title and channel as artist", async () => {
    const { adapter, calls } = recordingArchiveAdapter();
    const service = createServicePlaylistService({ archiveEnqueueAdapter: adapter });
    mockGetPlaylistItems.mockResolvedValue([
      ytItem("pi-1", "vid-new0001", "Band - Song (Official Video) [HD]", "Band VEVO"),
    ]);

    const result = await service.syncServicePlaylist("youtube", "PLcurated", userId);

    expect(result.success).toBe(true);
    const track = await prisma.track.findFirstOrThrow({
      where: { externalId: "vid-new0001" },
      include: { artist: true },
    });
    expect(track.title).toBe("Band - Song (Official Video) [HD]");
    expect(track.artist?.name).toBe("Band VEVO");
    expect(track.releaseDate?.toISOString()).toBe("2019-05-01T00:00:00.000Z");
    expect(track.serviceUrl).toBe("https://youtube.com/watch?v=vid-new0001");
    expect(calls.flat()).toContain(track.id);
  });

  test("re-syncing leaves a curator-edited title, artist and duration unchanged and still enqueues the audio", async () => {
    const { adapter, calls } = recordingArchiveAdapter();
    const service = createServicePlaylistService({ archiveEnqueueAdapter: adapter });
    mockGetPlaylistItems.mockResolvedValue([
      ytItem("pi-1", "vid-edit001", "Band - Song (Official Video) [HD]", "Band VEVO"),
    ]);
    const first = await service.syncServicePlaylist("youtube", "PLcurated", userId);
    expect(first.success).toBe(true);

    const created = await prisma.track.findFirstOrThrow({ where: { externalId: "vid-edit001" } });
    const curatorArtist = await prisma.artist.create({
      data: { name: "Band", normalizedName: "band" },
    });
    const curatorReleaseDate = new Date("2001-01-01T00:00:00Z");
    await prisma.track.update({
      where: { id: created.id },
      data: {
        title: "Song",
        artistId: curatorArtist.id,
        duration: 215,
        releaseDate: curatorReleaseDate,
      },
    });
    calls.length = 0;

    // YouTube now reports different metadata for the same video.
    mockGetPlaylistItems.mockResolvedValue([
      ytItem("pi-1", "vid-edit001", "Band - Song (Remastered 4K)", "Some Reupload Channel"),
    ]);
    const second = await service.syncServicePlaylist("youtube", first.playlistId!, userId);

    expect(second.success).toBe(true);
    const after = await prisma.track.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.title).toBe("Song");
    expect(after.artistId).toBe(curatorArtist.id);
    expect(after.duration).toBe(215);
    expect(after.releaseDate?.toISOString()).toBe(curatorReleaseDate.toISOString());
    expect(after.serviceUrl).toBe("https://youtube.com/watch?v=vid-edit001");
    expect(await prisma.track.count({ where: { externalId: "vid-edit001" } })).toBe(1);
    // The track still has no audio, so sync still hands it to the archive enqueue.
    expect(calls.flat()).toContain(created.id);
  });
});
