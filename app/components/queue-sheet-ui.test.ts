import { describe, expect, test } from "vitest";
import {
  formatQueueSheetTitle,
  getSpineSectionHeading,
  getSpineSectionLabel,
} from "./queue-sheet-ui.ts";

describe("queue sheet ui text", () => {
  test("formatQueueSheetTitle combines up-next and spine counts, omitting zero parts", () => {
    expect(formatQueueSheetTitle(3, 14832, "from library")).toBe(
      "Queue (3 up next · 14,832 from library)",
    );
    expect(formatQueueSheetTitle(2, 0, "from library")).toBe("Queue (2 up next)");
    expect(formatQueueSheetTitle(0, 500, "from playlist")).toBe("Queue (500 from playlist)");
    expect(formatQueueSheetTitle(0, 0, "from library")).toBe("Queue");
  });

  test("getSpineSectionLabel maps every play context to its label, falling back to queue", () => {
    expect(getSpineSectionLabel({ type: "library" })).toBe("from library");
    expect(getSpineSectionLabel({ type: "playlist", playlistId: "p1" })).toBe("from playlist");
    expect(getSpineSectionLabel({ type: "artist" })).toBe("from artist");
    expect(getSpineSectionLabel({ type: "album" })).toBe("from album");
    expect(getSpineSectionLabel({ type: "track" })).toBe("from track");
    expect(getSpineSectionLabel({ type: "discover" })).toBe("from discover");
    expect(getSpineSectionLabel({ type: "onRepeatSnapshot", snapshotId: "s1" })).toBe(
      "from on-repeat",
    );
    expect(getSpineSectionLabel({ type: "downloads" })).toBe("from downloads");
    expect(getSpineSectionLabel(null)).toBe("from queue");
  });

  test("getSpineSectionHeading maps every play context to its heading", () => {
    expect(getSpineSectionHeading({ type: "library" })).toBe("From Library");
    expect(getSpineSectionHeading({ type: "playlist", playlistId: "p1" })).toBe("From Playlist");
    expect(getSpineSectionHeading({ type: "artist" })).toBe("From Artist");
    expect(getSpineSectionHeading({ type: "album" })).toBe("From Album");
    expect(getSpineSectionHeading({ type: "track" })).toBe("From Track");
    expect(getSpineSectionHeading({ type: "discover" })).toBe("From Discover");
    expect(getSpineSectionHeading({ type: "onRepeatSnapshot", snapshotId: "s1" })).toBe(
      "From On-Repeat",
    );
    expect(getSpineSectionHeading({ type: "downloads" })).toBe("From Downloads");
  });
});
