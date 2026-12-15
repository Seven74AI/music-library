/** @vitest-environment jsdom */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useMemo, useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  AudioPlayerContext,
  type AudioPlayerContextType,
} from "#app/components/audio-player-context";
import {
  type ExternalMasterClaim,
  type ExternalMasterSession,
  type HeardSource,
} from "#app/components/audio-player-heard-source";
import {
  PlayerNowPlayingSheet,
  PlayerDesktopBar,
  type PlayerChromeProps,
} from "#app/components/player-chrome";
import { toast } from "#app/components/ui/use-toast.ts";
import { type FullTrack } from "#app/types/frontend/shared";
import { TrackVideoProvider } from "./track-video-provider";
import { TrackVideoRoomBridge } from "./track-video-room-bridge";
import { TrackVideoSection } from "./track-video-section";
import { TrackVideoView } from "./track-video-view";

vi.mock("#app/components/track-details-dialog", () => ({ TrackDetailsDialog: () => null }));
vi.mock("#app/components/add-to-playlist-menu", () => ({ AddToPlaylistMenu: () => null }));
vi.mock("#app/components/player-queue-sheet", () => ({ QueueSheet: () => null }));
vi.mock("#app/components/ui/use-toast.ts", () => ({ toast: vi.fn() }));
vi.mock("#app/features/offline-storage/cover-cache.client.ts", () => ({
  resolveCachedCoverUrl: vi.fn().mockResolvedValue(null),
  cacheCoverInBackground: vi.fn(),
}));
const party = vi.hoisted(() => ({ room: null as { status: string } | null }));
vi.mock("#app/features/party-room/party-room-provider.tsx", () => ({
  useOptionalPartyRoom: () => ({ room: party.room }),
}));

let trackSeq = 0;
/** A track id unique to this test, so the session-wide presence memo starts empty. */
function makeTrack(base: string, title: string, { audio = true } = {}): FullTrack {
  const id = `${base}~${++trackSeq}`;
  return {
    id,
    title,
    artist: { id: `artist-${base}`, name: `Artist ${base}` },
    duration: 300,
    coverImage: null,
    audioFiles: audio ? [{ id: `${id}-audio`, format: "mp3", objectKey: `${id}.mp3` }] : [],
  };
}

/** The player's `<audio>` as the video sees it: readable only; any write or control throws. */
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

/** `currentTime` throws until `loadedmetadata`, as browsers do (PR #728 failure 6). */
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

/** The player's side of the seam, faked: it records claims and hands out sessions. */
const seam = {
  claims: [] as ExternalMasterClaim[],
  sessions: [] as Array<{ notify: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> }>,
  refuse: false,
  setHeard: (_source: HeardSource) => {},
};

const player = {
  playTrack: vi.fn(),
  pauseTrack: vi.fn(),
  resumeTrack: vi.fn(),
  playNextTrack: vi.fn(),
  addToUpNext: vi.fn(),
  addToQueue: vi.fn(),
};

type Harness = {
  setSheetOpen: (open: boolean) => void;
  revoke: () => void;
  rerender: () => void;
};

