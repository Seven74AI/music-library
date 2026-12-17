import { data } from "react-router";
import { z } from "zod";
import {
  beginCoverAttach,
  endCoverAttach,
  recordCoverChange,
  type CoverChange,
} from "#app/features/track-cover/track-editor-cover.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import {
  assertEditLockInTransaction,
  EditLockTransactionError,
  editLockConflictCopyForEntity,
  findWriteBlockedLock,
  getLockStatus,
  throwEditLockTransactionError,
} from "#app/utils/locks.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import {
  parseGenreIdSnapshot,
  primaryGenreName,
  replaceTrackGenresFromStrings,
  resolveOrderedGenres,
  snapshotGenreIds,
  type GenreRef,
} from "#app/utils/track-genres.server.ts";
import { type Route } from "./+types/$trackId.restore.$editId.ts";

const RestoreSchema = z.object({
  comment: z.string().min(1, "Comment is required to explain why restoring"),
});

const restoredTrackInclude = {
  artist: { select: { id: true, name: true } },
  albumRecord: { select: { id: true, name: true } },
  genres: { select: { id: true, name: true } },
} as const;

/**
 * Restore of a cover row (#852): set the track's cover back to the one it had
 * before that change (`coverImageId`, null for none) and record that as a new
 * cover row. Only the cover changes; metadata, genres and video are left as
 * they are. Holds the track's cover slot, like the Cover tab.
 */
async function restoreCover({
  trackId,
  editId,
  userId,
  comment,
  targetCoverImageId,
}: {
  trackId: string;
  editId: string;
  userId: string;
  comment: string;
  targetCoverImageId: string | null;
}) {
  if (!beginCoverAttach(trackId)) {
    throw data(
      { error: "A cover is already being attached. Wait for it to finish, then try again." },
      { status: 409 },
    );
  }
  try {
    const current = await prisma.track.findUnique({
      where: { id: trackId },
      select: { coverImageId: true },
    });
    if (!current) {
      throw data({ error: "Track not found" }, { status: 404 });
    }
    const currentCoverImageId = current.coverImageId;
    if (currentCoverImageId === targetCoverImageId) {
      throw data({ error: "Track already has this cover" }, { status: 400 });
    }
    if (targetCoverImageId) {
      const cover = await prisma.coverImage.findUnique({
        where: { id: targetCoverImageId },
        select: { id: true },
      });
      if (!cover) {
        throw data({ error: "Cover from restored version no longer exists" }, { status: 404 });
      }
    }

    const change: CoverChange = !targetCoverImageId
      ? "removed"
      : currentCoverImageId
        ? "replaced"
        : "attached";
    const lock = await getLockStatus("track", trackId);
    try {
      return await prisma.$transaction(async (tx) => {
        await assertEditLockInTransaction(tx, "track", trackId, userId, lock);
        const updatedTrack = await tx.track.update({
          where: { id: trackId },
          data: { coverImageId: targetCoverImageId },
          include: restoredTrackInclude,
        });
        const created = await recordCoverChange(
          tx,
          trackId,
          userId,
          change,
          currentCoverImageId,
          `Restore to version ${editId}: ${comment}`,
        );
        const editEntry = await tx.trackEdit.findUniqueOrThrow({
          where: { id: created.id },
          include: { user: { select: { id: true, username: true, name: true } } },
        });
        return { track: updatedTrack, edit: editEntry };
      });
    } catch (error) {
      if (error instanceof EditLockTransactionError) {
        throwEditLockTransactionError(error, editLockConflictCopyForEntity("track"));
      }
      throw error;
    }
  } finally {
    endCoverAttach(trackId);
  }
}

