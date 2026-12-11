/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  getTrackVideoModeState,
  resetTrackVideoMode,
} from "#app/features/track-video/track-video-mode.ts";
import { TrackVideoFullscreen, TrackVideoPlayer, type VideoClock } from "./track-video-player";

const player = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("#app/components/audio-player-context", () => ({
  useAudioPlayer: () => player.current,
}));

vi.mock("#app/hooks/use-offline-cover-url.ts", () => ({
  useOfflineCoverUrl: () => null,
}));

/** An object whose properties can be read but never written. */
function readOnly<T extends object>(target: T): T {
  return new Proxy(target, {
    set(_t, key) {
      throw new Error(`write to ${String(key)} is not allowed`);
    },
  });
}

let frames: FrameRequestCallback[] = [];
function flushFrame() {
  const pending = frames;
  frames = [];
  act(() => {
    for (const cb of pending) cb(0);
  });
}

const pauseTrack = vi.fn();
const resumeTrack = vi.fn();
const seekToTime = vi.fn();

function setPlayer(overrides: Record<string, unknown> = {}) {
  player.current = {
    currentTrack: { id: "t1" },
    pauseTrack,
    resumeTrack,
    seekToTime,
    roomSpeaker: null,
    audioElementRef: readOnly({ current: readOnly({ currentTime: 0, paused: true }) }),
    ...overrides,
  };
}

/** Make the jsdom video's paused state and play()/pause() observable. */
function instrumentVideo(video: HTMLVideoElement) {
  let paused = true;
  Object.defineProperty(video, "paused", { configurable: true, get: () => paused });
  Object.defineProperty(video, "duration", { configurable: true, value: 300 });
  const play = vi.fn(() => {
    paused = false;
    return Promise.resolve();
  });
  const pause = vi.fn(() => {
    paused = true;
  });
  video.play = play;
  video.pause = pause;
  return { play, pause };
}

const props = {
  trackId: "t1",
  title: "Song",
  artistName: "Artist",
  coverImage: null,
};

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  pauseTrack.mockReset();
  resumeTrack.mockReset();
  seekToTime.mockReset();
  resetTrackVideoMode();
  setPlayer();
});
afterEach(() => vi.unstubAllGlobals());

test("track audio by default: the muted video follows the audio clock, read only, with no player calls", () => {
  const audio = { currentTime: 42, paused: false };
  setPlayer({ audioElementRef: readOnly({ current: readOnly(audio) }) });
  render(<TrackVideoPlayer {...props} variant="inline" />);

  const video = screen.getByTestId<HTMLVideoElement>("track-video");
  const { play, pause } = instrumentVideo(video);
  expect(video.muted).toBe(true);
  expect(screen.getByRole("button", { name: /video sound/i })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  flushFrame();
  expect(video.currentTime).toBe(42);
  expect(play).toHaveBeenCalled();

  // Small drift is left alone; a pause is mirrored.
  audio.currentTime = 42.2;
  audio.paused = true;
  flushFrame();
  expect(video.currentTime).toBe(42);
  expect(pause).toHaveBeenCalled();

  expect(pauseTrack).not.toHaveBeenCalled();
  expect(resumeTrack).not.toHaveBeenCalled();
  expect(seekToTime).not.toHaveBeenCalled();
});

test("video sound pauses the track, drives the clock from the video, and hands back at the video's position", async () => {
  const user = userEvent.setup();
  const clock = { time: 30, paused: false };
  const fakeClock: VideoClock = { getTime: () => clock.time, isPaused: () => clock.paused };
  pauseTrack.mockImplementation(() => {
    clock.paused = true;
  });
  render(<TrackVideoPlayer {...props} variant="inline" clock={fakeClock} />);
  const video = screen.getByTestId<HTMLVideoElement>("track-video");
  const { play } = instrumentVideo(video);

  await user.click(screen.getByRole("button", { name: /video sound/i }));
  expect(pauseTrack).toHaveBeenCalledTimes(1);
  expect(video.muted).toBe(false);
  expect(video.currentTime).toBe(30);
  expect(play).toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /video sound/i })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  video.currentTime = 37;
  fireEvent.timeUpdate(video);
  expect(seekToTime).toHaveBeenLastCalledWith(37);

  // While the video has the sound, the rAF loop leaves it alone.
  flushFrame();
  expect(video.currentTime).toBe(37);

  video.currentTime = 40;
  await user.click(screen.getByRole("button", { name: /video sound/i }));
  expect(seekToTime).toHaveBeenLastCalledWith(40);
  expect(resumeTrack).toHaveBeenCalledTimes(1);
  expect(video.muted).toBe(true);
  expect(getTrackVideoModeState().mode).toBe("track");
});