function renderApp({
  current,
  audio,
  detailTrack = null,
  sheetOpen = false,
  playable = true,
}: {
  current: FullTrack | null;
  audio: HTMLAudioElement;
  detailTrack?: FullTrack | null;
  sheetOpen?: boolean;
  playable?: boolean;
}) {
  const harness = {} as Harness;
  const audioElementRef = { current: audio };

  function App() {
    const [heardSource, setHeardSource] = useState<HeardSource>("track");
    const [open, setOpen] = useState(sheetOpen);
    const [, setTick] = useState(0);
    harness.rerender = () => setTick((tick) => tick + 1);
    seam.setHeard = setHeardSource;
    harness.setSheetOpen = setOpen;
    harness.revoke = () => {
      const claim = seam.claims.at(-1);
      setHeardSource("track");
      claim?.onRevoked?.();
    };
    const claimExternalMaster = useCallback(
      (claim: ExternalMasterClaim): ExternalMasterSession | null => {
        if (seam.refuse) return null;
        seam.claims.push(claim);
        // The player unmutes the handle and, for a standalone watch, plays it (I-4).
        claim.handle.setVolume(1, false);
        if (claim.kind === "standalone") void claim.handle.play();
        setHeardSource("video");
        const session = {
          notify: vi.fn(),
          release: vi.fn(() => setHeardSource("track")),
        };
        seam.sessions.push(session);
        return session;
      },
      [],
    );
    const context = useMemo(
      () =>
        ({
          ...player,
          currentTrack: current,
          isPlaying: true,
          audioElementRef,
          heardSource,
          claimExternalMaster,
          roomSpeaker: null,
        }) as unknown as AudioPlayerContextType,
      [heardSource, claimExternalMaster],
    );
    const chromeProps = current
      ? ({
          track: current,
          isPlaying: true,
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
          onPrevious: vi.fn(),
          onNext: vi.fn(),
          onTogglePlayPause: vi.fn(),
          onSeekTo: vi.fn(),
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
        } satisfies PlayerChromeProps)
      : null;
    return (
      <AudioPlayerContext.Provider value={context}>
        <TrackVideoProvider>
          <TrackVideoRoomBridge />
          {detailTrack ? (
            <TrackVideoSection
              track={{
                id: detailTrack.id,
                title: detailTrack.title,
                artist: detailTrack.artist.name,
                artistId: detailTrack.artist.id,
                coverImage: null,
              }}
              onPlay={player.playTrack}
              playable={playable}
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
  const view = render(<RouterProvider router={router} />);
  return { harness, view };
}

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input), "http://localhost");
  if (url.pathname === "/resources/track-video-presence") {
    return Response.json({ hasVideo: true });
  }
  throw new Error(`unexpected fetch ${url.pathname}`);
});

function soundRadios(scope: HTMLElement) {
  const group = within(scope).getByRole("radiogroup", { name: "Sound" });
  return {
    group,
    track: within(group).getByRole("radio", { name: "Track sound" }),
    video: within(group).getByRole("radio", { name: "Video sound" }),
  };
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
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
  createdVideos.length = 0;
  seam.claims = [];
  seam.sessions = [];
  seam.refuse = false;
  party.room = null;
  vi.stubGlobal("fetch", fetchMock);
  installFakeVideo();
  for (const fn of Object.values(player)) fn.mockReset();
  vi.mocked(toast).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("in the sheet: Video hands the same element to the player; it stays heard across surfaces and goes back on the last close", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 42;
  const t1 = makeTrack("t1", "Midnight City");
  const { harness } = renderApp({ current: t1, audio, sheetOpen: true });
  const sheet = await screen.findByTestId("player-now-playing-sheet");

  // No switch until a picture shows (MV-16).
  expect(within(sheet).queryByRole("radiogroup", { name: "Sound" })).toBeNull();
  await user.click(await within(sheet).findByRole("button", { name: "Watch video" }));
  const video = createdVideos[0]!;

  // Loading: the switch is there, disabled, and says why; Track is selected (R10).
  let radios = soundRadios(sheet);
  expect(radios.track).toBeChecked();
  expect(radios.track).toBeDisabled();
  expect(radios.video).toBeDisabled();
  expect(radios.video).toHaveAccessibleDescription("The video is still loading.");

  act(() => loadMetadata(video, 300));
  act(() => loadData(video));
  radios = soundRadios(sheet);
  expect(radios.video).toBeEnabled();
  expect(video.muted).toBe(true);

  // Video: the player is handed the handle over this element, from the song's position.
  video.fake.time = 41;
  await user.click(radios.video);
  expect(seam.claims).toHaveLength(1);
  const claim = seam.claims[0]!;
  expect(claim).toMatchObject({ kind: "current", trackId: t1.id });
  expect(claim.handle.position).toBe(42);
  expect(video.muted).toBe(false);
  expect(soundRadios(sheet).video).toBeChecked();
  expect(within(sheet).getByText("Playing video sound.")).toBeInTheDocument();

  // The follower is off: the audio clock no longer moves the picture; element events reach the
  // player through `notify`.
  clock.time = 100;
  clock.paused = true;
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(video.fake.time).toBe(42);
  const session = seam.sessions[0]!;
  for (const event of ["playing", "timeupdate", "waiting", "seeked", "pause", "ended"]) {
    act(() => {
      video.dispatchEvent(new Event(event));
    });
  }
  expect(session.notify.mock.calls.map(([event]) => event)).toEqual([
    "playing",
    "timeupdate",
    "waiting",
    "seeked",
    "pause",
    "ended",
  ]);

  // Moving to the video view and back: same element, still video sound, no hand-back (I-10).
  await user.click(within(sheet).getByRole("button", { name: "Full screen" }));
  const view = await screen.findByRole("dialog", { name: "Video: Midnight City" });
  await waitFor(() =>
    expect(video.parentElement).toBe(within(view).getByTestId("video-slot-video-view")),
  );
  expect(soundRadios(view).video).toBeChecked();
  expect(within(sheet).queryByRole("radiogroup", { name: "Sound" })).toBeNull();
  await user.click(within(view).getByRole("button", { name: "Close video" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Video:/ })).toBeNull());
  expect(video.parentElement).toBe(within(sheet).getByTestId("video-slot-player-sheet"));
  expect(soundRadios(sheet).video).toBeChecked();
  expect(createdVideos).toHaveLength(1);
  expect(session.release).not.toHaveBeenCalled();
  expect(player.resumeTrack).not.toHaveBeenCalled();

  // The sheet closed to the mini player is the last surface: hand back once at the video's
  // position (MV-17); reopening starts on Track.
  video.fake.time = 87;
  act(() => harness.setSheetOpen(false));
  await waitFor(() => expect(session.release).toHaveBeenCalledTimes(1));
  expect(session.release).toHaveBeenCalledWith(87);
  expect(document.querySelector("video")).toBeNull();
  act(() => harness.setSheetOpen(true));
  const reopened = await screen.findByTestId("player-now-playing-sheet");
  await waitFor(() => expect(createdVideos).toHaveLength(2));
  act(() => loadMetadata(createdVideos[1]!, 300));
  act(() => loadData(createdVideos[1]!));
  expect(soundRadios(reopened).track).toBeChecked();
  expect(createdVideos[1]!.muted).toBe(true);
}, 15_000);

