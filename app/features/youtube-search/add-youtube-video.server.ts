/**
 * Add a YouTube video to the caller's library in one action (gh-800, PRD
 * R9/R10/R11/R16).
 *
 * Given only a video id, `addYouTubeVideoToLibrary` finds or creates the
 * catalog Track, ensures its ArchiveJob (audio download) and adds it to the
 * user's library.
 *
 * - Refuses before any DB write or YouTube call when audio downloads are off
 *   (a Track that can never play is useless, R16).
 * - Metadata is server-side only: the video-id cache (filled by the capped
 *   search) or `getYouTubeVideoDetails`. Nothing from the client is stored.
 * - An existing Track is never written to (curator edits win, R11) and costs
 *   no YouTube call: the DB is checked first.
 * - A new Track takes the raw YouTube title and channel name (R10), created
 *   with its ArchiveJob in one transaction. Its cover is the video thumbnail,
 *   stored as a CoverImage before the transaction (gh-840); a failed download
 *   leaves the Track without a cover instead of failing the add.
 * - Idempotent: an empty-update upsert absorbs most races; a unique-constraint
 *   error from a true race retries the step once, which finds the Track.
 */

import { YOUTUBE_SERVICE } from "#app/constants/services.ts";
import {
  enqueueArchiveJob,
  scheduleArchiveQueueTickAfterCommit,
} from "#app/features/audio-archive/auto-enqueue.server.ts";
import { addTrackToUserLibrary } from "#app/features/user-library/user-library.server.ts";
import { getOrCreateArtistTx } from "#app/utils/artist-management.server.ts";
import {
  cleanupFailedCoverUpload,
  downloadExternalImage,
  findOrCreateCoverImage,
} from "#app/utils/cover-management.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { isUniqueConstraintError } from "#app/utils/prisma-errors.ts";
import {
  YouTubeError,
  YouTubeNotFoundError,
  YouTubeQuotaError,
} from "#app/utils/youtube-errors.ts";
import { getYouTubeVideoMetadata } from "./youtube-video-cache.server.ts";

const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export type AddYouTubeVideoResult =
  | { status: "added"; trackId: string; created: boolean }
  | { status: "invalid" }
  | { status: "disabled" }
  | { status: "not-found" }
  | { status: "limit-reached"; reason: "quota" }
  | { status: "unavailable" };

type TrackStep = { trackId: string; created: boolean };

function trackKey(videoId: string) {
  return { serviceId_externalId: { serviceId: YOUTUBE_SERVICE.ID, externalId: videoId } };
}

/**
 * Store a new Track's YouTube thumbnail as a (content-hash deduped) CoverImage.
 * Runs outside any transaction so a slow download never holds the write lock.
 * Never throws: a missing cover must not cost the user the library add.
 */
async function coverImageIdForThumbnail(thumbnailUrl: string): Promise<string | null> {
  if (!thumbnailUrl) return null;
  try {
    const imageBuffer = await downloadExternalImage(thumbnailUrl);
    if (!imageBuffer) return null;
    const cover = await findOrCreateCoverImage({ imageBuffer });
    return cover.id;
  } catch (error) {
    console.warn(`Storing the YouTube thumbnail ${thumbnailUrl} as a cover failed`, error);
    await cleanupFailedCoverUpload(error);
    return null;
  }
}

async function findOrCreateTrack(videoId: string): Promise<TrackStep> {
  const existing = await prisma.track.findUnique({
    where: trackKey(videoId),
    select: { id: true },
  });
  if (existing) {
    // No Track write and no YouTube call: only make sure the download is queued.
    const enqueued = await prisma.$transaction((tx) => enqueueArchiveJob(tx, existing.id));
    scheduleArchiveQueueTickAfterCommit(enqueued);
    return { trackId: existing.id, created: false };
  }

  const video = await getYouTubeVideoMetadata(videoId);
  const coverImageId = await coverImageIdForThumbnail(video.thumbnailUrl);

  const result = await prisma.$transaction(async (tx) => {
    // Another add may have committed since the read above: keep its Track as is.
    const raced = await tx.track.findUnique({ where: trackKey(videoId), select: { id: true } });
    let track: { id: string };
    if (raced) {
      track = raced;
    } else {
      const artist = await getOrCreateArtistTx(tx, video.artist);
      track = await tx.track.upsert({
        where: trackKey(videoId),
        update: {},
        create: {
          title: video.title,
          artistId: artist.id,
          serviceId: YOUTUBE_SERVICE.ID,
          externalId: videoId,
          serviceUrl: video.serviceUrl,
          duration: video.duration,
          releaseDate: video.publishedAt ? new Date(video.publishedAt) : null,
          coverImageId,
        },
        select: { id: true },
      });
    }
    const archiveQueueTickNeeded = await enqueueArchiveJob(tx, track.id);
    return { trackId: track.id, created: !raced, archiveQueueTickNeeded };
  });

  scheduleArchiveQueueTickAfterCommit(result.archiveQueueTickNeeded);
  return { trackId: result.trackId, created: result.created };
}

export async function addYouTubeVideoToLibrary({
  userId,
  videoId,
}: {
  userId: string;
  videoId: string;
}): Promise<AddYouTubeVideoResult> {
  if (process.env.AUDIO_ARCHIVE_ENABLED !== "true") return { status: "disabled" };
  if (!YOUTUBE_VIDEO_ID.test(videoId)) return { status: "invalid" };

  try {
    let step: TrackStep;
    try {
      step = await findOrCreateTrack(videoId);
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      // A concurrent add won the race: the second pass finds its Track.
      step = await findOrCreateTrack(videoId);
    }

    const library = await addTrackToUserLibrary(step.trackId, userId);
    if (!library.success) return { status: "unavailable" };

    return { status: "added", trackId: step.trackId, created: step.created };
  } catch (error) {
    if (error instanceof YouTubeNotFoundError) return { status: "not-found" };
    if (error instanceof YouTubeQuotaError) return { status: "limit-reached", reason: "quota" };
    if (!(error instanceof YouTubeError)) console.error("Adding a YouTube video failed", error);
    return { status: "unavailable" };
  }
}
