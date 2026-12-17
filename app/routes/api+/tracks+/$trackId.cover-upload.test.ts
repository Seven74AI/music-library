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
import { consoleError } from "#tests/setup/setup-test-env.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";

const mocks = vi.hoisted(() => ({ uploadFile: vi.fn(), deleteFile: vi.fn() }));
vi.mock("#app/utils/storage.server.ts", async (orig) => ({
  ...(await orig<typeof import("#app/utils/storage.server.ts")>()),
  uploadFile: mocks.uploadFile,
  deleteFile: mocks.deleteFile,
}));

import { action } from "./$trackId.cover-upload.tsx";

beforeEach(() => {
  mocks.uploadFile.mockReset();
  mocks.deleteFile.mockReset();
  mocks.uploadFile.mockResolvedValue(undefined);
  mocks.deleteFile.mockResolvedValue(undefined);
});

function image(color: string, width = 80, height = 80) {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer();
}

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

async function upload(
  cookie: string,
  trackId: string,
  file: { bytes: Buffer; type?: string; field?: string } | null,
) {
  const form = new FormData();
  form.append("note", "x");
  if (file) {
    form.append(
      file.field ?? "coverFile",
      new File([new Uint8Array(file.bytes)], "cover.png", { type: file.type ?? "image/png" }),
    );
  }
  const r = (await action({
    request: new Request(`http://localhost/api/tracks/${trackId}/cover-upload`, {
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

const coverIdOf = async (trackId: string) =>
  (await prisma.track.findUniqueOrThrow({ where: { id: trackId } })).coverImageId;

/** History rows written since the last call for this track (rows can share a millisecond). */
function historyRows(trackId: string) {
  const seen = new Set<string>();
  return async () => {
    const rows = await prisma.trackEdit.findMany({
      where: { trackId },
      select: { id: true, editedBy: true, coverChange: true, coverImageId: true, comment: true },
    });
    const fresh = rows.filter((row) => !seen.has(row.id));
    for (const row of fresh) seen.add(row.id);
    return fresh.map(({ id: _id, ...row }) => row);
  };
}

describe("track editor cover upload", () => {
  test("a listener gets 403 and the cover is unchanged", async () => {
    const cookie = await createSessionCookie([]);
    const track = await createTrack("T");
    expect((await upload(cookie, track.id, { bytes: await image("#111111") })).status).toBe(403);
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(await coverIdOf(track.id)).toBeNull();
  });

  test("attaches, reuses the same CoverImage for identical bytes, then replaces; each is a History row", async () => {
    const cookie = await createSessionCookie();
    const userId = lastSessionUserId;
    const track = await createTrack("T");
    const newRows = historyRows(track.id);
    const red = await image("#dc2626");

    const first = await upload(cookie, track.id, { bytes: red });
    expect(first).toMatchObject({
      status: 200,
      body: { ok: true, change: "attached", cover: { format: "jpeg", width: 80, height: 80 } },
    });
    const firstId = await coverIdOf(track.id);
    expect(firstId).not.toBeNull();
    expect(await newRows()).toEqual([
      {
        editedBy: userId,
        coverChange: "attached",
        coverImageId: null,
        comment: "Uploaded image",
      },
    ]);
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    expect(mocks.uploadFile.mock.calls[0]![0]).toMatchObject({
      key: first.body.cover.objectKey,
      contentType: "image/jpeg",
    });

    // Same bytes again: deduplicated by content hash, nothing uploaded.
    expect((await upload(cookie, track.id, { bytes: red })).body.change).toBe("replaced");
    expect(await coverIdOf(track.id)).toBe(firstId);
    expect(mocks.uploadFile).toHaveBeenCalledTimes(1);
    // The cover did not change, so no History row.
    expect(await newRows()).toEqual([]);

    expect((await upload(cookie, track.id, { bytes: await image("#16a34a") })).body).toMatchObject({
      ok: true,
      change: "replaced",
    });
    expect(await coverIdOf(track.id)).not.toBe(firstId);
    expect(await newRows()).toMatchObject([{ coverChange: "replaced", coverImageId: firstId }]);
    expect(isCoverAttachRunning(track.id)).toBe(false);
  });

  test("not an image, too large, missing, locked or busy: refused and nothing changes", async () => {
    const cookie = await createSessionCookie();
    const track = await createTrack("T");

    expect(
      await upload(cookie, track.id, { bytes: Buffer.from("hello"), type: "text/plain" }),
    ).toMatchObject({ status: 400, body: { code: "invalid_image" } });

    // Claims to be an image, but sharp cannot read it.
    consoleError.mockImplementation(() => {});
    expect(
      await upload(cookie, track.id, { bytes: Buffer.from("not a png"), type: "image/png" }),
    ).toMatchObject({ status: 400, body: { code: "invalid_image" } });

    expect(
      await upload(cookie, track.id, { bytes: Buffer.alloc(10 * 1024 * 1024 + 1) }),
    ).toMatchObject({ status: 413, body: { code: "too_large" } });

    expect(await upload(cookie, track.id, null)).toMatchObject({
      status: 400,
      body: { code: "invalid_upload" },
    });
    expect(
      await upload(cookie, track.id, { bytes: await image("#000000"), field: "other" }),
    ).toMatchObject({ status: 400, body: { code: "invalid_upload" } });

    expect(beginCoverAttach(track.id)).toBe(true);
    try {
      expect(await upload(cookie, track.id, { bytes: await image("#000000") })).toMatchObject({
        status: 409,
        body: { code: "attach_running" },
      });
    } finally {
      endCoverAttach(track.id);
    }

    const other = await prisma.user.create({ select: { id: true }, data: createUser() });
    expect(await acquireLock("track", track.id, other.id)).toBeTruthy();
    expect(await upload(cookie, track.id, { bytes: await image("#000000") })).toMatchObject({
      status: 409,
      body: { code: "track_locked" },
    });

    expect(await upload(cookie, "missing", { bytes: await image("#000000") })).toMatchObject({
      status: 404,
      body: { code: "not_found" },
    });

    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(isCoverAttachRunning(track.id)).toBe(false);
    expect(await coverIdOf(track.id)).toBeNull();
    expect(await prisma.trackEdit.count({ where: { trackId: track.id } })).toBe(0);
  });

  test("a failed storage upload deletes the new object and leaves the cover as it was", async () => {
    const cookie = await createSessionCookie();
    const track = await createTrack("T");
    mocks.uploadFile.mockRejectedValueOnce(new Error("storage down"));
    consoleError.mockImplementation(() => {});

    expect(await upload(cookie, track.id, { bytes: await image("#9333ea") })).toMatchObject({
      status: 500,
      body: { ok: false, code: "save_failed" },
    });
    const key = mocks.uploadFile.mock.calls[0]![0].key;
    expect(mocks.deleteFile).toHaveBeenCalledWith(key);
    expect(await prisma.coverImage.count({ where: { objectKey: key } })).toBe(0);
    expect(await coverIdOf(track.id)).toBeNull();
    expect(await prisma.trackEdit.count({ where: { trackId: track.id } })).toBe(0);
  });
});
