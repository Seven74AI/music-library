import { expect, test } from "vitest";
import { formatDuration } from "./format-duration.ts";

test("invalid and non-finite inputs render the missing-duration sentinel", () => {
  expect(formatDuration(null)).toBe("--:--");
  expect(formatDuration(Number.NaN)).toBe("--:--");
  expect(formatDuration(-1)).toBe("--:--");
  expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("--:--");
  expect(formatDuration(Number.NEGATIVE_INFINITY)).toBe("--:--");
});

test("finite durations keep MM:SS and HH:MM:SS", () => {
  expect(formatDuration(0)).toBe("0:00");
  expect(formatDuration(59)).toBe("0:59");
  expect(formatDuration(3661)).toBe("1:01:01");
});
