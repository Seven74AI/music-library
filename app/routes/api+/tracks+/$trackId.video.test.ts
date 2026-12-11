import { existsSync } from "node:fs";
import { parseString } from "set-cookie-parser";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { KARAOKE_LOCK_TYPE } from "#app/features/karaoke-generation/versions.server.ts";
import { beginAttach, endAttach } from "#app/features/track-video/track-editor-video.server.ts";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { acquireLock } from "#app/utils/locks.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";

const mocks = vi.hoisted(() => ({
  fetchYoutubeVideo: vi.fn(),
  ingest: vi.fn(),
  deleteFile: vi.fn(),
}));
vi.mock("#app/features/track-video/youtube-video.server.ts", () => ({
  fetchYoutubeVideo: mocks.fetchYoutubeVideo,
}));
vi.mock("#app/features/track-video/ingest-video.server.ts", async (orig) => ({
  ...(await orig<typeof import("#app/features/track-video/ingest-video.server.ts")>()),
  ingestTrackVideoFromPath: mocks.ingest,
}));
vi.mock("#app/utils/storage.server.ts", async (orig) => ({
  ...(await orig<typeof import("#app/utils/storage.server.ts")>()),
  deleteFile: mocks.deleteFile,
}));

import { action, loader } from "./$trackId.video.tsx";

const ID = "dQw4w9WgXcQ";
const CANONICAL = `https://www.youtube.com/watch?v=${ID}`;

beforeEach(() => {
  mocks.fetchYoutubeVideo.mockReset();
  mocks.ingest.mockReset();
  mocks.deleteFile.mockReset();
  mocks.deleteFile.mockResolvedValue(undefined);
  mocks.fetchYoutubeVideo.mockImplementation(async (_url: string, opts: { outputDir: string }) => ({
    ok: true,
    filePath: `${opts.outputDir}/${ID}.mp4`,
  }));
  // Stand-in for ingest: upsert the track's single row in place, as the real one does.
  mocks.ingest.mockImplementation(async ({ trackId }: { trackId: string }) => {
    const service = await prisma.service.findUniqueOrThrow({ where: { name: "local" } });
    const fields = {
      serviceId: service.id,
      objectKey: `video/new-${trackId}.mp4`,
      format: "mp4",
      fileSize: Math.round(48.2 * 1024 * 1024),
    };
    const videoFile = await prisma.trackVideoFile.upsert({
      where: { trackId },
      create: { trackId, ...fields },
      update: fields,
    });
    return { videoFile, transcoded: false };
  });
});

