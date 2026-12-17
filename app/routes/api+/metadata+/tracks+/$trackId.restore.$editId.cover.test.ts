import { beforeEach, expect, test, vi } from "vitest";
import {
  beginCoverAttach,
  endCoverAttach,
  recordCoverChange,
} from "#app/features/track-cover/track-editor-cover.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { acquireLock } from "#app/utils/locks.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";
import { action } from "./$trackId.restore.$editId.tsx";

// Real database (the sibling restore test mocks Prisma); only the role check is stubbed.
vi.mock("#app/utils/permissions.server.ts", () => ({ requireCuratorOrAdmin: vi.fn() }));

let userId = "";

beforeEach(async () => {
  const user = await prisma.user.create({ select: { id: true }, data: createUser() });
  userId = user.id;
  vi.mocked(requireCuratorOrAdmin).mockResolvedValue(userId);
});

async function restore(trackId: string, editId: string, comment = "Back") {
  const r = (await action({
    request: new Request(`http://localhost/api/metadata/tracks/${trackId}/restore/${editId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comment }),
    }),
    params: { trackId, editId },
  } as never).catch((e: unknown) => e)) as { data?: any; init?: { status?: number } | null };
  return { status: r.init?.status ?? 200, body: r.data as any };
}

let coverCount = 0;
async function coverImage() {
  coverCount += 1;
  return prisma.coverImage.create({
    data: {
      contentHash: `restore-hash-${coverCount}-${Date.now()}`,
      objectKey: `images/restore-${coverCount}.jpg`,
      width: 500,
      height: 500,
      format: "jpeg",
      fileSize: 1000,
    },
  });
}

const setCover = (trackId: string, coverImageId: string | null) =>
  prisma.track.update({ where: { id: trackId }, data: { coverImageId } });

const trackOf = (trackId: string) =>
  prisma.track.findUniqueOrThrow({
    where: { id: trackId },
    include: { genres: { select: { id: true } } },
  });

/** Track with cover A, then a "replaced" row (snapshot A) as the Cover tab writes it, then cover B. */
async function trackWithReplacedCover() {
  const track = await createTrack("Title");
  const a = await coverImage();
  const b = await coverImage();
  await setCover(track.id, a.id);
  const row = await recordCoverChange(prisma, track.id, userId, "replaced", a.id, "Uploaded image");
  await setCover(track.id, b.id);
  return { track, a, b, row };
}

test("restoring a cover row puts the earlier cover back and records that as a cover row", async () => {
  const { track, a, b, row } = await trackWithReplacedCover();
  // Metadata changed after the cover row: a cover restore must leave it alone.
  await prisma.track.update({ where: { id: track.id }, data: { title: "Renamed" } });
  const before = await trackOf(track.id);

  const result = await restore(track.id, row.id, "Wrong image");
  expect(result.status).toBe(200);
  expect(result.body.track).toMatchObject({ id: track.id, coverImageId: a.id, title: "Renamed" });
  expect(result.body.edit).toMatchObject({
    trackId: track.id,
    editedBy: userId,
    coverChange: "replaced",
    coverImageId: b.id,
    videoChange: null,
    comment: `Restore to version ${row.id}: Wrong image`,
    title: "Renamed",
    user: { id: userId },
  });

  const after = await trackOf(track.id);
  expect(after).toEqual({ ...before, coverImageId: a.id, updatedAt: after.updatedAt });
});

test("restoring a row whose earlier state had no cover removes the cover", async () => {
  const track = await createTrack("Title");
  const b = await coverImage();
  const attached = await recordCoverChange(prisma, track.id, userId, "attached", null, "x");
  await setCover(track.id, b.id);

  const result = await restore(track.id, attached.id);
  expect(result.status).toBe(200);
  expect((await trackOf(track.id)).coverImageId).toBeNull();
  expect(result.body.edit).toMatchObject({ coverChange: "removed", coverImageId: b.id });

  // Restoring the new "removed" row (the newest one) undoes it.
  const undo = await restore(track.id, result.body.edit.id);
  expect(undo.status).toBe(200);
  expect((await trackOf(track.id)).coverImageId).toBe(b.id);
  expect(undo.body.edit).toMatchObject({ coverChange: "attached", coverImageId: null });
});

test("nothing to change, a deleted image, a busy cover slot or someone else's lock: refused, nothing written", async () => {
  const { track, a, b, row } = await trackWithReplacedCover();
  const rowCount = () => prisma.trackEdit.count({ where: { trackId: track.id } });

  await setCover(track.id, a.id);
  expect(await restore(track.id, row.id)).toEqual({
    status: 400,
    body: { error: "Track already has this cover" },
  });
  await setCover(track.id, b.id);

  const gone = await recordCoverChange(prisma, track.id, userId, "removed", "deleted-cover", null);
  expect(await restore(track.id, gone.id)).toEqual({
    status: 404,
    body: { error: "Cover from restored version no longer exists" },
  });

  expect(beginCoverAttach(track.id)).toBe(true);
  try {
    expect((await restore(track.id, row.id)).status).toBe(409);
  } finally {
    endCoverAttach(track.id);
  }

  const other = await prisma.user.create({ select: { id: true }, data: createUser() });
  expect(await acquireLock("track", track.id, other.id)).toBeTruthy();
  expect((await restore(track.id, row.id)).status).toBe(409);

  expect((await trackOf(track.id)).coverImageId).toBe(b.id);
  expect(await rowCount()).toBe(2);
});

test("restoring a metadata row never changes the cover", async () => {
  const track = await createTrack("Before");
  const metadataEdit = await recordCoverChange(prisma, track.id, userId, "attached", null, null);
  await prisma.trackEdit.update({ where: { id: metadataEdit.id }, data: { coverChange: null } });
  const cover = await coverImage();
  await prisma.track.update({
    where: { id: track.id },
    data: { title: "After", coverImageId: cover.id },
  });

  const result = await restore(track.id, metadataEdit.id);
  expect(result.status).toBe(200);
  const after = await trackOf(track.id);
  expect(after.title).toBe("Before");
  expect(after.coverImageId).toBe(cover.id);
  // The metadata restore's own row is not a cover row.
  expect(result.body.edit).toMatchObject({ coverChange: null, coverImageId: null });
});
