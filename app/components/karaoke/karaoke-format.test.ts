import { expect, test } from "vitest";
import {
  formatElapsed,
  formatTime,
  formatVersionDate,
  languageName,
  parseTime,
  sourceName,
  statusLabel,
} from "./karaoke-format.ts";

test("times format as mm:ss.cc and parse back from clock, short and bare-second forms", () => {
  expect(formatTime(1.6)).toBe("00:01.60");
  expect(formatTime(62.5)).toBe("01:02.50");
  expect(formatTime(59.999)).toBe("01:00.00");
  expect(formatTime(-3)).toBe("00:00.00");

  expect(parseTime("01:02.5")).toBe(62.5);
  expect(parseTime("1:02")).toBe(62);
  expect(parseTime("0:7.25")).toBe(7.25);
  expect(parseTime("17.4")).toBe(17.4);
  expect(parseTime("1.2341")).toBe(1.234); // bare seconds round to the millisecond
  expect(parseTime(" 00:01.60 ")).toBe(1.6);
  // Every formatted value parses back to itself (to the centisecond).
  for (const t of [0, 0.01, 1.6, 59.99, 61.23, 3599.99]) expect(parseTime(formatTime(t))).toBe(t);

  for (const bad of ["abc", "1:75", "-1", "", "1:2:3", "1:02.1234", ":05"]) {
    expect(parseTime(bad)).toBeNull();
  }
});

test("status, language and source read as plain words, unknown codes humanised", () => {
  expect(statusLabel("draft")).toBe("Draft");
  expect(statusLabel("ready")).toBe("Ready");
  expect(statusLabel("in_review")).toBe("In review");

  expect(languageName("en")).toBe("English");
  expect(languageName("de")).toBe("German");
  // Not a valid language tag: Intl throws, the raw code shows.
  expect(languageName("not a tag!")).toBe("not a tag!");

  expect(sourceName("paste")).toBe("Pasted lyrics");
  expect(sourceName("track-lyrics")).toBe("Track lyrics");
  expect(sourceName("whisper")).toBe("Transcription");
  expect(sourceName("az-genius")).toBe("AZLyrics/Genius");
  expect(sourceName("foo-bar")).toBe("Foo bar");
});

test("version dates use the viewer's locale, not an ISO string", () => {
  const iso = "2026-01-02T00:00:00.000Z";
  const shown = formatVersionDate(iso);
  expect(shown).toBe(
    new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(
      new Date(iso),
    ),
  );
  expect(shown).not.toMatch(/\d{4}-\d{2}-\d{2}/);
});

test("elapsed time reads as seconds, then minutes and seconds", () => {
  expect(formatElapsed(42)).toBe("42 s");
  expect(formatElapsed(65.9)).toBe("1 min 5 s");
  expect(formatElapsed(120)).toBe("2 min");
  expect(formatElapsed(-3)).toBe("0 s");
});
