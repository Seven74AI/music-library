import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { data } from "react-router";
import {
  categorizeStderr,
  isAllowedArchiveDownloadUrl,
} from "#app/features/audio-archive/yt-dlp.server.ts";
import { getCookieFilePath } from "#app/features/audio-archive/youtube-cookie.server.ts";
import { isKaraokeLockedByOther } from "#app/features/karaoke-generation/versions.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { findWriteBlockedLock } from "#app/utils/locks.server.ts";
import { primaryGenreName, snapshotGenreIds } from "#app/utils/track-genres.server.ts";
import {
  getMaxVideoUploadBytes,
  ingestTrackVideoFromPath,
  VideoIngestError,
} from "./ingest-video.server.ts";
import { deleteUnreferencedVideoObjectKeys } from "./video-cleanup.server.ts";
import { formatVideoFacts, formatVideoLimit, toYoutubeWatchUrl } from "./youtube-link.ts";
import { fetchYoutubeVideo } from "./youtube-video.server.ts";

/**
 * Server side of the track editor's Video tab (#737): curators attach, replace
 * and remove the track's one video. Routes gate with `requireCuratorOrAdmin`
 * before calling anything here. Karaoke's own add-video paths do not use this.
 */

export type VideoChange = "attached" | "replaced" | "removed";

export type TrackVideoErrorCode =
  | "not_found"
  | "no_video"
  | "track_locked"
  | "karaoke_locked"
  | "attach_running"
  | "too_large"
  | "invalid_upload"
  | "invalid_media"
  | "not_youtube"
  | "no_youtube_link"
  | "youtube_unavailable"
  | "youtube_failed"
  | "bad_request";

export type TrackVideoState = {
  hasVideo: boolean;
  format: string | null;
  fileSize: number | null;
  karaokeVersionCount: number;
  attachRunning: boolean;
  ownYoutubeUrl: string | null;
  maxBytes: number;
};

export type TrackVideoChangeResult = {
  ok: true;
  change: VideoChange;
  video: { format: string | null; fileSize: number | null } | null;
};

export function videoError(code: TrackVideoErrorCode, status: number, error: string) {
  return data({ ok: false as const, code, error }, { status });
}

// One attach at a time per track, across the upload and YouTube paths. The app
// is a single process, so an in-memory set is enough (as in attach-youtube).
const attachesInFlight = new Set<string>();

/** Claim the track's attach slot; false when one is already running. */
export function beginAttach(trackId: string): boolean {
  if (attachesInFlight.has(trackId)) return false;
  attachesInFlight.add(trackId);
  return true;
}

export function endAttach(trackId: string): void {
  attachesInFlight.delete(trackId);
}

export function isAttachRunning(trackId: string): boolean {
  return attachesInFlight.has(trackId);
}

function attachRunningError() {
  return videoError(
    "attach_running",
    409,
    "A video is already being attached. Wait for it to finish, then try again.",
  );
}

/**
 * Refuse a video change before anything is read or written: unknown track,
 * someone else's curator edit lock (ADR-032), someone else's karaoke edit lock
 * (checked, never taken), or an attach already running for the track.
 */
export async function guardVideoChange(trackId: string, userId: string) {
  const track = await prisma.track.findUnique({ where: { id: trackId }, select: { id: true } });
  if (!track) return videoError("not_found", 404, "Track not found");
  const trackLock = await findWriteBlockedLock(userId, [
    { entityType: "track", entityId: trackId },
  ]);
  if (trackLock) {
    return videoError("track_locked", 409, `${trackLock.lockedByName} is editing this track.`);
  }
  if (await isKaraokeLockedByOther(trackId, userId)) {
    return videoError(
      "karaoke_locked",
      409,
      "Someone is editing this track's karaoke. Try again later.",
    );
  }
  if (isAttachRunning(trackId)) return attachRunningError();
  return null;
}

type Db = Pick<typeof prisma, "track" | "trackEdit">;

/**
 * Write the History row for a video change. It snapshots the track's current
 * metadata, so the metadata diffs of neighbouring rows are unaffected and a
 * Restore of any row stays metadata-only.
 */
export async function recordVideoChange(
  db: Db,
  trackId: string,
  userId: string,
  change: VideoChange,
  facts: string,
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
      comment: facts || null,
      videoChange: change,
      ...snapshot,
      genre: primaryGenreName(genres ?? []),
      genreIds: snapshotGenreIds(genres),
    },
  });
}

/**
 * Ingest a local file as the track's video and record it in History. The old
 * video (if any) stays until ingest has finished; ingest upserts in place.
 */
