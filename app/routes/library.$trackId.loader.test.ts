import { describe, expect, test, vi, beforeEach } from "vitest";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { loader } from "./library.$trackId.tsx";

vi.mock("#app/utils/auth.server.ts", () => ({
  requireUserId: vi.fn(),
}));

describe("library.$trackId loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("omits audio file object keys but reports the audio file when the viewer does not own the track", async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const user = await prisma.user.create({
      data: {
        email: `lib-detail-${suffix}@test.com`,
        username: `lib-detail-${suffix}`,
      },
    });
    const service = await prisma.service.create({
      data: {
        name: `lib-detail-svc-${suffix}`,
        displayName: "Detail Test",
        baseUrl: "https://example.com",
      },
    });
    const artist = await prisma.artist.create({
      data: {
        name: "Detail Artist",
        normalizedName: `detail artist ${suffix}`,
      },
    });
    const track = await prisma.track.create({
      data: {
        title: "Unowned Detail Track",
        externalId: `ext-${suffix}`,
        serviceId: service.id,
        artistId: artist.id,
        audioFiles: {
          create: {
            serviceId: service.id,
            objectKey: `audio/tracks/${service.name}/${suffix}.mp3`,
            format: "mp3",
          },
        },
      },
    });

    vi.mocked(requireUserId).mockResolvedValue(user.id);

    const response = await loader({
      request: new Request(`http://localhost/library/${track.id}`),
      params: { trackId: track.id },
    } as never);

    const payload = (response as { data: unknown }).data as {
      track: { audioFiles: Array<{ objectKey?: string }> };
      isInUserLibrary: boolean;
      hasAudioFile: boolean;
    };

    expect(payload.isInUserLibrary).toBe(false);
    expect(payload.track.audioFiles).toEqual([]);
    // The page tells "add it to play it" apart from "no audio yet".
    expect(payload.hasAudioFile).toBe(true);
  });

  test("reports no audio file for a track without one, and 404 for an unknown id", async () => {
    const { listener, createTrack } = await createHistoryFixture();
    const silent = await createTrack("No audio");
    vi.mocked(requireUserId).mockResolvedValue(listener.id);

    const response = await loader({
      request: new Request(`http://localhost/library/${silent.id}`),
      params: { trackId: silent.id },
    } as never);
    expect((response as { data: { hasAudioFile: boolean } }).data.hasAudioFile).toBe(false);
    expect((response as { data: { hasVideo: boolean } }).data.hasVideo).toBe(false);
    // No job: neither processing nor unavailable ("failed" is never inferred from no file).
    expect(response).toMatchObject({
      data: { archiveJobStatus: null, audioProcessing: false, audioUnavailable: false },
    });

    // A queued or running ArchiveJob with no file yet: the page shows "processing".
    type ArchiveState = {
      data: {
        isInUserLibrary: boolean;
        archiveJobStatus: string | null;
        audioProcessing: boolean;
        audioUnavailable: boolean;
        audioRetryable: boolean;
      };
    };
    const loadArchiveState = async () =>
      (
        (await loader({
          request: new Request(`http://localhost/library/${silent.id}`),
          params: { trackId: silent.id },
        } as never)) as ArchiveState
      ).data;
    await prisma.archiveJob.create({ data: { trackId: silent.id, status: "pending" } });
    expect(await loadArchiveState()).toMatchObject({
      archiveJobStatus: "pending",
      audioProcessing: true,
      audioUnavailable: false,
    });
    await prisma.archiveJob.update({
      where: { trackId: silent.id },
      data: { status: "processing" },
    });
    expect(await loadArchiveState()).toMatchObject({
      archiveJobStatus: "processing",
      audioProcessing: true,
    });
    // A failed job with no file: audio unavailable, not processing (gh-805). Reported before
    // the access filter, whether or not the listener has the track.
    const archiveEnabledBefore = process.env.AUDIO_ARCHIVE_ENABLED;
    process.env.AUDIO_ARCHIVE_ENABLED = "true";
    try {
      await prisma.archiveJob.update({
        where: { trackId: silent.id },
        // The worker's attempt was moments ago: Retry is still offered (no listener retry yet).
        data: { status: "failed", lastAttemptAt: new Date() },
      });
      expect(await loadArchiveState()).toMatchObject({
        isInUserLibrary: false,
        archiveJobStatus: "failed",
        audioProcessing: false,
        audioUnavailable: true,
        audioRetryable: true,
      });
      const userTrack = await prisma.userTrack.create({
        data: { userId: listener.id, trackId: silent.id },
      });
      expect(await loadArchiveState()).toMatchObject({
        isInUserLibrary: true,
        audioUnavailable: true,
        audioRetryable: true,
      });
      // Within an hour of a listener's retry the failure still shows, but a retry is not offered.
      await prisma.archiveJob.update({
        where: { trackId: silent.id },
        data: { listenerRetryAt: new Date(Date.now() - 5 * 60_000) },
      });
      expect(await loadArchiveState()).toMatchObject({
        isInUserLibrary: true,
        audioUnavailable: true,
        audioRetryable: false,
      });
      await prisma.userTrack.delete({ where: { id: userTrack.id } });
    } finally {
      if (archiveEnabledBefore === undefined) delete process.env.AUDIO_ARCHIVE_ENABLED;
      else process.env.AUDIO_ARCHIVE_ENABLED = archiveEnabledBefore;
    }
    // Once a file exists the track is never processing, whatever the job says.
    await prisma.archiveJob.update({ where: { trackId: silent.id }, data: { status: "pending" } });
    await prisma.trackAudioFile.create({
      data: {
        trackId: silent.id,
        serviceId: silent.serviceId,
        objectKey: `audio/tracks/local/${silent.id}.mp3`,
        format: "mp3",
      },
    });
    expect(await loadArchiveState()).toMatchObject({ audioProcessing: false });
    // Nor unavailable once a file exists, even if the job says failed.
    await prisma.archiveJob.update({ where: { trackId: silent.id }, data: { status: "failed" } });
    expect(await loadArchiveState()).toMatchObject({ audioUnavailable: false });
    await prisma.trackAudioFile.deleteMany({ where: { trackId: silent.id } });

    // A track video row: the page shows its Video section.
    await prisma.trackVideoFile.create({
      data: {
        trackId: silent.id,
        serviceId: silent.serviceId,
        objectKey: `video/tracks/local/${silent.id}.mp4`,
        mimeType: "video/mp4",
      },
    });
    const withVideo = await loader({
      request: new Request(`http://localhost/library/${silent.id}`),
      params: { trackId: silent.id },
    } as never);
    expect((withVideo as { data: { hasVideo: boolean } }).data.hasVideo).toBe(true);

    const missing = await loader({
      request: new Request("http://localhost/library/missing-track"),
      params: { trackId: "missing-track" },
    } as never).then(
      () => null,
      (error: unknown) => error,
    );
    expect(missing).toBeInstanceOf(Response);
    expect((missing as Response).status).toBe(404);
  });
});

