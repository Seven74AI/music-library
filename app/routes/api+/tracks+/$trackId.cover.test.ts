import { parseString } from "set-cookie-parser";
import sharp from "sharp";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  beginCoverAttach,
  endCoverAttach,
  isCoverAttachRunning,
} from "#app/features/track-cover/track-editor-cover.server.ts";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { acquireLock } from "#app/utils/locks.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";

const mocks = vi.hoisted(() => ({
  metadata: vi.fn(),
  download: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
}));
vi.mock("#app/features/youtube-search/youtube-video-cache.server.ts", () => ({
  getYouTubeVideoMetadata: mocks.metadata,
}));
vi.mock("#app/utils/cover-management.server.ts", async (orig) => ({
  ...(await orig<typeof import("#app/utils/cover-management.server.ts")>()),
  downloadExternalImage: mocks.download,
}));
vi.mock("#app/utils/storage.server.ts", async (orig) => ({
  ...(await orig<typeof import("#app/utils/storage.server.ts")>()),
  uploadFile: mocks.uploadFile,
  deleteFile: mocks.deleteFile,
}));

import { action, loader } from "./$trackId.cover.tsx";

const ID = "dQw4w9WgXcQ";
const THUMB = `https://i.ytimg.com/vi/${ID}/maxresdefault.jpg`;

function image(color: string, width = 64, height = 36) {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer();
}

beforeEach(async () => {
  mocks.metadata.mockReset();
  mocks.download.mockReset();
  mocks.uploadFile.mockReset();
  mocks.deleteFile.mockReset();
  mocks.uploadFile.mockResolvedValue(undefined);
  mocks.deleteFile.mockResolvedValue(undefined);
  mocks.metadata.mockResolvedValue({ id: ID, thumbnailUrl: THUMB });
  const thumb = await image("#e11d48");
  mocks.download.mockResolvedValue(thumb);
});

/** User id behind the cookie `createSessionCookie` made last. */
let lastSessionUserId = "";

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
  lastSessionUserId = user.id;
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return new URLSearchParams({ [parsed.name]: parsed.value }).toString();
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
      request: new Request(`http://localhost/api/tracks/${trackId}/cover`, {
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
      request: new Request(`http://localhost/api/tracks/${trackId}/cover`, { headers: { cookie } }),
      params: { trackId },
      context: {},
    } as never),
  );
}

async function youtubeTrack() {
  const track = await createTrack("T");
  return prisma.track.update({
    where: { id: track.id },
    data: { serviceUrl: `https://youtu.be/${ID}` },
  });
}

async function withCover(trackId: string) {
  const cover = await prisma.coverImage.create({
    data: {
      contentHash: `hash-${trackId}`,
      objectKey: `images/old-${trackId}.jpg`,
      width: 500,
      height: 500,
      format: "jpeg",
      fileSize: 1000,
    },
  });
  await prisma.track.update({ where: { id: trackId }, data: { coverImageId: cover.id } });
  return cover;
}

const coverIdOf = async (trackId: string) =>
  (await prisma.track.findUniqueOrThrow({ where: { id: trackId } })).coverImageId;

const coverRows = (trackId: string) =>
  prisma.trackEdit.findMany({
    where: { trackId },
    select: { editedBy: true, coverChange: true, coverImageId: true, comment: true, title: true },
  });

describe("track editor cover state", () => {
  test("a curator gets the cover's state; a listener gets 403", async () => {
    const cookie = await createSessionCookie();
    const track = await youtubeTrack();
    expect(await getState(cookie, track.id)).toEqual({
      status: 200,
      body: {
        hasCover: false,
        coverObjectKey: null,
        width: null,
        height: null,
        format: null,
        ownYoutubeUrl: `https://www.youtube.com/watch?v=${ID}`,
        attachRunning: false,
        maxBytes: 10 * 1024 * 1024,
      },
    });

    const cover = await withCover(track.id);
    expect((await getState(cookie, track.id)).body).toMatchObject({
      hasCover: true,
      coverObjectKey: cover.objectKey,
      width: 500,
      height: 500,
      format: "jpeg",
    });

    expect((await getState(await createSessionCookie([]), track.id)).status).toBe(403);
    expect(await getState(cookie, "missing")).toMatchObject({
      status: 404,
      body: { code: "not_found" },
    });
  });
});

