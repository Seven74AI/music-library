/**
 * @vitest-environment jsdom
 *
 * Video sound: a video as the player's external master (ADR-048, arch AD-4 to AD-8, I-1 to I-8).
 * A fake handle and a fake clock, no real media. The `<audio>` mock records and refuses every
 * write to `currentTime` and `volume` and every `play()` while a claim is active.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useContext } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { reportPlayEvent } from "#app/features/usage-analytics/report-play-event.client.ts";
import { type FullTrack } from "#app/types/frontend/shared";
import { AudioPlayer } from "./audio-player";
import { useAudioPlayer } from "./audio-player-context";
import {
  type ClaimExternalMaster,
  type ExternalMasterSession,
  type HeardSource,
  type HeardSourceHandle,
} from "./audio-player-heard-source";
import { AudioPlayerProvider } from "./audio-player-provider";

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return { ...actual, useOptionalUser: () => ({ id: "user-1", roles: [] }) };
});

vi.mock("#app/hooks/use-offline-track-status.ts", () => ({
  useOfflineTrackStatus: () => ({
    isDownloaded: false,
    isPinned: false,
    isBusy: false,
    setIsBusy: vi.fn(),
    refresh: vi.fn(),
  }),
}));

// Outside the provider the chrome's queue actions read a stub; inside it, the real context.
vi.mock("#app/components/audio-player-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/components/audio-player-context")>();
  return {
    ...actual,
    useAudioPlayer: () =>
      useContext(actual.AudioPlayerContext) ?? {
        playNextTrack: vi.fn(),
        addToUpNext: vi.fn(),
        addToQueue: vi.fn(),
        upNext: [],
        spine: [],
        queueNavigationState: {
          upNext: [],
          spine: [],
          spineOrder: [],
          spinePosition: 0,
          loopMode: "off",
        },
        currentTrack: null,
      },
  };
});

vi.mock("#app/components/ui/use-toast.ts", () => ({ toast: vi.fn() }));
vi.mock("#app/components/track-details-dialog", () => ({ TrackDetailsDialog: () => null }));
vi.mock("#app/components/player-queue-sheet", () => ({ QueueSheet: () => null }));
vi.mock("#app/components/pwa/install-app-banner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#app/components/pwa/install-app-banner")>()),
  InstallAppBanner: () => null,
}));
vi.mock("#app/features/offline-storage/resolve-playback-url.client.ts", () => ({
  resolveTrackPlaybackSource: vi.fn().mockResolvedValue("https://cdn.example/track.mp3"),
  resolvePlaybackAudioUrl: vi.fn().mockResolvedValue(null),
  prefetchPlaybackAudioUrl: vi.fn(),
  revokePlaybackAudioUrl: vi.fn(),
  clearBlobUrlCache: vi.fn(),
  invalidateRemotePlaybackUrl: vi.fn(),
  peekCachedPlaybackUrl: vi.fn().mockReturnValue(null),
}));
vi.mock("#app/features/offline-storage/cover-cache.client.ts", () => ({
  resolveCachedCoverUrl: vi.fn().mockResolvedValue(null),
  cacheCoverInBackground: vi.fn(),
}));
vi.mock("#app/features/offline-storage/offline-storage.client.ts", () => ({
  getOfflineStorage: () => ({
    cacheQueueTrack: vi.fn().mockResolvedValue(undefined),
    listDownloaded: vi.fn().mockResolvedValue([]),
    listPinned: vi.fn().mockResolvedValue([]),
    listForPlaylist: vi.fn().mockResolvedValue([]),
  }),
}));
vi.mock("#app/features/usage-analytics/report-play-event.client.ts", () => ({
  reportPlayEvent: vi.fn(),
}));
vi.mock("#app/features/party-room/api.client.ts", () => ({
  reportRoomPlayEvent: vi.fn(),
  reportRoomPlaybackPosition: vi.fn(),
  sendHostHeartbeat: vi.fn(),
}));

const song: FullTrack = {
  id: "track-1",
  title: "Test Song",
  artist: { id: "artist-1", name: "Test Artist" },
  duration: 180,
  coverImage: null,
  audioFiles: [{ id: "af-1", format: "mp3", objectKey: "audio/test.mp3" }],
};

const nextSong: FullTrack = { ...song, id: "track-2", title: "Next Song" };

/** Who touched what, in order: the handle and the audio share one log (I-4). */
let log: string[] = [];
/** Writes to the audio while a claim is active (I-1). Must stay empty. */
let violations: string[] = [];
let heardVideo = false;