test("pressing play in the player bar during video sound returns to track audio", async () => {
  const user = userEvent.setup();
  const clock = { time: 5, paused: true };
  const fakeClock: VideoClock = { getTime: () => clock.time, isPaused: () => clock.paused };
  render(<TrackVideoPlayer {...props} variant="inline" clock={fakeClock} />);
  const video = screen.getByTestId<HTMLVideoElement>("track-video");
  instrumentVideo(video);

  await user.click(screen.getByRole("button", { name: /video sound/i }));
  expect(getTrackVideoModeState().mode).toBe("video");

  clock.paused = false;
  flushFrame();
  expect(getTrackVideoModeState().mode).toBe("track");
  expect(video.muted).toBe(true);
  expect(resumeTrack).not.toHaveBeenCalled();
});

test("a track change resets to track audio; hosting a room disables the toggle", async () => {
  const user = userEvent.setup();
  const fakeClock: VideoClock = { getTime: () => 0, isPaused: () => true };
  const { rerender } = render(<TrackVideoPlayer {...props} variant="sheet" clock={fakeClock} />);
  instrumentVideo(screen.getByTestId<HTMLVideoElement>("track-video"));
  await user.click(screen.getByRole("button", { name: /video sound/i }));
  expect(getTrackVideoModeState().mode).toBe("video");

  setPlayer({ currentTrack: { id: "t2" } });
  rerender(<TrackVideoPlayer {...props} variant="sheet" clock={fakeClock} />);
  expect(getTrackVideoModeState().mode).toBe("track");

  setPlayer({ roomSpeaker: { roomId: "r", code: "ABC" } });
  rerender(<TrackVideoPlayer {...props} variant="sheet" clock={fakeClock} />);
  expect(screen.getByRole("button", { name: /video sound/i })).toBeDisabled();
});

test("a track that is not current plays as a plain video that pauses the track; errors fall back to the cover", () => {
  setPlayer({ currentTrack: { id: "other" } });
  render(<TrackVideoPlayer {...props} variant="inline" />);
  const video = screen.getByTestId<HTMLVideoElement>("track-video");
  expect(video).toHaveAttribute("controls");
  expect(screen.queryByRole("button", { name: /video sound/i })).not.toBeInTheDocument();

  fireEvent.play(video);
  expect(pauseTrack).toHaveBeenCalledTimes(1);

  fireEvent.error(video);
  expect(screen.queryByTestId("track-video")).not.toBeInTheDocument();
  expect(screen.getByTestId("track-video-player").querySelector("img")).not.toBeNull();
});

test("a free video stops when the player starts; a room speaker's room is never paused by it", () => {
  setPlayer({ currentTrack: { id: "other" }, isPlaying: false });
  const { rerender } = render(<TrackVideoPlayer {...props} variant="inline" />);
  const video = screen.getByTestId<HTMLVideoElement>("track-video");
  const { play, pause } = instrumentVideo(video);

  void video.play();
  fireEvent.play(video);
  expect(pauseTrack).toHaveBeenCalledTimes(1);

  // Play pressed in the bar (or the queue advanced): the free video stops.
  setPlayer({ currentTrack: { id: "other" }, isPlaying: true });
  rerender(<TrackVideoPlayer {...props} variant="inline" />);
  expect(pause).toHaveBeenCalledTimes(1);
  expect(play).toHaveBeenCalledTimes(1);

  pauseTrack.mockClear();
  setPlayer({ currentTrack: { id: "other" }, roomSpeaker: { roomId: "r", code: "ABC" } });
  rerender(<TrackVideoPlayer {...props} variant="inline" />);
  fireEvent.play(screen.getByTestId("track-video"));
  expect(pauseTrack).not.toHaveBeenCalled();
});

test("fullscreen opens one view (the inline player shows the cover), Escape closes it", async () => {
  const user = userEvent.setup();
  render(
    <>
      <TrackVideoPlayer {...props} variant="inline" />
      <TrackVideoFullscreen {...props} />
    </>,
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /fullscreen/i }));
  const dialog = await screen.findByRole("dialog", { name: /song music video/i });
  expect(screen.getAllByTestId("track-video")).toHaveLength(1);
  expect(dialog).toContainElement(screen.getByTestId("track-video"));
  expect(screen.getByRole("button", { name: /close/i })).toHaveFocus();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getAllByTestId("track-video")).toHaveLength(1);
});
