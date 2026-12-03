import { describe, expect, test } from "vitest";
import { filterPlayableTracks, isPlayableTrack } from "./playable-track";

const playable = {
  id: "track-1",
  audioFiles: [{ id: "af-1", format: "mp3", objectKey: "audio/test.mp3" }],
};

const metadataOnly = {
  id: "track-2",
  audioFiles: [],
};

const deletedWithAudio = {
  id: "track-3",
  isDeleted: true,
  audioFiles: [{ id: "af-2", format: "mp3", objectKey: "audio/deleted.mp3" }],
};

describe("isPlayableTrack", () => {
  test("returns true only for a track with audio files that is not deleted", () => {
    expect(isPlayableTrack(playable)).toBe(true);
    expect(isPlayableTrack(metadataOnly)).toBe(false);
    expect(isPlayableTrack({})).toBe(false);
    expect(isPlayableTrack(deletedWithAudio)).toBe(false);
  });
});

describe("filterPlayableTracks", () => {
  test("keeps only playable tracks", () => {
    expect(filterPlayableTracks([playable, metadataOnly, deletedWithAudio])).toEqual([playable]);
  });
});

describe("edge cases: audioFiles with empty objectKey or null entries", () => {
  test("does not validate individual audioFiles entries (empty objectKey or null format still count)", () => {
    // isPlayableTrack only checks audioFiles.length > 0 — individual entry
    // validity is not validated here. This test documents the current contract.
    const emptyKey = {
      id: "track-empty-key",
      audioFiles: [{ id: "af-e1", format: "mp3", objectKey: "" }],
    };
    const nullFormat = {
      id: "track-null-format",
      audioFiles: [{ id: "af-n1", format: null, objectKey: "audio/nullfmt.mp3" }],
    };
    expect(isPlayableTrack(emptyKey)).toBe(true);
    expect(isPlayableTrack(nullFormat)).toBe(true);
  });
});
