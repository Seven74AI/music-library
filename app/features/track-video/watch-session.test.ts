import { expect, test } from "vitest";
import { topSurface, watchReducer, type WatchSession } from "./watch-session.ts";

test("a session opens on a press, stacks surfaces in a fixed order and ends when the last one closes", () => {
  let session: WatchSession = watchReducer(null, {
    type: "open",
    trackId: "t1",
    surface: "track-detail",
  });
  expect(session).toEqual({
    trackId: "t1",
    surfaces: ["track-detail"],
    status: "loading",
    hasVideo: true,
  });

  // Opening the view from Track detail: one action, the covered surface stays in the set.
  session = watchReducer(session, { type: "open", trackId: "t1", surface: "video-view" });
  session = watchReducer(session, { type: "open", trackId: "t1", surface: "player-sheet" });
  expect(session?.surfaces).toEqual(["track-detail", "player-sheet", "video-view"]);
  expect(topSurface(session)).toBe("video-view");

  // Status belongs to its own track only.
  session = watchReducer(session, { type: "status", trackId: "other", status: "failed" });
  expect(session?.status).toBe("loading");
  session = watchReducer(session, { type: "status", trackId: "t1", status: "ready" });
  expect(session?.status).toBe("ready");

  // A stale close (another track's surface) changes nothing.
  expect(watchReducer(session, { type: "close", surface: "video-view", trackId: "t0" })).toBe(
    session,
  );

  session = watchReducer(session, { type: "close", surface: "video-view" });
  expect(topSurface(session)).toBe("player-sheet");
  session = watchReducer(session, { type: "close", surface: "player-sheet" });
  session = watchReducer(session, { type: "close", surface: "track-detail" });
  expect(session).toBeNull();
  expect(watchReducer(null, { type: "status", trackId: "t1", status: "ready" })).toBeNull();
});

test("opening another track starts a fresh session", () => {
  const first = watchReducer(null, { type: "open", trackId: "t1", surface: "video-view" });
  const ready = watchReducer(first, { type: "status", trackId: "t1", status: "ready" });
  expect(watchReducer(ready, { type: "open", trackId: "t2", surface: "track-detail" })).toEqual({
    trackId: "t2",
    surfaces: ["track-detail"],
    status: "loading",
    hasVideo: true,
  });
});

test("a track change keeps watching only where a video is on screen (MV-2)", () => {
  const open = (surfaces: Array<"track-detail" | "player-sheet" | "video-view">): WatchSession => ({
    trackId: "t1",
    surfaces,
    status: "ready",
    hasVideo: true,
  });

  // The view stays open and shows the next track's video.
  expect(
    watchReducer(open(["track-detail", "video-view"]), {
      type: "current-track-changed",
      trackId: "t2",
      hasVideo: true,
    }),
  ).toEqual({ trackId: "t2", surfaces: ["video-view"], status: "loading", hasVideo: true });

  // Only Track detail was showing it: watching ends, nothing of the next video loads.
  expect(
    watchReducer(open(["track-detail"]), {
      type: "current-track-changed",
      trackId: "t2",
      hasVideo: true,
    }),
  ).toBeNull();

  // Next track has no video: the sheet goes back to its cover, the view stays on a poster.
  expect(
    watchReducer(open(["player-sheet", "video-view"]), {
      type: "current-track-changed",
      trackId: "t2",
      hasVideo: false,
    }),
  ).toEqual({ trackId: "t2", surfaces: ["video-view"], status: "loading", hasVideo: false });
  expect(
    watchReducer(open(["player-sheet"]), {
      type: "current-track-changed",
      trackId: "t2",
      hasVideo: false,
    }),
  ).toBeNull();

  // The session's own track becoming current (Track detail's poster press) changes nothing.
  const same = open(["track-detail"]);
  expect(watchReducer(same, { type: "current-track-changed", trackId: "t1", hasVideo: true })).toBe(
    same,
  );
  // The player closed.
  expect(
    watchReducer(open(["video-view"]), {
      type: "current-track-changed",
      trackId: null,
      hasVideo: false,
    }),
  ).toBeNull();
});

test("a standalone watch shows its own track: other surfaces join it and a track change does not end it", () => {
  let session: WatchSession = watchReducer(null, {
    type: "open",
    trackId: "na",
    surface: "track-detail",
    standalone: true,
  });
  expect(session).toEqual({
    trackId: "na",
    surfaces: ["track-detail"],
    status: "loading",
    hasVideo: true,
    standalone: true,
  });
  session = watchReducer(session, { type: "open", trackId: "na", surface: "video-view" });
  expect(session?.standalone).toBe(true);
  expect(session?.surfaces).toEqual(["track-detail", "video-view"]);
  expect(
    watchReducer(session, { type: "current-track-changed", trackId: "t2", hasVideo: true }),
  ).toBe(session);
  // Watching the current track's video starts an ordinary session.
  expect(
    watchReducer(session, { type: "open", trackId: "t1", surface: "track-detail" })?.standalone,
  ).toBeUndefined();
});

test("a removed video drops Track detail and the sheet; the video view stays on the poster", () => {
  const all: WatchSession = {
    trackId: "t1",
    surfaces: ["track-detail", "player-sheet", "video-view"],
    status: "failed",
    hasVideo: true,
  };
  // Another track's removal changes nothing.
  expect(watchReducer(all, { type: "video-removed", trackId: "t2" })).toBe(all);
  expect(watchReducer(all, { type: "video-removed", trackId: "t1" })).toEqual({
    trackId: "t1",
    surfaces: ["video-view"],
    status: "failed",
    hasVideo: false,
  });
  expect(
    watchReducer(
      { ...all, surfaces: ["track-detail", "player-sheet"] },
      { type: "video-removed", trackId: "t1" },
    ),
  ).toBeNull();
  expect(watchReducer(null, { type: "video-removed", trackId: "t1" })).toBeNull();
});
