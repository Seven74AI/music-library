/**
 * Capped, cached and deduped YouTube search (gh-799, PRD R2/R6-R8/R17-R22).
 *
 * One YouTube search costs ~101 quota units against a ~10,000/day per-project
 * pool, so every server-side YouTube search for a signed-in user goes through
 * `searchYouTubeCapped`:
 *
 * - Repeat queries are served from a 1 h cache shared across users, keyed by
 *   the normalised query. A hit never touches the burst guard, the daily
 *   counter or the YouTube API.
 * - On a miss (or a forced refresh) a non-admin user first reserves one search
 *   on an atomic per-user, per-UTC-day database counter capped at 20, then
 *   passes a 5/min in-memory burst guard. Admins skip both. These checks run
 *   per user, before the shared fetch, so no user's decision is shared.
 * - The fetch itself goes through `cachified`, so concurrent misses of one
 *   query (from users who all passed their own checks) share one YouTube call.
 * - Thrown errors are never cached. A failed YouTube call releases the reserved
 *   count: it returned no results, so it should not spend the daily allowance.
 * - Videos that are already catalog Tracks are dropped on every read, unless
 *   the caller asks to keep them (the import page, gh-806).
 * - Each fresh result is also cached by video id (`youtube-video-cache`), so
 *   adding a video found here costs no extra quota.
 */

import { isExpired } from "@epic-web/cachified";
import { z } from "zod";
import { YOUTUBE_SERVICE } from "#app/constants/services.ts";
import { getUtcDayStart } from "#app/features/usage-analytics/record-usage.server.ts";
import { cache, cachified } from "#app/utils/cache.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { userHasRoleById } from "#app/utils/permissions.server.ts";
import { ROLES } from "#app/utils/permissions.ts";
import { makeRateLimiter } from "#app/utils/rate-limit.server.ts";
import { YouTubeError, YouTubeQuotaError } from "#app/utils/youtube-errors.ts";
import { shouldMockYouTube } from "#app/utils/youtube-mock-utils.ts";
import { searchYouTubeVideos } from "#app/utils/youtube-search.server.ts";
import { type VideoData } from "#app/utils/youtube-utils.ts";
import { cacheYouTubeVideos } from "./youtube-video-cache.server.ts";

const DAILY_SEARCH_CAP = 20;
const RESULTS_PER_SEARCH = 10;
const CACHE_TTL_MS = 60 * 60 * 1000;
const BURST_PER_MINUTE = 5;

const burstLimiter = makeRateLimiter("youtube-search-burst", BURST_PER_MINUTE);

export type CappedYouTubeSearchResult =
  | { status: "ok"; results: VideoData[]; fetchedAt: string; fromCache: boolean }
  | { status: "limit-reached"; reason: "daily-cap" | "quota" }
  | { status: "limit-reached"; reason: "burst"; retryAfterSeconds: number }
  | { status: "unavailable" };

const cachedSearchSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      artist: z.string(),
      duration: z.number().nullable(),
      thumbnailUrl: z.string(),
      serviceUrl: z.string(),
      publishedAt: z.string(),
    }),
  ),
  fetchedAt: z.string(),
});

type CachedSearch = { results: VideoData[]; fetchedAt: string };

/** A fresh, well-formed cache entry, or null (expired or malformed is a miss). */
async function readCachedSearch(key: string): Promise<CachedSearch | null> {
  const entry = await cache.get(key);
  if (!entry || isExpired(entry.metadata) !== false) return null;
  const parsed = cachedSearchSchema.safeParse(entry.value);
  return parsed.success ? parsed.data : null;
}

/** Trimmed, lower-cased, whitespace collapsed: the cache key for a query. */
export function normaliseYouTubeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

/** True when a YouTube search can run: mocks are on or an API key is set. */
export function isYouTubeSearchConfigured(): boolean {
  return shouldMockYouTube() || Boolean(process.env.YOUTUBE_API_KEY);
}

/**
 * True when the search page may offer YouTube results (PRD R16/R17): audio
 * downloads are on (an added video could never play otherwise) and a search
 * can run. The caller still checks that the user is signed in (R2).
 */
export function isYouTubeSearchAvailable(): boolean {
  return process.env.AUDIO_ARCHIVE_ENABLED === "true" && isYouTubeSearchConfigured();
}

function utcDayKey(now: Date): string {
  return getUtcDayStart(now).toISOString().slice(0, 10);
}

/**
 * Reserve one search for (user, day) in a single atomic statement: insert the
 * row, or increment it only while below the cap. No row back means capped.
 */