async function createHistoryFixture() {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const [listener, other] = await Promise.all(
    ["a", "b"].map((who) =>
      prisma.user.create({
        data: { email: `hist-${who}-${suffix}@test.com`, username: `hist-${who}-${suffix}` },
      }),
    ),
  );
  const service = await prisma.service.create({
    data: {
      name: `hist-svc-${suffix}`,
      displayName: "History Test",
      baseUrl: "https://example.com",
    },
  });
  const artist = await prisma.artist.create({
    data: { name: "History Artist", normalizedName: `history artist ${suffix}` },
  });
  const createTrack = (title: string) =>
    prisma.track.create({
      data: {
        title,
        externalId: `ext-${title}-${suffix}`,
        serviceId: service.id,
        artistId: artist.id,
      },
    });
  return { listener: listener!, other: other!, createTrack };
}

async function loadHistory(userId: string, trackId: string) {
  vi.mocked(requireUserId).mockResolvedValue(userId);
  const response = await loader({
    request: new Request(`http://localhost/library/${trackId}`),
    params: { trackId },
  } as never);
  return (
    (response as { data: unknown }).data as {
      history: {
        playCount: number;
        lastPlayedAt: Date | null;
        addedAt: Date | null;
      };
    }
  ).history;
}

function playEvents(type: string, userId: string, trackId: string, dates: string[]) {
  return dates.map((createdAt) => ({ type, userId, trackId, createdAt: new Date(createdAt) }));
}

describe("library.$trackId loader containing playlists", () => {
  test("returns the listener's own playlists in the card shape: count and up to four covers", async () => {
    const { listener, other, createTrack } = await createHistoryFixture();
    const track = await createTrack("In playlists");
    const extras = await Promise.all(
      ["Extra 1", "Extra 2", "Extra 3", "Extra 4"].map((title) => createTrack(title)),
    );
    await prisma.userPlaylist.create({
      data: {
        ownerId: listener.id,
        title: "Road Trip",
        description: "Long drives",
        tracks: {
          create: [track, ...extras].map((t, position) => ({ trackId: t.id, position })),
        },
      },
    });
    await prisma.userPlaylist.create({
      data: {
        ownerId: other.id,
        title: "Theirs",
        tracks: { create: { trackId: track.id, position: 0 } },
      },
    });

    vi.mocked(requireUserId).mockResolvedValue(listener.id);
    const response = await loader({
      request: new Request(`http://localhost/library/${track.id}`),
      params: { trackId: track.id },
    } as never);
    const { containingPlaylists, canDownload } = (response as { data: unknown }).data as {
      canDownload: boolean;
      containingPlaylists: Array<{
        title: string;
        description: string | null;
        _count: { tracks: number };
        tracks: Array<{ track: { id: string; coverImage: { objectKey: string } | null } }>;
      }>;
    };

    expect(containingPlaylists).toHaveLength(1);
    const [playlist] = containingPlaylists;
    expect(playlist).toMatchObject({ title: "Road Trip", description: "Long drives" });
    expect(playlist!._count.tracks).toBe(5);
    expect(playlist!.tracks.map((row) => row.track.id)).toEqual(
      [track, ...extras.slice(0, 3)].map((t) => t.id),
    );
    expect(playlist!.tracks[0]!.track.coverImage).toBeNull();
    // Being in one of the listener's playlists still grants audio access.
    expect(canDownload).toBe(true);
  });
});

