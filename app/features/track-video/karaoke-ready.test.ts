import { expect, test } from "vitest";
import { hasReadyKaraokeVersion, singReason } from "./karaoke-ready.ts";

test("hasReadyKaraokeVersion", () => {
  expect(hasReadyKaraokeVersion(null)).toBe(false);
  expect(hasReadyKaraokeVersion(undefined)).toBe(false);
  expect(hasReadyKaraokeVersion({ status: "draft", videoFileId: "v" })).toBe(false);
  expect(hasReadyKaraokeVersion({ status: "ready", videoFileId: null })).toBe(false);
  expect(hasReadyKaraokeVersion({ status: "ready", videoFileId: "v" })).toBe(true);
});

test("singReason explains every unsingable case and agrees with hasReadyKaraokeVersion", () => {
  const cases = [
    null,
    undefined,
    { status: "draft", videoFileId: "v" },
    { status: "draft", videoFileId: null },
    { status: "ready", videoFileId: null },
    { status: "ready", videoFileId: "v" },
  ];
  for (const version of cases) {
    expect(singReason(version) === null).toBe(hasReadyKaraokeVersion(version));
  }
  expect(singReason(null)).toBe("No karaoke yet");
  expect(singReason({ status: "draft", videoFileId: null })).toBe("Draft");
  expect(singReason({ status: "ready", videoFileId: null })).toBe("No video");
});