describe("track editor cover changes", () => {
  test("gets the cover from the track's own YouTube video, then replaces it; each is a History row", async () => {
    const cookie = await createSessionCookie();
    const userId = lastSessionUserId;
    const track = await youtubeTrack();

    const first = await post(cookie, track.id, { intent: "attach-own-youtube-cover" });
    expect(first).toMatchObject({
      status: 200,
      body: { ok: true, change: "attached", cover: { format: "jpeg", width: 64, height: 36 } },
    });
    expect(mocks.metadata).toHaveBeenCalledWith(ID);
    expect(mocks.download).toHaveBeenCalledWith(THUMB, 10 * 1024 * 1024);
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    const linked = await prisma.coverImage.findUniqueOrThrow({
      where: { id: (await coverIdOf(track.id))! },
    });
    expect(linked.objectKey).toBe(first.body.cover.objectKey);
    expect(linked.objectKey).toMatch(new RegExp(`^images/tracks/${track.id}/cover/`));
    // The row snapshots the cover before (none) and the metadata as it is.
    expect(await coverRows(track.id)).toEqual([
      {
        editedBy: userId,
        coverChange: "attached",
        coverImageId: null,
        comment: "From the track's YouTube video",
        title: "T",
      },
    ]);

    mocks.download.mockResolvedValueOnce(await image("#2563eb"));
    expect(
      (await post(cookie, track.id, { intent: "attach-own-youtube-cover" })).body,
    ).toMatchObject({ ok: true, change: "replaced" });
    expect(await coverIdOf(track.id)).not.toBe(linked.id);
    expect(isCoverAttachRunning(track.id)).toBe(false);
    const rows = await coverRows(track.id);
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      editedBy: userId,
      coverChange: "replaced",
      coverImageId: linked.id,
      comment: "From the track's YouTube video",
      title: "T",
    });
  });

  test("YouTube failures leave the cover unchanged", async () => {
    const cookie = await createSessionCookie();
    const track = await youtubeTrack();
    const cover = await withCover(track.id);

    mocks.metadata.mockRejectedValueOnce(new Error("quota"));
    expect(await post(cookie, track.id, { intent: "attach-own-youtube-cover" })).toMatchObject({
      status: 502,
      body: { ok: false, code: "youtube_unavailable" },
    });

    mocks.metadata.mockResolvedValueOnce({ id: ID, thumbnailUrl: "" });
    expect(await post(cookie, track.id, { intent: "attach-own-youtube-cover" })).toMatchObject({
      status: 502,
      body: { code: "youtube_failed" },
    });

    mocks.download.mockResolvedValueOnce(null);
    expect(await post(cookie, track.id, { intent: "attach-own-youtube-cover" })).toMatchObject({
      status: 502,
      body: { code: "youtube_failed" },
    });

    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(await coverIdOf(track.id)).toBe(cover.id);
    expect(isCoverAttachRunning(track.id)).toBe(false);
    expect(await coverRows(track.id)).toEqual([]);
  });

  test("a track without a YouTube link is refused", async () => {
    const cookie = await createSessionCookie();
    const track = await createTrack("T");
    expect(await post(cookie, track.id, { intent: "attach-own-youtube-cover" })).toMatchObject({
      status: 400,
      body: { code: "no_youtube_link" },
    });
    expect(mocks.metadata).not.toHaveBeenCalled();
  });

  test("remove unlinks the cover, keeps the CoverImage row and object, and is a History row", async () => {
    const cookie = await createSessionCookie();
    const userId = lastSessionUserId;
    const track = await youtubeTrack();
    const cover = await withCover(track.id);

    expect(await post(cookie, track.id, { intent: "remove" })).toEqual({
      status: 200,
      body: { ok: true, change: "removed", cover: null },
    });
    expect(await coverIdOf(track.id)).toBeNull();
    expect(await prisma.coverImage.findUnique({ where: { id: cover.id } })).not.toBeNull();
    expect(mocks.deleteFile).not.toHaveBeenCalled();
    expect(await coverRows(track.id)).toEqual([
      {
        editedBy: userId,
        coverChange: "removed",
        coverImageId: cover.id,
        comment: null,
        title: "T",
      },
    ]);

    expect(await post(cookie, track.id, { intent: "remove" })).toMatchObject({
      status: 400,
      body: { code: "no_cover" },
    });
    expect(await coverRows(track.id)).toHaveLength(1);
  });

  test("listener, unknown track, someone else's lock or a running attach: refused, nothing changes", async () => {
    const cookie = await createSessionCookie();
    const track = await youtubeTrack();
    const cover = await withCover(track.id);

    const listener = await createSessionCookie([]);
    for (const intent of ["attach-own-youtube-cover", "remove"]) {
      expect((await post(listener, track.id, { intent })).status).toBe(403);
    }
    expect(await post(cookie, "missing", { intent: "remove" })).toMatchObject({
      status: 404,
      body: { code: "not_found" },
    });
    expect(await post(cookie, track.id, { intent: "nope" })).toMatchObject({
      status: 400,
      body: { code: "bad_request" },
    });

    expect(beginCoverAttach(track.id)).toBe(true);
    try {
      expect((await getState(cookie, track.id)).body.attachRunning).toBe(true);
      expect(await post(cookie, track.id, { intent: "remove" })).toMatchObject({
        status: 409,
        body: { code: "attach_running" },
      });
    } finally {
      endCoverAttach(track.id);
    }

    const other = await prisma.user.create({
      select: { id: true },
      data: createUser(),
    });
    expect(await acquireLock("track", track.id, other.id)).toBeTruthy();
    for (const intent of ["attach-own-youtube-cover", "remove"]) {
      expect(await post(cookie, track.id, { intent })).toMatchObject({
        status: 409,
        body: { code: "track_locked" },
      });
    }

    expect(mocks.metadata).not.toHaveBeenCalled();
    expect(await coverIdOf(track.id)).toBe(cover.id);
    expect(await coverRows(track.id)).toEqual([]);
  });
});