export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "POST") {
    throw data({ error: "Method not allowed" }, { status: 405 });
  }

  const userId = await requireCuratorOrAdmin(request);
  const { trackId, editId } = params;

  if (!trackId) {
    throw data({ error: "Track ID is required" }, { status: 400 });
  }

  if (!editId) {
    throw data({ error: "Edit ID is required" }, { status: 400 });
  }

  // Get and validate request body
  let body;
  try {
    body = await request.json();
  } catch {
    throw data({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parseResult = RestoreSchema.safeParse(body);
  if (!parseResult.success) {
    throw data(
      {
        error: "Validation failed",
        details: parseResult.error.flatten().fieldErrors,
      },
      { status: 400 },
    );
  }

  const { comment } = parseResult.data;

  // Verify track exists
  const track = await prisma.track.findUnique({
    where: { id: trackId },
    select: {
      id: true,
      title: true,
      artistId: true,
      albumId: true,
      genres: {
        select: {
          id: true,
          name: true,
        },
      },
      year: true,
      trackNumber: true,
      albumArtist: true,
      bpm: true,
      label: true,
      isrc: true,
      releaseDate: true,
      originalDate: true,
      originalYear: true,
      totalTracks: true,
      totalDiscs: true,
      lyrics: true,
    },
  });

  if (!track) {
    throw data({ error: "Track not found" }, { status: 404 });
  }

  const blockedLock = await findWriteBlockedLock(userId, [
    { entityType: "track", entityId: trackId },
  ]);
  if (blockedLock) {
    throw data(
      {
        error: "Locked",
        message: `${blockedLock.lockedByName} is currently editing this track`,
      },
      { status: 409 },
    );
  }

  // Verify edit exists and belongs to this track
  const editToRestore = await prisma.trackEdit.findUnique({
    where: { id: editId },
    select: {
      id: true,
      trackId: true,
      title: true,
      artistId: true,
      albumId: true,
      genre: true,
      genreIds: true,
      year: true,
      trackNumber: true,
      albumArtist: true,
      bpm: true,
      label: true,
      isrc: true,
      releaseDate: true,
      originalDate: true,
      originalYear: true,
      totalTracks: true,
      totalDiscs: true,
      lyrics: true,
      coverChange: true,
      coverImageId: true,
    },
  });

  if (!editToRestore) {
    throw data({ error: "Edit not found" }, { status: 404 });
  }

  if (editToRestore.trackId !== trackId) {
    throw data({ error: "Edit does not belong to this track" }, { status: 400 });
  }

  // A cover row restores only the cover; metadata rows never touch it.
  if (editToRestore.coverChange) {
    const result = await restoreCover({
      trackId,
      editId,
      userId,
      comment,
      targetCoverImageId: editToRestore.coverImageId,
    });
    return data(result);
  }

  // Verify artist exists
  const artist = await prisma.artist.findUnique({
    where: { id: editToRestore.artistId },
    select: { id: true },
  });

  if (!artist) {
    throw data({ error: "Artist from restored version no longer exists" }, { status: 404 });
  }

  // Verify album exists if provided
  if (editToRestore.albumId) {
    const album = await prisma.album.findUnique({
      where: { id: editToRestore.albumId },
      select: { id: true },
    });

    if (!album) {
      throw data({ error: "Album from restored version no longer exists" }, { status: 404 });
    }
  }

  const parsedGenreIds = parseGenreIdSnapshot(editToRestore.genreIds);
  if (parsedGenreIds.status === "invalid") {
    throw data({ error: "Invalid genre snapshot" }, { status: 400 });
  }

  let restoredGenres: GenreRef[] | undefined;
  if (parsedGenreIds.status === "present") {
    const resolved = await resolveOrderedGenres(parsedGenreIds.ids);
    if (!resolved.ok) {
      throw data(
        { error: "One or more genres from the restored version no longer exist" },
        { status: 404 },
      );
    }
    restoredGenres = resolved.genres;
  }

  const lock = await getLockStatus("track", trackId);

  let result: {
    track:
      | Awaited<ReturnType<typeof prisma.track.update>>
      | NonNullable<Awaited<ReturnType<typeof prisma.track.findUnique>>>;
    edit: Awaited<ReturnType<typeof prisma.trackEdit.create>>;
  };
  try {
    result = await prisma.$transaction(async (tx) => {
      await assertEditLockInTransaction(tx, "track", trackId, userId, lock);

      // Create history entry with current state (before restore)
      const editEntry = await tx.trackEdit.create({
        data: {
          trackId: track.id,
          editedBy: userId,
          comment: `Restore to version ${editId}: ${comment}`,
          // Snapshot current state
          title: track.title,
          artistId: track.artistId,
          albumId: track.albumId,
          genre: primaryGenreName(track.genres ?? []),
          genreIds: snapshotGenreIds(track.genres),
          year: track.year,
          trackNumber: track.trackNumber,
          albumArtist: track.albumArtist,
          bpm: track.bpm,
          label: track.label,
          isrc: track.isrc,
          releaseDate: track.releaseDate,
          originalDate: track.originalDate,
          originalYear: track.originalYear,
          totalTracks: track.totalTracks,
          totalDiscs: track.totalDiscs,
          lyrics: track.lyrics,
        },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              name: true,
            },
          },
        },
      });

      // Update track with restored data
      const updatedTrack = await tx.track.update({
        where: { id: trackId },
        data: {
          title: editToRestore.title,
          artistId: editToRestore.artistId,
          albumId: editToRestore.albumId,
          ...(restoredGenres !== undefined && {
            genres: {
              set: restoredGenres.map((genre) => ({ id: genre.id })),
            },
          }),
          year: editToRestore.year,
          trackNumber: editToRestore.trackNumber,
          albumArtist: editToRestore.albumArtist,
          bpm: editToRestore.bpm,
          label: editToRestore.label,
          isrc: editToRestore.isrc,
          releaseDate: editToRestore.releaseDate,
          originalDate: editToRestore.originalDate,
          originalYear: editToRestore.originalYear,
          totalTracks: editToRestore.totalTracks,
          totalDiscs: editToRestore.totalDiscs,
          lyrics: editToRestore.lyrics,
        },
        include: {
          artist: {
            select: {
              id: true,
              name: true,
            },
          },
          albumRecord: {
            select: {
              id: true,
              name: true,
            },
          },
          genres: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      });

      if (restoredGenres === undefined && parsedGenreIds.status === "absent") {
        await replaceTrackGenresFromStrings(tx, trackId, editToRestore.genre);
      }

      const trackWithGenres =
        restoredGenres === undefined && parsedGenreIds.status === "absent"
          ? await tx.track.findUnique({
              where: { id: trackId },
              include: {
                artist: { select: { id: true, name: true } },
                albumRecord: { select: { id: true, name: true } },
                genres: { select: { id: true, name: true } },
              },
            })
          : updatedTrack;

      return {
        track: trackWithGenres ?? updatedTrack,
        edit: editEntry,
      };
    });
  } catch (error) {
    if (error instanceof EditLockTransactionError) {
      throwEditLockTransactionError(error, editLockConflictCopyForEntity("track"));
    }
    throw error;
  }

  return data(result);
}

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}
