import { expect, test } from "vitest";
import {
  collectRelationIds,
  coverLabel,
  displayedChange,
  formatHistoryValue,
  displayLabels,
} from "./history-display.ts";

test("collects artist, album, and cover ids from both sides of a change", () => {
  expect(
    collectRelationIds([
      {
        artistId: { from: "artist-1", to: "artist-2" },
        albumId: { from: null, to: "album-1" },
        title: { from: "Old", to: "New" },
      },
      {
        coverImageId: { from: "cover-1", to: null },
        artistId: { from: "artist-2", to: "artist-2" },
      },
    ]),
  ).toEqual({
    artistIds: ["artist-1", "artist-2"],
    albumIds: ["album-1"],
    coverIds: ["cover-1"],
  });
});

test("labels relation changes with entity names and leaves other fields alone", () => {
  const labels = displayLabels(
    {
      artistId: { from: "artist-1", to: "artist-2" },
      albumId: { from: null, to: "missing-album" },
      title: { from: "Old", to: "New" },
      coverImageId: { from: "cover-1", to: "cover-2" },
    },
    {
      artist: new Map([
        ["artist-1", "Bill Evans"],
        ["artist-2", "Miles Davis"],
      ]),
      album: new Map(),
      cover: new Map([
        ["cover-1", "Cover image (300×300)"],
        ["cover-2", "Cover image"],
      ]),
    },
  );

  expect(labels).toEqual({
    artistId: { from: "Bill Evans", to: "Miles Davis" },
    albumId: { from: "(empty)", to: "Unknown album" },
    coverImageId: { from: "Cover image (300×300)", to: "Cover image" },
  });
});

test("cover label uses dimensions when they exist", () => {
  expect(coverLabel({ width: 640, height: 480 })).toBe("Cover image (640×480)");
  expect(coverLabel({ width: null, height: 480 })).toBe("Cover image");
  expect(coverLabel({ width: null, height: null })).toBe("Cover image");
});

test("displayed change prefers the entity name over the stored id", () => {
  expect(
    displayedChange(
      "artistId",
      { from: "artist-1", to: "artist-2" },
      { from: "Bill Evans", to: "Miles Davis" },
      (_field, value) => String(value),
    ),
  ).toEqual({ from: "Bill Evans", to: "Miles Davis" });

  expect(
    displayedChange("genre", { from: "Rock", to: null }, undefined, (_field, value) =>
      value == null ? "(empty)" : String(value),
    ),
  ).toEqual({ from: "Rock", to: "(empty)" });
});

test("only date fields are formatted as dates, never strings that merely contain a capital T", () => {
  const title = "TrueMendous - That Don't Mean (OFFICIAL VIDEO) (Prod. Pitch 92)";
  expect(displayedChange("title", { from: title, to: "T.N.T." }, undefined)).toEqual({
    from: title,
    to: "T.N.T.",
  });
  expect(displayedChange("genre", { from: "Trap", to: null }, undefined)).toEqual({
    from: "Trap",
    to: "(empty)",
  });
  expect(
    displayedChange("releaseDate", { from: "2021-01-01T00:00:00.000Z", to: null }, undefined),
  ).toEqual({ from: new Date("2021-01-01T00:00:00.000Z").toLocaleDateString(), to: "(empty)" });
});

test("formatHistoryValue formats date fields as dates and leaves every other field literal", () => {
  const iso = "2021-06-15T00:00:00.000Z";
  const expected = new Date(iso).toLocaleDateString();
  expect(formatHistoryValue("releaseDate", iso)).toBe(expected);
  expect(formatHistoryValue("originalDate", iso)).toBe(expected);
  expect(formatHistoryValue("releaseDate", null)).toBe("(empty)");
  expect(formatHistoryValue("releaseDate", "")).toBe("(empty)");
  expect(formatHistoryValue("releaseDate", "not-a-date")).toBe("not-a-date");
  // A non-date field is never parsed, even when the value looks like an ISO date.
  expect(formatHistoryValue("title", iso)).toBe(iso);
  expect(formatHistoryValue("name", "The Temptations")).toBe("The Temptations");
  expect(formatHistoryValue("genre", "Trap")).toBe("Trap");
  expect(formatHistoryValue("year", 1999)).toBe("1999");
});
