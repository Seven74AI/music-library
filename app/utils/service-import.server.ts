/**
 * Service import utilities.
 *
 * Provides importTrackDirectly() for importing a single YouTube video
 * as a Track, auto-enqueuing it for audio archiving.
 *
 * Called from the /music/services/youtube/import page.
 */

import { YOUTUBE_SERVICE } from "#app/constants/services";
import {
  enqueueArchiveJob,
  scheduleArchiveQueueTickAfterCommit,
} from "#app/features/audio-archive/auto-enqueue.server";
import { getServiceByName } from "#app/features/service-playlist/service-playlist.server";
import { getOrCreateArtistTx } from "#app/utils/artist-management.server";
import { prisma } from "#app/utils/db.server";
import {
  SERVICE_IMPORT_CLIENT_ERROR_MESSAGE,
  handleServiceError,
} from "#app/utils/error-handlers.server";
import { getYouTubeVideoDetails } from "#app/utils/youtube-search.server";

/**
 * Result type for importTrackDirectly.
 */
export interface ImportTrackResult {
  success: boolean;
  trackId?: string;
  error?: string;
  action: "created" | "unchanged" | "failed";
}

/**
 * YouTube hosts we accept when parsing a URL. Host allow-listing is applied
 * uniformly across every URL branch (`?v=`, `/embed/`, youtu.be) so a
 * look-alike host cannot smuggle a video ID through.
 */
const ALLOWED_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "youtu.be",
  "m.youtube.com",
  "music.youtube.com",
]);

function isAllowedYouTubeHost(hostname: string): boolean {
  return (
    ALLOWED_YOUTUBE_HOSTS.has(hostname) ||
    hostname.endsWith(".youtube.com") ||
    hostname.endsWith(".youtu.be")
  );
}

/**
 * Extract YouTube video ID from a URL or return the string as-is if it's
 * already a plain video ID.
 */
export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();

  // Already a plain video ID (11 chars alphanumeric + _ -)
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  // Try to extract from various YouTube URL formats
  try {
    const url = new URL(trimmed);
    if (!isAllowedYouTubeHost(url.hostname)) return null;
    // youtube.com/watch?v=VIDEO_ID
    if (url.searchParams.has("v")) {
      const v = url.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    }
    // youtu.be/VIDEO_ID
    if (url.hostname === "youtu.be" && /^\/[A-Za-z0-9_-]{11}$/.test(url.pathname)) {
      return url.pathname.slice(1);
    }
    // youtube.com/embed/VIDEO_ID
    const embedMatch = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})/);
    if (embedMatch) return embedMatch[1]!;
  } catch {
    // Not a valid URL — not a valid video ID either
    return null;
  }

  return null;
}

/**
 * Import a single YouTube video directly as a Track.
 *
 * - Resolves YouTube video details via the YouTube API
 * - Gets or creates the Artist (from channelTitle)
 * - Creates the Track on serviceId_externalId if it does not exist yet
 *   (maps publishedAt to releaseDate). An existing Track keeps its metadata:
 *   title, artist, duration and release date are never overwritten, so
 *   curator edits survive a re-import.
 * - Ensures an ArchiveJob for audio processing (new or existing Track)
 *
 * @param videoIdOrUrl - YouTube video ID or full URL
 * @returns ImportTrackResult with success status and trackId
 */
export async function importTrackDirectly(videoIdOrUrl: string): Promise<ImportTrackResult> {
  // Extract video ID from URL
  const videoId = extractYouTubeVideoId(videoIdOrUrl);
  if (!videoId) {
    return {
      success: false,
      error: "Invalid YouTube video ID or URL. Please provide a valid YouTube URL or video ID.",
      action: "failed",
    };
  }

  try {
    // Fetch video details from YouTube API
    const videoDetails = await getYouTubeVideoDetails(videoId);

    // Look up the YouTube service
    const service = await getServiceByName(YOUTUBE_SERVICE.NAME);

    // Use a transaction for atomicity
    const result = await prisma.$transaction(
      async (
        tx,
      ): Promise<{
        trackId: string;
        action: "created" | "unchanged";
        archiveQueueTickNeeded: boolean;
      }> => {
        const trackKey = {
          serviceId_externalId: {
            serviceId: service.id,
            externalId: videoId,
          },
        };

        // An existing track keeps its metadata (curator edits win): no
        // update, no new artist row, only ensure the ArchiveJob below.
        const existingTrack = await tx.track.findUnique({
          where: trackKey,
          select: { id: true },
        });

        let track: { id: string };
        if (existingTrack) {
          track = existingTrack;
        } else {
          // Get or create the artist (from channelTitle)
          const artist = await getOrCreateArtistTx(tx, videoDetails.artist);

          // Upsert with an empty update: never writes metadata over a track
          // that already exists under this key.
          track = await tx.track.upsert({
            where: trackKey,
            update: {},
            create: {
              title: videoDetails.title,
              artistId: artist.id,
              serviceId: service.id,
              externalId: videoId,
              serviceUrl: videoDetails.serviceUrl,
              duration: videoDetails.duration,
              releaseDate: videoDetails.publishedAt ? new Date(videoDetails.publishedAt) : null,
            },
            select: { id: true },
          });
        }

        const archiveQueueTickNeeded = await enqueueArchiveJob(tx, track.id);

        const action = existingTrack ? "unchanged" : "created";
        return { trackId: track.id, action, archiveQueueTickNeeded };
      },
    );

    scheduleArchiveQueueTickAfterCommit(result.archiveQueueTickNeeded);

    return {
      success: true,
      trackId: result.trackId,
      action: result.action,
    };
  } catch (error) {
    // YouTube-specific errors (quota, auth, not found) bubble up naturally
    // as they extend Error and will be caught here
    const handled = handleServiceError(
      error,
      "importTrackDirectly",
      "YouTube",
      SERVICE_IMPORT_CLIENT_ERROR_MESSAGE,
    );
    return {
      ...handled,
      action: "failed" as const,
    };
  }
}
