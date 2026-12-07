import { expect, test } from "vitest";
import {
  getKaraokeLyricsState,
  hideKaraokeLyrics,
  isKaraokeRoomPath,
  setKaraokeLyricsAvailability,
  showKaraokeLyrics,
} from "./karaoke-lyrics-store.ts";

test("the room hub and the room page count as the room page, any case or trailing slash", () => {
  expect(isKaraokeRoomPath("/rooms", "AB3K9Q")).toBe(true);
  expect(isKaraokeRoomPath("/rooms/", "AB3K9Q")).toBe(true);
  expect(isKaraokeRoomPath("/rooms/AB3K9Q", "AB3K9Q")).toBe(true);
  expect(isKaraokeRoomPath("/rooms/ab3k9q/", "AB3K9Q")).toBe(true);

  expect(isKaraokeRoomPath("/rooms/OTHER1", "AB3K9Q")).toBe(false);
  expect(isKaraokeRoomPath("/rooms/AB3K9Q/search", "AB3K9Q")).toBe(false);
  expect(isKaraokeRoomPath("/library", "AB3K9Q")).toBe(false);
  expect(isKaraokeRoomPath("/rooms/AB3K9Q", null)).toBe(false);
});

test("availability, hide and show are independent; clearing availability drops the room", () => {
  setKaraokeLyricsAvailability("AB3K9Q");
  hideKaraokeLyrics();
  expect(getKaraokeLyricsState()).toEqual({ roomCode: "AB3K9Q", available: true, hidden: true });
  showKaraokeLyrics();
  expect(getKaraokeLyricsState().hidden).toBe(false);
  setKaraokeLyricsAvailability(null);
  expect(getKaraokeLyricsState()).toEqual({ roomCode: null, available: false, hidden: false });
});