async function reserveDailySearch(userId: string, day: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "YouTubeSearchDailyCount" ("userId", "day", "count") VALUES (${userId}, ${day}, 1)
    ON CONFLICT("userId", "day") DO UPDATE SET "count" = "count" + 1 WHERE "count" < ${DAILY_SEARCH_CAP}
    RETURNING "count"`;
  return rows.length > 0;
}

async function releaseDailySearch(userId: string, day: string): Promise<void> {
  await prisma.youTubeSearchDailyCount.updateMany({
    where: { userId, day, count: { gt: 0 } },
    data: { count: { decrement: 1 } },
  });
}

async function dropCatalogTracks(results: VideoData[]): Promise<VideoData[]> {
  if (results.length === 0) return results;
  const existing = await prisma.track.findMany({
    where: { serviceId: YOUTUBE_SERVICE.ID, externalId: { in: results.map((r) => r.id) } },
    select: { externalId: true },
  });
  if (existing.length === 0) return results;
  const inCatalog = new Set(existing.map((t) => t.externalId));
  return results.filter((r) => !inCatalog.has(r.id));
}

export async function searchYouTubeCapped({
  userId,
  query,
  refresh = false,
  keepCatalogTracks = false,
  now = new Date(),
}: {
  userId: string;
  query: string;
  refresh?: boolean;
  /**
   * Keep videos that are already catalog Tracks. The import page sets it: it
   * lists every match and reports an existing Track as "already in the catalog".
   */
  keepCatalogTracks?: boolean;
  now?: Date;
}): Promise<CappedYouTubeSearchResult> {
  const filterResults = (results: VideoData[]) =>
    keepCatalogTracks ? results : dropCatalogTracks(results);
  const normalisedQuery = normaliseYouTubeQuery(query);
  if (!normalisedQuery || !isYouTubeSearchConfigured()) return { status: "unavailable" };

  const key = `youtube-search:v1:${normalisedQuery}:${RESULTS_PER_SEARCH}`;

  try {
    // A hit skips every per-user check. cachified below would also serve it,
    // but the checks have to run (or not) before entering the shared fetch.
    if (!refresh) {
      const cached = await readCachedSearch(key);
      if (cached) {
        return {
          status: "ok",
          results: await filterResults(cached.results),
          fetchedAt: cached.fetchedAt,
          fromCache: true,
        };
      }
    }

    // Miss or refresh: per-user checks, outside the shared fetch. The daily
    // reserve goes first so a capped user always hears "daily-cap" and never
    // spends a burst slot; a burst refusal hands the reservation back.
    const isAdmin = await userHasRoleById(userId, ROLES.admin);
    let reservedDay: string | null = null;
    if (!isAdmin) {
      reservedDay = utcDayKey(now);
      if (!(await reserveDailySearch(userId, reservedDay))) {
        return { status: "limit-reached", reason: "daily-cap" };
      }
      const burst = burstLimiter.consume(userId, now.getTime());
      if (!burst.allowed) {
        await releaseDailySearch(userId, reservedDay);
        return {
          status: "limit-reached",
          reason: "burst",
          retryAfterSeconds: burst.retryAfterSeconds,
        };
      }
    }

    // Concurrent callers of one key share a single in-flight getFreshValue
    // (forceFresh still joins it). Thrown errors are never written to the
    // cache, and fallbackToCache is off so a failed refresh is reported
    // instead of quietly serving the stale entry.
    let fresh: CachedSearch;
    try {
      fresh = await cachified(
        {
          key,
          cache,
          ttl: CACHE_TTL_MS,
          swr: 0,
          forceFresh: refresh,
          fallbackToCache: false,
          checkValue: cachedSearchSchema,
          getFreshValue: async (): Promise<CachedSearch> => {
            // Case is kept for YouTube: a pasted URL's video id is case-sensitive.
            const results = await searchYouTubeVideos(
              query.trim().replace(/\s+/g, " "),
              RESULTS_PER_SEARCH,
            );
            // Video-id-keyed entries so an add after this search spends no quota.
            await cacheYouTubeVideos(results);
            return { results, fetchedAt: now.toISOString() };
          },
        },
        // Quiet reporter: YouTube errors are expected outcomes, mapped below.
        () => () => {},
      );
    } catch (error) {
      if (reservedDay) await releaseDailySearch(userId, reservedDay);
      throw error;
    }

    return {
      status: "ok",
      results: await filterResults(fresh.results),
      fetchedAt: fresh.fetchedAt,
      fromCache: false,
    };
  } catch (error) {
    if (error instanceof YouTubeQuotaError) return { status: "limit-reached", reason: "quota" };
    if (!(error instanceof YouTubeError)) console.error("YouTube capped search failed", error);
    return { status: "unavailable" };
  }
}
