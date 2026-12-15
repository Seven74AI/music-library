/**
 * Video-id-keyed YouTube metadata cache (gh-800, PRD R9).
 *
 * The capped search (gh-799) caches by QUERY, so its entries cannot be looked
 * up by video id. Each fresh search also writes every returned video here,
 * keyed by id, so adding a video right after finding it spends no quota.
 * On a miss the add path fetches the video with `getYouTubeVideoDetails`
 * (1 quota unit) through `cachified`; thrown errors are never cached.
 */

import { createCacheEntry } from "@epic-web/cachified";
import { z } from "zod";
import { cache, cachified } from "#app/utils/cache.server.ts";
import { getYouTubeVideoDetails } from "#app/utils/youtube-search.server.ts";
import { type VideoData } from "#app/utils/youtube-utils.ts";

const VIDEO_CACHE_TTL_MS = 60 * 60 * 1000;

const videoSchema = z.object({
  id: z.string(),
  title: z.string(),
  artist: z.string(),
  duration: z.number().nullable(),
  thumbnailUrl: z.string(),
  serviceUrl: z.string(),
  publishedAt: z.string(),
});

export function youtubeVideoCacheKey(videoId: string): string {
  return `youtube-video:v1:${videoId}`;
}

/** Best effort: a failed cache write never fails the caller. */
export async function cacheYouTubeVideos(videos: VideoData[]): Promise<void> {
  await Promise.all(
    videos.map(async (video) => {
      try {
        await cache.set(
          youtubeVideoCacheKey(video.id),
          createCacheEntry(video, { ttl: VIDEO_CACHE_TTL_MS, swr: 0 }),
        );
      } catch (error) {
        console.warn(`Failed to cache YouTube video ${video.id}`, error);
      }
    }),
  );
}

/** Cached video metadata, or a fresh `getYouTubeVideoDetails` fetch (errors uncached, rethrown). */
export async function getYouTubeVideoMetadata(videoId: string): Promise<VideoData> {
  return cachified(
    {
      key: youtubeVideoCacheKey(videoId),
      cache,
      ttl: VIDEO_CACHE_TTL_MS,
      swr: 0,
      fallbackToCache: false,
      checkValue: videoSchema,
      getFreshValue: () => getYouTubeVideoDetails(videoId),
    },
    // Quiet reporter: YouTube errors are expected outcomes, mapped by the caller.
    () => () => {},
  );
}
