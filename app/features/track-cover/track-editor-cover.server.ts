import { data } from "react-router";
import { toYoutubeWatchUrl } from "#app/features/track-video/youtube-link.ts";
import { getYouTubeVideoMetadata } from "#app/features/youtube-search/youtube-video-cache.server.ts";
import {
  cleanupFailedCoverUpload,
  downloadExternalImage,
  findOrCreateCoverImage,
  getImageDimensions,
} from "#app/utils/cover-management.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { findWriteBlockedLock } from "#app/utils/locks.server.ts";
import { primaryGenreName, snapshotGenreIds } from "#app/utils/track-genres.server.ts";

/**
 * Server side of the track editor's Cover tab (#849): curators upload a cover,
 * get one from the track's own YouTube video, or remove it. Routes gate with
 * `requireCuratorOrAdmin` before calling anything here. The image work reuses
 * the shared cover helpers (sharp re-encode, content-hash dedup, Tigris
 * upload); this module only links the result to `Track.coverImageId` and
 * records each change as a History row (#852).
 */

export type CoverChange = "attached" | "replaced" | "removed";

export type TrackCoverErrorCode =
  | "not_found"
  | "no_cover"
  | "track_locked"
  | "attach_running"
  | "too_large"
  | "invalid_upload"
  | "invalid_image"
  | "no_youtube_link"
  | "youtube_unavailable"
  | "youtube_failed"
  | "save_failed"
  | "bad_request";

export type TrackCoverInfo = {
  objectKey: string;
  width: number | null;
  height: number | null;
  format: string | null;
};

export type TrackCoverState = {
  hasCover: boolean;
  coverObjectKey: string | null;
  width: number | null;
  height: number | null;
  format: string | null;
  ownYoutubeUrl: string | null;
  attachRunning: boolean;
  maxBytes: number;
};

export type TrackCoverChangeResult = {
  ok: true;
  change: CoverChange;
  cover: TrackCoverInfo | null;
};

/** Largest cover file a curator can upload (and largest YouTube thumbnail fetched). */
export const MAX_COVER_UPLOAD_BYTES = 10 * 1024 * 1024;

export function coverError(code: TrackCoverErrorCode, status: number, error: string) {
  return data({ ok: false as const, code, error }, { status });
}

export function tooLargeCoverError(maxBytes: number) {
  return coverError(
    "too_large",
    413,
    `That file is over ${Math.round(maxBytes / (1024 * 1024))} MB. Choose a smaller one.`,
  );
}

// One cover attach at a time per track, across the upload, YouTube and remove
// paths. The app is a single process, so an in-memory set is enough.
const coverAttachesInFlight = new Set<string>();

/** Claim the track's cover slot; false when one is already running. */
export function beginCoverAttach(trackId: string): boolean {
  if (coverAttachesInFlight.has(trackId)) return false;
  coverAttachesInFlight.add(trackId);
  return true;
}

export function endCoverAttach(trackId: string): void {
  coverAttachesInFlight.delete(trackId);
}

export function isCoverAttachRunning(trackId: string): boolean {
  return coverAttachesInFlight.has(trackId);
}

export function coverAttachRunningError() {
  return coverError(
    "attach_running",
    409,
    "A cover is already being attached. Wait for it to finish, then try again.",
  );
}

/**
 * Refuse a cover change before anything is read or written: unknown track,
 * someone else's curator edit lock (ADR-032), or an attach already running.
 */
export async function guardCoverChange(trackId: string, userId: string) {
  const track = await prisma.track.findUnique({ where: { id: trackId }, select: { id: true } });
  if (!track) return coverError("not_found", 404, "Track not found");
  const trackLock = await findWriteBlockedLock(userId, [
    { entityType: "track", entityId: trackId },
  ]);
  if (trackLock) {
    return coverError("track_locked", 409, `${trackLock.lockedByName} is editing this track.`);
  }
  if (isCoverAttachRunning(trackId)) return coverAttachRunningError();
  return null;
}

export async function loadCoverState(trackId: string): Promise<TrackCoverState | null> {
  const track = await prisma.track.findUnique({
    where: { id: trackId },
    select: {
      serviceUrl: true,
      coverImage: { select: { objectKey: true, width: true, height: true, format: true } },
    },
  });
  if (!track) return null;
  const cover = track.coverImage;
  return {
    hasCover: Boolean(cover),
    coverObjectKey: cover?.objectKey ?? null,
    width: cover?.width ?? null,
    height: cover?.height ?? null,
    format: cover?.format ?? null,
    ownYoutubeUrl: toYoutubeWatchUrl(track.serviceUrl),
    attachRunning: isCoverAttachRunning(trackId),
    maxBytes: MAX_COVER_UPLOAD_BYTES,
  };
}

type Db = Pick<typeof prisma, "track" | "trackEdit">;

/**
 * Write the History row for a cover change. `previousCoverImageId` is the
 * cover the track had before the change (null: none), so Restore of the row
 * puts it back. The row snapshots the track's current metadata, so the
 * metadata diffs of neighbouring rows are unaffected and a metadata Restore
 * never touches the cover.
 */
