/** @vitest-environment jsdom */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  AudioPlayerContext,
  type AudioPlayerContextType,
} from "#app/components/audio-player-context";
import {
  PlayerDesktopBar,
  PlayerNowPlayingSheet,
  type PlayerChromeProps,
} from "#app/components/player-chrome";
import { type FullTrack } from "#app/types/frontend/shared";
import { TrackVideoProvider } from "./track-video-provider";
import { TrackVideoSection } from "./track-video-section";
import { TrackVideoView } from "./track-video-view";

vi.mock("#app/components/track-details-dialog", () => ({ TrackDetailsDialog: () => null }));
vi.mock("#app/components/add-to-playlist-menu", () => ({ AddToPlaylistMenu: () => null }));
vi.mock("#app/components/player-queue-sheet", () => ({ QueueSheet: () => null }));
vi.mock("#app/features/offline-storage/cover-cache.client.ts", () => ({
  resolveCachedCoverUrl: vi.fn().mockResolvedValue(null),
  cacheCoverInBackground: vi.fn(),
}));

/** Tracks whose presence answer is "has a video". */
const withVideo = new Set(["t1", "t2", "td"]);
let trackSeq = 0;

function makeTrack(id: string, title = `Song ${id}`): FullTrack {
  return {
    id,
    title,
    artist: { id: `artist-${id}`, name: `Artist ${id}` },
    duration: 300,
    coverImage: null,
    audioFiles: [{ id: `${id}-audio`, format: "mp3", objectKey: `${id}.mp3` }],
  } as FullTrack;
}

/**
 * The player's `<audio>` as the video sees it: a clock it may read. Any write, play() or pause()
 * throws, so a passing test proves the follower never controls the audio (C3).
 */
function makeAudioClock() {
  const clock = { time: 0, paused: false };
  const audio = {
    get currentTime() {
      return clock.time;
    },
    set currentTime(_value: number) {
      throw new Error("the video wrote the audio's currentTime");
    },
    get paused() {
      return clock.paused;
    },
    play() {
      throw new Error("the video called audio.play()");
    },
    pause() {
      throw new Error("the video called audio.pause()");
    },
  };
  return { clock, audio: audio as unknown as HTMLAudioElement };
}

type FakeVideo = HTMLVideoElement & {
  fake: { time: number; paused: boolean; metadata: boolean; duration: number; ready: number };
};

const createdVideos: FakeVideo[] = [];

/**
 * jsdom has no media pipeline: give each created `<video>` a fake one. `currentTime` throws until
 * `loadedmetadata`, as Safari and Chrome do before metadata (PR #728 failure 6).
 */
function installFakeVideo() {
  const original = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((
    tag: string,
    options?: ElementCreationOptions,
  ) => {
    const element = original(tag, options);
    if (tag.toLowerCase() !== "video") return element;
    const video = element as FakeVideo;
    const fake = { time: 0, paused: true, metadata: false, duration: Number.NaN, ready: 0 };
    video.fake = fake;
    Object.defineProperties(video, {
      currentTime: {
        get: () => fake.time,
        set: (value: number) => {
          if (!fake.metadata) throw new DOMException("no metadata", "InvalidStateError");
          fake.time = value;
        },
      },
      duration: { get: () => fake.duration },
      paused: { get: () => fake.paused },
      readyState: { get: () => fake.ready },
      play: {
        value: vi.fn(() => {
          fake.paused = false;
          return Promise.resolve();
        }),
      },
      pause: { value: vi.fn(() => (fake.paused = true)) },
      load: { value: vi.fn() },
    });
    createdVideos.push(video);
    return video;
  }) as typeof document.createElement);
}

function loadMetadata(video: FakeVideo, duration = 400) {
  video.fake.metadata = true;
  video.fake.duration = duration;
  video.fake.ready = 1;
  video.dispatchEvent(new Event("loadedmetadata"));
}

