/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  getTrackVideoModeState,
  openVideoFullscreen,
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
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

/** Turn video sound on in `variant`'s player at 50s, playing, then open fullscreen from it. */
async function expectFullscreenKeepsVideoSound(renderHosts: (clock: VideoClock) => void) {
  const user = userEvent.setup();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: true });
  });
  const clock = { time: 50, paused: false };
  const fakeClock: VideoClock = { getTime: () => clock.time, isPaused: () => clock.paused };
  pauseTrack.mockImplementation(() => {
    clock.paused = true;
  });
  renderHosts(fakeClock);

  await user.click(screen.getByRole("button", { name: /video sound/i }));
  const before = screen.getByTestId<HTMLVideoElement>("track-video");
  expect(before.muted).toBe(false);
  before.currentTime = 55;
  fireEvent.timeUpdate(before);
  clock.time = 55;
  play.mockClear();

  await user.click(screen.getByRole("button", { name: /fullscreen/i }));
  const dialog = await screen.findByRole("dialog", { name: /song music video/i });
  const video = within(dialog).getByTestId<HTMLVideoElement>("track-video");
  flushFrame();

  // Still video sound, now owned by the fullscreen player at the same position.
  expect(resumeTrack).not.toHaveBeenCalled();
  expect(pauseTrack).toHaveBeenCalledTimes(1);
  expect(clock.paused).toBe(true);
  expect(getTrackVideoModeState()).toMatchObject({ mode: "video", trackId: "t1", handoff: null });
  expect(getTrackVideoModeState().owner).not.toBeNull();
  expect(video.muted).toBe(false);
  expect(video.currentTime).toBe(55);
  expect(play.mock.contexts).toContain(video);
  expect(within(dialog).getByRole("button", { name: /video sound/i })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Closing fullscreen (leaving the video) hands the sound back to the track.
  await user.click(within(dialog).getByRole("button", { name: /close/i }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(getTrackVideoModeState().mode).toBe("track");
  expect(seekToTime).toHaveBeenLastCalledWith(55);
  expect(resumeTrack).toHaveBeenCalledTimes(1);
}

test("opening fullscreen from the inline player keeps video sound and moves it to the fullscreen player", async () => {
  await expectFullscreenKeepsVideoSound((clock) => {
    render(
      <>
        <TrackVideoPlayer {...props} variant="inline" clock={clock} />
        <TrackVideoFullscreen {...props} clock={clock} />
      </>,
    );
  });
  vi.restoreAllMocks();
});

test("opening fullscreen from the now-playing sheet (which closes it) keeps video sound", async () => {
  function SheetHost({ clock }: { clock: VideoClock }) {
    const [sheetOpen, setSheetOpen] = useState(true);
    return (
      <>
        {sheetOpen ? (
          <TrackVideoPlayer
            {...props}
            variant="sheet"
            clock={clock}
            onOpenFullscreen={() => setSheetOpen(false)}
          />
        ) : null}
        <TrackVideoFullscreen {...props} clock={clock} />
      </>
    );
  }
  await expectFullscreenKeepsVideoSound((clock) => {
    render(<SheetHost clock={clock} />);
  });
  vi.restoreAllMocks();
});

/** The track page's host (yields to the player chrome for the current track) and the chrome's. */
function FullscreenHosts({ onPage }: { onPage: boolean }) {
  const current = (player.current.currentTrack as { id: string } | null)?.id === props.trackId;
  return (
    <>
      {onPage ? <TrackVideoFullscreen {...props} hostedElsewhere={current} /> : null}
      {current ? <TrackVideoFullscreen {...props} /> : null}
    </>
  );
}

test("an open fullscreen view stays open when its track becomes the current track", async () => {
  setPlayer({ currentTrack: { id: "other" } });
  const { rerender } = render(<FullscreenHosts onPage />);
  act(() => openVideoFullscreen("t1"));
  await screen.findByRole("dialog", { name: /song music video/i });

  // Header Play or the queue reaching the track: the player chrome takes over the view.
  setPlayer({ currentTrack: { id: "t1" } });
  rerender(<FullscreenHosts onPage />);
  expect(getTrackVideoModeState().fullscreenTrackId).toBe("t1");
  expect(screen.getAllByRole("dialog", { name: /song music video/i })).toHaveLength(1);

  // Leaving the page now leaves the chrome's view alone.
  rerender(<FullscreenHosts onPage={false} />);
  expect(getTrackVideoModeState().fullscreenTrackId).toBe("t1");
  expect(screen.getByRole("dialog", { name: /song music video/i })).toBeInTheDocument();
});

test("leaving the track page closes its fullscreen view", async () => {
  setPlayer({ currentTrack: { id: "other" } });
  const { rerender } = render(<FullscreenHosts onPage />);
  act(() => openVideoFullscreen("t1"));
  await screen.findByRole("dialog", { name: /song music video/i });

  rerender(<FullscreenHosts onPage={false} />);
  expect(getTrackVideoModeState().fullscreenTrackId).toBeNull();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("video sound past the track's end never parks the paused track on its end (no ended, no queue advance)", async () => {
  const user = userEvent.setup();
  // The video (300 s) is longer than the song (200 s).
  const audio = { currentTime: 190, paused: false, duration: 200 };
  pauseTrack.mockImplementation(() => {
    audio.paused = true;
  });
  setPlayer({ audioElementRef: readOnly({ current: readOnly(audio) }) });
  render(<TrackVideoPlayer {...props} variant="inline" />);
  const video = screen.getByTestId<HTMLVideoElement>("track-video");
  instrumentVideo(video);

  await user.click(screen.getByRole("button", { name: /video sound/i }));

  for (const [t, fire] of [
    [199.9, fireEvent.timeUpdate],
    [200, fireEvent.timeUpdate],
    [250, fireEvent.timeUpdate],
    [300, fireEvent.seeked],
  ] as const) {
    video.currentTime = t;
    fire(video);
    // Short of the end: the paused <audio> never reaches `ended`, so the queue never advances.
    expect(seekToTime).toHaveBeenLastCalledWith(199.75);
  }
  expect(resumeTrack).not.toHaveBeenCalled();

  // The video ended (paused): handing back keeps the track paused, short of its end.
  video.pause();
  await user.click(screen.getByRole("button", { name: /video sound/i }));
  expect(seekToTime).toHaveBeenLastCalledWith(199.75);
  expect(resumeTrack).not.toHaveBeenCalled();
  expect(seekToTime.mock.calls.every(([t]) => t < audio.duration)).toBe(true);
});

test("fullscreen in track-audio mode has its own transport on the playback clock", async () => {
  const user = userEvent.setup();
  const playNext = vi.fn();
  const playPrevious = vi.fn();
  const audio = { currentTime: 30, paused: false, duration: 200 };
  const base = {
    audioElementRef: readOnly({ current: readOnly(audio) }),
    playNext,
    playPrevious,
    hasNext: true,
    hasPrevious: true,
  };
  setPlayer({ ...base, isPlaying: true });
  const { rerender } = render(<TrackVideoFullscreen {...props} />);
  act(() => openVideoFullscreen("t1"));
  const dialog = await screen.findByRole("dialog", { name: /song music video/i });
  const transport = within(dialog).getByTestId("track-video-transport");

  await user.click(within(transport).getByRole("button", { name: "Pause" }));
  expect(pauseTrack).toHaveBeenCalledTimes(1);

  setPlayer({ ...base, isPlaying: false });
  rerender(<TrackVideoFullscreen {...props} />);
  await user.click(within(transport).getByRole("button", { name: "Play" }));
  expect(resumeTrack).toHaveBeenCalledTimes(1);

  const seek = within(transport).getByRole("slider", { name: "Seek" });
  expect(seek).toHaveAttribute("max", "200");
  fireEvent.change(seek, { target: { value: "90" } });
  expect(seekToTime).toHaveBeenLastCalledWith(90);

  await user.click(within(transport).getByRole("button", { name: "Next track" }));
  await user.click(within(transport).getByRole("button", { name: "Previous track" }));
  expect(playNext).toHaveBeenCalledTimes(1);
  expect(playPrevious).toHaveBeenCalledTimes(1);

  // Hosting a room: the room's queue is not skipped from here; play/pause still work.
  setPlayer({ ...base, isPlaying: true, roomSpeaker: { roomId: "r", code: "ABC" } });
  rerender(<TrackVideoFullscreen {...props} />);
  expect(within(transport).getByRole("button", { name: "Next track" })).toBeDisabled();
  expect(within(transport).getByRole("button", { name: "Previous track" })).toBeDisabled();
  expect(within(transport).getByRole("button", { name: "Pause" })).toBeEnabled();
});

test("fullscreen in video-sound mode uses the video's own controls instead of the transport", async () => {
  const user = userEvent.setup();
  render(<TrackVideoFullscreen {...props} />);
  act(() => openVideoFullscreen("t1"));
  const dialog = await screen.findByRole("dialog", { name: /song music video/i });
  instrumentVideo(within(dialog).getByTestId<HTMLVideoElement>("track-video"));
  expect(within(dialog).getByTestId("track-video-transport")).toBeInTheDocument();

  await user.click(within(dialog).getByRole("button", { name: /video sound/i }));
  expect(within(dialog).queryByTestId("track-video-transport")).not.toBeInTheDocument();
  expect(within(dialog).getByTestId("track-video")).toHaveAttribute("controls");
});

test("a room speaker's free video stays silent so it never plays over the room", () => {
  setPlayer({ currentTrack: { id: "other" }, roomSpeaker: { roomId: "r", code: "ABC" } });
  const { rerender } = render(<TrackVideoPlayer {...props} variant="inline" />);
  const video = screen.getByTestId<HTMLVideoElement>("track-video");
  expect(video.muted).toBe(true);

  // Unmuting from the native controls is undone while hosting.
  video.muted = false;
  fireEvent.volumeChange(video);
  expect(video.muted).toBe(true);
  fireEvent.play(video);
  expect(pauseTrack).not.toHaveBeenCalled();

  // No longer hosting: the free video has its sound again.
  setPlayer({ currentTrack: { id: "other" } });
  rerender(<TrackVideoPlayer {...props} variant="inline" />);
  video.muted = false;
  fireEvent.volumeChange(video);
  expect(video.muted).toBe(false);
});

/**
 * Model a real browser: assigning `currentTime` throws until `loadedmetadata` has
 * fired on that element (jsdom accepts it at once).
 */
function seekThrowsUntilMetadata() {
  const loaded = new WeakSet<HTMLMediaElement>();
  const times = new WeakMap<HTMLMediaElement, number>();
  const proto = HTMLMediaElement.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, "currentTime");
  Object.defineProperty(proto, "currentTime", {
    configurable: true,
    get(this: HTMLMediaElement) {
      return times.get(this) ?? 0;
    },
    set(this: HTMLMediaElement, t: number) {
      if (!loaded.has(this)) throw new DOMException("no metadata", "InvalidStateError");
      times.set(this, t);
    },
  });
  return {
    loadMetadata(video: HTMLMediaElement) {
      loaded.add(video);
      fireEvent(video, new Event("loadedmetadata"));
    },
    restore() {
      if (original) Object.defineProperty(proto, "currentTime", original);
    },
  };
}

test("a fullscreen video without metadata yet seeks to the handoff time once it loads, never parking the track at 0", async () => {
  const user = userEvent.setup();
  const media = seekThrowsUntilMetadata();
  try {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, "paused", { configurable: true, value: false });
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, "paused", { configurable: true, value: true });
    });
    const clock = { time: 55, paused: false };
    const fakeClock: VideoClock = { getTime: () => clock.time, isPaused: () => clock.paused };
    pauseTrack.mockImplementation(() => {
      clock.paused = true;
    });
    render(
      <>
        <TrackVideoPlayer {...props} variant="inline" clock={fakeClock} />
        <TrackVideoFullscreen {...props} clock={fakeClock} />
      </>,
    );
    const inline = screen.getByTestId<HTMLVideoElement>("track-video");
    media.loadMetadata(inline);
    await user.click(screen.getByRole("button", { name: /video sound/i }));
    expect(inline.currentTime).toBe(55);
    seekToTime.mockClear();
    play.mockClear();

    await user.click(screen.getByRole("button", { name: /fullscreen/i }));
    const dialog = await screen.findByRole("dialog", { name: /song music video/i });
    const video = within(dialog).getByTestId<HTMLVideoElement>("track-video");

    // No metadata yet: the video sits at 0, and its clock does not move the track.
    expect(video.currentTime).toBe(0);
    expect(play.mock.contexts).not.toContain(video);
    fireEvent.timeUpdate(video);
    fireEvent.seeked(video);
    expect(seekToTime).not.toHaveBeenCalled();

    // Metadata arrives: the handoff seek lands, then the video plays on from there.
    media.loadMetadata(video);
    expect(video.currentTime).toBe(55);
    expect(play.mock.contexts).toContain(video);
    fireEvent.timeUpdate(video);
    expect(seekToTime).toHaveBeenLastCalledWith(55);
    expect(seekToTime).not.toHaveBeenCalledWith(0);
  } finally {
    media.restore();
  }
});

test("video sound turned on before metadata loads starts the video at the track's position", async () => {
  const user = userEvent.setup();
  const media = seekThrowsUntilMetadata();
  try {
    const clock = { time: 42, paused: false };
    const fakeClock: VideoClock = { getTime: () => clock.time, isPaused: () => clock.paused };
    render(<TrackVideoPlayer {...props} variant="inline" clock={fakeClock} />);
    const video = screen.getByTestId<HTMLVideoElement>("track-video");
    const { play } = instrumentVideo(video);

    await user.click(screen.getByRole("button", { name: /video sound/i }));
    fireEvent.timeUpdate(video);
    expect(seekToTime).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();

    media.loadMetadata(video);
    expect(video.currentTime).toBe(42);
    expect(play).toHaveBeenCalled();
    fireEvent.timeUpdate(video);
    expect(seekToTime).toHaveBeenLastCalledWith(42);
  } finally {
    media.restore();
  }
});