export async function recordCoverChange(
  db: Db,
  trackId: string,
  userId: string,
  change: CoverChange,
  previousCoverImageId: string | null,
  comment: string | null,
) {
  const track = await db.track.findUniqueOrThrow({
    where: { id: trackId },
    select: {
      title: true,
      artistId: true,
      albumId: true,
      genres: { select: { id: true, name: true } },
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
  const { genres, ...snapshot } = track;
  return db.trackEdit.create({
    data: {
      trackId,
      editedBy: userId,
      comment: comment || null,
      coverChange: change,
      coverImageId: previousCoverImageId,
      ...snapshot,
      genre: primaryGenreName(genres ?? []),
      genreIds: snapshotGenreIds(genres),
    },
  });
}

/** True when sharp can read the buffer as an image with real dimensions. */
async function isReadableImage(buffer: Buffer): Promise<boolean> {
  if (buffer.length === 0) return false;
  const { width, height } = await getImageDimensions(buffer);
  return width > 0 && height > 0;
}

/**
 * Store `imageBuffer` as a CoverImage (deduplicated by content hash) and link
 * it to the track. `coverImageId` changes only once the image is stored; any
 * failure before that leaves it as it was. The link and its History row are
 * written in one transaction. The caller holds the cover slot.
 */
async function storeAndLinkCover(
  trackId: string,
  userId: string,
  imageBuffer: Buffer,
  comment: string,
) {
  const exists = await prisma.track.findUnique({ where: { id: trackId }, select: { id: true } });
  if (!exists) return coverError("not_found", 404, "Track not found");

  let coverImage: { id: string; objectKey: string };
  try {
    // No albumId: the album's existing cover must not replace the chosen image.
    coverImage = await findOrCreateCoverImage({ imageBuffer, trackId });
  } catch (error) {
    await cleanupFailedCoverUpload(error);
    console.error(`Failed to store cover for track ${trackId}:`, error);
    return coverError("save_failed", 500, "Couldn't save the cover. Try again.");
  }

  const change = await prisma.$transaction(async (tx) => {
    const current = await tx.track.findUnique({
      where: { id: trackId },
      select: { coverImageId: true },
    });
    if (!current) return null;
    // Identical bytes dedup to the cover the track already has: nothing changes, so no History
    // row (its Restore could never apply). The response still reads "replaced".
    if (current.coverImageId === coverImage.id) return "replaced";
    await tx.track.update({ where: { id: trackId }, data: { coverImageId: coverImage.id } });
    const linkChange: CoverChange = current.coverImageId ? "replaced" : "attached";
    await recordCoverChange(tx, trackId, userId, linkChange, current.coverImageId, comment);
    return linkChange;
  });
  if (!change) return coverError("not_found", 404, "Track not found");

  const cover = await prisma.coverImage.findUniqueOrThrow({
    where: { id: coverImage.id },
    select: { objectKey: true, width: true, height: true, format: true },
  });
  return data({
    ok: true as const,
    change,
    cover,
  } satisfies TrackCoverChangeResult);
}

/** Link an uploaded file's bytes as the track's cover. The caller holds the cover slot. */
export async function linkUploadedCover(trackId: string, userId: string, imageBuffer: Buffer) {
  if (!(await isReadableImage(imageBuffer))) {
    return coverError("invalid_image", 400, "That file isn't an image we can read. Try another.");
  }
  return storeAndLinkCover(trackId, userId, imageBuffer, "Uploaded image");
}

/** YouTube video id of a stored `serviceUrl`, or null when it is not a YouTube link. */
function youtubeVideoId(serviceUrl: string | null | undefined): string | null {
  const watchUrl = toYoutubeWatchUrl(serviceUrl);
  if (!watchUrl) return null;
  return new URL(watchUrl).searchParams.get("v");
}

/**
 * Download the thumbnail of the track's own YouTube video and link it as the
 * cover. The caller has run `guardCoverChange`.
 */
export async function attachOwnYoutubeCover(trackId: string, userId: string) {
  const track = await prisma.track.findUnique({
    where: { id: trackId },
    select: { serviceUrl: true },
  });
  if (!track) return coverError("not_found", 404, "Track not found");
  const videoId = youtubeVideoId(track.serviceUrl);
  if (!videoId) return coverError("no_youtube_link", 400, "This track has no YouTube link.");

  if (!beginCoverAttach(trackId)) return coverAttachRunningError();
  try {
    let thumbnailUrl: string;
    try {
      ({ thumbnailUrl } = await getYouTubeVideoMetadata(videoId));
    } catch {
      return coverError(
        "youtube_unavailable",
        502,
        "That YouTube video isn't available. Try uploading a cover instead.",
      );
    }
    const youtubeFailed = () =>
      coverError("youtube_failed", 502, "Couldn't get the cover from YouTube. Try again.");
    if (!thumbnailUrl) return youtubeFailed();
    const buffer = await downloadExternalImage(thumbnailUrl, MAX_COVER_UPLOAD_BYTES);
    if (!buffer || !(await isReadableImage(buffer))) return youtubeFailed();
    return await storeAndLinkCover(trackId, userId, buffer, "From the track's YouTube video");
  } finally {
    endCoverAttach(trackId);
  }
}

/**
 * Unlink the track's cover. The CoverImage row and its stored object are kept
 * (other tracks or albums may share them by content hash). The unlink and its
 * History row are written in one transaction.
 */
export async function removeTrackCover(trackId: string, userId: string) {
  if (!beginCoverAttach(trackId)) return coverAttachRunningError();
  try {
    const removed = await prisma.$transaction(async (tx) => {
      const current = await tx.track.findUnique({
        where: { id: trackId },
        select: { coverImageId: true },
      });
      if (!current?.coverImageId) return false;
      await tx.track.update({ where: { id: trackId }, data: { coverImageId: null } });
      await recordCoverChange(tx, trackId, userId, "removed", current.coverImageId, null);
      return true;
    });
    if (!removed) return coverError("no_cover", 400, "This track has no cover.");
    return data({
      ok: true as const,
      change: "removed",
      cover: null,
    } satisfies TrackCoverChangeResult);
  } finally {
    endCoverAttach(trackId);
  }
}