function loadData(video: FakeVideo) {
  video.fake.ready = 4;
  video.dispatchEvent(new Event("loadeddata"));
}

const player = {
  playTrack: vi.fn(),
  pauseTrack: vi.fn(),
  resumeTrack: vi.fn(),
  playNextTrack: vi.fn(),
  addToUpNext: vi.fn(),
  addToQueue: vi.fn(),
};

const chromeHandlers = {
  onPrevious: vi.fn(),
  onNext: vi.fn(),
  onTogglePlayPause: vi.fn(),
  onSeekTo: vi.fn(),
};

type Harness = {
  setCurrent: (track: FullTrack | null) => void;
  setPlaying: (playing: boolean) => void;
  setSheetOpen: (open: boolean) => void;
};

function renderPlayer({
  current,
  isPlaying = true,
  sheetOpen = false,
  detailTrack = null,
  onPlay = vi.fn(),
  audio,
}: {
  current: FullTrack | null;
  isPlaying?: boolean;
  sheetOpen?: boolean;
  detailTrack?: FullTrack | null;
  onPlay?: () => void;
  audio: HTMLAudioElement;
}) {
  const harness = {} as Harness;
  const audioElementRef = { current: audio };

  function App() {
    const [track, setTrack] = useState(current);
    const [playing, setPlaying] = useState(isPlaying);
    const [open, setOpen] = useState(sheetOpen);
    harness.setCurrent = setTrack;
    harness.setPlaying = setPlaying;
    harness.setSheetOpen = setOpen;
    const context = useMemo(
      () =>
        ({
          ...player,
          currentTrack: track,
          isPlaying: playing,
          audioElementRef,
        }) as unknown as AudioPlayerContextType,
      [track, playing],
    );
    const chromeProps = track
      ? ({
          track,
          isPlaying: playing,
          isAudioLoading: false,
          isBuffering: false,
          autoplayBlocked: false,
          currentTime: 42,
          duration: 300,
          loopMode: "off",
          isShuffleEnabled: false,
          isDownloading: false,
          sleepTimerEndAt: null,
          sleepTimerLabel: null,
          hasNext: true,
          hasPrevious: true,
          isMuted: false,
          volume: 1,
          onToggleLoop: vi.fn(),
          onToggleShuffle: vi.fn(),
          onClose: vi.fn(),
          onDownload: vi.fn(),
          onSeek: vi.fn(),
          onSeekStart: vi.fn(),
          onSeekEnd: vi.fn(),
          onVolumeChange: vi.fn(),
          onToggleMute: vi.fn(),
          onStartSleepTimer: vi.fn(),
          onClearSleepTimer: vi.fn(),
          playbackSource: null,
          ...chromeHandlers,
        } satisfies PlayerChromeProps)
      : null;
    return (
      <AudioPlayerContext.Provider value={context}>
        <TrackVideoProvider>
          {detailTrack ? (
            <TrackVideoSection
              track={{
                id: detailTrack.id,
                title: detailTrack.title,
                artist: detailTrack.artist.name,
                coverImage: null,
              }}
              onPlay={onPlay}
            />
          ) : null}
          {chromeProps ? (
            <>
              <PlayerNowPlayingSheet {...chromeProps} open={open} onOpenChange={setOpen} />
              <PlayerDesktopBar {...chromeProps} />
              <TrackVideoView {...chromeProps} />
            </>
          ) : null}
        </TrackVideoProvider>
      </AudioPlayerContext.Provider>
    );
  }

  const router = createMemoryRouter([{ path: "*", element: <App /> }]);
  render(<RouterProvider router={router} />);
  return harness;
}

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input), "http://localhost");
  if (url.pathname === "/resources/track-video-presence") {
    const trackId = url.searchParams.get("trackId")!;
    return Response.json({ hasVideo: withVideo.has(trackId.split("~")[0]!) });
  }
  throw new Error(`unexpected fetch ${url.pathname}`);
});