test("on Track detail: back to Track, a failure hands back with a toast, a video that ended offers no Video sound", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 42;
  const t1 = makeTrack("t1", "Midnight City");
  renderApp({ current: t1, audio, detailTrack: t1 });
  const section = screen.getByRole("heading", { name: "Video" }).parentElement!;
  await user.click(
    within(section).getByRole("button", { name: "Watch the video for Midnight City" }),
  );
  const video = createdVideos[0]!;
  act(() => loadMetadata(video, 300));
  act(() => loadData(video));

  await user.click(soundRadios(section).video);
  const first = seam.sessions[0]!;
  video.fake.time = 64;
  await user.click(soundRadios(section).track);
  expect(first.release).toHaveBeenCalledExactlyOnceWith(64);
  expect(soundRadios(section).track).toBeChecked();
  expect(within(section).getByText("Playing track sound.")).toBeInTheDocument();
  expect(video.muted).toBe(true);

  // The video fails while heard: hand back where it was, say so, and drop the switch.
  await user.click(soundRadios(section).video);
  const second = seam.sessions[1]!;
  video.fake.time = 70;
  act(() => {
    video.dispatchEvent(new Event("error"));
  });
  expect(second.release).toHaveBeenCalledExactlyOnceWith(70);
  // The toast follows the one presence recheck (MV-21), which still finds a video here.
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining("Back to track sound") }),
    ),
  );
  expect(within(section).queryByRole("radiogroup", { name: "Sound" })).toBeNull();
  expect(within(section).getByText("Couldn't load the video.")).toBeInTheDocument();

  // Try again; then the track goes past the video's end on track sound: Video is not offered.
  await user.click(within(section).getByRole("button", { name: "Try again" }));
  act(() => loadData(video));
  clock.time = 350;
  await waitFor(() => expect(soundRadios(section).video).toBeDisabled());
  expect(soundRadios(section).video).toHaveAccessibleDescription("The video has ended.");
  expect(soundRadios(section).track).toBeEnabled();
});

