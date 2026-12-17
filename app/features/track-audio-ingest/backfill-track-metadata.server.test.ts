import { beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { Prisma } from "#prisma/client.js";
import { createUser } from "#tests/db-utils.ts";
import { linkGenresToTrack } from "#tests/track-genre-test-utils.ts";

// Artist, album and genre helpers keep their real behaviour unless a test
// overrides them, so curator-edit flows can assert which rows get created.
vi.mock("#app/utils/artist-management.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/artist-management.server")>();
  return { ...actual, getOrCreateArtist: vi.fn(actual.getOrCreateArtist) };
});
vi.mock("#app/utils/album-management.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/album-management.server")>();
  return { ...actual, getOrCreateAlbum: vi.fn(actual.getOrCreateAlbum) };
});
vi.mock("#app/utils/track-genres.server.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/track-genres.server.ts")>();
  return {
    ...actual,
    replaceTrackGenresFromStrings: vi.fn(actual.replaceTrackGenresFromStrings),
  };
});

import { getOrCreateAlbum } from "#app/utils/album-management.server";
import { replaceTrackGenresFromStrings } from "#app/utils/track-genres.server.ts";
import { backfillTrackMetadata } from "./backfill-track-metadata.server.ts";
import { CURATOR_EDITABLE_FIELDS } from "./curator-edited-fields.server.ts";

describe("backfillTrackMetadata", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await prisma.track.deleteMany();
    await prisma.artist.deleteMany();
  });

  test("rounds float bpm and omits non-finite int metadata", async () => {
    const artist = await prisma.artist.create({
      data: { name: "Artist", normalizedName: "artist" },
    });
    const track = await prisma.track.create({
      data: {
        title: "T",
        externalId: "ext",
        serviceId: (
          await prisma.service.upsert({
            where: { name: "local" },
            update: {},
            create: { name: "local", displayName: "Local", baseUrl: "", isActive: true },
          })
        ).id,
        artistId: artist.id,
      },
    });

    await backfillTrackMetadata(track.id, {
      bpm: 128.6,
      year: 2020.9,
      originalYear: Number.NaN,
      totalTracks: 12.2,
      totalDiscs: 1.8,
      track: { no: 3.7 },
    });

    const updated = await prisma.track.findUniqueOrThrow({ where: { id: track.id } });
    expect(updated.bpm).toBe(129);
    expect(updated.year).toBe(2021);
    expect(updated.originalYear).toBeNull();
    expect(updated.totalTracks).toBe(12);
    expect(updated.totalDiscs).toBe(2);
    expect(updated.trackNumber).toBe(4);
  });

  test("passes a rounded album year into getOrCreateAlbum", async () => {
    const artist = await prisma.artist.create({
      data: { name: "Artist2", normalizedName: "artist2" },
    });
    const album = await prisma.album.create({
      data: { name: "Some Album", artistId: artist.id },
    });
    vi.mocked(getOrCreateAlbum).mockResolvedValueOnce({ id: album.id });
    const track = await prisma.track.create({
      data: {
        title: "T2",
        externalId: "ext2",
        serviceId: (
          await prisma.service.upsert({
            where: { name: "local" },
            update: {},
            create: { name: "local", displayName: "Local", baseUrl: "", isActive: true },
          })
        ).id,
        artistId: artist.id,
      },
    });

    await backfillTrackMetadata(track.id, {
      album: "Some Album",
      year: 1984.6,
    });

    expect(getOrCreateAlbum).toHaveBeenCalledWith(artist.id, "Some Album", 1985);
  });

  test("preserves title, artist, and album when upload form values were provided", async () => {
    const artist = await prisma.artist.create({
      data: { name: "Form Artist", normalizedName: "form artist" },
    });
    const album = await prisma.album.create({
      data: { name: "Form Album", artistId: artist.id },
    });
    const track = await prisma.track.create({
      data: {
        title: "Form Title",
        externalId: "ext-form",
        serviceId: (
          await prisma.service.upsert({
            where: { name: "local" },
            update: {},
            create: { name: "local", displayName: "Local", baseUrl: "", isActive: true },
          })
        ).id,
        artistId: artist.id,
        albumId: album.id,
      },
    });

    await backfillTrackMetadata(
      track.id,
      {
        title: "Tag Title",
        artist: "Tag Artist",
        album: "Tag Album",
        genre: ["Electronic"],
      },
      { preserveTitle: true, preserveArtist: true, preserveAlbum: true },
    );

    const updated = await prisma.track.findUniqueOrThrow({ where: { id: track.id } });
    expect(updated.title).toBe("Form Title");
    expect(updated.artistId).toBe(artist.id);
    expect(updated.albumId).toBe(album.id);
    expect(replaceTrackGenresFromStrings).toHaveBeenCalledWith(expect.anything(), track.id, [
      "Electronic",
    ]);
  });

  test("runs genre backfill when scalar metadata is already complete", async () => {
    const artist = await prisma.artist.create({
      data: { name: "Genre Artist", normalizedName: "genre artist" },
    });
    const track = await prisma.track.create({
      data: {
        title: "Complete",
        externalId: "ext-genre-only",
        serviceId: (
          await prisma.service.upsert({
            where: { name: "local" },
            update: {},
            create: { name: "local", displayName: "Local", baseUrl: "", isActive: true },
          })
        ).id,
        artistId: artist.id,
      },
    });

    await backfillTrackMetadata(track.id, { genre: ["Jazz", "Fusion"] });

    expect(replaceTrackGenresFromStrings).toHaveBeenCalledWith(expect.anything(), track.id, [
      "Jazz",
      "Fusion",
    ]);
  });
});

