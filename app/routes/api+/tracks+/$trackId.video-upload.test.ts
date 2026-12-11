import { parseString } from "set-cookie-parser";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { KARAOKE_LOCK_TYPE } from "#app/features/karaoke-generation/versions.server.ts";
import {
  beginAttach,
  endAttach,
  isAttachRunning,
} from "#app/features/track-video/track-editor-video.server.ts";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { acquireLock } from "#app/utils/locks.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";

const mocks = vi.hoisted(() => ({ ingest: vi.fn() }));
vi.mock("#app/features/track-video/ingest-video.server.ts", async (orig) => ({
  ...(await orig<typeof import("#app/features/track-video/ingest-video.server.ts")>()),
  ingestTrackVideoFromPath: mocks.ingest,
}));

import { action } from "./$trackId.video-upload.tsx";

beforeEach(() => {
  mocks.ingest.mockReset();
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
afterEach(() => {
  delete process.env.VIDEO_UPLOAD_MAX_BYTES;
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
  return new URLSearchParams({ [parsed.name]: parsed.value }).toString();
}

async function upload(cookie: string, trackId: string, bytes = Buffer.from("not really a video")) {
  const form = new FormData();
  form.append("videoFile", new File([new Uint8Array(bytes)], "clip.mp4", { type: "video/mp4" }));
  const r = (await action({
    request: new Request(`http://localhost/api/tracks/${trackId}/video-upload`, {
      method: "POST",
      headers: { cookie },
      body: form,
    }),
    params: { trackId },
    context: {},
  } as never).catch((e: unknown) => e)) as { data?: any; init?: { status?: number } } | Response;
  if (r instanceof Response) return { status: r.status, body: (await r.json()) as any };
  return { status: r.init?.status ?? 200, body: r.data as any };
}

async function withVideo(trackId: string) {
  const service = await prisma.service.findUniqueOrThrow({ where: { name: "local" } });
  return prisma.trackVideoFile.create({
    data: { trackId, serviceId: service.id, objectKey: `video/old-${trackId}.mp4`, format: "mp4" },
  });
}

describe("track editor video upload", () => {
  test("a listener gets 403 and the video is unchanged", async () => {
    const cookie = await createSessionCookie([]);
    const track = await createTrack("T");
    const video = await withVideo(track.id);
    expect((await upload(cookie, track.id)).status).toBe(403);
    expect(mocks.ingest).not.toHaveBeenCalled();
    expect(await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } })).toEqual(video);
  });

  test("attaches, then replaces, recording each in History and freeing the attach slot", async () => {
    const cookie = await createSessionCookie();
    const track = await createTrack("T");
    expect(await upload(cookie, track.id)).toMatchObject({
      status: 200,
      body: { ok: true, change: "attached", video: { format: "mp4" } },
    });
    expect(mocks.ingest).toHaveBeenCalledWith(
      expect.objectContaining({ trackId: track.id, fileName: "clip.mp4" }),
    );
    expect((await upload(cookie, track.id)).body.change).toBe("replaced");
    expect(isAttachRunning(track.id)).toBe(false);
    expect(
      await prisma.trackEdit.findMany({
        where: { trackId: track.id },
        orderBy: { editedAt: "asc" },
        select: { videoChange: true, comment: true },
      }),
    ).toEqual([
      { videoChange: "attached", comment: "MP4 · 48.2 MB" },
      { videoChange: "replaced", comment: "MP4 · 48.2 MB" },
    ]);
  });

  test("too large, unreadable, locked or busy: refused and nothing changes", async () => {
    const cookie = await createSessionCookie();
    const track = await createTrack("T");
    const video = await withVideo(track.id);

    process.env.VIDEO_UPLOAD_MAX_BYTES = "1000";
    expect(await upload(cookie, track.id, Buffer.alloc(2000))).toMatchObject({
      status: 413,
      body: { code: "too_large" },
    });
    delete process.env.VIDEO_UPLOAD_MAX_BYTES;
    expect(mocks.ingest).not.toHaveBeenCalled();

    const { VideoIngestError } = await import("#app/features/track-video/ingest-video.server.ts");
    mocks.ingest.mockRejectedValueOnce(new VideoIngestError("bad", "invalid_media"));
    expect(await upload(cookie, track.id)).toMatchObject({
      status: 400,
      body: { code: "invalid_media" },
    });

    expect(beginAttach(track.id)).toBe(true);
    try {
      expect(await upload(cookie, track.id)).toMatchObject({
        status: 409,
        body: { code: "attach_running" },
      });
    } finally {
      endAttach(track.id);
    }

    const other = await prisma.user.create({ select: { id: true }, data: createUser() });
    expect(await acquireLock(KARAOKE_LOCK_TYPE, track.id, other.id)).toBeTruthy();
    expect(await upload(cookie, track.id)).toMatchObject({
      status: 409,
      body: { code: "karaoke_locked" },
    });

    expect(mocks.ingest).toHaveBeenCalledTimes(1);
    expect(isAttachRunning(track.id)).toBe(false);
    expect(await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } })).toEqual(video);
    expect(await prisma.trackEdit.count({ where: { trackId: track.id } })).toBe(0);
  });
});
