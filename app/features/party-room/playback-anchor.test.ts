import { describe, expect, test } from "vitest";
import {
  createServerClockEstimator,
  currentQueueItemId,
  parseRoomPlaybackAnchor,
  roomPlaybackPositionMs,
} from "./playback-anchor.ts";

const anchor = {
  queueItemId: "q1",
  trackId: "t1",
  positionMs: 10_000,
  playbackRate: 1,
  isPlaying: true,
  serverTimeMs: 1_000_000,
};

describe("room playback anchor", () => {
  test("extrapolates while playing, holds while paused, never goes below 0", () => {
    expect(roomPlaybackPositionMs(anchor, 1_000_000)).toBe(10_000);
    expect(roomPlaybackPositionMs(anchor, 1_002_500)).toBe(12_500);
    expect(roomPlaybackPositionMs({ ...anchor, playbackRate: 1.5 }, 1_002_000)).toBe(13_000);
    expect(roomPlaybackPositionMs({ ...anchor, isPlaying: false }, 1_060_000)).toBe(10_000);
    // A client clock estimate slightly behind the stamp cannot go negative.
    expect(roomPlaybackPositionMs({ ...anchor, positionMs: 100 }, 999_000)).toBe(0);
  });

  test("current queue item follows the pointer by position", () => {
    const queue = [
      { id: "a", position: 0 },
      { id: "b", position: 1 },
    ];
    expect(currentQueueItemId({ queue, currentIndex: 1 })).toBe("b");
    expect(currentQueueItemId({ queue, currentIndex: 5 })).toBeNull();
    expect(currentQueueItemId({ queue: [], currentIndex: 0 })).toBeNull();
  });

  test("parses only well-formed anchors from untrusted payloads", () => {
    expect(parseRoomPlaybackAnchor({ ...anchor, extra: 1 })).toEqual(anchor);
    expect(parseRoomPlaybackAnchor({ ...anchor, positionMs: Number.NaN })).toBeNull();
    expect(parseRoomPlaybackAnchor({ ...anchor, isPlaying: "yes" })).toBeNull();
    expect(parseRoomPlaybackAnchor(null)).toBeNull();
  });

  test("clock estimator trusts the fastest round trip and respects one-way lower bounds", () => {
    const clock = createServerClockEstimator();
    expect(clock.offsetMs()).toBeNull();
    expect(clock.serverNow(500)).toBe(500);

    // True offset: server = client + 5000. One-way delays vary.
    const trueOffset = 5000;
    // Slow, asymmetric trip (400 ms up, 20 ms down): midpoint is off by 190 ms.
    clock.addRoundTrip(0, 400 + trueOffset, 420);
    expect(clock.offsetMs()).toBe(trueOffset + 190);
    // Fast symmetric trip wins over the slow one.
    clock.addRoundTrip(1000, 1010 + trueOffset, 1020);
    expect(clock.offsetMs()).toBe(trueOffset);

    // A one-way sample never pulls the estimate below what it proves.
    clock.addOneWay(2000 + trueOffset, 2030);
    expect(clock.offsetMs()).toBe(trueOffset);

    // One-way only: the lower bound is the estimate.
    const sseOnly = createServerClockEstimator();
    sseOnly.addOneWay(10_000, 4_990);
    expect(sseOnly.offsetMs()).toBe(5010);
    expect(sseOnly.serverNow(6_000)).toBe(11_010);

    // Only the last 16 round trips count: an old fast sample ages out.
    const windowed = createServerClockEstimator();
    windowed.addRoundTrip(0, 1000, 0);
    for (let i = 0; i < 16; i++) windowed.addRoundTrip(i * 100, i * 100 + 2050, i * 100 + 100);
    expect(windowed.offsetMs()).toBe(2000);
  });
});
