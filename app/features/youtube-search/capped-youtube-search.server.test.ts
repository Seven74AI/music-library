import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { YOUTUBE_SERVICE } from "#app/constants/services.ts";
import { prisma } from "#app/utils/db.server.ts";
import { makeRateLimiter } from "#app/utils/rate-limit.server.ts";
import { YouTubeNetworkError, YouTubeQuotaError } from "#app/utils/youtube-errors.ts";
import { getYouTubeVideoDetails, searchYouTubeVideos } from "#app/utils/youtube-search.server.ts";
import { type VideoData } from "#app/utils/youtube-utils.ts";
import { createUser } from "#tests/db-utils.ts";
import { consoleError } from "#tests/setup/setup-test-env.ts";
import { searchYouTubeCapped } from "./capped-youtube-search.server.ts";
import { getYouTubeVideoMetadata } from "./youtube-video-cache.server.ts";

vi.mock("#app/utils/youtube-search.server.ts", () => ({
  searchYouTubeVideos: vi.fn(),
  getYouTubeVideoDetails: vi.fn(),
}));

const searchMock = vi.mocked(searchYouTubeVideos);

// The SQLite cache file outlives a test run, so every query is unique per run.
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const q = (label: string) => `${label} ${run}`;

/** Simulates a process restart for in-memory state: the burst window is gone. */
function clearBurstWindows() {
  makeRateLimiter("youtube-search-burst", 5).reset();
}

