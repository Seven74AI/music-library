import { describe, expect, test } from "vitest";
import {
  createSleepTimerEndAt,
  formatSleepTimerMinutes,
  formatSleepTimerRemaining,
  formatSleepTimerStopTime,
  getSleepTimerRemainingMs,
  isSleepTimerExpired,
  parseSleepTimerMinutes,
} from "./sleep-timer.ts";

test("createSleepTimerEndAt returns null for invalid durations", () => {
  expect(createSleepTimerEndAt(0, 1_000)).toBeNull();
  expect(createSleepTimerEndAt(-5, 1_000)).toBeNull();
});

test("createSleepTimerEndAt adds minutes in milliseconds", () => {
  expect(createSleepTimerEndAt(15, 1_000)).toBe(1_000 + 15 * 60_000);
});

test("formatSleepTimerRemaining renders m:ss under an hour and h:mm:ss from an hour", () => {
  expect(formatSleepTimerRemaining(1_000 + 90_500, 1_000)).toBe("1:31");
  expect(formatSleepTimerRemaining(createSleepTimerEndAt(59, 0), 0)).toBe("59:00");
  expect(formatSleepTimerRemaining(createSleepTimerEndAt(60, 0), 0)).toBe("1:00:00");
  expect(formatSleepTimerRemaining(createSleepTimerEndAt(90, 0), 0)).toBe("1:30:00");
  expect(formatSleepTimerRemaining(720 * 60_000 - 1_500, 0)).toBe("11:59:59");
});

test("parseSleepTimerMinutes accepts whole minutes from 1 to 720 and refuses the rest", () => {
  expect(parseSleepTimerMinutes("90")).toEqual({ ok: true, minutes: 90 });
  expect(parseSleepTimerMinutes(" 1 ")).toEqual({ ok: true, minutes: 1 });
  expect(parseSleepTimerMinutes("720")).toEqual({ ok: true, minutes: 720 });

  const empty = parseSleepTimerMinutes("   ");
  expect(empty.ok).toBe(false);
  for (const input of ["721", "0", "-5", "2.5", "abc", "1e2"]) {
    const result = parseSleepTimerMinutes(input);
    expect(result.ok, input).toBe(false);
    // Empty input and out-of-range input explain different problems.
    if (!result.ok && !empty.ok) expect(result.message).not.toBe(empty.message);
  }
});

test("formatSleepTimerMinutes is singular for one minute", () => {
  expect(formatSleepTimerMinutes(1)).toBe("1 minute");
  expect(formatSleepTimerMinutes(25)).toBe("25 minutes");
});

test("formatSleepTimerStopTime renders the local wall-clock stop time", () => {
  const endAt = new Date(2026, 0, 1, 23, 5).getTime();
  expect(formatSleepTimerStopTime(endAt)).toMatch(/11:05|23:05/);
});

test("isSleepTimerExpired detects elapsed timers", () => {
  const endAt = createSleepTimerEndAt(1, 1_000)!;
  expect(isSleepTimerExpired(endAt, 1_000 + 60_000)).toBe(true);
  expect(getSleepTimerRemainingMs(endAt, 1_000)).toBe(60_000);
});

describe("edge cases: negative time format, rapid start/stop race condition", () => {
  test("formatSleepTimerRemaining returns null when remaining time is negative", () => {
    // endAt in the past — remainingMs becomes 0 via Math.max(0, ...)
    const endAt = 1_000;
    const now = 2_000; // 1 second past endAt
    expect(formatSleepTimerRemaining(endAt, now)).toBeNull();
  });

  test("formatSleepTimerRemaining handles endAt exactly at now", () => {
    const endAt = 1_000;
    const now = 1_000;
    expect(formatSleepTimerRemaining(endAt, now)).toBeNull();
  });

  test("rapid start/stop cycle: createSleepTimerEndAt then immediately check remaining", () => {
    const now = 1_000_000;
    const endAt = createSleepTimerEndAt(15, now)!;
    // Immediately after creation, remaining should be close to 15 min
    expect(getSleepTimerRemainingMs(endAt, now)).toBe(15 * 60_000);
    // Not yet expired
    expect(isSleepTimerExpired(endAt, now)).toBe(false);
  });

  test("getSleepTimerRemainingMs returns 0 for null endAt", () => {
    expect(getSleepTimerRemainingMs(null, 1_000)).toBe(0);
  });

  test("isSleepTimerExpired returns false for null endAt", () => {
    expect(isSleepTimerExpired(null, 1_000)).toBe(false);
  });
});