/** A track id unique to this test, so the session-wide presence memo starts empty. */
function uniqueId(base: string) {
  return `${base}~${++trackSeq}`;
}

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
}

beforeAll(() => {
  const proto = HTMLElement.prototype as HTMLElement & {
    hasPointerCapture?: (id: number) => boolean;
    setPointerCapture?: (id: number) => void;
    releasePointerCapture?: (id: number) => void;
  };
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

beforeEach(() => {
  setOnline(true);
  createdVideos.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  installFakeVideo();
  for (const fn of [...Object.values(player), ...Object.values(chromeHandlers)]) fn.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("watching in the sheet and the video view moves one element, follows the audio from its position and never touches playback", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 42;
  const t1 = makeTrack(uniqueId("t1"), "Midnight City");
  const harness = renderPlayer({ current: t1, audio });

  // Before Watch: presence only, Watch entries show, nothing of the video exists (MV-1, I-11).
  const desktopWatch = await screen.findByRole("button", { name: "Watch video" });
  expect(document.querySelector("video")).toBeNull();
  expect(createdVideos).toHaveLength(0);
  expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
    `/resources/track-video-presence?trackId=${encodeURIComponent(t1.id)}`,
  ]);

  act(() => harness.setSheetOpen(true));
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await user.click(within(sheet).getByRole("button", { name: "Watch video" }));

  // One element, in the sheet's slot, in place of the cover.
  expect(createdVideos).toHaveLength(1);
  const video = createdVideos[0]!;
  expect(within(sheet).queryByTestId("full-player-cover")).toBeNull();
  const sheetFrame = within(sheet).getByRole("group", { name: "Music video for Midnight City" });
  expect(video.parentElement).toBe(within(sheet).getByTestId("video-slot-player-sheet"));
  expect(video.muted).toBe(true);
  expect(video.controls).toBe(false);
  expect(video.tabIndex).toBe(-1);
  expect(video.hasAttribute("playsinline")).toBe(true);
  expect(video.hasAttribute("disablepictureinpicture")).toBe(true);
  expect(video.hasAttribute("disableremoteplayback")).toBe(true);
  expect(video.getAttribute("src")).toBe(`/resources/video/${encodeURIComponent(t1.id)}`);
  expect(within(sheetFrame).getByRole("status")).toHaveTextContent("Loading video…");

  // Seeks throw before metadata; once it arrives the picture is at the track's position, not 0.
  await waitFor(() => expect(video.play).toHaveBeenCalled());
  expect(video.fake.time).toBe(0);
  act(() => loadMetadata(video));
  expect(video.fake.time).toBe(42);
  act(() => loadData(video));
  expect(within(sheet).getByTestId("video-slot-player-sheet")).toHaveClass("opacity-100");

  // The picture follows the clock past 0.3 s of drift, and pauses with it.
  clock.time = 100;
  await waitFor(() => expect(video.fake.time).toBe(100));
  clock.paused = true;
  await waitFor(() => expect(video.fake.paused).toBe(true));
  clock.paused = false;
  await waitFor(() => expect(video.fake.paused).toBe(false));

  // Full screen: the same element moves into the view (I-10); Play/Pause has focus.
  const fullScreen = within(sheet).getByRole("button", { name: "Full screen" });
  await user.click(fullScreen);
  const view = await screen.findByRole("dialog", { name: "Video: Midnight City" });
  await waitFor(() =>
    expect(video.parentElement).toBe(within(view).getByTestId("video-slot-video-view")),
  );
  expect(createdVideos).toHaveLength(1);
  await waitFor(() =>
    expect(document.activeElement).toBe(within(view).getByRole("button", { name: "Pause" })),
  );

  // Controls hide after 3 s while playing; hidden, they take no taps, so a tap reaches the picture.
  const controls = within(view).getByTestId("track-video-view-controls");
  const picture = within(view).getByTestId("video-frame-video-view");
  await user.click(picture);
  await waitFor(() => expect(controls).toHaveAttribute("data-shown", "false"), { timeout: 4500 });
  expect(within(view).getByTestId("track-video-view-top")).toHaveClass("pointer-events-none");
  expect(within(view).getByTestId("track-video-view-bottom")).toHaveClass("pointer-events-none");
  await user.click(picture);
  expect(controls).toHaveAttribute("data-shown", "true");
  expect(chromeHandlers.onSeekTo).not.toHaveBeenCalled();

  // The view's controls are the player's own.
  await user.click(within(view).getByRole("button", { name: "Next track" }));
  await user.click(within(view).getByRole("button", { name: "Previous track" }));
  await user.click(within(view).getByRole("button", { name: "Pause" }));
  within(view).getByRole("slider").focus();
  await user.keyboard("{ArrowRight}");
  expect(chromeHandlers.onNext).toHaveBeenCalledTimes(1);
  expect(chromeHandlers.onPrevious).toHaveBeenCalledTimes(1);
  expect(chromeHandlers.onTogglePlayPause).toHaveBeenCalledTimes(1);
  expect(chromeHandlers.onSeekTo).toHaveBeenCalledWith(47);
  for (const fn of Object.values(chromeHandlers)) fn.mockClear();

  // Close: the view goes, focus returns to the opener, the same element is back in the sheet,
  // and nothing paused, restarted or skipped.
  await user.click(within(view).getByRole("button", { name: "Close video" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Video:/ })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(fullScreen));
  expect(video.parentElement).toBe(within(sheet).getByTestId("video-slot-player-sheet"));
  expect(createdVideos).toHaveLength(1);
  for (const fn of [
    player.playTrack,
    player.pauseTrack,
    player.resumeTrack,
    chromeHandlers.onNext,
    chromeHandlers.onPrevious,
    chromeHandlers.onTogglePlayPause,
  ]) {
    expect(fn).not.toHaveBeenCalled();
  }

  // Show cover ends watching: cover back, element dropped with its source cleared.
  await user.click(within(sheet).getByRole("button", { name: "Show cover" }));
  expect(within(sheet).getByTestId("full-player-cover")).toBeTruthy();
  expect(document.querySelector("video")).toBeNull();
  expect(video.hasAttribute("src")).toBe(false);

  // The desktop bar's Watch video opens the view directly.
  act(() => harness.setSheetOpen(false));
  await waitFor(() => expect(screen.queryByTestId("player-now-playing-sheet")).toBeNull());
  await user.click(desktopWatch);
  const desktopView = await screen.findByRole("dialog", { name: "Video: Midnight City" });
  expect(createdVideos).toHaveLength(2);
  await waitFor(() =>
    expect(createdVideos[1]!.parentElement).toBe(
      within(desktopView).getByTestId("video-slot-video-view"),
    ),
  );
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(desktopWatch));
  expect(document.querySelector("video")).toBeNull();
}, 15_000);