function makeHandle({ position = 0, duration = 200 } = {}) {
  const state = { position, duration, paused: true, volume: 1, muted: true };
  const handle = {
    play: vi.fn(() => {
      log.push("handle.play");
      state.paused = false;
      return Promise.resolve();
    }),
    pause: vi.fn(() => {
      log.push("handle.pause");
      state.paused = true;
    }),
    seek: vi.fn((seconds: number) => {
      log.push(`handle.seek:${seconds}`);
      state.position = seconds;
    }),
    setVolume: vi.fn((volume: number, muted: boolean) => {
      log.push(`handle.setVolume:${muted ? "muted" : "sound"}`);
      state.volume = volume;
      state.muted = muted;
    }),
    get position() {
      return state.position;
    },
    get duration() {
      return state.duration;
    },
    get paused() {
      return state.paused;
    },
  } satisfies HeardSourceHandle;
  return { handle, state };
}

/** The player's `<audio>` with a fake clock that refuses writes while a video is heard. */
function instrumentAudio(audio: HTMLAudioElement, { time = 0, duration = 180 } = {}) {
  const fake = { time, duration, paused: true, volume: 1 };
  const refuse = (what: string) => {
    if (!heardVideo) return;
    violations.push(what);
    throw new Error(`audio ${what} while the video is heard`);
  };
  Object.defineProperties(audio, {
    currentTime: {
      configurable: true,
      get: () => fake.time,
      set: (value: number) => {
        log.push(`audio.seek:${value}`);
        refuse("currentTime");
        fake.time = value;
      },
    },
    duration: { configurable: true, get: () => fake.duration },
    readyState: { configurable: true, get: () => 4 },
    seeking: { configurable: true, get: () => false },
    paused: { configurable: true, get: () => fake.paused },
    volume: {
      configurable: true,
      get: () => fake.volume,
      set: (value: number) => {
        refuse("volume");
        fake.volume = value;
      },
    },
    play: {
      configurable: true,
      value: vi.fn(() => {
        log.push("audio.play");
        refuse("play");
        fake.paused = false;
        return Promise.resolve();
      }),
    },
    pause: {
      configurable: true,
      value: vi.fn(() => {
        log.push("audio.pause");
        fake.paused = true;
      }),
    },
    load: { configurable: true, value: vi.fn() },
  });
  // Spend the player's one-time gesture unlock (a muted play and pause) before the test.
  fake.paused = false;
  fireEvent.pointerDown(window);
  fake.paused = true;
  return fake;
}

function playEvents(type?: "play_started" | "play_completed") {
  const calls = vi.mocked(reportPlayEvent).mock.calls;
  return type ? calls.filter(([eventType]) => eventType === type) : calls;
}

const onHeardSourceChange = vi.fn((source: HeardSource) => {
  heardVideo = source === "video";
});

type PlayerProps = ComponentProps<typeof AudioPlayer>;

function renderPlayer(props: Partial<PlayerProps> = {}) {
  const claimRef = { current: null as ClaimExternalMaster | null };
  const revokeRef = { current: null as (() => void) | null };
  const base: PlayerProps = {
    track: song,
    isVisible: true,
    onClose: vi.fn(),
    onNext: vi.fn(),
    onPrevious: vi.fn(),
    onToggleLoop: vi.fn(),
    onToggleShuffle: vi.fn(),
    hasNext: true,
    hasPrevious: true,
    loopMode: "off",
    isShuffleEnabled: false,
    playbackToken: 0,
    wantsAutoPlayRef: { current: false },
    onHeardSourceChange,
    claimExternalMasterRef: claimRef,
    revokeExternalMasterRef: revokeRef,
  };
  const ui = (next: Partial<PlayerProps>) => (
    <MemoryRouter>
      <AudioPlayer {...base} {...next} />
    </MemoryRouter>
  );
  const view = render(ui(props));
  const audio = view.container.querySelector("audio")!;
  return {
    ...view,
    audio,
    claim: (...args: Parameters<ClaimExternalMaster>) => {
      let session: ExternalMasterSession | null = null;
      act(() => {
        session = claimRef.current!(...args);
      });
      return session as ExternalMasterSession | null;
    },
    revokeRef,
    update: (next: Partial<PlayerProps>) => view.rerender(ui({ ...props, ...next })),
  };
}

