import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { consoleError } from "#tests/setup/setup-test-env.ts";

const { mockSearchList, mockVideosList, mockShouldMockYouTube } = vi.hoisted(() => ({
  mockSearchList: vi.fn(),
  mockVideosList: vi.fn(),
  mockShouldMockYouTube: vi.fn(() => false),
}));

vi.mock("googleapis", () => ({
  google: {
    youtube: () => ({
      search: { list: mockSearchList },
      videos: { list: mockVideosList },
    }),
  },
}));

vi.mock("#app/utils/youtube-mock-utils", () => ({
  shouldMockYouTube: () => mockShouldMockYouTube(),
}));

describe("searchYouTubeVideos error logging", () => {
  const originalApiKey = process.env.YOUTUBE_API_KEY;

  beforeEach(() => {
    consoleError.mockImplementation(() => {});
    mockShouldMockYouTube.mockReturnValue(false);
    process.env.YOUTUBE_API_KEY = "test-youtube-api-key";
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalApiKey === undefined) {
      delete process.env.YOUTUBE_API_KEY;
    } else {
      process.env.YOUTUBE_API_KEY = originalApiKey;
    }
  });

  test("does not log the raw Gaxios error or API key when search.list fails", async () => {
    const leakedKey = "AIzaSy_LEAKED_FROM_SEARCH";
    process.env.YOUTUBE_API_KEY = leakedKey;
    mockSearchList.mockRejectedValue({
      message: "Quota exceeded",
      response: { status: 403 },
      config: {
        url: `https://youtube.googleapis.com/youtube/v3/search?key=${leakedKey}`,
        params: { key: leakedKey },
      },
    });

    const { searchYouTubeVideos } = await import("./youtube-search.server.ts");
    await searchYouTubeVideos("test query").catch(() => {});

    expect(consoleError).toHaveBeenCalled();
    const output = consoleError.mock.calls
      .flat()
      .map((part) => (typeof part === "string" ? part : JSON.stringify(part)))
      .join(" ");
    expect(output).toContain("403");
    expect(output).not.toContain(leakedKey);
  });

  test("maps a quota message of any capitalisation to YouTubeQuotaError in search and details", async () => {
    const { YouTubeQuotaError } = await import("#app/utils/youtube-errors");
    const { searchYouTubeVideos, getYouTubeVideoDetails } =
      await import("./youtube-search.server.ts");

    mockSearchList.mockRejectedValue(new Error("Daily Limit Exceeded: QUOTA"));
    await expect(searchYouTubeVideos("test query")).rejects.toBeInstanceOf(YouTubeQuotaError);

    mockVideosList.mockRejectedValue(new Error("Quota exceeded for this project"));
    await expect(getYouTubeVideoDetails("dQw4w9WgXcQ")).rejects.toBeInstanceOf(YouTubeQuotaError);
  });
});

describe("searchYouTubeVideos mock mode", () => {
  test("returns 10 deterministic rows whose ids are real-looking YouTube video ids", async () => {
    mockShouldMockYouTube.mockReturnValue(true);
    const { searchYouTubeVideos } = await import("./youtube-search.server.ts");
    const { extractYouTubeVideoId } = await import("./service-import.server.ts");

    const rows = await searchYouTubeVideos("never gonna", 10);
    expect(rows).toHaveLength(10);
    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(10);
    for (const row of rows) {
      expect(row.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(extractYouTubeVideoId(row.serviceUrl)).toBe(row.id);
      expect(row.thumbnailUrl).toContain(row.id);
    }

    // Stable per query, different across queries.
    expect((await searchYouTubeVideos("never gonna", 10)).map((r) => r.id)).toEqual(ids);
    expect((await searchYouTubeVideos("give you up", 10)).map((r) => r.id)).not.toEqual(ids);
  });
});