test("the video view stays open across track changes: the next video shows without a press, a track with no video shows its poster", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 10;
  const t1 = makeTrack(uniqueId("t1"), "First");
  const t2 = makeTrack(uniqueId("t2"), "Second");
  const t3 = makeTrack(uniqueId("t3"), "Third");
  const harness = renderPlayer({ current: t1, audio });

  await user.click(await screen.findByRole("button", { name: "Watch video" }));
  const video = createdVideos[0]!;
  await screen.findByRole("dialog", { name: "Video: First" });

  act(() => harness.setCurrent(t2));
  const view = await screen.findByRole("dialog", { name: "Video: Second" });
  await waitFor(() =>
    expect(video.getAttribute("src")).toBe(`/resources/video/${encodeURIComponent(t2.id)}`),
  );
  await waitFor(() =>
    expect(video.parentElement).toBe(within(view).getByTestId("video-slot-video-view")),
  );
  expect(createdVideos).toHaveLength(1);

  act(() => harness.setCurrent(t3));
  const posterView = await screen.findByRole("dialog", { name: "Video: Third" });
  await waitFor(() => expect(document.querySelector("video")).toBeNull());
  expect(within(posterView).getByRole("group", { name: "Music video for Third" })).toBeTruthy();
  expect(within(posterView).queryByRole("button", { name: /Watch/ })).toBeNull();
  expect(within(posterView).queryByText("Loading video…")).toBeNull();
  expect(within(posterView).getByRole("button", { name: "Next track" })).toBeTruthy();
  expect(player.pauseTrack).not.toHaveBeenCalled();
});

