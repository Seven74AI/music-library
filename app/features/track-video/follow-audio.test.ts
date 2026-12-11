import { expect, test, vi } from "vitest";
import { followAudioClock, type VideoLike } from "./follow-audio.ts";

function fakeVideo(init: { currentTime?: number; duration?: number; paused?: boolean }) {
  const state = { currentTime: 0, duration: Number.NaN, paused: true, ...init };
  const video = {
    get currentTime() {
      return state.currentTime;
    },
    set currentTime(value: number) {
      state.currentTime = value;
    },
    get duration() {
      return state.duration;
    },
    get paused() {
      return state.paused;
    },
    play: vi.fn(() => {
      state.paused = false;
      return Promise.resolve();
    }),
    pause: vi.fn(() => {
      state.paused = true;
    }),
  };
  return { video: video satisfies VideoLike, state };
}

test("the picture follows the audio clock: drift past 0.3 s is corrected, play and pause are mirrored", () => {
  const { video, state } = fakeVideo({ currentTime: 10.2, duration: 200, paused: true });

  // Within 0.3 s: no seek; the audio plays, so the picture plays.
  expect(followAudioClock(video, { time: 10, paused: false })).toEqual({
    state: "following",
    pendingTime: null,
  });
  expect(state.currentTime).toBe(10.2);
  expect(video.play).toHaveBeenCalledTimes(1);

  // Past 0.3 s: one seek to the audio position.
  state.currentTime = 9.5;
  followAudioClock(video, { time: 10, paused: false });
  expect(state.currentTime).toBe(10);
  expect(video.play).toHaveBeenCalledTimes(1);

  // Audio paused: the picture pauses and holds its frame.
  followAudioClock(video, { time: 10, paused: true });
  expect(video.pause).toHaveBeenCalledTimes(1);
  expect(state.paused).toBe(true);

  // A refused play() is swallowed.
  video.play.mockImplementationOnce(() => Promise.reject(new Error("NotAllowedError")));
  expect(() => followAudioClock(video, { time: 10, paused: false })).not.toThrow();
});

test("a seek before metadata reports the audio position as pending instead of starting at 0", () => {
  const { video } = fakeVideo({ currentTime: 0 });
  Object.defineProperty(video, "currentTime", {
    get: () => 0,
    set: () => {
      throw new DOMException("not ready", "InvalidStateError");
    },
  });
  expect(followAudioClock(video, { time: 42, paused: true })).toEqual({
    state: "following",
    pendingTime: 42,
  });
});

test("a video shorter than its track ends with the frame on the poster, and seeking back brings it back", () => {
  const { video, state } = fakeVideo({ currentTime: 59.9, duration: 60, paused: false });
  expect(followAudioClock(video, { time: 61, paused: false })).toEqual({ state: "ended" });
  expect(state.paused).toBe(true);
  expect(video.play).not.toHaveBeenCalled();

  expect(followAudioClock(video, { time: 30, paused: false }).state).toBe("following");
  expect(state.currentTime).toBe(30);
  expect(state.paused).toBe(false);
});
