import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { data } from "react-router";
import { isAllowedArchiveDownloadUrl } from "#app/features/audio-archive/yt-dlp.server.ts";
import { getCookieFilePath } from "#app/features/audio-archive/youtube-cookie.server.ts";
import {
  getMaxVideoUploadBytes,
  ingestTrackVideoFromPath,
  VideoIngestError,
} from "#app/features/track-video/ingest-video.server.ts";
import { fetchYoutubeVideo } from "#app/features/track-video/youtube-video.server.ts";
import { requireVideoAttachable } from "#app/features/karaoke-generation/versions.server.ts";
import { prisma } from "#app/utils/db.server.ts";

const inFlightAttaches = new Set<string>();

/**
 * Attach a YouTube video as the track's single video file. Shared by the
 * karaoke editor route and the track editor route; callers gate on the role
 * (curator or admin) first. The URL is checked with the audio-archive SSRF
 * guard (canonical watch URLs only) before any download; the result goes
 * through the same ingest path as upload-video.
 *
 * `versionId` (karaoke editor's Add/Replace video) gates on that version
 * before the track's video file is touched.
 */
export async function attachYoutubeVideo({
  userId,
  trackId,
  url,
  versionId,
}: {
  userId: string;
  trackId: string;
  url: string;
  versionId?: string;
}) {
  if (!isAllowedArchiveDownloadUrl(url)) {
    return data(
      {
        success: false as const,
        error: "Only canonical https://www.youtube.com/watch?v=… URLs are allowed",
      },
      { status: 400 },
    );
  }
  const track = await prisma.track.findUnique({ where: { id: trackId }, select: { id: true } });
  if (!track) return data({ success: false as const, error: "Track not found" }, { status: 404 });
  if (versionId) {
    // Refuse before the track's single video file is touched.
    const blocked = await requireVideoAttachable(versionId, trackId, userId);
    if (blocked) return blocked;
  }

  if (inFlightAttaches.has(userId)) {
    return data(
      { success: false as const, error: "A YouTube attach is already in progress" },
      { status: 429 },
    );
  }
  inFlightAttaches.add(userId);
  const workDir = mkdtempSync(join(tmpdir(), "yt-video-"));
  try {
    const cookieFile = getCookieFilePath();
    const fetched = await fetchYoutubeVideo(url, {
      outputDir: workDir,
      maxBytes: getMaxVideoUploadBytes(),
      cookieFile: existsSync(cookieFile) ? cookieFile : undefined,
    });
    if (!fetched.ok) {
      return data(
        {
          success: false as const,
          error: "Could not fetch the YouTube video. Please upload the video file instead.",
        },
        { status: 502 },
      );
    }
    try {
      const { videoFile, transcoded } = await ingestTrackVideoFromPath({
        trackId,
        inputPath: fetched.filePath,
        fileName: null,
      });
      return data({
        success: true as const,
        transcoded,
        videoFile: {
          id: videoFile.id,
          trackId: videoFile.trackId,
          format: videoFile.format,
          fileSize: videoFile.fileSize,
        },
      });
    } catch (error) {
      if (error instanceof VideoIngestError) {
        return data(
          { success: false as const, error: error.message },
          { status: error.kind === "track_not_found" ? 404 : 400 },
        );
      }
      throw error;
    }
  } finally {
    inFlightAttaches.delete(userId);
    rmSync(workDir, { recursive: true, force: true });
  }
}