describe("backfillTrackMetadata with curator edits (ADR-012 amendment)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    await prisma.trackEdit.deleteMany();
    await prisma.track.deleteMany();
    await prisma.album.deleteMany();
    await prisma.artist.deleteMany();
  });

  async function createCuratedTrack(title: string) {
    const service = await prisma.service.upsert({
      where: { name: "local" },
      update: {},
      create: { name: "local", displayName: "Local", baseUrl: "", isActive: true },
    });
    const artist = await prisma.artist.create({
      data: { name: `Artist ${title}`, normalizedName: `artist ${title}`.toLowerCase() },
    });
    const track = await prisma.track.create({
      data: {
        title,
        externalId: `ext-${title}-${Math.random().toString(36).slice(2)}`,
        serviceId: service.id,
        artistId: artist.id,
      },
    });
    const curator = await prisma.user.create({ data: createUser() });
    return { track, artist, curator };
  }

  /** A TrackEdit whose snapshot equals the track now, with `overrides` as the pre-edit values. */
  async function recordEdit(
    trackId: string,
    editedBy: string,
    overrides: Partial<Prisma.TrackEditUncheckedCreateInput> = {},
  ) {
    const track = await prisma.track.findUniqueOrThrow({
      where: { id: trackId },
      include: { genres: { select: { id: true, name: true } } },
    });
    await prisma.trackEdit.create({
      data: {
        trackId,
        editedBy,
        title: track.title,
        artistId: track.artistId,
        albumId: track.albumId,
        genre: track.genres[0]?.name ?? null,
        genreIds: JSON.stringify(track.genres.map((genre) => genre.id)),
        releaseDate: track.releaseDate,
        ...overrides,
      },
    });
  }

  const fileMetadata = {
    title: "File Title",
    artist: "File Artist",
    album: "File Album",
    duration: 245,
    bpm: 120,
    label: "File Label",
    isrc: "USFILE0000001",
    lyrics: "file lyrics",
    releaseDate: "2001-02-03",
    genre: ["File Genre"],
  };

  async function genreNames(trackId: string) {
    const track = await prisma.track.findUniqueOrThrow({
      where: { id: trackId },
      include: { genres: { select: { name: true } } },
    });
    return track.genres.map((genre) => genre.name).sort();
  }

  test("a curator title edit survives while every other field and duration backfill", async () => {
    const { track, artist, curator } = await createCuratedTrack("Fixed");
    await recordEdit(track.id, curator.id, { title: "Old" });

    await backfillTrackMetadata(track.id, fileMetadata);

    const updated = await prisma.track.findUniqueOrThrow({
      where: { id: track.id },
      include: { artist: true, albumRecord: true },
    });
    expect(updated.title).toBe("Fixed");
    expect(updated.duration).toBe(245);
    expect(updated.bpm).toBe(120);
    expect(updated.label).toBe("File Label");
    expect(updated.isrc).toBe("USFILE0000001");
    expect(updated.lyrics).toBe("file lyrics");
    expect(updated.releaseDate?.toISOString()).toBe(new Date("2001-02-03").toISOString());
    expect(updated.artist.name).toBe("File Artist");
    expect(updated.artistId).not.toBe(artist.id);
    expect(updated.albumRecord?.name).toBe("File Album");
    expect(await genreNames(track.id)).toEqual(["File Genre"]);
  });

  test("a video change or a same-value save protects nothing", async () => {
    const { track, artist, curator } = await createCuratedTrack("Video Only");
    await recordEdit(track.id, curator.id, { videoChange: "attached" });
    // A save that kept the title as it was: snapshot equals the current value.
    await recordEdit(track.id, curator.id);

    await backfillTrackMetadata(track.id, fileMetadata);

    const updated = await prisma.track.findUniqueOrThrow({
      where: { id: track.id },
      include: { artist: true },
    });
    expect(updated.title).toBe("File Title");
    expect(updated.artistId).not.toBe(artist.id);
    expect(updated.artist.name).toBe("File Artist");
    expect(updated.releaseDate?.toISOString()).toBe(new Date("2001-02-03").toISOString());
    expect(updated.duration).toBe(245);
  });

  test("a cover change protects nothing", async () => {
    const { track, curator } = await createCuratedTrack("Cover Only");
    // A differing title snapshot would protect the title if cover rows counted.
    await recordEdit(track.id, curator.id, {
      title: "Earlier Title",
      coverChange: "removed",
      coverImageId: "cover-1",
    });

    await backfillTrackMetadata(track.id, fileMetadata);

    const updated = await prisma.track.findUniqueOrThrow({
      where: { id: track.id },
      include: { artist: true },
    });
    expect(updated.title).toBe("File Title");
    expect(updated.artist.name).toBe("File Artist");
  });

  test("a curator artist, release date and genre set are kept, and no file Artist or Album row is created", async () => {
    const { track, artist, curator } = await createCuratedTrack("Artist Edit");
    const originalArtist = await prisma.artist.create({
      data: { name: "Uploader Channel", normalizedName: "uploader channel" },
    });
    const curatorDate = new Date("1999-09-09T00:00:00.000Z");
    await prisma.track.update({ where: { id: track.id }, data: { releaseDate: curatorDate } });
    await linkGenresToTrack(track.id, ["Curator Genre"]);
    const oldGenre = await prisma.genre.upsert({
      where: { normalizedName: "old genre" },
      create: { name: "Old Genre", normalizedName: "old genre" },
      update: {},
    });
    await recordEdit(track.id, curator.id, {
      artistId: originalArtist.id,
      releaseDate: null,
      genre: "Old Genre",
      genreIds: JSON.stringify([oldGenre.id]),
    });

    await backfillTrackMetadata(track.id, fileMetadata);

    const updated = await prisma.track.findUniqueOrThrow({ where: { id: track.id } });
    expect(updated.artistId).toBe(artist.id);
    expect(updated.albumId).toBeNull();
    expect(updated.releaseDate?.toISOString()).toBe(curatorDate.toISOString());
    expect(updated.title).toBe("File Title");
    expect(updated.duration).toBe(245);
    expect(await genreNames(track.id)).toEqual(["Curator Genre"]);
    expect(await prisma.artist.count({ where: { name: "File Artist" } })).toBe(0);
    expect(await prisma.album.count({ where: { name: "File Album" } })).toBe(0);
  });

  test("a legacy edit without genreIds protects the genre by its primary name", async () => {
    const { track, curator } = await createCuratedTrack("Legacy Genre");
    await linkGenresToTrack(track.id, ["Curator Genre"]);
    await recordEdit(track.id, curator.id, { genre: "Old Genre", genreIds: null });

    await backfillTrackMetadata(track.id, fileMetadata);

    expect(await genreNames(track.id)).toEqual(["Curator Genre"]);
    expect(replaceTrackGenresFromStrings).not.toHaveBeenCalled();
  });

  test("every TrackEdit snapshot column is a curator-editable field or explicitly excluded", () => {
    const notSnapshotFields = [
      "id",
      "trackId",
      "editedBy",
      "editedAt",
      "comment",
      "videoChange",
      "coverChange",
      "coverImageId",
      "genreIds",
    ];
    const editable: readonly string[] = CURATOR_EDITABLE_FIELDS;
    const columns = Object.keys(Prisma.TrackEditScalarFieldEnum);
    const unclassified = columns.filter(
      (column) => !editable.includes(column) && !notSnapshotFields.includes(column),
    );
    expect(unclassified).toEqual([]);
    expect(editable.filter((field) => !columns.includes(field))).toEqual([]);
  });

  test("a curator save between read and write is retried with a fresh edited set, then skipped", async () => {
    const { track, curator } = await createCuratedTrack("Racing");
    const realUpdateMany = prisma.track.updateMany.bind(prisma.track);
    const curatorSaves = async (title: string) => {
      const before = await prisma.track.findUniqueOrThrow({ where: { id: track.id } });
      await recordEdit(track.id, curator.id);
      await prisma.track.update({
        where: { id: track.id },
        data: { title, updatedAt: new Date(before.updatedAt.getTime() + 1000) },
      });
    };

    // One save lands between the read and the write: the retry keeps it.
    const spy = vi.spyOn(prisma.track, "updateMany");
    spy.mockImplementationOnce((async (args: Prisma.TrackUpdateManyArgs) => {
      await curatorSaves("Curator Title");
      return realUpdateMany(args);
    }) as never);

    await backfillTrackMetadata(track.id, fileMetadata);

    let updated = await prisma.track.findUniqueOrThrow({ where: { id: track.id } });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(updated.title).toBe("Curator Title");
    expect(updated.duration).toBe(245);

    // A save lands before both writes: backfill logs, skips and does not throw.
    await prisma.track.update({ where: { id: track.id }, data: { duration: null } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    spy.mockClear();
    vi.mocked(replaceTrackGenresFromStrings).mockClear();
    spy.mockImplementation((async (args: Prisma.TrackUpdateManyArgs) => {
      await curatorSaves(`Title ${Math.random()}`);
      return realUpdateMany(args);
    }) as never);

    await expect(backfillTrackMetadata(track.id, fileMetadata)).resolves.toBeUndefined();

    updated = await prisma.track.findUniqueOrThrow({ where: { id: track.id } });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(updated.duration).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(replaceTrackGenresFromStrings).not.toHaveBeenCalled();
  });
});
