import { describe, expect, test } from "vitest";
import { isAllowedArchiveDownloadUrl } from "#app/features/audio-archive/yt-dlp.server.ts";
import { formatVideoFacts, formatVideoLimit, toYoutubeWatchUrl } from "./youtube-link.ts";

const ID = "dQw4w9WgXcQ";
const CANONICAL = `https://www.youtube.com/watch?v=${ID}`;

describe("toYoutubeWatchUrl", () => {
  test("every accepted link shape normalises to the one URL the download guard allows", () => {
    const accepted = [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/watch?v=${ID}&t=3`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://music.youtube.com/watch?v=${ID}&list=abc`,
      `https://youtu.be/${ID}`,
      `youtu.be/${ID}?t=10`,
      `www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/shorts/${ID}`,
      `  ${CANONICAL}  `,
    ];
    for (const link of accepted) {
      const url = toYoutubeWatchUrl(link);
      expect(url, link).toBe(CANONICAL);
      expect(isAllowedArchiveDownloadUrl(url!)).toBe(true);
    }
  });

  test("anything that is not a YouTube video link is refused", () => {
    for (const link of [
      null,
      undefined,
      "",
      "   ",
      "https://vimeo.com/1",
      "https://youtube.com.evil.com/watch?v=" + ID,
      "https://www.youtube.com/watch?v=short",
      "https://www.youtube.com/channel/abc",
      "ftp://youtube.com/watch?v=" + ID,
      "https://user:pw@youtube.com/watch?v=" + ID,
      "--exec=foo",
    ]) {
      expect(toYoutubeWatchUrl(link), String(link)).toBeNull();
    }
  });
});

describe("video facts", () => {
  test("format and size read like the contract (MB, GB above 1024 MB)", () => {
    expect(formatVideoFacts("mp4", 48.2 * 1024 * 1024)).toBe("MP4 · 48.2 MB");
    expect(formatVideoFacts("mp4", 1.5 * 1024 ** 3)).toBe("MP4 · 1.5 GB");
    expect(formatVideoFacts(null, null)).toBe("");
    expect(formatVideoLimit(500 * 1024 * 1024)).toBe("500 MB");
  });
});
