import { describe, expect, test } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { createTrack } from "#tests/db-utils.ts";
import { createKaraokeTrack } from "#tests/karaoke-fixtures.ts";
import { listSingableTracks } from "./karaoke-tracks.server.ts";

describe("listSingableTracks", () => {
  test("lists only tracks whose current karaoke version is Ready with a video and that have audio", async () => {
    const zulu = await createKaraokeTrack("Singable zulu", { version: { status: "ready" } });
    const alpha = await createKaraokeTrack("singable alpha", { version: { status: "ready" } });
    const cover = await prisma.coverImage.create({
      data: { contentHash: `hash-${alpha.id}`, objectKey: `covers/${alpha.id}.jpg` },
    });
    await prisma.track.update({ where: { id: alpha.id }, data: { coverImageId: cover.id } });
    const albumCover = await prisma.coverImage.create({
      data: { contentHash: `hash-${zulu.id}`, objectKey: `covers/album-${zulu.id}.jpg` },
    });
    await prisma.album.create({
      data: {
        name: "Zulu album",
        artistId: zulu.artistId,
        coverImageId: albumCover.id,
        tracks: { connect: { id: zulu.id } },
      },
    });

    const excluded = [
      await createKaraokeTrack("Singable draft", { version: { status: "draft" } }),
      await createKaraokeTrack("Singable no video", { version: { status: "ready", video: false } }),
      await createKaraokeTrack("Singable no version", { version: null }),
      await createKaraokeTrack("Singable no audio", {
        audio: false,
        version: { status: "ready" },
      }),
      await createTrack("Singable plain"),
    ].map((t) => t.id);

    const tracks = await listSingableTracks();
    const ids = tracks.map((t) => t.id);
    for (const id of excluded) expect(ids).not.toContain(id);

    const mine = tracks.filter((t) => t.id === alpha.id || t.id === zulu.id);
    // Title order ignores case: "singable alpha" before "Singable zulu".
    expect(mine.map((t) => t.id)).toEqual([alpha.id, zulu.id]);
    expect(mine[0]).toMatchObject({
      title: "singable alpha",
      artist: expect.any(String),
      coverObjectKey: `covers/${alpha.id}.jpg`,
    });
    // No track cover: the album cover stands in.
    expect(mine[1]?.coverObjectKey).toBe(`covers/album-${zulu.id}.jpg`);
  });
});