test("removed while heard: track sound resumes at once, the recheck drops the sheet's video and Watch entries, and says only that it was removed", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 42;
  const t1 = makeTrack("t1", "Midnight City");
  renderApp({ current: t1, audio, sheetOpen: true });
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await user.click(await within(sheet).findByRole("button", { name: "Watch video" }));
  const video = createdVideos[0]!;
  act(() => loadMetadata(video, 300));
  act(() => loadData(video));
  await user.click(soundRadios(sheet).video);
  await user.click(within(sheet).getByRole("button", { name: "Full screen" }));
  const view = await screen.findByRole("dialog", { name: "Video: Midnight City" });

  // A curator removed the video: the next presence answer says so.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ hasVideo: false })),
  );
  vi.mocked(toast).mockClear();
  video.fake.time = 77;
  act(() => {
    video.dispatchEvent(new Event("error"));
  });
  // The song never waits for the recheck.
  expect(seam.sessions[0]!.release).toHaveBeenCalledExactlyOnceWith(77);

  await waitFor(() =>
    expect(vi.mocked(toast).mock.calls.at(-1)?.[0]).toMatchObject({
      description: "This track's video was removed.",
    }),
  );
  // That is the only toast: no "Back to track sound" before or after it.
  expect(toast).toHaveBeenCalledTimes(1);
  // The video view stays open on the poster with no play button; the sheet is back to its cover.
  expect(screen.getByRole("dialog", { name: "Video: Midnight City" })).toBe(view);
  expect(within(view).queryByText("Couldn't load the video.")).toBeNull();
  expect(within(view).queryByRole("radiogroup", { name: "Sound" })).toBeNull();
  expect(document.querySelector("video")).toBeNull();
  await user.click(within(view).getByRole("button", { name: "Close video" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Video:/ })).toBeNull());
  expect(within(sheet).queryByRole("button", { name: "Watch video" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Watch video" })).toBeNull();
  expect(seam.sessions[0]!.release).toHaveBeenCalledTimes(1);
});

test("removed while the video view stays open: opening the sheet shows the cover, not a failed frame", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 42;
  const t1 = makeTrack("t1", "Midnight City");
  const { harness } = renderApp({ current: t1, audio, detailTrack: t1 });
  const section = screen.getByRole("heading", { name: "Video" }).parentElement!;
  await user.click(
    within(section).getByRole("button", { name: "Watch the video for Midnight City" }),
  );
  const video = createdVideos[0]!;
  act(() => loadMetadata(video, 300));
  act(() => loadData(video));
  await user.click(within(section).getByRole("button", { name: "Full screen" }));
  const view = await screen.findByRole("dialog", { name: "Video: Midnight City" });

  // A curator removed the video: the next presence answer says so.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ hasVideo: false })),
  );
  act(() => {
    video.dispatchEvent(new Event("error"));
  });
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: "This track's video was removed." }),
    ),
  );
  expect(screen.getByRole("dialog", { name: "Video: Midnight City" })).toBe(view);

  act(() => harness.setSheetOpen(true));
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await act(async () => {});
  expect(within(sheet).queryByTestId("full-player-video")).toBeNull();
  expect(within(sheet).queryByText("Couldn't load the video.")).toBeNull();
  expect(within(sheet).queryByRole("button", { name: "Try again" })).toBeNull();
  expect(within(sheet).queryByRole("button", { name: "Watch video" })).toBeNull();
});

test("a failure whose recheck still finds a video keeps the normal failed state (replaced, or unknown)", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 42;
  const t1 = makeTrack("t1", "Midnight City");
  renderApp({ current: t1, audio, detailTrack: t1 });
  const section = screen.getByRole("heading", { name: "Video" }).parentElement!;
  await user.click(
    within(section).getByRole("button", { name: "Watch the video for Midnight City" }),
  );
  const video = createdVideos[0]!;
  act(() => loadMetadata(video, 300));
  act(() => loadData(video));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("offline");
    }),
  );
  act(() => {
    video.dispatchEvent(new Event("error"));
  });
  await act(async () => {});
  expect(within(section).getByText("Couldn't load the video.")).toBeInTheDocument();
  expect(toast).not.toHaveBeenCalledWith(
    expect.objectContaining({ description: "This track's video was removed." }),
  );
});

