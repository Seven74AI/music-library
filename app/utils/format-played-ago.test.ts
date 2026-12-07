import { expect, test } from "vitest";
import { formatPlayedAgo } from "./format-played-ago.ts";

const NOW = new Date("2026-12-07T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

test("formatPlayedAgo walks from just now to a calendar date", () => {
  expect(formatPlayedAgo(new Date(NOW.getTime() + 5_000), NOW)).toBe("Just now");
  expect(formatPlayedAgo(ago(0.5), NOW)).toBe("Just now");
  expect(formatPlayedAgo(ago(1), NOW)).toBe("1 min ago");
  expect(formatPlayedAgo(ago(59), NOW)).toBe("59 min ago");
  expect(formatPlayedAgo(ago(60), NOW)).toBe("1 h ago");
  expect(formatPlayedAgo(ago(3 * 60), NOW)).toBe("3 h ago");
  expect(formatPlayedAgo(ago(23 * 60 + 59), NOW)).toBe("23 h ago");
  expect(formatPlayedAgo(ago(24 * 60), NOW)).toBe("Yesterday");
  expect(formatPlayedAgo(ago(47 * 60 + 59), NOW)).toBe("Yesterday");
  expect(formatPlayedAgo(ago(48 * 60), NOW)).toBe("2 days ago");
  expect(formatPlayedAgo(ago(7 * 24 * 60 - 1), NOW)).toBe("6 days ago");
  // From a week on: en-US month and day in UTC, whatever the host time zone.
  expect(formatPlayedAgo(ago(7 * 24 * 60), NOW)).toBe("Nov 30");
  expect(formatPlayedAgo("2026-03-04T23:30:00.000Z", NOW)).toBe("Mar 4");
});