test("a sheet showing the video carries to the next track; with only a closed sheet, the next track starts on its cover", async () => {
  const user = userEvent.setup();
  const { audio } = makeAudioClock();
  const t1 = makeTrack(uniqueId("t1"), "First");
  const t2 = makeTrack(uniqueId("t2"), "Second");
  const t1b = makeTrack(uniqueId("t1"), "Third");
  const harness = renderPlayer({ current: t1, audio, sheetOpen: true });
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await user.click(await within(sheet).findByRole("button", { name: "Watch video" }));
  const video = createdVideos[0]!;

  act(() => harness.setCurrent(t2));
  await waitFor(() =>
    expect(video.getAttribute("src")).toBe(`/resources/video/${encodeURIComponent(t2.id)}`),
  );
  expect(within(sheet).getByRole("group", { name: "Music video for Second" })).toBeTruthy();

  // Closing the sheet ends its surface; reopening for the same track shows the video again.
  act(() => harness.setSheetOpen(false));
  await waitFor(() => expect(document.querySelector("video")).toBeNull());
  act(() => harness.setSheetOpen(true));
  const reopened = await screen.findByTestId("player-now-playing-sheet");
  await waitFor(() => expect(within(reopened).getByTestId("video-slot-player-sheet")).toBeTruthy());

  // With the sheet closed at the change, the next track starts with its cover.
  act(() => harness.setSheetOpen(false));
  act(() => harness.setCurrent(t1b));
  act(() => harness.setSheetOpen(true));
  const next = await screen.findByTestId("player-now-playing-sheet");
  expect(await within(next).findByRole("button", { name: "Watch video" })).toBeTruthy();
  expect(within(next).getByTestId("full-player-cover")).toBeTruthy();
  expect(document.querySelector("video")).toBeNull();
});

test("Track detail's poster plays the track exactly as Play does, then shows the picture in place", async () => {
  const user = userEvent.setup();
  const { audio } = makeAudioClock();
  const detail = makeTrack(uniqueId("td"), "Detail Song");
  const other = makeTrack(uniqueId("t3"), "Other");

  // Not the current track: the page's Play, once; the picture waits for the track.
  const onPlay = vi.fn();
  const harness = renderPlayer({ current: other, detailTrack: detail, onPlay, audio });
  await user.click(screen.getByRole("button", { name: "Watch the video for Detail Song" }));
  expect(onPlay).toHaveBeenCalledTimes(1);
  expect(player.resumeTrack).not.toHaveBeenCalled();
  expect(screen.getByText("Loading video…")).toBeTruthy();
  const frame = screen.getByTestId("video-frame-track-detail");
  expect(within(frame).queryByRole("button", { name: "Full screen" })).toBeNull();

  // It becomes current: the picture joins in place; Full screen appears.
  act(() => harness.setCurrent(detail));
  const video = createdVideos[0]!;
  await waitFor(() =>
    expect(video.parentElement).toBe(within(frame).getByTestId("video-slot-track-detail")),
  );
  await user.click(within(frame).getByRole("button", { name: "Pause Detail Song" }));
  expect(player.pauseTrack).toHaveBeenCalledTimes(1);
  expect(player.playTrack).not.toHaveBeenCalled();

  // Close video: back to the poster.
  await user.click(within(frame).getByRole("button", { name: "Close video" }));
  expect(document.querySelector("video")).toBeNull();

  // Current and paused: resumes, never restarts.
  act(() => harness.setPlaying(false));
  await user.click(screen.getByRole("button", { name: "Watch the video for Detail Song" }));
  expect(player.resumeTrack).toHaveBeenCalledTimes(1);
  expect(onPlay).toHaveBeenCalledTimes(1);

  // Current and playing: playback untouched.
  await user.click(within(frame).getByRole("button", { name: "Close video" }));
  act(() => harness.setPlaying(true));
  await user.click(screen.getByRole("button", { name: "Watch the video for Detail Song" }));
  expect(player.resumeTrack).toHaveBeenCalledTimes(1);
  expect(onPlay).toHaveBeenCalledTimes(1);
  expect(player.playTrack).not.toHaveBeenCalled();

  // Another track becomes current: the frame returns to the poster.
  act(() => harness.setCurrent(other));
  expect(
    await screen.findByRole("button", { name: "Watch the video for Detail Song" }),
  ).toBeTruthy();
  await waitFor(() => expect(document.querySelector("video")).toBeNull());
});