function videos(prefix: string, n = 10): VideoData[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${run}${i}`.slice(0, 40),
    title: `Video ${i}`,
    artist: "Channel",
    duration: 200,
    thumbnailUrl: "https://i.ytimg.com/vi/x/mqdefault.jpg",
    serviceUrl: "https://youtube.com/watch?v=x",
    publishedAt: "2024-01-01T00:00:00Z",
  }));
}

async function createUserWithRole(role: "user" | "admin") {
  return prisma.user.create({ data: { ...createUser(), roles: { connect: { name: role } } } });
}

async function addCatalogYouTubeTrack(externalId: string) {
  await prisma.service.upsert({
    where: { id: YOUTUBE_SERVICE.ID },
    update: {},
    create: {
      id: YOUTUBE_SERVICE.ID,
      name: YOUTUBE_SERVICE.NAME,
      displayName: YOUTUBE_SERVICE.DISPLAY_NAME,
      baseUrl: YOUTUBE_SERVICE.BASE_URL,
      isActive: true,
    },
  });
  await prisma.track.create({
    data: {
      title: "Already here",
      externalId,
      service: { connect: { id: YOUTUBE_SERVICE.ID } },
      artist: { create: { name: `Artist ${externalId}`, normalizedName: `artist ${externalId}` } },
    },
  });
}

async function dailyCount(userId: string, day: string) {
  const row = await prisma.youTubeSearchDailyCount.findUnique({
    where: { userId_day: { userId, day } },
  });
  return row?.count ?? 0;
}

const DAY = "2026-03-10";
const at = (minutes: number, day = DAY) =>
  new Date(Date.parse(`${day}T08:00:00Z`) + minutes * 60_000);

beforeEach(() => {
  clearBurstWindows();
  searchMock.mockImplementation(async (query) => videos(query.replace(/\W/g, "")));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("searchYouTubeCapped", () => {
  test(
    "a user's searches are deduped, cached, refreshed and capped per UTC day, surviving a restart",
    { timeout: 15000 },
    async () => {
      const user = await createUserWithRole("user");
      const fresh = videos("first");
      searchMock.mockResolvedValueOnce(fresh);
      await addCatalogYouTubeTrack(fresh[0]!.id);

      // Happy path + dedupe: the catalog video is dropped, the miss is counted.
      const first = await searchYouTubeCapped({
        userId: user.id,
        query: q("Foo  Bar"),
        now: at(0),
      });
      expect(first).toMatchObject({ status: "ok", fromCache: false });
      if (first.status !== "ok") throw new Error("expected ok");
      expect(first.results).toHaveLength(9);
      expect(first.results.map((r) => r.id)).not.toContain(fresh[0]!.id);
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(await dailyCount(user.id, DAY)).toBe(1);

      // Each fresh result is cached by video id, so adding one costs no videos.list call.
      expect(await getYouTubeVideoMetadata(fresh[2]!.id)).toEqual(fresh[2]);
      expect(getYouTubeVideoDetails).not.toHaveBeenCalled();

      // Cache hit after normalisation: no API call, no count, dedupe still applied on read.
      await addCatalogYouTubeTrack(fresh[1]!.id);
      const hit = await searchYouTubeCapped({
        userId: user.id,
        query: `  ${q("foo bar").toUpperCase()} `,
        now: at(1),
      });
      expect(hit).toMatchObject({ status: "ok", fromCache: true, fetchedAt: first.fetchedAt });
      if (hit.status !== "ok") throw new Error("expected ok");
      expect(hit.results).toHaveLength(8);
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(await dailyCount(user.id, DAY)).toBe(1);

      // Refresh bypasses the cache and counts like a miss.
      const refreshed = await searchYouTubeCapped({
        userId: user.id,
        query: q("foo bar"),
        refresh: true,
        now: at(2),
      });
      expect(refreshed).toMatchObject({ status: "ok", fromCache: false });
      expect(searchMock).toHaveBeenCalledTimes(2);
      expect(await dailyCount(user.id, DAY)).toBe(2);

      // Use up the day (minutes apart so the burst guard stays out of the way).
      for (let i = 0; i < 18; i++) {
        const r = await searchYouTubeCapped({
          userId: user.id,
          query: q(`song ${i}`),
          now: at(3 + i),
        });
        expect(r.status).toBe("ok");
      }
      expect(await dailyCount(user.id, DAY)).toBe(20);
      expect(searchMock).toHaveBeenCalledTimes(20);

      const capped = await searchYouTubeCapped({
        userId: user.id,
        query: q("one more"),
        now: at(30),
      });
      expect(capped).toEqual({ status: "limit-reached", reason: "daily-cap" });
      expect(searchMock).toHaveBeenCalledTimes(20);
      expect(await dailyCount(user.id, DAY)).toBe(20);

      // Restart: in-memory windows cleared, the count is read back from the database.
      clearBurstWindows();
      const afterRestart = await searchYouTubeCapped({
        userId: user.id,
        query: q("after restart"),
        now: at(31),
      });
      expect(afterRestart).toEqual({ status: "limit-reached", reason: "daily-cap" });
      expect(searchMock).toHaveBeenCalledTimes(20);

      // A cached query is still served at the cap.
      expect(
        await searchYouTubeCapped({ userId: user.id, query: q("song 0"), now: at(32) }),
      ).toMatchObject({ status: "ok", fromCache: true });
      // ...but a refresh at the cap reports the cap instead of falling back to the stale entry.
      expect(
        await searchYouTubeCapped({
          userId: user.id,
          query: q("song 0"),
          refresh: true,
          now: at(33),
        }),
      ).toEqual({ status: "limit-reached", reason: "daily-cap" });
      expect(searchMock).toHaveBeenCalledTimes(20);

      // The next UTC day starts a new allowance.
      const nextDay = await searchYouTubeCapped({
        userId: user.id,
        query: q("one more"),
        now: at(0, "2026-03-11"),
      });
      expect(nextDay).toMatchObject({ status: "ok", fromCache: false });
      expect(await dailyCount(user.id, "2026-03-11")).toBe(1);
    },
  );

  test(
    "the burst guard refuses a sixth miss within a minute; admins skip both the guard and the cap",
    { timeout: 15000 },
    async () => {
      const user = await createUserWithRole("user");
      for (let i = 0; i < 5; i++) {
        const r = await searchYouTubeCapped({
          userId: user.id,
          query: q(`burst ${i}`),
          now: at(0),
        });
        expect(r.status).toBe("ok");
      }
      const burst = await searchYouTubeCapped({ userId: user.id, query: q("burst 5"), now: at(0) });
      expect(burst).toMatchObject({ status: "limit-reached", reason: "burst" });
      if (burst.status !== "limit-reached" || burst.reason !== "burst") throw new Error("burst");
      expect(burst.retryAfterSeconds).toBeGreaterThan(0);
      expect(searchMock).toHaveBeenCalledTimes(5);
      expect(await dailyCount(user.id, DAY)).toBe(5);

      // Not cached: once the window passes the same query runs.
      expect(
        await searchYouTubeCapped({ userId: user.id, query: q("burst 5"), now: at(2) }),
      ).toMatchObject({ status: "ok", fromCache: false });

      const admin = await createUserWithRole("admin");
      for (let i = 0; i < 22; i++) {
        const r = await searchYouTubeCapped({
          userId: admin.id,
          query: q(`admin ${i}`),
          now: at(0),
        });
        expect(r.status).toBe("ok");
      }
      expect(await dailyCount(admin.id, DAY)).toBe(0);
    },
  );

  test(
    "concurrent misses of one query apply each user's own cap, never a shared decision",
    { timeout: 15000 },
    async () => {
      const capped = await createUserWithRole("user");
      const underCap = await createUserWithRole("user");
      await prisma.youTubeSearchDailyCount.create({
        data: { userId: capped.id, day: DAY, count: 20 },
      });

      // Slow API so both calls are in flight at once.
      searchMock.mockImplementation(async (query) => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return videos(query.replace(/\W/g, ""));
      });

      const [a, b] = await Promise.all([
        searchYouTubeCapped({ userId: capped.id, query: q("shared"), now: at(0) }),
        searchYouTubeCapped({ userId: underCap.id, query: q("shared"), now: at(0) }),
      ]);
      expect(a).toEqual({ status: "limit-reached", reason: "daily-cap" });
      expect(b).toMatchObject({ status: "ok", fromCache: false });
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(await dailyCount(capped.id, DAY)).toBe(20);
      expect(await dailyCount(underCap.id, DAY)).toBe(1);

      // A refresh by the capped user next to a fresh miss by the other: the
      // under-cap user is never handed the cap refusal.
      const [aAgain, bAgain] = await Promise.all([
        searchYouTubeCapped({ userId: capped.id, query: q("shared 2"), refresh: true, now: at(1) }),
        searchYouTubeCapped({ userId: underCap.id, query: q("shared 2"), now: at(1) }),
      ]);
      expect(aAgain).toEqual({ status: "limit-reached", reason: "daily-cap" });
      expect(bAgain).toMatchObject({ status: "ok", fromCache: false });
      expect(await dailyCount(capped.id, DAY)).toBe(20);
      expect(await dailyCount(underCap.id, DAY)).toBe(2);

      // Two under-cap users awaiting the same slow miss share one YouTube call,
      // and each is charged for their own search.
      const other = await createUserWithRole("user");
      searchMock.mockClear();
      const [c, d] = await Promise.all([
        searchYouTubeCapped({ userId: underCap.id, query: q("shared 3"), now: at(2) }),
        searchYouTubeCapped({ userId: other.id, query: q("shared 3"), now: at(2) }),
      ]);
      expect(c).toMatchObject({ status: "ok" });
      expect(d).toMatchObject({ status: "ok" });
      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(await dailyCount(underCap.id, DAY)).toBe(3);
      expect(await dailyCount(other.id, DAY)).toBe(1);
    },
  );

  test(
    "a user at the daily cap is told daily-cap, not burst, and spends no burst slots",
    { timeout: 15000 },
    async () => {
      const user = await createUserWithRole("user");
      await prisma.youTubeSearchDailyCount.create({
        data: { userId: user.id, day: DAY, count: 20 },
      });

      for (let i = 0; i < 6; i++) {
        expect(
          await searchYouTubeCapped({ userId: user.id, query: q(`at cap ${i}`), now: at(0) }),
        ).toEqual({ status: "limit-reached", reason: "daily-cap" });
      }
      expect(searchMock).not.toHaveBeenCalled();

      // The refused searches left the burst window empty: same timestamp, five searches run.
      await prisma.youTubeSearchDailyCount.update({
        where: { userId_day: { userId: user.id, day: DAY } },
        data: { count: 0 },
      });
      for (let i = 0; i < 5; i++) {
        expect(
          await searchYouTubeCapped({ userId: user.id, query: q(`reopened ${i}`), now: at(0) }),
        ).toMatchObject({ status: "ok", fromCache: false });
      }
      // A burst refusal hands its reservation back.
      expect(
        await searchYouTubeCapped({ userId: user.id, query: q("reopened 5"), now: at(0) }),
      ).toMatchObject({ status: "limit-reached", reason: "burst" });
      expect(await dailyCount(user.id, DAY)).toBe(5);
    },
  );

  test(
    "errors and a missing configuration are not cached and do not spend the allowance",
    { timeout: 15000 },
    async () => {
      const user = await createUserWithRole("user");

      // Quota error: limit state, count released, the next identical query calls the API again.
      searchMock.mockRejectedValueOnce(new YouTubeQuotaError());
      expect(await searchYouTubeCapped({ userId: user.id, query: q("quota"), now: at(0) })).toEqual(
        {
          status: "limit-reached",
          reason: "quota",
        },
      );
      expect(await dailyCount(user.id, DAY)).toBe(0);
      expect(
        await searchYouTubeCapped({ userId: user.id, query: q("quota"), now: at(2) }),
      ).toMatchObject({ status: "ok", fromCache: false });
      expect(searchMock).toHaveBeenCalledTimes(2);
      expect(await dailyCount(user.id, DAY)).toBe(1);

      // Network / other errors: unavailable, released, not cached.
      searchMock.mockRejectedValueOnce(new YouTubeNetworkError());
      expect(await searchYouTubeCapped({ userId: user.id, query: q("net"), now: at(4) })).toEqual({
        status: "unavailable",
      });
      consoleError.mockImplementation(() => {});
      searchMock.mockRejectedValueOnce(new Error("boom"));
      expect(await searchYouTubeCapped({ userId: user.id, query: q("net"), now: at(6) })).toEqual({
        status: "unavailable",
      });
      expect(await dailyCount(user.id, DAY)).toBe(1);
      expect(
        await searchYouTubeCapped({ userId: user.id, query: q("net"), now: at(8) }),
      ).toMatchObject({ status: "ok", fromCache: false });
      expect(searchMock).toHaveBeenCalledTimes(5);

      // Not configured: no mocks and no API key.
      vi.stubEnv("YOUTUBE_MOCKS", "false");
      vi.stubEnv("YOUTUBE_API_KEY", "");
      expect(
        await searchYouTubeCapped({ userId: user.id, query: q("unconfigured"), now: at(10) }),
      ).toEqual({ status: "unavailable" });
      expect(searchMock).toHaveBeenCalledTimes(5);
      expect(await dailyCount(user.id, DAY)).toBe(2);
    },
  );
});