test("seated in a Party Room the switch is never shown and a heard video is handed back; a refused claim stays on Track", async () => {
  const user = userEvent.setup();
  const { clock, audio } = makeAudioClock();
  clock.time = 10;
  const t1 = makeTrack("t1", "Midnight City");
  const view = renderApp({ current: t1, audio, sheetOpen: true });
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await user.click(await within(sheet).findByRole("button", { name: "Watch video" }));
  const video = createdVideos[0]!;
  act(() => loadMetadata(video, 300));
  act(() => loadData(video));

  // The player refuses: the selection stays on Track, nothing is announced.
  seam.refuse = true;
  await user.click(soundRadios(sheet).video);
  expect(soundRadios(sheet).track).toBeChecked();
  expect(within(sheet).queryByText("Playing video sound.")).toBeNull();
  expect(video.muted).toBe(true);

  seam.refuse = false;
  await user.click(soundRadios(sheet).video);
  const session = seam.sessions[0]!;
  video.fake.time = 33;
  party.room = { status: "open" };
  act(() => view.harness.rerender());
  await waitFor(() => expect(session.release).toHaveBeenCalledExactlyOnceWith(33));
  expect(within(sheet).queryByRole("radiogroup", { name: "Sound" })).toBeNull();
});

test("a track with no playable audio is watched on video sound only, from Track detail", async () => {
  const user = userEvent.setup();
  const { audio } = makeAudioClock();
  const queued = makeTrack("q", "Queued Song");
  const silent = makeTrack("td", "Only Video", { audio: false });
  const { harness } = renderApp({ current: queued, audio, detailTrack: silent, playable: false });
  const section = screen.getByRole("heading", { name: "Video" }).parentElement!;

  // Refused (the player says no): nothing is left loading.
  seam.refuse = true;
  await user.click(within(section).getByRole("button", { name: "Watch the video for Only Video" }));
  expect(createdVideos).toHaveLength(1);
  expect(createdVideos[0]!.hasAttribute("src")).toBe(false);
  expect(document.querySelector("video")).toBeNull();
  seam.refuse = false;
  createdVideos.length = 0;

  // The poster press is the gesture: the element is created, claimed standalone and played in it.
  await user.click(within(section).getByRole("button", { name: "Watch the video for Only Video" }));
  expect(player.playTrack).not.toHaveBeenCalled();
  expect(seam.claims).toHaveLength(1);
  const claim = seam.claims[0]!;
  expect(claim).toMatchObject({
    kind: "standalone",
    track: { id: silent.id, title: "Only Video", artist: { name: "Artist td" } },
  });
  const video = createdVideos[0]!;
  expect(video.play).toHaveBeenCalled();
  expect(video.muted).toBe(false);
  // Shown although it is not the current track.
  expect(video.parentElement).toBe(within(section).getByTestId("video-slot-track-detail"));

  // A seek before metadata is queued and reported, never 0, then applied (I-9).
  claim.handle.seek(30);
  expect(claim.handle.position).toBe(30);
  expect(video.fake.time).toBe(0);
  act(() => loadMetadata(video, 200));
  expect(video.fake.time).toBe(30);
  act(() => loadData(video));

  // Video sound only: Track is not available.
  const radios = soundRadios(section);
  expect(radios.video).toBeChecked();
  expect(radios.track).toBeDisabled();

  // The picture acts through the player on what is heard.
  act(() => {
    video.dispatchEvent(new Event("playing"));
  });
  await user.click(within(section).getByRole("button", { name: "Pause Only Video" }));
  expect(player.pauseTrack).toHaveBeenCalledTimes(1);

  // Close video ends it: one hand-back, the poster is back.
  await user.click(within(section).getByRole("button", { name: "Close video" }));
  expect(seam.sessions[0]!.release).toHaveBeenCalledTimes(1);
  expect(document.querySelector("video")).toBeNull();

  // Watched again, then the player revokes it (new playback, its end): the watch ends.
  await user.click(within(section).getByRole("button", { name: "Watch the video for Only Video" }));
  expect(seam.claims).toHaveLength(2);
  act(() => harness.revoke());
  expect(document.querySelector("video")).toBeNull();
  expect(
    within(section).getByRole("button", { name: "Watch the video for Only Video" }),
  ).toBeInTheDocument();
  expect(seam.sessions[1]!.release).not.toHaveBeenCalled();
});
