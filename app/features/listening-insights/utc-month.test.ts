import { describe, expect, test } from "vitest";
import { getUtcMonthEndExclusive, getUtcMonthStart } from "./utc-month.ts";

describe("utc month boundaries", () => {
  test("getUtcMonthStart returns the first instant of the UTC month, keeping January on the year boundary", () => {
    expect(getUtcMonthStart(new Date("2026-09-23T15:30:00.000Z")).toISOString()).toBe(
      "2026-09-01T00:00:00.000Z",
    );
    expect(getUtcMonthStart(new Date("2026-01-01T00:00:00.000Z")).toISOString()).toBe(
      "2026-01-01T00:00:00.000Z",
    );
  });

  test("getUtcMonthEndExclusive returns the first instant of the next month, rolling December into the next year", () => {
    expect(getUtcMonthEndExclusive(new Date("2026-09-23T15:30:00.000Z")).toISOString()).toBe(
      "2026-10-01T00:00:00.000Z",
    );
    expect(getUtcMonthEndExclusive(new Date("2026-12-15T12:00:00.000Z")).toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });
});