test("a video that fails says so with Try again; a shorter video ends on the poster and comes back on a seek", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 5;
  const t1 = makeTrack(uniqueId("t1"), "Clip");
  renderPlayer({ current: t1, audio });
  await user.click(await screen.findByRole("button", { name: "Watch video" }));
  const view = await screen.findByRole("dialog", { name: "Video: Clip" });
  const video = createdVideos[0]!;

  act(() => {
    video.dispatchEvent(new Event("error"));
  });
  expect(within(view).getByText("Couldn't load the video.")).toBeTruthy();
  await user.click(within(view).getByRole("button", { name: "Try again" }));
  expect(video.load).toHaveBeenCalled();
  expect(within(view).queryByText("Couldn't load the video.")).toBeNull();

  act(() => loadMetadata(video, 60));
  act(() => loadData(video));
  const slot = within(view).getByTestId("video-slot-video-view");
  await waitFor(() => expect(slot).toHaveClass("opacity-100"));

  clock.time = 61;
  await waitFor(() => expect(slot).toHaveClass("opacity-0"));
  expect(video.fake.paused).toBe(true);
  expect(within(view).queryByText("Loading video…")).toBeNull();

  clock.time = 20;
  await waitFor(() => expect(slot).toHaveClass("opacity-100"));
  expect(video.fake.time).toBe(20);
  expect(player.pauseTrack).not.toHaveBeenCalled();
});

test("offline: no presence request and no Watch entry anywhere", async () => {
  setOnline(false);
  const { audio } = makeAudioClock();
  const t1 = makeTrack(uniqueId("t1"), "Offline Song");
  renderPlayer({ current: t1, audio, sheetOpen: true });
  await screen.findByTestId("player-now-playing-sheet");
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Watch video" })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(document.querySelector("video")).toBeNull();
});

test("opening the sheet while watching on Track detail moves the same picture into the sheet, at the track's position", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 30;
  const detail = makeTrack(uniqueId("td"), "Moving Song");
  const harness = renderPlayer({ current: detail, detailTrack: detail, audio });
  await user.click(screen.getByRole("button", { name: "Watch the video for Moving Song" }));
  const video = createdVideos[0]!;
  const frame = screen.getByTestId("video-frame-track-detail");
  await waitFor(() =>
    expect(video.parentElement).toBe(within(frame).getByTestId("video-slot-track-detail")),
  );
  act(() => loadMetadata(video));
  act(() => loadData(video));
  expect(video.fake.time).toBe(30);

  clock.time = 35;
  act(() => harness.setSheetOpen(true));
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await waitFor(() =>
    expect(video.parentElement).toBe(within(sheet).getByTestId("video-slot-player-sheet")),
  );
  expect(createdVideos).toHaveLength(1);
  await waitFor(() => expect(video.fake.time).toBe(35));
  expect(within(sheet).queryByTestId("full-player-cover")).toBeNull();
  expect(player.playTrack).not.toHaveBeenCalled();
});