async function createSessionCookie(roles: string[] = ["curator"]) {
  for (const name of roles) {
    await prisma.role.upsert({ where: { name }, update: {}, create: { name, description: name } });
  }
  const user = await prisma.user.create({
    select: { id: true },
    data: { ...createUser(), roles: { connect: roles.map((name) => ({ name })) } },
  });
  const session = await prisma.session.create({
    select: { id: true },
    data: { expirationDate: getSessionExpirationDate(), userId: user.id },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return {
    userId: user.id,
    cookie: new URLSearchParams({ [parsed.name]: parsed.value }).toString(),
  };
}

async function unwrap(promise: Promise<unknown>) {
  const r = (await promise.catch((e: unknown) => e)) as
    | { data?: any; init?: { status?: number } }
    | Response;
  if (r instanceof Response) return { status: r.status, body: (await r.json()) as any };
  return { status: r.init?.status ?? 200, body: r.data as any };
}

function post(cookie: string, trackId: string, fields: Record<string, string>) {
  return unwrap(
    action({
      request: new Request(`http://localhost/api/tracks/${trackId}/video`, {
        method: "POST",
        headers: { cookie },
        body: new URLSearchParams(fields),
      }),
      params: { trackId },
      context: {},
    } as never),
  );
}

function getState(cookie: string, trackId: string) {
  return unwrap(
    loader({
      request: new Request(`http://localhost/api/tracks/${trackId}/video`, { headers: { cookie } }),
      params: { trackId },
      context: {},
    } as never),
  );
}

async function withVideo(trackId: string, objectKey = `video/old-${trackId}.mp4`) {
  const service = await prisma.service.findUniqueOrThrow({ where: { name: "local" } });
  return prisma.trackVideoFile.create({
    data: { trackId, serviceId: service.id, objectKey, format: "mp4", fileSize: 1024 * 1024 },
  });
}

function historyOf(trackId: string) {
  return prisma.trackEdit.findMany({
    where: { trackId },
    orderBy: { editedAt: "asc" },
    select: { videoChange: true, comment: true, title: true },
  });
}

describe("track editor video routes (curators only)", () => {
  test("a listener gets 403 on the state and on every change; the video is unchanged", async () => {
    const { cookie } = await createSessionCookie([]);
    const track = await createTrack("T");
    const video = await withVideo(track.id);
    expect((await getState(cookie, track.id)).status).toBe(403);
    const changes: Array<Record<string, string>> = [
      { intent: "attach-youtube", url: CANONICAL },
      { intent: "attach-own-youtube" },
      { intent: "remove" },
    ];
    for (const fields of changes) {
      expect((await post(cookie, track.id, fields)).status).toBe(403);
    }
    expect(await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } })).toEqual(video);
    expect(mocks.fetchYoutubeVideo).not.toHaveBeenCalled();
    expect(await historyOf(track.id)).toEqual([]);
  });

  test("YouTube link: refuses non-YouTube links, normalises variants, attaches then replaces", async () => {
    const { cookie } = await createSessionCookie(["admin"]);
    const track = await createTrack("Song");

    const state0 = await getState(cookie, track.id);
    expect(state0.status).toBe(200);
    expect(state0.body).toMatchObject({
      hasVideo: false,
      karaokeVersionCount: 0,
      attachRunning: false,
      ownYoutubeUrl: null,
    });

    const refused = await post(cookie, track.id, {
      intent: "attach-youtube",
      url: "https://vimeo.com/1",
    });
    expect(refused).toMatchObject({ status: 400, body: { ok: false, code: "not_youtube" } });
    expect(mocks.fetchYoutubeVideo).not.toHaveBeenCalled();

    const attached = await post(cookie, track.id, {
      intent: "attach-youtube",
      url: `https://youtu.be/${ID}`,
    });
    expect(attached).toMatchObject({
      status: 200,
      body: { ok: true, change: "attached", video: { format: "mp4" } },
    });
    const outputDir = mocks.fetchYoutubeVideo.mock.calls[0]![1].outputDir as string;
    expect(mocks.fetchYoutubeVideo.mock.calls[0]![0]).toBe(CANONICAL);
    expect(existsSync(outputDir)).toBe(false);

    for (const url of [
      `www.youtube.com/watch?v=${ID}&t=3`,
      `https://m.youtube.com/watch?v=${ID}`,
    ]) {
      const res = await post(cookie, track.id, { intent: "attach-youtube", url });
      expect(res.body).toMatchObject({ ok: true, change: "replaced" });
      expect(mocks.fetchYoutubeVideo).toHaveBeenLastCalledWith(CANONICAL, expect.anything());
    }

    expect((await getState(cookie, track.id)).body).toMatchObject({
      hasVideo: true,
      format: "mp4",
      fileSize: Math.round(48.2 * 1024 * 1024),
    });
    expect(await historyOf(track.id)).toEqual([
      { videoChange: "attached", comment: "MP4 · 48.2 MB", title: "Song" },
      { videoChange: "replaced", comment: "MP4 · 48.2 MB", title: "Song" },
      { videoChange: "replaced", comment: "MP4 · 48.2 MB", title: "Song" },
    ]);
  });

  test("YouTube failures and unreadable media leave the old video and History unchanged", async () => {
    const { cookie } = await createSessionCookie();
    const track = await createTrack("T");
    const video = await withVideo(track.id);

    mocks.fetchYoutubeVideo.mockResolvedValueOnce({ ok: false, error: "ERROR: Video unavailable" });
    expect(
      await post(cookie, track.id, { intent: "attach-youtube", url: CANONICAL }),
    ).toMatchObject({ status: 502, body: { code: "youtube_unavailable" } });
    mocks.fetchYoutubeVideo.mockResolvedValueOnce({
      ok: false,
      error: "ERROR: This content is blocked in your country",
    });
    expect(
      (await post(cookie, track.id, { intent: "attach-youtube", url: CANONICAL })).body.code,
    ).toBe("youtube_unavailable");
    mocks.fetchYoutubeVideo.mockResolvedValueOnce({
      ok: false,
      error: "YouTube video fetch is disabled in mocks mode",
    });
    expect(
      (await post(cookie, track.id, { intent: "attach-youtube", url: CANONICAL })).body.code,
    ).toBe("youtube_failed");

    const { VideoIngestError } = await import("#app/features/track-video/ingest-video.server.ts");
    mocks.ingest.mockRejectedValueOnce(new VideoIngestError("bad", "invalid_media"));
    expect(
      await post(cookie, track.id, { intent: "attach-youtube", url: CANONICAL }),
    ).toMatchObject({ status: 400, body: { code: "invalid_media" } });

    expect(await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } })).toEqual(video);
    expect(await historyOf(track.id)).toEqual([]);
    expect((await getState(cookie, track.id)).body.attachRunning).toBe(false);
  });

  test("own YouTube video: offered only with a usable link, fetched with the canonical URL", async () => {
    const { cookie } = await createSessionCookie();
    const track = await createTrack("T");
    for (const serviceUrl of ["", null]) {
      await prisma.track.update({ where: { id: track.id }, data: { serviceUrl } });
      expect((await getState(cookie, track.id)).body.ownYoutubeUrl).toBeNull();
      expect(await post(cookie, track.id, { intent: "attach-own-youtube" })).toMatchObject({
        status: 400,
        body: { code: "no_youtube_link" },
      });
    }
    expect(mocks.fetchYoutubeVideo).not.toHaveBeenCalled();

    await prisma.track.update({
      where: { id: track.id },
      data: { serviceUrl: `https://youtube.com/watch?v=${ID}` },
    });
    expect((await getState(cookie, track.id)).body.ownYoutubeUrl).toBe(CANONICAL);
    expect((await post(cookie, track.id, { intent: "attach-own-youtube" })).body).toMatchObject({
      ok: true,
      change: "attached",
    });
    expect(mocks.fetchYoutubeVideo).toHaveBeenCalledWith(CANONICAL, expect.anything());
  });

  test("locks and a running attach refuse every change; the karaoke lock is never taken", async () => {
    const { cookie, userId } = await createSessionCookie();
    const other = await prisma.user.create({ select: { id: true }, data: createUser() });

    const karaokeTrack = await createTrack("K");
    await withVideo(karaokeTrack.id);
    expect(await acquireLock(KARAOKE_LOCK_TYPE, karaokeTrack.id, other.id)).toBeTruthy();
    for (const fields of [
      { intent: "attach-youtube", url: CANONICAL },
      { intent: "remove" },
    ] as Array<Record<string, string>>) {
      expect(await post(cookie, karaokeTrack.id, fields)).toMatchObject({
        status: 409,
        body: { code: "karaoke_locked" },
      });
    }

    const lockedTrack = await createTrack("L");
    expect(await acquireLock("track", lockedTrack.id, other.id)).toBeTruthy();
    expect(
      await post(cookie, lockedTrack.id, { intent: "attach-youtube", url: CANONICAL }),
    ).toMatchObject({ status: 409, body: { code: "track_locked" } });

    const busyTrack = await createTrack("B");
    await withVideo(busyTrack.id);
    expect(beginAttach(busyTrack.id)).toBe(true);
    try {
      expect((await getState(cookie, busyTrack.id)).body.attachRunning).toBe(true);
      for (const fields of [
        { intent: "attach-youtube", url: CANONICAL },
        { intent: "remove" },
      ] as Array<Record<string, string>>) {
        expect(await post(cookie, busyTrack.id, fields)).toMatchObject({
          status: 409,
          body: { code: "attach_running" },
        });
      }
    } finally {
      endAttach(busyTrack.id);
    }
    expect(mocks.fetchYoutubeVideo).not.toHaveBeenCalled();
    expect(await prisma.trackVideoFile.count({ where: { trackId: busyTrack.id } })).toBe(1);

    // Nobody holds the karaoke lock: the change goes through without taking it.
    const freeTrack = await createTrack("F");
    expect(
      (await post(cookie, freeTrack.id, { intent: "attach-youtube", url: CANONICAL })).status,
    ).toBe(200);
    expect(
      await prisma.editLock.count({
        where: { entityId: freeTrack.id, entityType: KARAOKE_LOCK_TYPE, lockedBy: userId },
      }),
    ).toBe(0);
  });

  test("remove: versions lose their video, a shared object survives, History records it", async () => {
    const { cookie } = await createSessionCookie();
    const track = await createTrack("Song");
    const sharedKey = `video/shared-${track.id}.mp4`;
    const video = await withVideo(track.id, sharedKey);
    const otherTrack = await createTrack("Other");
    await withVideo(otherTrack.id, sharedKey);
    const version = await prisma.trackKaraokeVersion.create({
      data: {
        trackId: track.id,
        language: "en",
        source: "paste",
        lyricsText: "",
        lines: "[]",
        videoFileId: video.id,
      },
    });
    expect((await getState(cookie, track.id)).body.karaokeVersionCount).toBe(1);

    expect(await post(cookie, track.id, { intent: "remove" })).toMatchObject({
      status: 200,
      body: { ok: true, change: "removed" },
    });
    expect(await prisma.trackVideoFile.count({ where: { trackId: track.id } })).toBe(0);
    expect(
      (await prisma.trackKaraokeVersion.findUniqueOrThrow({ where: { id: version.id } }))
        .videoFileId,
    ).toBeNull();
    expect(mocks.deleteFile).not.toHaveBeenCalled();
    expect(await historyOf(track.id)).toEqual([
      { videoChange: "removed", comment: "MP4 · 1.0 MB", title: "Song" },
    ]);

    expect(await post(cookie, track.id, { intent: "remove" })).toMatchObject({
      status: 404,
      body: { code: "no_video" },
    });

    // Re-attaching does not re-point the versions.
    await post(cookie, track.id, { intent: "attach-youtube", url: CANONICAL });
    expect(
      (await prisma.trackKaraokeVersion.findUniqueOrThrow({ where: { id: version.id } }))
        .videoFileId,
    ).toBeNull();

    // The last row using a key: removing deletes the stored object.
    await post(cookie, otherTrack.id, { intent: "remove" });
    expect(mocks.deleteFile).toHaveBeenCalledWith(sharedKey);
  });
});