export async function ingestAndRecord(params: {
  trackId: string;
  userId: string;
  inputPath: string;
  fileName: string | null;
}) {
  const { trackId, userId, inputPath, fileName } = params;
  const existed = Boolean(
    await prisma.trackVideoFile.findUnique({ where: { trackId }, select: { id: true } }),
  );
  let videoFile;
  try {
    ({ videoFile } = await ingestTrackVideoFromPath({ trackId, inputPath, fileName }));
  } catch (error) {
    if (error instanceof VideoIngestError) {
      if (error.kind === "track_not_found") return videoError("not_found", 404, error.message);
      if (error.kind === "invalid_media") {
        return videoError(
          "invalid_media",
          400,
          "That file isn't a video we can read. Try another file.",
        );
      }
    }
    throw error;
  }
  const change: VideoChange = existed ? "replaced" : "attached";
  await recordVideoChange(
    prisma,
    trackId,
    userId,
    change,
    formatVideoFacts(videoFile.format, videoFile.fileSize),
  );
  return data({
    ok: true as const,
    change,
    video: { format: videoFile.format, fileSize: videoFile.fileSize },
  } satisfies TrackVideoChangeResult);
}

/**
 * Download `url` (any link `toYoutubeWatchUrl` accepts) and attach it. The
 * caller has run `guardVideoChange`.
 */
export async function attachFromYoutube(trackId: string, userId: string, url: string) {
  const watchUrl = toYoutubeWatchUrl(url);
  // The download guard runs here too, on the normalised link, before anything is fetched.
  if (!watchUrl || !isAllowedArchiveDownloadUrl(watchUrl)) {
    return videoError(
      "not_youtube",
      400,
      "Enter a YouTube link, like https://www.youtube.com/watch?v=…",
    );
  }
  if (!beginAttach(trackId)) return attachRunningError();
  const workDir = mkdtempSync(join(tmpdir(), "track-editor-yt-"));
  try {
    const cookieFile = getCookieFilePath();
    const fetched = await fetchYoutubeVideo(watchUrl, {
      outputDir: workDir,
      maxBytes: getMaxVideoUploadBytes(),
      cookieFile: existsSync(cookieFile) ? cookieFile : undefined,
    });
    if (!fetched.ok) {
      const category = categorizeStderr(fetched.error);
      if (category === "VIDEO_UNAVAILABLE" || category === "GEO_BLOCKED") {
        return videoError(
          "youtube_unavailable",
          502,
          "That YouTube video isn't available. Try another link.",
        );
      }
      return videoError("youtube_failed", 502, "Couldn't get the video from YouTube. Try again.");
    }
    return await ingestAndRecord({ trackId, userId, inputPath: fetched.filePath, fileName: null });
  } finally {
    endAttach(trackId);
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Remove the track's video: delete the row (karaoke versions' `videoFileId`
 * becomes null through `onDelete: SetNull`) and record it, then delete the
 * stored object unless another row still uses the same key.
 */
export async function removeTrackVideo(trackId: string, userId: string) {
  // Hold the attach slot so no attach can start while the row is removed.
  if (!beginAttach(trackId)) return attachRunningError();
  try {
    return await removeHoldingSlot(trackId, userId);
  } finally {
    endAttach(trackId);
  }
}

async function removeHoldingSlot(trackId: string, userId: string) {
  const removed = await prisma.$transaction(async (tx) => {
    const row = await tx.trackVideoFile.findUnique({
      where: { trackId },
      select: { id: true, objectKey: true, format: true, fileSize: true },
    });
    if (!row) return null;
    await tx.trackVideoFile.delete({ where: { id: row.id } });
    await recordVideoChange(
      tx,
      trackId,
      userId,
      "removed",
      formatVideoFacts(row.format, row.fileSize),
    );
    return row;
  });
  if (!removed) return videoError("no_video", 404, "This track has no video.");
  await deleteUnreferencedVideoObjectKeys([removed.objectKey]);
  return data({
    ok: true as const,
    change: "removed",
    video: null,
  } satisfies TrackVideoChangeResult);
}

export async function loadVideoState(trackId: string): Promise<TrackVideoState | null> {
  const track = await prisma.track.findUnique({
    where: { id: trackId },
    select: {
      serviceUrl: true,
      videoFile: {
        select: { format: true, fileSize: true, _count: { select: { karaokeVersions: true } } },
      },
    },
  });
  if (!track) return null;
  const video = track.videoFile;
  return {
    hasVideo: Boolean(video),
    format: video?.format ?? null,
    fileSize: video?.fileSize ?? null,
    karaokeVersionCount: video?._count.karaokeVersions ?? 0,
    attachRunning: isAttachRunning(trackId),
    ownYoutubeUrl: toYoutubeWatchUrl(track.serviceUrl),
    maxBytes: getMaxVideoUploadBytes(),
  };
}

/** "That file is over 500 MB. Choose a smaller one." for the configured limit. */
export function tooLargeError(maxBytes: number) {
  return videoError(
    "too_large",
    413,
    `That file is over ${formatVideoLimit(maxBytes)}. Choose a smaller one.`,
  );
}
