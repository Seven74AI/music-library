import { describe, expect, test } from "vitest";
import { parseRoomPlaybackAnchor, roomPlaybackPositionMs, ServerClock } from "./playback-anchor.ts";
import { type RoomPlaybackAnchor } from "./types.ts";

const anchor: RoomPlaybackAnchor = {
  trackId: "t1",
  queueItemId: "q1",
  positionMs: 10_000,
  playbackRate: 1,
  isPlaying: true,
  serverTimeMs: 1_000_000,
};

describe("roomPlaybackPositionMs", () => {
  test("extrapolates while playing, scaled by rate; holds while paused; never rewinds", () => {
    expect(roomPlaybackPositionMs(anchor, 1_002_500)).toBe(12_500);
    expect(roomPlaybackPositionMs({ ...anchor, playbackRate: 1.5 }, 1_002_000)).toBe(13_000);
    expect(roomPlaybackPositionMs({ ...anchor, isPlaying: false }, 1_060_000)).toBe(10_000);
    // A server clock estimate behind the stamp holds the anchor instead of going back.
    expect(roomPlaybackPositionMs(anchor, 999_000)).toBe(10_000);
  });
});

describe("parseRoomPlaybackAnchor", () => {
  test("accepts the exact shape and rejects malformed values", () => {
    expect(parseRoomPlaybackAnchor({ ...anchor, extra: 1 })).toEqual(anchor);
    expect(parseRoomPlaybackAnchor(null)).toBeNull();
    expect(parseRoomPlaybackAnchor({ ...anchor, queueItemId: "" })).toBeNull();
    expect(parseRoomPlaybackAnchor({ ...anchor, positionMs: -1 })).toBeNull();
    expect(parseRoomPlaybackAnchor({ ...anchor, positionMs: Number.NaN })).toBeNull();
    expect(parseRoomPlaybackAnchor({ ...anchor, playbackRate: 0 })).toBeNull();
    expect(parseRoomPlaybackAnchor({ ...anchor, playbackRate: 17 })).toBeNull();
    expect(parseRoomPlaybackAnchor({ ...anchor, isPlaying: "yes" })).toBeNull();
  });
});

describe("ServerClock", () => {
  test("uses one-way samples until a round trip, then the min-RTT sample of the last 8", () => {
    let local = 0;
    const clock = new ServerClock(() => local);
    expect(clock.serverNowMs()).toBeNull();

    // Server is 5_000 ms ahead of the local clock. One-way samples lag by latency;
    // the largest (least delayed) wins.
    clock.addOneWay(5_000 + 100 - 80, 100);
    clock.addOneWay(5_000 + 200 - 20, 200);
    expect(clock.offsetMs()).toBe(4_980);

    // Round trip with 200 ms RTT and an asymmetric reply (server stamped 50 ms after send).
    clock.addRoundTrip(1_000, 1_200, 5_000 + 1_050);
    expect(clock.offsetMs()).toBe(4_950);
    // A tighter round trip (20 ms) replaces it.
    clock.addRoundTrip(2_000, 2_020, 5_000 + 2_010);
    expect(clock.offsetMs()).toBe(5_000);
    local = 3_000;
    expect(clock.serverNowMs()).toBe(8_000);

    // After 8 newer, looser samples the tight one ages out.
    for (let i = 0; i < 8; i++) {
      const sent = 10_000 + i * 1_000;
      clock.addRoundTrip(sent, sent + 100, 5_000 + sent + 60);
    }
    expect(clock.offsetMs()).toBe(5_010);

    // Nonsense samples are ignored.
    clock.addRoundTrip(5, 1, 9);
    clock.addRoundTrip(5, 10, Number.NaN);
    expect(clock.offsetMs()).toBe(5_010);
  });
});
