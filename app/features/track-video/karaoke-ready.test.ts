import { expect, test } from "vitest";
import { hasReadyKaraokeVersion, singReason } from "./karaoke-ready.ts";

test("hasReadyKaraokeVersion", () => {
  expect(hasReadyKaraokeVersion(null)).toBe(false);
  expect(hasReadyKaraokeVersion(undefined)).toBe(false);
  expect(hasReadyKaraokeVersion({ status: "draft", videoFileId: "v" })).toBe(false);
  expect(hasReadyKaraokeVersion({ status: "ready", videoFileId: null })).toBe(false);
  expect(hasReadyKaraokeVersion({ status: "ready", videoFileId: "v" })).toBe(true);
});

test("singReason agrees with hasReadyKaraokeVersion", () => {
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
  // Every unsingable case gets a distinct, non-empty reason.
  const reasons = [
    singReason(null),
    singReason({ status: "draft", videoFileId: null }),
    singReason({ status: "ready", videoFileId: null }),
  ];
  expect(reasons.every((reason) => reason !== null && reason !== "")).toBe(true);
  expect(new Set(reasons).size).toBe(reasons.length);
});
