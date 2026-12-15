/**
 * gh-806 (PRD R18/R19/R25): the import page's YouTube search goes through the
 * same capped + cached function as the search page.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { YOUTUBE_SERVICE } from "#app/constants/services.ts";
import { getUtcDayStart } from "#app/features/usage-analytics/record-usage.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { makeRateLimiter } from "#app/utils/rate-limit.server.ts";
import { SERVICE_IMPORT_CLIENT_ERROR_MESSAGE } from "#app/utils/error-handlers.server.ts";
import { YouTubeNetworkError } from "#app/utils/youtube-errors.ts";
import { searchYouTubeVideos } from "#app/utils/youtube-search.server.ts";
import { type VideoData } from "#app/utils/youtube-utils.ts";
import { createUser } from "#tests/db-utils.ts";
import { loader as searchPageLoader } from "#app/routes/api+/youtube-search.tsx";
import { action as importAction } from "./import.tsx";

vi.mock("#app/utils/youtube-search.server.ts", () => ({
  searchYouTubeVideos: vi.fn(),
}));

vi.mock("#app/utils/auth.server.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#app/utils/auth.server.ts")>()),
  requireUserId: vi.fn(),
}));

const searchMock = vi.mocked(searchYouTubeVideos);

// The SQLite cache file outlives a test run, so every query is unique per run.
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const q = (label: string) => `${label} ${run}`;

function videos(query: string, n = 3): VideoData[] {
  const prefix = query.replace(/\W/g, "");
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i}`,
    title: `Video ${i}`,
    artist: "Channel",
    duration: 200,
    thumbnailUrl: "https://i.ytimg.com/vi/x/mqdefault.jpg",
    serviceUrl: `https://youtube.com/watch?v=${prefix}${i}`,
    publishedAt: "2024-01-01T00:00:00Z",
  }));
}

async function signInAsNewUser() {
  const user = await prisma.user.create({
    data: { ...createUser(), roles: { connect: { name: "user" } } },
  });
  vi.mocked(requireUserId).mockResolvedValue(user.id);
  return user;
}

async function importPageSearch(query: string) {
  const formData = new FormData();
  formData.set("intent", "search");
  formData.set("query", query);
  const request = new Request("http://localhost/music/services/youtube/import", {
    method: "POST",
    body: formData,
  });
  const result = await importAction({
    request,
    params: {},
    context: {} as never,
    url: new URL(request.url),
    pattern: "/music/services/youtube/import",
  });
  return (result as unknown as { data: Record<string, unknown> }).data;
}

async function todaysCount(userId: string) {
  const day = getUtcDayStart(new Date()).toISOString().slice(0, 10);
  const row = await prisma.youTubeSearchDailyCount.findUnique({
    where: { userId_day: { userId, day } },
  });
  return row?.count ?? 0;
}

beforeEach(() => {
  makeRateLimiter("youtube-search-burst", 5).reset();
  searchMock.mockImplementation(async (query) => videos(query));
});

describe("import page YouTube search (gh-806)", () => {
  test("counts against the shared daily cap and serves repeats from the shared cache", async () => {
    const user = await signInAsNewUser();

    const first = await importPageSearch(q("Some Song"));
    expect(first).toMatchObject({ status: "success" });
    expect(first.results).toHaveLength(3);
    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(await todaysCount(user.id)).toBe(1);

    // Identical query (after normalisation): cache hit, no quota, no count.
    const repeat = await importPageSearch(`  ${q("some   song").toUpperCase()} `);
    expect(repeat).toEqual(first);
    expect(searchMock).toHaveBeenCalledTimes(1);
    expect(await todaysCount(user.id)).toBe(1);

    // The search page's cache serves the import page too (one shared cache).
    const searchPage = await searchPageLoader({
      request: new Request(
        `http://localhost/api/youtube-search?q=${encodeURIComponent(q("some song"))}`,
      ),
    } as never);
    expect(await searchPage.json()).toMatchObject({ status: "ok", fromCache: true });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  test("a user capped on the search page gets the limit state on the import page", async () => {
    const user = await signInAsNewUser();

    // Use the whole day on the search page, five per burst window.
    for (let i = 0; i < 20; i++) {
      if (i % 5 === 0) makeRateLimiter("youtube-search-burst", 5).reset();
      const response = await searchPageLoader({
        request: new Request(
          `http://localhost/api/youtube-search?q=${encodeURIComponent(q(`cap ${i}`))}`,
        ),
      } as never);
      expect(await response.json()).toMatchObject({ status: "ok" });
    }
    expect(await todaysCount(user.id)).toBe(20);
    makeRateLimiter("youtube-search-burst", 5).reset();

    const capped = await importPageSearch(q("cap & more"));
    expect(capped).toEqual({
      status: "error",
      message: "YouTube search limit reached, try later",
      youtubeSearchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(q("cap & more"))}`,
    });
    expect(searchMock).toHaveBeenCalledTimes(20);
    expect(await todaysCount(user.id)).toBe(20);
  });

  test("the burst guard and a YouTube failure map to messages on the import page", async () => {
    await signInAsNewUser();
    for (let i = 0; i < 5; i++) {
      expect(await importPageSearch(q(`burst ${i}`))).toMatchObject({ status: "success" });
    }
    const burst = await importPageSearch(q("burst 5"));
    expect(burst).toMatchObject({ status: "error" });
    expect(burst.message).toMatch(/^Too many YouTube searches\. Try again in \d+ seconds\.$/);
    expect(searchMock).toHaveBeenCalledTimes(5);

    makeRateLimiter("youtube-search-burst", 5).reset();
    searchMock.mockRejectedValueOnce(new YouTubeNetworkError("socket hang up"));
    expect(await importPageSearch(q("network down"))).toEqual({
      status: "error",
      message: SERVICE_IMPORT_CLIENT_ERROR_MESSAGE,
    });
  });

  test("sends a pasted URL to YouTube with its case intact", async () => {
    await signInAsNewUser();
    const url = `https://www.youtube.com/watch?v=dQw4w9WgXcQ&r=${run}`;
    await importPageSearch(`  ${url} `);
    expect(searchMock).toHaveBeenCalledWith(url, 10);
  });

  test("keeps videos that are already catalog Tracks, unlike the search page", async () => {
    await signInAsNewUser();
    const query = q("catalog");
    const [inCatalog] = videos(query);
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
        externalId: inCatalog!.id,
        service: { connect: { id: YOUTUBE_SERVICE.ID } },
        artist: { create: { name: `Artist ${run}`, normalizedName: `artist ${run}` } },
      },
    });

    const result = await importPageSearch(query);
    expect((result.results as VideoData[]).map((v) => v.id)).toContain(inCatalog!.id);
  });
});
