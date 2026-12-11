import { expect, test, vi } from "vitest";
import { recordVideoChange } from "#app/features/track-video/track-editor-video.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";
import { action } from "./$trackId.restore.$editId.tsx";

// Real database (the sibling restore test mocks Prisma); only the role check is stubbed.
vi.mock("#app/utils/permissions.server.ts", () => ({ requireCuratorOrAdmin: vi.fn() }));

function restore(trackId: string, editId: string) {
  return action({
    request: new Request(`http://localhost/api/metadata/tracks/${trackId}/restore/${editId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comment: "Back" }),
    }),
    params: { trackId, editId },
  } as never);
}

test("restoring any History row, a video change or a metadata edit, never changes the video", async () => {
  const user = await prisma.user.create({ select: { id: true }, data: createUser() });
  vi.mocked(requireCuratorOrAdmin).mockResolvedValue(user.id);
  const track = await createTrack("Before");
  const service = await prisma.service.findUniqueOrThrow({ where: { name: "local" } });

  // A metadata edit (snapshot "Before"), then the title changes, then a video is attached.
  const metadataEdit = await recordVideoChange(prisma, track.id, user.id, "attached", "x");
  await prisma.trackEdit.update({ where: { id: metadataEdit.id }, data: { videoChange: null } });
  await prisma.track.update({ where: { id: track.id }, data: { title: "After" } });
  const video = await prisma.trackVideoFile.create({
    data: { trackId: track.id, serviceId: service.id, objectKey: `video/r-${track.id}.mp4` },
  });
  const videoEdit = await recordVideoChange(prisma, track.id, user.id, "attached", "MP4 · 1.0 MB");

  await restore(track.id, videoEdit.id);
  expect(await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } })).toEqual(video);

  await restore(track.id, metadataEdit.id);
  expect((await prisma.track.findUniqueOrThrow({ where: { id: track.id } })).title).toBe("Before");
  expect(await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } })).toEqual(video);
});