describe("library.$trackId loader history", () => {
  test("counts only the signed-in listener's completed plays, entry date and playlists", async () => {
    const { listener, other, createTrack } = await createHistoryFixture();
    const track = await createTrack("Played");

    await prisma.usageEvent.createMany({
      data: [
        ...playEvents("play_completed", listener.id, track.id, [
          "2024-03-01T10:00:00.000Z",
          "2024-03-05T18:30:00.000Z",
          "2024-03-02T09:00:00.000Z",
        ]),
        // A later start must not move last played or add a play.
        ...playEvents("play_started", listener.id, track.id, ["2024-03-09T00:00:00.000Z"]),
        ...playEvents("play_completed", other.id, track.id, [
          "2024-04-01T00:00:00.000Z",
          "2024-04-02T00:00:00.000Z",
          "2024-04-03T00:00:00.000Z",
          "2024-04-04T00:00:00.000Z",
          "2024-04-05T00:00:00.000Z",
        ]),
      ],
    });
    const entry = await prisma.userTrack.create({
      data: { userId: listener.id, trackId: track.id, createdAt: new Date("2024-01-02T00:00:00Z") },
    });
    for (const [ownerId, title] of [
      [listener.id, "Mine 1"],
      [listener.id, "Mine 2"],
      [other.id, "Theirs"],
    ] as const) {
      await prisma.userPlaylist.create({
        data: { ownerId, title, tracks: { create: { trackId: track.id, position: 0 } } },
      });
    }

    const history = await loadHistory(listener.id, track.id);
    expect(history.playCount).toBe(3);
    expect(history.lastPlayedAt).toEqual(new Date("2024-03-05T18:30:00.000Z"));
    expect(history.addedAt).toEqual(entry.createdAt);
    // The playlist count is not part of the history: "In your playlists" lists them.
    expect(history).not.toHaveProperty("playlistCount");

    const otherHistory = await loadHistory(other.id, track.id);
    expect(otherHistory.playCount).toBe(5);
    expect(otherHistory.addedAt).toBeNull();
  });

  test("reports no plays from starts alone and no added date outside the library", async () => {
    const { listener, createTrack } = await createHistoryFixture();
    const startedOnly = await createTrack("Started only");
    const removed = await createTrack("Removed");

    await prisma.usageEvent.createMany({
      data: playEvents("play_started", listener.id, startedOnly.id, [
        "2024-05-01T00:00:00.000Z",
        "2024-05-02T00:00:00.000Z",
      ]),
    });
    await prisma.userTrack.create({
      data: { userId: listener.id, trackId: removed.id, isActive: false, deletedAt: new Date() },
    });

    expect(await loadHistory(listener.id, startedOnly.id)).toEqual({
      playCount: 0,
      lastPlayedAt: null,
      addedAt: null,
    });
    expect((await loadHistory(listener.id, removed.id)).addedAt).toBeNull();
  });
});

describe("library.$trackId loader karaoke", () => {
  async function loadKaraoke(userId: string, trackId: string) {
    vi.mocked(requireUserId).mockResolvedValue(userId);
    const response = await loader({
      request: new Request(`http://localhost/library/${trackId}`),
      params: { trackId },
    } as never);
    const payload = (response as { data: unknown }).data as {
      hasCurrentKaraoke: boolean;
      karaokeVersionId: string | null;
    };
    return { hasCurrentKaraoke: payload.hasCurrentKaraoke, editor: payload.karaokeVersionId };
  }

  function createVersion(trackId: string) {
    return prisma.trackKaraokeVersion.create({
      data: { trackId, language: "en", source: "paste", lyricsText: "La", lines: "[]" },
    });
  }

  test("has current karaoke only when a version is set as current", async () => {
    const { listener, createTrack } = await createHistoryFixture();
    const none = await createTrack("No karaoke");
    const draftOnly = await createTrack("Versions, none current");
    const withCurrent = await createTrack("Current karaoke");

    const draft = await createVersion(draftOnly.id);
    await prisma.trackKaraoke.create({ data: { trackId: draftOnly.id } });
    const current = await createVersion(withCurrent.id);
    await prisma.trackKaraoke.create({
      data: { trackId: withCurrent.id, currentVersionId: current.id },
    });

    expect(await loadKaraoke(listener.id, none.id)).toEqual({
      hasCurrentKaraoke: false,
      editor: null,
    });
    // The editor still opens the newest version from ⋯ (Edit karaoke).
    expect(await loadKaraoke(listener.id, draftOnly.id)).toEqual({
      hasCurrentKaraoke: false,
      editor: draft.id,
    });
    expect(await loadKaraoke(listener.id, withCurrent.id)).toEqual({
      hasCurrentKaraoke: true,
      editor: current.id,
    });
  });
});