/** The track's source resolves and it starts on track sound, as today: one play_started. */
async function startOnTrackSound() {
  await waitFor(() => expect(within(bar()).getByRole("button", { name: "Pause" })).toBeVisible());
  await waitFor(() => expect(playEvents("play_started")).toHaveLength(1));
}

function bar() {
  return screen.getByTestId("player-desktop-bar");
}

function notify(
  session: ExternalMasterSession | null,
  ...events: Parameters<ExternalMasterSession["notify"]>[0][]
) {
  act(() => {
    for (const event of events) session!.notify(event);
  });
}

const mediaHandlers = new Map<string, ((details: { seekTime?: number }) => void) | null>();
const setPositionState = vi.fn();

beforeEach(() => {
  log = [];
  violations = [];
  heardVideo = false;
  onHeardSourceChange.mockClear();
  vi.mocked(reportPlayEvent).mockClear();
  mediaHandlers.clear();
  setPositionState.mockClear();
  Object.defineProperty(window.navigator, "mediaSession", {
    configurable: true,
    value: {
      metadata: null,
      playbackState: "none",
      setActionHandler: (action: string, handler: ((details: object) => void) | null) =>
        mediaHandlers.set(action, handler),
      setPositionState,
    },
  });
  // Called with `new`: the instance is `this`.
  vi.stubGlobal("MediaMetadata", function (this: object, init: object) {
    Object.assign(this, init);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/resources/track-video-presence") {
        return Response.json({ hasVideo: false });
      }
      throw new Error(`unexpected fetch ${url.pathname}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // @ts-expect-error test-only property
  delete window.navigator.mediaSession;
});

test("video sound drives the handle for every control, leaves the audio untouched and hands back with one seek", async () => {
  const user = userEvent.setup();
  const onNext = vi.fn();
  const view = renderPlayer({ onNext });
  const fake = instrumentAudio(view.audio);
  await startOnTrackSound();
  fake.time = 42;
  log = [];

  // Switch to Video while playing at 42 s: the audio pauses first, then the handle is unmuted and
  // played, in the listener's tap (I-4). The switch itself starts no play (I-3).
  const { handle, state } = makeHandle({ position: 42, duration: 200 });
  const onRevoked = vi.fn();
  const session = view.claim({ kind: "current", trackId: song.id, handle, onRevoked });
  expect(session).not.toBeNull();
  expect(log).toEqual(["audio.pause", "handle.setVolume:sound", "handle.play"]);
  expect(onHeardSourceChange).toHaveBeenLastCalledWith("video", false);
  expect(fake.time).toBe(42);
  expect(playEvents("play_started")).toHaveLength(1);

  // The audio's own events change nothing while the video is heard (I-1).
  act(() => {
    for (const event of ["timeupdate", "pause", "play", "seeked", "waiting", "ended"]) {
      view.audio.dispatchEvent(new Event(event));
    }
  });
  expect(onNext).not.toHaveBeenCalled();
  expect(playEvents()).toHaveLength(1);
  expect(within(bar()).getByRole("button", { name: "Pause" })).toBeVisible();

  // Position and length shown are the video's.
  state.position = 60;
  notify(session, "playing", "timeupdate");
  const slider = within(bar()).getByRole("slider", { name: "Seek" });
  expect(slider).toHaveAttribute("max", "200");
  expect(slider).toHaveValue("60");
  expect(setPositionState).toHaveBeenLastCalledWith({
    duration: 200,
    position: 60,
    playbackRate: 1,
  });

  // Pause, play, seek and mute act on the handle (MV-17).
  await user.click(within(bar()).getByRole("button", { name: "Pause" }));
  expect(handle.pause).toHaveBeenCalledTimes(1);
  await user.click(within(bar()).getByRole("button", { name: "Play" }));
  expect(handle.play).toHaveBeenCalledTimes(2);
  fireEvent.change(slider, { target: { value: "80" } });
  expect(handle.seek).toHaveBeenLastCalledWith(80);
  expect(slider).toHaveValue("80");
  await user.click(within(bar()).getByRole("button", { name: "Mute" }));
  expect(state.muted).toBe(true);
  await user.click(within(bar()).getByRole("button", { name: "Unmute" }));
  expect(state.muted).toBe(false);

  // The lock screen acts on and reads what is heard (I-6).
  act(() => mediaHandlers.get("pause")!({}));
  expect(state.paused).toBe(true);
  act(() => mediaHandlers.get("play")!({}));
  expect(state.paused).toBe(false);
  act(() => mediaHandlers.get("seekto")!({ seekTime: 90 }));
  expect(handle.seek).toHaveBeenLastCalledWith(90);
  expect(setPositionState).toHaveBeenLastCalledWith({
    duration: 200,
    position: 90,
    playbackRate: 1,
  });

  // Past half of the heard length: one play_completed for this pass (AD-5).
  state.position = 110;
  notify(session, "timeupdate", "timeupdate");
  expect(playEvents("play_completed")).toHaveLength(1);

  // Back to Track while the video plays at 80 s: silence the handle, one audio seek, resume (I-4).
  state.position = 80;
  await act(async () => {
    log = [];
    session!.release(80);
  });
  expect(log).toEqual(["handle.pause", "handle.setVolume:muted", "audio.seek:80", "audio.play"]);
  expect(onHeardSourceChange).toHaveBeenLastCalledWith("track", false);
  expect(onRevoked).not.toHaveBeenCalled();
  await waitFor(() => expect(within(bar()).getByRole("button", { name: "Pause" })).toBeVisible());

  // The session is over: late events and hand-backs change nothing.
  log = [];
  notify(session, "ended");
  act(() => session!.release(10));
  expect(log).toEqual([]);
  expect(onNext).not.toHaveBeenCalled();

  // One pass: one play_started, one play_completed across the switches (I-3).
  expect(playEvents("play_started")).toHaveLength(1);
  expect(playEvents("play_completed")).toHaveLength(1);
  expect(violations).toEqual([]);
});

test("switching back while paused seeks the audio and leaves it paused; a paused switch plays nothing until Play", async () => {
  const user = userEvent.setup();
  const view = renderPlayer();
  const fake = instrumentAudio(view.audio, { time: 42 });

  const { handle, state } = makeHandle({ position: 42 });
  const session = view.claim({ kind: "current", trackId: song.id, handle });
  expect(handle.play).not.toHaveBeenCalled();
  expect(state.muted).toBe(false);

  await user.click(within(bar()).getByRole("button", { name: "Play" }));
  expect(handle.play).toHaveBeenCalledTimes(1);
  expect(view.audio.play).not.toHaveBeenCalled();
  // A pass that starts on video sound is one play (MV-17: watching counts as a play).
  await waitFor(() => expect(playEvents("play_started")).toHaveLength(1));

  await user.click(within(bar()).getByRole("button", { name: "Pause" }));
  state.position = 80;
  log = [];
  act(() => session!.release(80));
  expect(log).toEqual(["handle.pause", "handle.setVolume:muted", "audio.seek:80"]);
  expect(fake.paused).toBe(true);
  expect(violations).toEqual([]);
});

test("the end of whichever is heard completes the track once: video longer, video shorter, hand-back past the end", async () => {
  const onNext = vi.fn();
  const view = renderPlayer({ onNext });
  const fake = instrumentAudio(view.audio, { time: 30 });

  // Video longer than the track: passing 180 s advances nothing and touches no audio.
  const longer = makeHandle({ position: 30, duration: 200 });
  const session = view.claim({ kind: "current", trackId: song.id, handle: longer.handle });
  longer.state.position = 185;
  notify(session, "timeupdate");
  expect(onNext).not.toHaveBeenCalled();
  // At the video's own end: play_completed is already in, the queue advances once.
  longer.state.position = 200;
  notify(session, "pause", "ended");
  expect(onNext).toHaveBeenCalledTimes(1);
  expect(playEvents("play_completed")).toHaveLength(1);

  // Video shorter than the track: its end advances once, with no hand-back.
  view.update({ onNext, track: { ...song } });
  onNext.mockClear();
  const shorter = makeHandle({ position: 140, duration: 150 });
  const second = view.claim({ kind: "current", trackId: song.id, handle: shorter.handle });
  shorter.state.position = 150;
  log = [];
  notify(second, "ended");
  expect(onNext).toHaveBeenCalledTimes(1);
  expect(log.filter((entry) => entry.startsWith("audio."))).toEqual([]);

  // Hand-back past the track's end (Track chosen, last surface closed, video failed): no seek,
  // the completion path instead (AD-6, I-2).
  onNext.mockClear();
  const past = makeHandle({ position: 100, duration: 240 });
  const third = view.claim({ kind: "current", trackId: song.id, handle: past.handle });
  log = [];
  act(() => third!.release(200));
  expect(log).toEqual(["handle.pause", "handle.setVolume:muted"]);
  expect(onNext).toHaveBeenCalledTimes(1);
  expect(fake.time).toBe(30);
  expect(violations).toEqual([]);
});

test("at the end of the queue a hand-back past the end stops without advancing", async () => {
  const onNext = vi.fn();
  const view = renderPlayer({ onNext, hasNext: false });
  instrumentAudio(view.audio, { time: 30 });
  const { handle } = makeHandle({ position: 30 });
  const session = view.claim({ kind: "current", trackId: song.id, handle });
  log = [];
  act(() => session!.release(179.9));
  expect(onNext).not.toHaveBeenCalled();
  expect(log).not.toContain("audio.play");
  expect(playEvents("play_completed")).toHaveLength(1);
  expect(within(bar()).getByRole("button", { name: "Play" })).toBeVisible();
});

test("repeat one: a playing hand-back past the end completes the pass, then starts a new one once the audio plays", async () => {
  const onNext = vi.fn();
  const view = renderPlayer({ onNext, loopMode: "one" });
  const fake = instrumentAudio(view.audio, { time: 10 });
  await startOnTrackSound();
  const firstPlayId = playEvents("play_started")[0]![2];

  const { handle, state } = makeHandle({ position: 10, duration: 240 });
  const session = view.claim({ kind: "current", trackId: song.id, handle });
  notify(session, "playing");
  // The pass ends before the heard source crossed 50%: no play_completed yet.
  expect(playEvents("play_completed")).toHaveLength(0);
  state.position = 185;
  log = [];
  await act(async () => session!.release(185));
  expect(log).toEqual(["handle.pause", "handle.setVolume:muted", "audio.seek:0", "audio.play"]);
  expect(onNext).not.toHaveBeenCalled();
  expect(fake.time).toBe(0);
  const completed = playEvents("play_completed");
  expect(completed).toHaveLength(1);
  expect(completed[0]![2]).toBe(firstPlayId);
  await waitFor(() => expect(playEvents("play_started")).toHaveLength(2));
  expect(playEvents("play_started")[1]![2]).not.toBe(firstPlayId);
  expect(violations).toEqual([]);
});

test("repeat one: a paused hand-back past the end completes the pass and starts none until Play", async () => {
  const user = userEvent.setup();
  const onNext = vi.fn();
  const view = renderPlayer({ onNext, loopMode: "one" });
  const fake = instrumentAudio(view.audio, { time: 10 });
  await startOnTrackSound();
  const firstPlayId = playEvents("play_started")[0]![2];

  const { handle } = makeHandle({ position: 10, duration: 240 });
  const session = view.claim({ kind: "current", trackId: song.id, handle });
  // The video carried on what was heard; the listener pauses it before handing back.
  await user.click(within(bar()).getByRole("button", { name: "Pause" }));
  log = [];
  await act(async () => session!.release(200));
  expect(log).toEqual(["handle.pause", "handle.setVolume:muted", "audio.seek:0"]);
  expect(fake.paused).toBe(true);
  expect(onNext).not.toHaveBeenCalled();
  const completed = playEvents("play_completed");
  expect(completed).toHaveLength(1);
  expect(completed[0]![2]).toBe(firstPlayId);
  // A track that stays paused has no new pass.
  expect(playEvents("play_started")).toHaveLength(1);

  await user.click(within(bar()).getByRole("button", { name: "Play" }));
  await waitFor(() => expect(playEvents("play_started")).toHaveLength(2));
  expect(playEvents("play_started")[1]![2]).not.toBe(firstPlayId);
  expect(violations).toEqual([]);
});

test("on the last track a video that ended stops; handing back later seeks the audio but does not play it", async () => {
  const onNext = vi.fn();
  const view = renderPlayer({ onNext, hasNext: false });
  const fake = instrumentAudio(view.audio, { time: 30 });
  await startOnTrackSound();
  fake.time = 140;
  const { handle, state } = makeHandle({ position: 140, duration: 150 });
  const session = view.claim({ kind: "current", trackId: song.id, handle });
  notify(session, "playing");
  // The video ends before the track, at the end of the queue: it stops there.
  state.position = 150;
  state.paused = true;
  notify(session, "pause", "ended");
  expect(onNext).not.toHaveBeenCalled();
  expect(within(bar()).getByRole("button", { name: "Play" })).toBeVisible();
  // Choosing Track (or closing the last surface) seeks the audio; it stays paused (I-4).
  log = [];
  await act(async () => session!.release(150));
  expect(log).toEqual(["handle.pause", "handle.setVolume:muted", "audio.seek:150"]);
  expect(fake.paused).toBe(true);
  expect(violations).toEqual([]);
});

test("a locked phone pausing the video keeps video sound; lock-screen play resumes it when the browser allows", async () => {
  const view = renderPlayer();
  const fake = instrumentAudio(view.audio);
  await startOnTrackSound();
  fake.time = 42;
  const { handle, state } = makeHandle({ position: 42 });
  const session = view.claim({ kind: "current", trackId: song.id, handle });
  notify(session, "playing");

  // The browser pauses the video: the pause is accepted, the heard source stays the video.
  state.paused = true;
  notify(session, "pause");
  expect(onHeardSourceChange).toHaveBeenLastCalledWith("video", false);
  expect(within(bar()).getByRole("button", { name: "Play" })).toBeVisible();

  // Lock-screen play acts on the video.
  await act(async () => mediaHandlers.get("play")!({}));
  expect(handle.play).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(within(bar()).getByRole("button", { name: "Pause" })).toBeVisible());

  // The browser refuses: it stays paused, still on video sound, the audio untouched.
  state.paused = true;
  notify(session, "pause");
  handle.play.mockImplementationOnce(() => {
    log.push("handle.play");
    return Promise.reject(new DOMException("not allowed", "NotAllowedError"));
  });
  await act(async () => mediaHandlers.get("play")!({}));
  expect(handle.play).toHaveBeenCalledTimes(3);
  expect(within(bar()).getByRole("button", { name: "Play" })).toBeVisible();
  expect(onHeardSourceChange).toHaveBeenLastCalledWith("video", false);
  expect(view.audio.play).toHaveBeenCalledTimes(1);
  expect(violations).toEqual([]);
});

test("repeat one restarts the video with a new play; the sleep timer pauses the video", async () => {
  const user = userEvent.setup();
  const view = renderPlayer({ loopMode: "one" });
  instrumentAudio(view.audio, { time: 10 });
  await startOnTrackSound();
  const firstPlayId = playEvents("play_started")[0]![2];

  const { handle, state } = makeHandle({ position: 10, duration: 200 });
  const session = view.claim({ kind: "current", trackId: song.id, handle });
  state.position = 200;
  log = [];
  notify(session, "ended");
  expect(log).toEqual(["handle.seek:0", "handle.play"]);
  const started = playEvents("play_started");
  expect(started).toHaveLength(2);
  expect(started[1]![2]).not.toBe(firstPlayId);
  expect(onHeardSourceChange).toHaveBeenLastCalledWith("video", false);

  // Sleep timer expiry pauses what is heard; the audio is left alone (I-6).
  await user.click(within(bar()).getByRole("button", { name: "Sleep timer" }));
  await user.click(await screen.findByRole("button", { name: "15 min" }));
  const realNow = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(realNow + 16 * 60_000);
  await waitFor(() => expect(state.paused).toBe(true), { timeout: 3000 });
  expect(view.audio.play).toHaveBeenCalledTimes(1);
  expect(violations).toEqual([]);
});

test("the player revokes a claim on track change and new playback, and refuses one for a room speaker", async () => {
  const onNext = vi.fn();
  const view = renderPlayer({ onNext });
  instrumentAudio(view.audio, { time: 30 });

  // Track change: the handle is paused and muted, later calls are ignored (AD-6).
  const first = makeHandle({ position: 30 });
  const onRevoked = vi.fn();
  const session = view.claim({
    kind: "current",
    trackId: song.id,
    handle: first.handle,
    onRevoked,
  });
  view.update({ track: nextSong, onNext });
  expect(onRevoked).toHaveBeenCalledTimes(1);
  expect(first.state.paused).toBe(true);
  expect(first.state.muted).toBe(true);
  expect(onHeardSourceChange).toHaveBeenLastCalledWith("track", false);
  log = [];
  notify(session, "ended");
  act(() => session!.release(10));
  expect(log).toEqual([]);
  expect(onNext).not.toHaveBeenCalled();

  // A claim naming a track that is not the current one is refused.
  expect(view.claim({ kind: "current", trackId: song.id, handle: first.handle })).toBeNull();

  // Any new playback (a playback-token bump) revokes.
  const second = makeHandle({ position: 0 });
  const revoked = vi.fn();
  view.claim({ kind: "current", trackId: nextSong.id, handle: second.handle, onRevoked: revoked });
  view.update({ track: nextSong, onNext, playbackToken: 1 });
  expect(revoked).toHaveBeenCalledTimes(1);

  // Becoming a room speaker revokes first; a speaker's claim is refused and touches nothing (I-5).
  const third = makeHandle({ position: 0 });
  const revokedBySpeaker = vi.fn();
  view.claim({
    kind: "current",
    trackId: nextSong.id,
    handle: third.handle,
    onRevoked: revokedBySpeaker,
  });
  view.update({
    track: nextSong,
    onNext,
    playbackToken: 1,
    roomSpeaker: { roomId: "room-1", code: "ABCD" },
  });
  expect(revokedBySpeaker).toHaveBeenCalledTimes(1);
  const untouched = makeHandle();
  log = [];
  expect(
    view.claim({ kind: "current", trackId: nextSong.id, handle: untouched.handle }),
  ).toBeNull();
  expect(log).toEqual([]);
  expect(violations).toEqual([]);
});

function ContextProbe() {
  const context = useAudioPlayer();
  return (
    <>
      <span data-testid="heard-source">{context.heardSource}</span>
      <span data-testid="player-visible">{String(context.isPlayerVisible)}</span>
      <span data-testid="has-claim">{String("claimExternalMaster" in context)}</span>
      <span data-testid="has-seek">{String("seekToTime" in context)}</span>
    </>
  );
}

test("the provider: heardSource and claimExternalMaster in the context, a standalone watch shows the bar and never advances, a room refuses", async () => {
  let claim: ClaimExternalMaster | null = null;
  let syncRoom: ReturnType<typeof useAudioPlayer>["syncRoomSpeakerQueue"] | null = null;
  let closePlayer: (() => void) | null = null;
  function Capture() {
    const context = useAudioPlayer();
    claim = context.claimExternalMaster;
    syncRoom = context.syncRoomSpeakerQueue;
    closePlayer = context.closePlayer;
    return null;
  }
  const view = render(
    <MemoryRouter>
      <AudioPlayerProvider userId={null}>
        <ContextProbe />
        <Capture />
      </AudioPlayerProvider>
    </MemoryRouter>,
  );
  // I-8: both members in the memoized value, no seek.
  expect(screen.getByTestId("has-claim")).toHaveTextContent("true");
  expect(screen.getByTestId("has-seek")).toHaveTextContent("false");
  expect(screen.getByTestId("heard-source")).toHaveTextContent("track");
  expect(screen.getByTestId("player-visible")).toHaveTextContent("false");
  const audio = view.container.querySelector("audio")!;
  instrumentAudio(audio);

  // A track with no playable audio: watched on video sound only, the bar shows it (AD-8).
  const { handle, state } = makeHandle({ position: 0, duration: 120 });
  const onRevoked = vi.fn();
  let session: ExternalMasterSession | null = null;
  act(() => {
    session = claim!({
      kind: "standalone",
      track: {
        id: "no-audio",
        title: "Only Video",
        artist: { id: "a", name: "Band" },
        coverImage: null,
      },
      handle,
      onRevoked,
    });
  });
  expect(handle.play).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("heard-source")).toHaveTextContent("video");
  expect(screen.getByTestId("player-visible")).toHaveTextContent("true");
  const desktop = await screen.findByTestId("player-desktop-bar");
  expect(within(desktop).getByText("Only Video")).toBeInTheDocument();
  expect(within(desktop).getByRole("button", { name: "Next track" })).toBeDisabled();
  await waitFor(() =>
    expect(playEvents("play_started")).toEqual([["play_started", "no-audio", expect.any(String)]]),
  );

  // Its end records the play and stops: nothing else plays, the bar goes (AD-8).
  state.position = 120;
  notify(session, "ended");
  expect(playEvents("play_completed")).toEqual([
    ["play_completed", "no-audio", playEvents("play_started")[0]![2]],
  ]);
  expect(onRevoked).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("heard-source")).toHaveTextContent("track");
  expect(screen.getByTestId("player-visible")).toHaveTextContent("false");

  // Close player revokes an active claim: the video is paused and muted, its session is over.
  const closed = makeHandle({ position: 0 });
  const revokedByClose = vi.fn();
  let closedSession: ExternalMasterSession | null = null;
  act(() => {
    closedSession = claim!({
      kind: "standalone",
      track: {
        id: "no-audio",
        title: "Only Video",
        artist: { id: "a", name: "Band" },
        coverImage: null,
      },
      handle: closed.handle,
      onRevoked: revokedByClose,
    });
  });
  act(() => closePlayer!());
  expect(revokedByClose).toHaveBeenCalledTimes(1);
  expect(closed.state.paused).toBe(true);
  expect(closed.state.muted).toBe(true);
  expect(screen.getByTestId("heard-source")).toHaveTextContent("track");
  log = [];
  const completedBefore = playEvents("play_completed").length;
  notify(closedSession, "ended");
  act(() => closedSession!.release(10));
  expect(log).toEqual([]);
  expect(playEvents("play_completed")).toHaveLength(completedBefore);

  // Becoming a room speaker revokes a claim before room playback; claims are refused after (I-5).
  const watched = makeHandle({ position: 0 });
  const revokedByRoom = vi.fn();
  act(() => {
    claim!({
      kind: "standalone",
      track: {
        id: "no-audio",
        title: "Only Video",
        artist: { id: "a", name: "Band" },
        coverImage: null,
      },
      handle: watched.handle,
      onRevoked: revokedByRoom,
    });
  });
  act(() => {
    syncRoom!({ roomId: "room-1", code: "ABCD", nowPlaying: song, upcoming: [] });
  });
  expect(revokedByRoom).toHaveBeenCalledTimes(1);
  const refused = makeHandle();
  log = [];
  let refusedSession: ExternalMasterSession | null = {} as ExternalMasterSession;
  act(() => {
    refusedSession = claim!({ kind: "current", trackId: song.id, handle: refused.handle });
  });
  expect(refusedSession).toBeNull();
  expect(log).toEqual([]);
  expect(violations).toEqual([]);
  view.unmount();
});
