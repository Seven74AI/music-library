import { expect, test } from "vitest";
import { isStrictDateString } from "./strict-date.ts";

test("accepts YYYY-MM-DD and ISO date-times with a timezone", () => {
  for (const value of [
    "2021-06-15",
    "2021-06-15T00:00:00.000Z",
    "2021-06-15T10:30:00+02:00",
    "2020-02-29",
  ]) {
    expect(isStrictDateString(value), value).toBe(true);
  }
});

test("rejects lenient Date.parse inputs and impossible calendar dates", () => {
  for (const value of [
    "1",
    "2021",
    "2021-6-1",
    "June 1 2021",
    "2021-02-31",
    "2021-13-01",
    "",
    " ",
    "abc",
  ]) {
    expect(isStrictDateString(value), value).toBe(false);
  }
});
