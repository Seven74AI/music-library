/**
 * @vitest-environment jsdom
 *
 * AudioPlayer chrome tests (transport, volume, loading states).
 * Queue sheet behavior with real provider state is in audio-player-queue.integration.test.tsx.
 */
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useAudioPlayer } from "#app/components/audio-player-context";
import { type FullTrack } from "#app/types/frontend/shared";
import { toast } from "#app/components/ui/use-toast";
import { reportRoomPlayEvent } from "#app/features/party-room/api.client.ts";
import { reportPlayEvent } from "#app/features/usage-analytics/report-play-event.client.ts";
import { AudioPlayer } from "./audio-player";

type AudioPlayerTestProps = ComponentProps<typeof AudioPlayer>;

const mockRemoveTrackFromPlaylist = vi.fn();

type MockUser = {
  id: string;
  roles: Array<{
    name: string;
    permissions: Array<{ action: string; entity: string; access: string }>;
  }>;
};

const { signedInListener, userState } = vi.hoisted(() => {
  const listener: MockUser = {
    id: "user-1",
    roles: [{ name: "user", permissions: [] }],
  };
  return {
    signedInListener: listener,
    userState: { current: listener as MockUser | undefined },
  };
});

const offlineTrackStatusState = vi.hoisted(() => ({
  isDownloaded: false,
  isPinned: false,
  refresh: vi.fn(),
}));

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return {
    ...actual,
    useOptionalUser: () => userState.current,
  };
});

vi.mock("#app/hooks/use-offline-track-status.ts", () => ({
  useOfflineTrackStatus: () => ({
    isDownloaded: offlineTrackStatusState.isDownloaded,
    isPinned: offlineTrackStatusState.isPinned,
    isBusy: false,
    setIsBusy: vi.fn(),
    refresh: offlineTrackStatusState.refresh,
  }),
}));

function createAudioPlayerMock(overrides: Record<string, unknown> = {}) {
  return {
    playlist: [],
    upNext: [],
    spine: [],
    spineTotal: 0,
    spinePosition: 0,
    queueNavigationState: {
      upNext: [],
      spine: [],
      spineOrder: [],
      spinePosition: 0,
      loopMode: "off" as const,
    },
    audibleSourceZone: null,
    currentTrack: null,
    currentIndex: -1,
    playContext: null,
    removeTrackFromPlaylist: mockRemoveTrackFromPlaylist,
    removeCurrentFromQueue: vi.fn(),
    startQueuePlayback: vi.fn(),
    hasQueuedPlayback: false,
    playNextTrack: vi.fn(),
    addToUpNext: vi.fn(),
    addToQueue: vi.fn(),
    ...overrides,
  };
}

vi.mock("#app/components/ui/use-toast.ts", async () => ({
  toast: vi.fn(),
}));

vi.mock("#app/components/track-details-dialog", () => ({
  TrackDetailsDialog: vi.fn(() => null),
}));

vi.mock("#app/features/offline-storage/resolve-playback-url.client.ts", () => ({
  resolveTrackPlaybackSource: vi.fn().mockResolvedValue("https://cdn.example/track-1.mp3"),
  resolvePlaybackAudioUrl: vi.fn().mockResolvedValue(null),
  revokePlaybackAudioUrl: vi.fn(),
  clearBlobUrlCache: vi.fn(),
  invalidateRemotePlaybackUrl: vi.fn(),
  peekCachedPlaybackUrl: vi.fn().mockReturnValue(null),
}));

vi.mock("#app/features/offline-storage/cover-cache.client.ts", () => ({
  resolveCachedCoverUrl: vi.fn().mockResolvedValue(null),
}));

vi.mock("#app/components/audio-player-context", () => ({
  useAudioPlayer: vi.fn(() => createAudioPlayerMock()),
}));

// Without this the player POSTs to /resources/play-event, which MSW reports as an
// unhandled request — and the test setup turns that warning into a thrown error.
vi.mock("#app/features/usage-analytics/report-play-event.client.ts", () => ({
  reportPlayEvent: vi.fn(),
}));

vi.mock("#app/features/party-room/api.client.ts", () => ({
  reportRoomPlayEvent: vi.fn(),
  reportRoomPlaybackPosition: vi.fn(),
  sendHostHeartbeat: vi.fn(),
}));

vi.mock("#app/components/add-to-playlist-menu", () => ({
  AddToPlaylistMenu: ({
    constrainHeight,
    trackTitle,
  }: {
    constrainHeight?: boolean;
    trackTitle: string;
  }) => (
    <div
      data-testid="add-to-playlist-menu"
      data-constrain-height={String(Boolean(constrainHeight))}
    >
      <button type="button">New playlist</button>
      <span>{trackTitle}</span>
    </div>
  ),
}));

// The room's play and pause commands. A rerender that passes the same object is the same
// command; a new object is a new command.
const ROOM_PLAYING = { playing: true };
const ROOM_PAUSED = { playing: false };

const mockTrack: FullTrack = {
  id: "track-1",
  title: "Test Song",
  artist: { id: "artist-1", name: "Test Artist" },
  duration: 180,
  coverImage: { objectKey: "covers/test.jpg" },
  audioFiles: [{ id: "af-1", format: "mp3", objectKey: "audio/test.mp3" }],
};

const defaultProps: AudioPlayerTestProps = {
  track: mockTrack,
  isVisible: true,
  onClose: vi.fn(),
  onNext: vi.fn(),
  onPrevious: vi.fn(),
  onToggleLoop: vi.fn(),
  onToggleShuffle: vi.fn(),
  hasNext: false,
  hasPrevious: false,
  loopMode: "off",
  isShuffleEnabled: false,
  playbackToken: 0,
  wantsAutoPlayRef: { current: false },
};

function playerUi(props: Partial<AudioPlayerTestProps> = {}) {
  return (
    <MemoryRouter>
      <AudioPlayer {...defaultProps} {...props} />
    </MemoryRouter>
  );
}

async function renderPlayer(props: Partial<AudioPlayerTestProps> = {}) {
  const view = render(playerUi(props));
  const audioEl = await waitFor(() => {
    const element = view.container.querySelector("audio");
    if (!element) throw new Error("Audio element not mounted yet");
    return element;
  });
  return { ...view, audioEl };
}

async function submitCustomSleepMinutes(user: ReturnType<typeof userEvent.setup>, value: string) {
  const input = screen.getByLabelText("Custom minutes");
  await user.clear(input);
  if (value) await user.type(input, value);
  await user.click(screen.getByRole("button", { name: "Start" }));
}

function expectSleepTimerToast(description: RegExp) {
  expect(toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ description: expect.stringMatching(description) }),
  );
}

test("desktop sleep timer: invalid custom minutes are refused, a custom timer counts down with its stop time, presets still start", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  const playerBar = screen.getByTestId("player-desktop-bar");
  const sleepButton = () => within(playerBar).getByRole("button", { name: "Sleep timer" });
  await user.click(sleepButton());

  const preset = await screen.findByRole("button", { name: "15 min" });
  const popover = preset.closest("[data-side]");
  expect(popover).toHaveClass("z-[110]");
  expect(popover).not.toHaveClass("z-54");

  for (const invalid of ["", "   ", "0", "-3", "2.5", "abc", "721"]) {
    await submitCustomSleepMinutes(user, invalid);
    expect(await screen.findByRole("alert"), `"${invalid}"`).toBeInTheDocument();
    expect(sleepButton()).not.toHaveTextContent(/\d+:\d+/);
  }
  expect(toast).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Cancel timer" })).not.toBeInTheDocument();

  await submitCustomSleepMinutes(user, "90");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Custom minutes")).toHaveValue("");
  expectSleepTimerToast(/\b90 minutes\b/);
  expect(sleepButton()).toHaveTextContent(/\d:\d{2}:\d{2}/);
  // The open menu shows time left, the stop time and Cancel.
  expect(popover).toHaveTextContent(/\d:\d{2}:\d{2} left/);
  expect(popover).toHaveTextContent(/Stops at \d{1,2}:\d{2}/);

  await user.click(screen.getByRole("button", { name: "Cancel timer" }));
  expect(sleepButton()).not.toHaveTextContent(/\d+:\d+/);
  expect(popover).not.toHaveTextContent(/Stops at/);

  await user.click(preset);
  expectSleepTimerToast(/\b15 minutes\b/);
  expect(sleepButton()).toHaveTextContent(/\d+:\d+/);

  await user.click(screen.getByRole("button", { name: "Cancel timer" }));
  expect(sleepButton()).not.toHaveTextContent(/\d+:\d+/);
});

test("mobile now playing sleep timer: presets and custom minutes receive the tap and keep the sheet open", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  const sleepButton = () => within(sheet).getByRole("button", { name: "Sleep timer" });
  await user.click(sleepButton());

  const preset = await screen.findByRole("button", { name: "15 min" });
  const popover = preset.closest("[data-side]");
  // The now-playing sheet is a modal dialog, which sets pointer-events: none on
  // document.body. The portaled menu must opt back in or the preset tap is lost.
  expect(popover).toHaveStyle({ pointerEvents: "auto" });

  await user.click(preset);
  expect(sleepButton()).toHaveTextContent(/\d+:\d+/);
  expect(sheet).toHaveAttribute("data-state", "open");

  await user.click(screen.getByRole("button", { name: "Cancel timer" }));
  expect(sleepButton()).not.toHaveTextContent(/\d+:\d+/);
  expect(sheet).toHaveAttribute("data-state", "open");

  await submitCustomSleepMinutes(user, "721");
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(sleepButton()).not.toHaveTextContent(/\d+:\d+/);

  await submitCustomSleepMinutes(user, "1");
  expectSleepTimerToast(/\b1 minute\b/);
  expect(sleepButton()).toHaveTextContent(/\d+:\d+/);
  expect(popover).toHaveTextContent(/left/);
  expect(popover).toHaveTextContent(/Stops at/);
  expect(sheet).toHaveAttribute("data-state", "open");

  await user.click(screen.getByRole("button", { name: "Cancel timer" }));
  expect(sleepButton()).not.toHaveTextContent(/\d+:\d+/);
  expect(sheet).toHaveAttribute("data-state", "open");
});

test("publishes player clearance so toasts can sit above the bar", async () => {
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === "player-chrome") {
        return {
          x: 0,
          y: 700,
          top: 700,
          bottom: 800,
          left: 0,
          right: 400,
          width: 400,
          height: 100,
          toJSON() {
            return {};
          },
        } as DOMRect;
      }
      return {
        x: 0,
        y: 0,
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        width: 0,
        height: 0,
        toJSON() {
          return {};
        },
      } as DOMRect;
    });
  const heightSpy = vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);

  const view = await renderPlayer();

  await waitFor(() => {
    expect(document.body.style.getPropertyValue("--toast-bottom-offset")).toBe("100px");
  });

  view.unmount();
  expect(document.body.style.getPropertyValue("--toast-bottom-offset")).toBe("");

  rectSpy.mockRestore();
  heightSpy.mockRestore();
});

test("reserves page space for the playback error so the list can scroll past the player", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const heightSpy = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === "player-playback-error" ? 48 : 0;
    });

  const { audioEl } = await renderPlayer();
  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 1, message: "aborted" },
  });
  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(document.body.style.getPropertyValue("--player-error-height")).toBe("48px");
  });

  heightSpy.mockRestore();
  consoleSpy.mockRestore();
});

test("shows playback error with user-friendly message for MEDIA_ERR_ABORTED (code 1)", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const { audioEl } = await renderPlayer();

  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 1, message: "The fetching was aborted by the user" },
  });

  audioEl.dispatchEvent(new Event("error"));

  // console.error still logged for debugging
  expect(consoleSpy).toHaveBeenCalledWith(
    "Audio load error: The fetching was aborted by the user (code: 1)",
  );

  await waitFor(() => {
    expect(screen.getByTestId("player-playback-error")).toBeInTheDocument();
    expect(screen.getByTestId("player-playback-error")).toHaveTextContent(
      "Playback was interrupted.",
    );
  });

  consoleSpy.mockRestore();
});

test("shows playback error with user-friendly message for MEDIA_ERR_NETWORK (code 2)", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const { audioEl } = await renderPlayer();

  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 2, message: "A network error caused the audio download to fail" },
  });

  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(screen.getByTestId("player-playback-error")).toHaveTextContent(
      "A network error prevented the audio from loading. Check your connection.",
    );
  });

  consoleSpy.mockRestore();
});

test("recovers from MEDIA_ERR_NETWORK with cached blob and resumes even when element is paused", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const { resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolvePlaybackAudioUrl).mockResolvedValue("blob:cached-track-1");

  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });

  const { audioEl } = await renderPlayer();

  // User was playing; network failure pauses the element before error recovery runs.
  audioEl.dispatchEvent(new Event("play"));
  Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    value: 42,
    writable: true,
  });
  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 2, message: "A network error caused the audio download to fail" },
  });

  playSpy.mockClear();
  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(playSpy).toHaveBeenCalled();
  });
  expect(screen.queryByTestId("player-playback-error")).not.toBeInTheDocument();

  consoleSpy.mockRestore();
});

test("swaps to cached blob and resumes when going offline while playing", async () => {
  const { resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");

  let resolveOfflineUrl: ((url: string | null) => void) | undefined;
  vi.mocked(resolvePlaybackAudioUrl).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveOfflineUrl = resolve;
      }),
  );

  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });

  // Ensure a true online → offline transition.
  window.dispatchEvent(new Event("online"));

  const { audioEl } = await renderPlayer();

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1.mp3");
  });

  let currentTime = 42;
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    get: () => currentTime,
    set: (value: number) => {
      currentTime = value;
    },
  });

  audioEl.dispatchEvent(new Event("play"));
  Object.defineProperty(audioEl, "paused", { configurable: true, value: false });

  playSpy.mockClear();
  window.dispatchEvent(new Event("offline"));

  // Wait for the offline effect to start resolving the cached blob.
  await waitFor(() => {
    expect(resolveOfflineUrl).toBeTypeOf("function");
  });

  // Network drain pauses the element while the blob resolve is in flight.
  Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
  resolveOfflineUrl?.("blob:cached-track-1");

  await waitFor(() => {
    expect(playSpy).toHaveBeenCalled();
  });
  expect(audioEl).toHaveAttribute("src", "blob:cached-track-1");
  expect(currentTime).toBe(42);
});

test("does not re-swap source when already playing from a blob URL", async () => {
  const { resolveTrackPlaybackSource, resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("blob:already-cached");

  // Ensure we observe a true online → offline transition (prior tests may leave offline).
  window.dispatchEvent(new Event("online"));

  const { audioEl } = await renderPlayer();

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "blob:already-cached");
  });

  audioEl.dispatchEvent(new Event("play"));
  Object.defineProperty(audioEl, "paused", { configurable: true, value: false });

  const resolveOffline = vi.mocked(resolvePlaybackAudioUrl);
  resolveOffline.mockClear();
  const srcBefore = audioEl.getAttribute("src");

  window.dispatchEvent(new Event("offline"));

  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(resolveOffline).not.toHaveBeenCalled();
  expect(audioEl).toHaveAttribute("src", srcBefore);
});

test("shows playback error with user-friendly message for MEDIA_ERR_DECODE (code 3)", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const { audioEl } = await renderPlayer();

  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 3, message: "The media is corrupted" },
  });

  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(screen.getByTestId("player-playback-error")).toHaveTextContent(
      "This audio format is not supported by your browser.",
    );
  });

  consoleSpy.mockRestore();
});

test("failed stream leaves a stopped play control and does not stretch the seek bar", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const { resolveTrackPlaybackSource, resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("https://cdn.example/broken.mp3");
  vi.mocked(resolvePlaybackAudioUrl).mockResolvedValue(null);

  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(() => {
    return Promise.reject(new Error("The play() request was interrupted by a new load request."));
  });

  const { audioEl } = await renderPlayer({
    playbackToken: 1,
    wantsAutoPlayRef: { current: true },
  });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/broken.mp3");
  });

  audioEl.dispatchEvent(new Event("play"));
  Object.defineProperty(audioEl, "paused", { configurable: true, value: false });
  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 4, message: "MEDIA_ELEMENT_ERROR: Format error" },
  });
  audioEl.dispatchEvent(new Event("error"));

  const bar = screen.getByTestId("player-desktop-bar");
  await waitFor(() => {
    expect(screen.getByTestId("player-playback-error")).toHaveTextContent(
      "The audio source could not be found or is not supported.",
    );
    expect(within(bar).getByRole("button", { name: "Play" })).toBeEnabled();
  });
  expect(screen.getByTestId("player-playback-error")).not.toHaveTextContent(
    "Autoplay was prevented",
  );
  expect(within(bar).getByLabelText("Seek")).not.toHaveAttribute("max", "1000000");
  expect(within(bar).queryByRole("button", { name: "Pause" })).toBeNull();

  consoleSpy.mockRestore();
});

test("shows playback error with user-friendly message for MEDIA_ERR_SRC_NOT_SUPPORTED (code 4)", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const { resolveTrackPlaybackSource, resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  // Same URL after invalidate → recovery skips; no offline blob → show error.
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("https://cdn.example/track-1.mp3");
  vi.mocked(resolvePlaybackAudioUrl).mockResolvedValue(null);

  const { audioEl } = await renderPlayer();

  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 4, message: "The media resource is not supported" },
  });

  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(screen.getByTestId("player-playback-error")).toHaveTextContent(
      "The audio source could not be found or is not supported.",
    );
  });

  consoleSpy.mockRestore();
});

test("room speaker recovers from MEDIA_ERR_NETWORK by retrying the speaker grant, not a personal URL", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const { resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");

  // A catalog track the speaker does not personally own: the personal grant 403s.
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("/resources/audio/track-1");

  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });

  const { audioEl } = await renderPlayer({
    roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
    roomPlayback: ROOM_PLAYING,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "/resources/rooms/audio/track-1");
  });

  vi.mocked(resolveTrackPlaybackSource).mockClear();
  audioEl.dispatchEvent(new Event("play"));
  Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    value: 33,
    writable: true,
  });
  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 2, message: "A network error caused the audio download to fail" },
  });

  playSpy.mockClear();
  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(audioEl.getAttribute("src")).toMatch(
      /^\/resources\/rooms\/audio\/track-1\?recovery=\d+$/,
    );
    expect(playSpy).toHaveBeenCalled();
  });
  expect(resolveTrackPlaybackSource).not.toHaveBeenCalled();
  expect(screen.queryByTestId("player-playback-error")).not.toBeInTheDocument();

  consoleSpy.mockRestore();
});

test("recovers from MEDIA_ERR_SRC_NOT_SUPPORTED by re-resolving a fresh remote URL", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const { resolveTrackPlaybackSource, invalidateRemotePlaybackUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");

  vi.mocked(resolveTrackPlaybackSource)
    .mockResolvedValueOnce("https://cdn.example/track-1.mp3")
    .mockResolvedValueOnce("https://cdn.example/track-1-fresh.mp3");

  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });

  const { audioEl } = await renderPlayer();

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1.mp3");
  });

  audioEl.dispatchEvent(new Event("play"));
  Object.defineProperty(audioEl, "paused", { configurable: true, value: true });
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    value: 12,
    writable: true,
  });
  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 4, message: "The media resource is not supported" },
  });

  playSpy.mockClear();
  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(invalidateRemotePlaybackUrl).toHaveBeenCalledWith("track-1");
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1-fresh.mp3");
    expect(playSpy).toHaveBeenCalled();
  });
  expect(screen.queryByTestId("player-playback-error")).not.toBeInTheDocument();

  consoleSpy.mockRestore();
});

test("shows generic fallback message for unknown MediaError code", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const { audioEl } = await renderPlayer();

  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 99, message: "Unknown error" },
  });

  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(screen.getByTestId("player-playback-error")).toHaveTextContent(
      "An unexpected playback error occurred. Please try again.",
    );
  });

  consoleSpy.mockRestore();
});

test("does not show playback error when audio error is null (no MediaError)", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const { audioEl } = await renderPlayer();

  // No error property set — error event without MediaError should not show anything
  audioEl.dispatchEvent(new Event("error"));

  expect(consoleSpy).not.toHaveBeenCalled();

  await waitFor(() => {
    expect(screen.queryByTestId("player-playback-error")).not.toBeInTheDocument();
  });

  consoleSpy.mockRestore();
});

test("calls onNext when audio ends and loopMode is off", async () => {
  const onNext = vi.fn();

  const { audioEl } = await renderPlayer({ onNext, loopMode: "off", hasNext: true });

  audioEl.dispatchEvent(new Event("ended"));

  expect(onNext).toHaveBeenCalledOnce();
});

test("keeps isPlaying through pause-before-ended during auto-advance", async () => {
  const onNext = vi.fn();
  const { audioEl } = await renderPlayer({ onNext, loopMode: "off", hasNext: true });

  // Playing state arms keepPlayingRef (same as a real play() success).
  audioEl.dispatchEvent(new Event("play"));
  await waitFor(() => {
    expect(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Pause")).toBeTruthy();
  });

  // HTML fires pause immediately before ended at natural completion.
  audioEl.dispatchEvent(new Event("pause"));
  audioEl.dispatchEvent(new Event("ended"));

  expect(onNext).toHaveBeenCalledOnce();
  // Flush React updates from the pause handler, then confirm continuity.
  await waitFor(() => {
    expect(onNext).toHaveBeenCalledOnce();
  });
  expect(within(screen.getByTestId("player-desktop-bar")).queryByLabelText("Play")).toBeNull();
  expect(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Pause")).toBeTruthy();
});

test("reports isPlaying to the provider only while audio is actually playing", async () => {
  const user = userEvent.setup();
  const onPlayingChange = vi.fn();
  const { audioEl } = await renderPlayer({ onPlayingChange, loopMode: "off", hasNext: true });

  expect(onPlayingChange).toHaveBeenCalledWith(false);

  audioEl.dispatchEvent(new Event("play"));
  setPaused(audioEl, false);
  await waitFor(() => {
    expect(onPlayingChange).toHaveBeenCalledWith(true);
  });

  await user.click(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Pause"));
  audioEl.dispatchEvent(new Event("pause"));

  await waitFor(() => {
    expect(onPlayingChange).toHaveBeenLastCalledWith(false);
  });
});

test("user pause still clears isPlaying when keepPlaying was armed", async () => {
  const user = userEvent.setup();
  const { audioEl } = await renderPlayer({ loopMode: "off", hasNext: true });

  audioEl.dispatchEvent(new Event("play"));
  Object.defineProperty(audioEl, "paused", { configurable: true, value: false });
  await waitFor(() => {
    expect(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Pause")).toBeTruthy();
  });

  // togglePlayPause clears keepPlayingRef before calling pause().
  await user.click(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Pause"));
  // jsdom's pause() does not reliably emit the pause event.
  audioEl.dispatchEvent(new Event("pause"));

  await waitFor(() => {
    expect(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Play")).toBeTruthy();
  });
});

test("does NOT call onNext when audio ends and loopMode is one", async () => {
  const onNext = vi.fn();

  const { audioEl } = await renderPlayer({ onNext, loopMode: "one", hasNext: true });

  audioEl.dispatchEvent(new Event("ended"));

  expect(onNext).not.toHaveBeenCalled();
});

test("does NOT call onNext when audio ends with no next track", async () => {
  const onNext = vi.fn();

  const { audioEl } = await renderPlayer({ onNext, loopMode: "off", hasNext: false });

  audioEl.dispatchEvent(new Event("ended"));

  expect(onNext).not.toHaveBeenCalled();
});

test("unmute after mute at volume 0 restores 0, not default full volume", async () => {
  await renderPlayer();

  const volumeSlider = document.querySelector('[aria-label="Volume"]');
  expect(volumeSlider).toBeInstanceOf(HTMLInputElement);
  if (!(volumeSlider instanceof HTMLInputElement)) return;

  fireEvent.change(volumeSlider, { target: { value: "0" } });

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true, cancelable: true }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true, cancelable: true }));

  await waitFor(() => {
    expect(volumeSlider.value).toBe("0");
  });
});

test("persists volume changes to localStorage", async () => {
  await renderPlayer();

  const volumeSlider = document.querySelector('[aria-label="Volume"]');
  expect(volumeSlider).not.toBeNull();
  if (!(volumeSlider instanceof HTMLInputElement)) {
    throw new TypeError("Expected volume control to be an HTMLInputElement");
  }

  fireEvent.change(volumeSlider, { target: { value: "0.4" } });

  await waitFor(() => {
    expect(window.localStorage.getItem("music-library:player-volume")).toBe("0.4");
  });
});

test("calls onNext when next button is clicked", async () => {
  const onNext = vi.fn();

  await renderPlayer({ onNext, hasNext: true });

  const nextButton = document.querySelector('[aria-label="Next track"]');
  expect(nextButton).not.toBeNull();

  nextButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

  expect(onNext).toHaveBeenCalledOnce();
});

test("calls onPrevious when previous button is clicked", async () => {
  const onPrevious = vi.fn();

  await renderPlayer({ onPrevious, hasPrevious: true });

  const prevButton = document.querySelector('[aria-label="Previous track"]');
  expect(prevButton).not.toBeNull();

  prevButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

  expect(onPrevious).toHaveBeenCalledOnce();
});

const mockTrack2: FullTrack = {
  ...mockTrack,
  id: "track-2",
  title: "Second Song",
  audioFiles: [{ id: "af-2", format: "mp3", objectKey: "audio/test2.mp3" }],
};

afterEach(() => {
  vi.restoreAllMocks();
  mockRemoveTrackFromPlaylist.mockReset();
  window.localStorage.clear();
});

function userWithRole(name: string): MockUser {
  return { id: `${name}-1`, roles: [{ name, permissions: [] }] };
}

async function openNowPlayingSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByLabelText("Open full player"));
  return screen.findByTestId("player-now-playing-sheet");
}

beforeEach(async () => {
  userState.current = signedInListener;
  offlineTrackStatusState.isDownloaded = false;
  offlineTrackStatusState.isPinned = false;
  offlineTrackStatusState.refresh.mockClear();
  vi.mocked(useAudioPlayer).mockReturnValue(
    createAudioPlayerMock() as unknown as ReturnType<typeof useAudioPlayer>,
  );
  vi.mocked(toast).mockClear();
  const { resolveTrackPlaybackSource, resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("https://cdn.example/track-1.mp3");
  vi.mocked(resolvePlaybackAudioUrl).mockResolvedValue(null);
});

test("room speaker autoplay starts the next track only after its source is applied", async () => {
  const wantsAutoPlayRef = { current: true };
  const playedSrc: Array<string | null> = [];
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    playedSrc.push(this.getAttribute("src"));
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });

  const roomSpeaker = { roomId: "room-1", code: "AB3K9Q" };
  const { rerender, audioEl } = await renderPlayer({
    playbackToken: 1,
    wantsAutoPlayRef,
    roomSpeaker,
    roomPlayback: ROOM_PLAYING,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  await waitFor(() => {
    expect(playedSrc.some((src) => src?.includes("track-1"))).toBe(true);
  });
  expect(audioEl).toHaveAttribute("src", "/resources/rooms/audio/track-1");

  playedSrc.length = 0;
  wantsAutoPlayRef.current = true;

  rerender(
    playerUi({
      track: mockTrack2,
      playbackToken: 2,
      wantsAutoPlayRef,
      roomSpeaker,
      roomPlayback: ROOM_PLAYING,
      audioSrcOverride: "/resources/rooms/audio/track-2",
    }),
  );

  await waitFor(() => {
    expect(playedSrc.some((src) => src?.includes("track-2"))).toBe(true);
  });
  expect(playedSrc.some((src) => src?.includes("track-1"))).toBe(false);
  expect(audioEl).toHaveAttribute("src", "/resources/rooms/audio/track-2");
});

test("queue-only room snapshot does not rewind the playing track", async () => {
  const playedSrc: Array<string | null> = [];
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    playedSrc.push(this.getAttribute("src"));
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });

  const roomSpeaker = { roomId: "room-1", code: "AB3K9Q" };
  const { rerender, audioEl } = await renderPlayer({
    playbackToken: 1,
    roomSpeaker,
    roomPlayback: ROOM_PLAYING,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  await waitFor(() => {
    expect(playedSrc.some((src) => src?.includes("track-1"))).toBe(true);
  });

  audioEl.currentTime = 42;
  playedSrc.length = 0;

  rerender(
    playerUi({
      track: { ...mockTrack, title: "Test Song (same id, new object)" },
      playbackToken: 1,
      roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
      roomPlayback: ROOM_PLAYING,
      audioSrcOverride: "/resources/rooms/audio/track-1",
    }),
  );

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "/resources/rooms/audio/track-1");
  });
  expect(audioEl.currentTime).toBe(42);
  expect(playedSrc).toEqual([]);
});

test("room speaker pause routes through room transport instead of only pausing the element", async () => {
  const roomTransport = vi.fn();
  const roomTransportRef = { current: roomTransport };
  const pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, "pause");
  mockPlay();

  const { audioEl } = await renderPlayer({
    roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
    roomPlayback: ROOM_PLAYING,
    roomTransportRef,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  setPaused(audioEl, false);
  const user = userEvent.setup();
  await clickTransport(user);

  expect(roomTransport).toHaveBeenCalledWith({ action: "pause" });
  expect(pauseSpy).not.toHaveBeenCalled();
});

test("repeated room playback snapshot re-applies pause when the element drifted", async () => {
  const pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, "pause");
  mockPlay();

  const { audioEl, rerender } = await renderPlayer({
    roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
    roomPlayback: ROOM_PAUSED,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  setPaused(audioEl, false);
  pauseSpy.mockClear();

  rerender(
    playerUi({
      roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
      // A second pause command: a new object, as the provider makes for each command.
      roomPlayback: { playing: false },
      audioSrcOverride: "/resources/rooms/audio/track-1",
    }),
  );

  await waitFor(() => expect(pauseSpy).toHaveBeenCalled());
});

test("paused room does not start playback on its own", async () => {
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(() => {
    return Promise.resolve();
  });

  const { audioEl } = await renderPlayer({
    wantsAutoPlayRef: { current: true },
    roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
    roomPlayback: ROOM_PAUSED,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "/resources/rooms/audio/track-1");
  });
  expect(playSpy).not.toHaveBeenCalled();
});

test("room speaker writes room_play_completed and not a personal play_completed", async () => {
  vi.mocked(reportPlayEvent).mockClear();
  vi.mocked(reportRoomPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({
    roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
    roomPlayback: ROOM_PLAYING,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  setProgress(audioEl, 50, 100);
  fireEvent.timeUpdate(audioEl);

  expect(reportPlayEvent).not.toHaveBeenCalled();
  expect(reportRoomPlayEvent).toHaveBeenCalledWith(
    "AB3K9Q",
    "room_play_completed",
    "track-1",
    null,
  );
});

test("after host-mode exit, room play_completed still routes via roomPlayEventTargetRef", async () => {
  vi.mocked(reportPlayEvent).mockClear();
  vi.mocked(reportRoomPlayEvent).mockClear();

  const roomPlayEventTargetRef = {
    current: { roomId: "room-1", code: "AB3K9Q" } as { roomId: string; code: string } | null,
  };

  const { audioEl, rerender } = await renderPlayer({
    roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
    roomPlayEventTargetRef,
    roomPlayback: ROOM_PLAYING,
    audioSrcOverride: "/resources/rooms/audio/track-1",
  });

  rerender(
    playerUi({
      roomSpeaker: null,
      roomPlayEventTargetRef,
      roomPlayback: ROOM_PLAYING,
      audioSrcOverride: "/resources/rooms/audio/track-1",
    }),
  );

  setProgress(audioEl, 50, 100);
  fireEvent.timeUpdate(audioEl);

  expect(reportPlayEvent).not.toHaveBeenCalled();
  expect(reportRoomPlayEvent).toHaveBeenCalledWith(
    "AB3K9Q",
    "room_play_completed",
    "track-1",
    null,
  );
});

test("blocked room autoplay stays paused and explains once", async () => {
  const onRoomAutoplayOutcome = vi.fn();
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(() => {
    return Promise.reject(new Error("NotAllowedError"));
  });

  await renderPlayer({
    wantsAutoPlayRef: { current: true },
    roomSpeaker: { roomId: "room-1", code: "AB3K9Q" },
    roomPlayback: ROOM_PLAYING,
    audioSrcOverride: "/resources/rooms/audio/track-1",
    onRoomAutoplayOutcome,
  });

  await waitFor(() => {
    expect(screen.getByTestId("player-autoplay-hint")).toHaveTextContent("Tap play to start.");
  });
  expect(screen.queryByTestId("player-playback-error")).not.toBeInTheDocument();
  expect(onRoomAutoplayOutcome).toHaveBeenCalledTimes(1);
  expect(onRoomAutoplayOutcome).toHaveBeenCalledWith("blocked");
  expect(reportRoomPlayEvent).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

test("auto-plays after track change once the new audio URL has loaded", async () => {
  const wantsAutoPlayRef = { current: true };
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });

  const { rerender } = render(playerUi({ playbackToken: 1, wantsAutoPlayRef }));

  await waitFor(() => {
    expect(playSpy).toHaveBeenCalled();
  });

  playSpy.mockClear();

  rerender(playerUi({ track: mockTrack2, playbackToken: 2, wantsAutoPlayRef }));

  await waitFor(() => {
    expect(playSpy).toHaveBeenCalled();
    expect(wantsAutoPlayRef.current).toBe(false);
  });
});

test("a restored track loads paused and spends the hold", async () => {
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const holdPausedRef = { current: true };

  const { audioEl } = await renderPlayer({ wantsAutoPlayRef: { current: false }, holdPausedRef });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src");
    expect(holdPausedRef.current).toBe(false);
  });
  expect(playSpy).not.toHaveBeenCalled();
  expect(
    within(screen.getByTestId("player-desktop-bar")).getByRole("button", { name: "Play" }),
  ).toBeEnabled();
});

test("hiding and showing the player keeps the same audio element and its position", async () => {
  const { audioEl, container, rerender } = await renderPlayer();
  audioEl.currentTime = 40;

  rerender(playerUi({ isVisible: false }));
  expect(container.querySelector("audio")).toBe(audioEl);

  rerender(playerUi({ isVisible: true }));
  expect(container.querySelector("audio")).toBe(audioEl);
  expect(audioEl.currentTime).toBe(40);
});

test("a held load still plays when the user asked to play", async () => {
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const holdPausedRef = { current: true };

  render(playerUi({ playbackToken: 1, wantsAutoPlayRef: { current: true }, holdPausedRef }));

  await waitFor(() => {
    expect(playSpy).toHaveBeenCalled();
  });
  expect(holdPausedRef.current).toBe(false);
});

test("returning to the previous track rewrites the element left on the track you just left", async () => {
  const { peekCachedPlaybackUrl, resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");

  vi.mocked(peekCachedPlaybackUrl).mockImplementation((id: string) =>
    id === "track-1"
      ? "https://cdn.example/track-1.mp3"
      : id === "track-2"
        ? "https://cdn.example/track-2.mp3"
        : null,
  );
  vi.mocked(resolveTrackPlaybackSource).mockImplementation(async (id: string) =>
    id === "track-2" ? "https://cdn.example/track-2.mp3" : "https://cdn.example/track-1.mp3",
  );

  const unlockAutoplayRef: AudioPlayerTestProps["unlockAutoplayRef"] = { current: null };
  const { audioEl, rerender } = await renderPlayer({
    playbackToken: 1,
    wantsAutoPlayRef: { current: true },
    unlockAutoplayRef,
  });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1.mp3");
  });

  // Next applies the following track inside the gesture and intentionally skips
  // setAudioSrc, so React still holds the first URL while the element plays the second.
  expect(unlockAutoplayRef.current?.("track-2", "https://cdn.example/track-2.mp3")).toBe(true);
  expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-2.mp3");
  Object.defineProperty(audioEl, "duration", { configurable: true, value: 222 });
  audioEl.dispatchEvent(new Event("loadedmetadata"));

  rerender(
    playerUi({
      track: mockTrack2,
      playbackToken: 1,
      wantsAutoPlayRef: { current: false },
      unlockAutoplayRef,
    }),
  );

  await waitFor(() => {
    expect(screen.getByTestId("player-desktop-bar")).toHaveTextContent("Second Song");
    expect(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Seek")).toHaveAttribute(
      "max",
      "222",
    );
  });
  expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-2.mp3");

  rerender(
    playerUi({
      track: mockTrack,
      playbackToken: 2,
      wantsAutoPlayRef: { current: true },
      unlockAutoplayRef,
    }),
  );

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1.mp3");
  });
  expect(screen.getByTestId("player-desktop-bar")).toHaveTextContent("Test Song");
  expect(
    within(screen.getByTestId("player-desktop-bar")).getByLabelText("Seek"),
  ).not.toHaveAttribute("max", "222");
});

test("applies a prefetched URL synchronously on track change without blanking src", async () => {
  const { peekCachedPlaybackUrl, resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");

  vi.mocked(peekCachedPlaybackUrl).mockImplementation((id: string) =>
    id === "track-2" ? "https://cdn.example/track-2-prefetched.mp3" : null,
  );
  vi.mocked(resolveTrackPlaybackSource).mockImplementation(async (id: string) =>
    id === "track-2"
      ? "https://cdn.example/track-2-prefetched.mp3"
      : "https://cdn.example/track-1.mp3",
  );

  const { audioEl, rerender } = await renderPlayer({
    playbackToken: 1,
    wantsAutoPlayRef: { current: true },
  });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1.mp3");
  });

  vi.mocked(resolveTrackPlaybackSource).mockClear();

  rerender(
    playerUi({
      track: mockTrack2,
      playbackToken: 2,
      wantsAutoPlayRef: { current: true },
    }),
  );

  // Prefetched handoff must not wait on async resolve (no blank → gap → play).
  expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-2-prefetched.mp3");
  expect(resolveTrackPlaybackSource).not.toHaveBeenCalled();
});

test("unlock tolerates jsdom play() returning undefined", async () => {
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(() => {
    return undefined as unknown as Promise<void>;
  });

  await renderPlayer();
  playSpy.mockClear();

  expect(() => window.dispatchEvent(new Event("pointerdown"))).not.toThrow();
  expect(playSpy).toHaveBeenCalledOnce();
});

test("unlocks the audio element on the first pointer gesture", async () => {
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return Promise.resolve();
  });

  await renderPlayer();
  playSpy.mockClear();

  window.dispatchEvent(new Event("pointerdown"));

  expect(playSpy).toHaveBeenCalledOnce();
});

test("unlocks the audio element on the first keydown", async () => {
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return Promise.resolve();
  });

  await renderPlayer();
  playSpy.mockClear();

  window.dispatchEvent(new Event("keydown"));

  expect(playSpy).toHaveBeenCalledOnce();
});

test("keeps already-playing audio going when the first gesture is a click", async () => {
  const pauseSpy = vi
    .spyOn(window.HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());

  await renderPlayer();
  const audio = document.querySelector("audio");
  if (!audio) throw new Error("missing audio element");
  Object.defineProperty(audio, "paused", { configurable: true, get: () => false });
  pauseSpy.mockClear();

  window.dispatchEvent(new Event("pointerdown"));
  await Promise.resolve();

  expect(pauseSpy).not.toHaveBeenCalled();
});

test("unlock is one-shot — later gestures of either type do not reload", async () => {
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return Promise.resolve();
  });

  await renderPlayer();
  playSpy.mockClear();

  window.dispatchEvent(new Event("pointerdown"));
  window.dispatchEvent(new Event("pointerdown"));
  window.dispatchEvent(new Event("keydown"));

  expect(playSpy).toHaveBeenCalledOnce();
});

test("keeps the audio element mounted when hidden or trackless", async () => {
  const hidden = render(playerUi({ isVisible: false }));
  expect(hidden.container.querySelector("audio")).not.toBeNull();

  const trackless = render(playerUi({ track: null }));
  expect(trackless.container.querySelector("audio")).not.toBeNull();
});

test("keeps player chrome visible while the next track audio URL is loading", async () => {
  const { resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  const resolveMock = vi.mocked(resolveTrackPlaybackSource);
  let resolveSecondTrack: ((url: string) => void) | undefined;

  resolveMock.mockImplementation((trackId: string) => {
    if (trackId === "track-2") {
      return new Promise((resolve) => {
        resolveSecondTrack = resolve;
      });
    }
    return Promise.resolve("https://cdn.example/track-1.mp3");
  });

  const { rerender } = await renderPlayer();

  rerender(
    playerUi({
      track: mockTrack2,
      playbackToken: 2,
      wantsAutoPlayRef: { current: true },
    }),
  );

  expect(screen.getByTestId("player-desktop-bar")).toBeTruthy();

  resolveSecondTrack?.("https://cdn.example/track-2.mp3");

  await waitFor(() => {
    expect(screen.getByTestId("player-desktop-bar")).toBeTruthy();
  });
});

test("renders the mobile mini player as a labelled card with play, queue and close controls", async () => {
  await renderPlayer();

  const miniBar = screen.getByTestId("player-mini-bar");
  expect(within(miniBar).getByRole("button", { name: /^(Play|Pause) Test Song$/ })).toBeTruthy();
  expect(within(miniBar).getByRole("button", { name: "Close player" })).toBeTruthy();
  expect(within(miniBar).getByLabelText("Open queue")).toBeTruthy();
});

test("shows controls in the now playing sheet", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));

  const sheet = await screen.findByTestId("player-now-playing-sheet");
  expect(within(sheet).getByLabelText("Shuffle: off")).toBeTruthy();
  expect(within(sheet).getByLabelText("Loop: off")).toBeTruthy();
  expect(within(sheet).getByLabelText("Add to playlist")).toBeTruthy();
  expect(within(sheet).getByLabelText("Sleep timer")).toBeTruthy();
  expect(within(sheet).getByLabelText("More actions")).toBeTruthy();
});

test("keeps the now-playing cover warm while the player is mounted", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  const warmCover = screen.getByTestId("player-warm-cover");
  expect(warmCover).toHaveAttribute(
    "src",
    "/resources/images?src=covers%2Ftest.jpg&w=320&h=320&fit=cover&format=webp",
  );
  expect(warmCover).toHaveAttribute("loading", "eager");

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  const sheetCover = within(sheet).getByRole("img", { name: "Test Song" });
  expect(sheetCover).toHaveAttribute("src", warmCover.getAttribute("src"));
  expect(sheetCover).toHaveAttribute("loading", "eager");

  // Closing the sheet unmounts the sheet cover, but the warm preload stays mounted
  // so the browser memory/HTTP cache is still hot on reopen.
  await user.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => {
    expect(screen.queryByTestId("player-now-playing-sheet")).toBeNull();
  });
  expect(screen.getByTestId("player-warm-cover")).toBeTruthy();
});

test("now playing add-to-playlist sheet constrains the menu so New playlist stays inside", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const nowPlaying = await screen.findByTestId("player-now-playing-sheet");

  await user.click(within(nowPlaying).getByLabelText("Add to playlist"));

  const sheet = await screen.findByTestId("player-add-to-playlist-sheet");
  expect(sheet.className).toContain("flex");
  expect(sheet.className).toContain("flex-col");
  expect(sheet.className).toContain("max-h-[60vh]");
  expect(within(sheet).getByTestId("add-to-playlist-menu")).toHaveAttribute(
    "data-constrain-height",
    "true",
  );
  expect(within(sheet).getByRole("button", { name: "New playlist" })).toBeTruthy();
});

test("track details covers the now-playing sheet so its controls are not left on top", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await user.click(within(sheet).getByLabelText("More actions"));
  await user.click(screen.getByText("Track Details"));

  await waitFor(() => {
    expect(sheet).toHaveAttribute("inert");
  });
  expect(sheet.className).toMatch(/\bz-40\b/);
  expect(sheet.className).not.toMatch(/\bz-53\b/);
});

test("overflow sheet opens with all action buttons", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");

  await user.click(within(sheet).getByLabelText("More actions"));

  // Verify all overflow actions are present
  expect(screen.getByText("Download")).toBeTruthy();
  expect(screen.getByText("Play Next")).toBeTruthy();
  expect(screen.getByText("Add to Up Next")).toBeTruthy();
  expect(screen.getByText("Add to Queue")).toBeTruthy();
  expect(screen.getByText("Track Details")).toBeTruthy();
});

test("overflow sheet Play Next calls playNextTrack with toast", async () => {
  const { playNextTrack } = useAudioPlayer();
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");

  await user.click(within(sheet).getByLabelText("More actions"));
  await user.click(screen.getByText("Play Next"));

  expect(playNextTrack).toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Success",
      description: expect.stringContaining("will play next"),
    }),
  );
});

test("overflow sheet Add to Up Next calls addToUpNext with toast", async () => {
  const { addToUpNext } = useAudioPlayer();
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");

  await user.click(within(sheet).getByLabelText("More actions"));
  await user.click(screen.getByText("Add to Up Next"));

  expect(addToUpNext).toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Success",
      description: expect.stringContaining("added to up next"),
    }),
  );
});

test("overflow sheet Add to Queue calls addToQueue with toast", async () => {
  const { addToQueue } = useAudioPlayer();
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");

  await user.click(within(sheet).getByLabelText("More actions"));
  await user.click(screen.getByText("Add to Queue"));

  expect(addToQueue).toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Success",
      description: expect.stringContaining("added to queue"),
    }),
  );
});

test("renders desktop bar with volume and transport controls; loop and shuffle get a dark-mode tint only when on", async () => {
  const { rerender } = await renderPlayer();

  const desktopBar = screen.getByTestId("player-desktop-bar");
  expect(within(desktopBar).getByLabelText("Volume")).toBeTruthy();
  expect(within(desktopBar).getByLabelText("Next track")).toBeTruthy();
  for (const label of ["Shuffle: off", "Loop: off"]) {
    expect(within(desktopBar).getByLabelText(label)).not.toHaveClass("dark:bg-primary/30");
  }

  rerender(playerUi({ loopMode: "all", isShuffleEnabled: true }));
  for (const label of ["Shuffle: on", "Loop: all"]) {
    expect(within(desktopBar).getByLabelText(label)).toHaveClass(
      "dark:bg-primary/30",
      "dark:hover:bg-primary/40",
    );
  }
});

test("links the track title and artist from the desktop player", async () => {
  await renderPlayer();

  const desktopBar = screen.getByTestId("player-desktop-bar");
  expect(within(desktopBar).getByRole("link", { name: "Test Song" })).toHaveAttribute(
    "href",
    "/library/track-1",
  );
  expect(within(desktopBar).getByRole("link", { name: "Test Artist" })).toHaveAttribute(
    "href",
    "/artists/artist-1",
  );
});

test("keeps the mobile mini bar title and artist as plain text", async () => {
  await renderPlayer();

  const miniBar = screen.getByTestId("player-mini-bar");
  expect(within(miniBar).queryByRole("link", { name: "Test Song" })).toBeNull();
  expect(within(miniBar).queryByRole("link", { name: "Test Artist" })).toBeNull();
  expect(within(miniBar).getByText("Test Song")).toBeTruthy();
  expect(within(miniBar).getByText("Test Artist")).toBeTruthy();
});

test("links the track title and artist in the now playing sheet and closes it", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");

  expect(within(sheet).getByRole("link", { name: "Test Song" })).toHaveAttribute(
    "href",
    "/library/track-1",
  );
  const artistLink = within(sheet).getByRole("link", { name: "Test Artist" });
  expect(artistLink).toHaveAttribute("href", "/artists/artist-1");

  await user.click(artistLink);
  await waitFor(() => {
    expect(screen.queryByTestId("player-now-playing-sheet")).toBeNull();
  });
});

test("leaves the artist name unlinked when playback has no artist page", async () => {
  await renderPlayer({
    track: { ...mockTrack, artist: { id: "room-artist", name: "Room Artist" } },
  });

  const desktopBar = screen.getByTestId("player-desktop-bar");
  expect(within(desktopBar).getByRole("link", { name: "Test Song" })).toHaveAttribute(
    "href",
    "/library/track-1",
  );
  expect(within(desktopBar).queryByRole("link", { name: "Room Artist" })).toBeNull();
  expect(within(desktopBar).getByText("Room Artist")).toBeTruthy();
});

/** Drag the mini player card horizontally the way a finger would. */
function swipeMiniBar(
  miniBar: HTMLElement,
  {
    fromX,
    toX,
    ms = 400,
    width = 300,
  }: { fromX: number; toX: number; ms?: number; width?: number },
) {
  vi.spyOn(miniBar, "getBoundingClientRect").mockReturnValue({
    width,
    height: 64,
    top: 0,
    left: 0,
    right: width,
    bottom: 64,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  const init = { pointerId: 1, isPrimary: true, button: 0, pointerType: "touch" };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  // The hook reads event.timeStamp to tell a flick from a slow drag; pin it per event.
  const send = (type: "pointerDown" | "pointerMove" | "pointerUp", x: number, t: number) => {
    const event = createEvent[type](miniBar, { ...init, clientX: x, clientY: 10 });
    Object.defineProperty(event, "timeStamp", { value: t });
    fireEvent(miniBar, event);
  };
  send("pointerDown", fromX, 0);
  send("pointerMove", (fromX + toX) / 2, ms / 2);
  send("pointerMove", toX, ms);
  send("pointerUp", toX, ms);
}

async function flushSwipeAnimation() {
  await act(async () => {
    vi.advanceTimersByTime(400);
  });
  vi.useRealTimers();
}

test("swipe left past 30% of the card width skips to the next track once", async () => {
  const onNext = vi.fn();
  const onPrevious = vi.fn();
  await renderPlayer({ onNext, onPrevious, hasNext: true, hasPrevious: true });

  swipeMiniBar(screen.getByTestId("player-mini-bar"), { fromX: 250, toX: 130 });
  await flushSwipeAnimation();

  expect(onNext).toHaveBeenCalledOnce();
  expect(onPrevious).not.toHaveBeenCalled();
});

test("swipe right past 30% of the card width skips to the previous track once", async () => {
  const onNext = vi.fn();
  const onPrevious = vi.fn();
  await renderPlayer({ onNext, onPrevious, hasNext: true, hasPrevious: true });

  swipeMiniBar(screen.getByTestId("player-mini-bar"), { fromX: 50, toX: 170 });
  await flushSwipeAnimation();

  expect(onPrevious).toHaveBeenCalledOnce();
  expect(onNext).not.toHaveBeenCalled();
});

test("a short release snaps back and skips nothing", async () => {
  const onNext = vi.fn();
  await renderPlayer({ onNext, hasNext: true, hasPrevious: true });

  swipeMiniBar(screen.getByTestId("player-mini-bar"), { fromX: 250, toX: 200 });
  await flushSwipeAnimation();

  expect(onNext).not.toHaveBeenCalled();
});

test("a fast flick below 30% of the width still skips", async () => {
  const onNext = vi.fn();
  await renderPlayer({ onNext, hasNext: true, hasPrevious: true });

  swipeMiniBar(screen.getByTestId("player-mini-bar"), { fromX: 250, toX: 200, ms: 40 });
  await flushSwipeAnimation();

  expect(onNext).toHaveBeenCalledOnce();
});

test("a mostly vertical drag leaves the card alone", async () => {
  const onNext = vi.fn();
  await renderPlayer({ onNext, hasNext: true, hasPrevious: true });
  const miniBar = screen.getByTestId("player-mini-bar");
  const init = { pointerId: 1, isPrimary: true, button: 0, pointerType: "touch" };

  fireEvent.pointerDown(miniBar, { ...init, clientX: 200, clientY: 10 });
  fireEvent.pointerMove(miniBar, { ...init, clientX: 160, clientY: 120 });
  fireEvent.pointerUp(miniBar, { ...init, clientX: 100, clientY: 200 });

  expect(onNext).not.toHaveBeenCalled();
  expect(miniBar.style.transform).toBe("");
});

test("a cancelled gesture (system back swipe) snaps back and skips nothing", async () => {
  const onNext = vi.fn();
  await renderPlayer({ onNext, hasNext: true, hasPrevious: true });
  const miniBar = screen.getByTestId("player-mini-bar");
  const init = { pointerId: 1, isPrimary: true, button: 0, pointerType: "touch" };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(miniBar, "getBoundingClientRect").mockReturnValue({ width: 300 } as DOMRect);

  fireEvent.pointerDown(miniBar, { ...init, clientX: 250, clientY: 10 });
  fireEvent.pointerMove(miniBar, { ...init, clientX: 100, clientY: 10 });
  fireEvent.pointerCancel(miniBar, { ...init, clientX: 100, clientY: 10 });
  await flushSwipeAnimation();

  expect(onNext).not.toHaveBeenCalled();
});

test("a left swipe on the last queue track snaps back and skips nothing", async () => {
  const onNext = vi.fn();
  await renderPlayer({ onNext, hasNext: false, hasPrevious: true });

  swipeMiniBar(screen.getByTestId("player-mini-bar"), { fromX: 250, toX: 60 });
  await flushSwipeAnimation();

  expect(onNext).not.toHaveBeenCalled();
});

test("a swipe does not open the full player; a tap on the card body does", async () => {
  const user = userEvent.setup();
  const onNext = vi.fn();
  await renderPlayer({ onNext, hasNext: true, hasPrevious: true });

  const miniBar = screen.getByTestId("player-mini-bar");
  swipeMiniBar(miniBar, { fromX: 250, toX: 130 });
  fireEvent.click(miniBar);
  await flushSwipeAnimation();
  expect(screen.queryByTestId("player-now-playing-sheet")).toBeNull();

  await user.click(within(miniBar).getByText("Test Song"));
  expect(await screen.findByTestId("player-now-playing-sheet")).toBeTruthy();
});

test("tapping the mini player play button toggles playback without opening the full player", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  const miniBar = screen.getByTestId("player-mini-bar");
  await user.click(within(miniBar).getByRole("button", { name: /^(Play|Pause) Test Song$/ }));

  expect(screen.queryByTestId("player-now-playing-sheet")).toBeNull();
});

test("with reduced motion the swipe still skips, instantly", async () => {
  const matchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  })) as typeof window.matchMedia;
  try {
    const onNext = vi.fn();
    await renderPlayer({ onNext, hasNext: true, hasPrevious: true });
    const miniBar = screen.getByTestId("player-mini-bar");
    swipeMiniBar(miniBar, { fromX: 250, toX: 130 });
    // No timers advanced: the swap is immediate.
    expect(onNext).toHaveBeenCalledOnce();
    expect(miniBar.style.opacity).toBe("1");
    vi.useRealTimers();
  } finally {
    window.matchMedia = matchMedia;
  }
});

test("a vertical drag on the card is not a tap and does not open the full player", async () => {
  await renderPlayer({ hasNext: true, hasPrevious: true });
  const miniBar = screen.getByTestId("player-mini-bar");
  const init = { pointerId: 1, isPrimary: true, button: 0, pointerType: "mouse" };

  fireEvent.pointerDown(miniBar, { ...init, clientX: 200, clientY: 10 });
  fireEvent.pointerMove(miniBar, { ...init, clientX: 198, clientY: 120 });
  fireEvent.pointerUp(miniBar, { ...init, clientX: 198, clientY: 120 });
  fireEvent.click(miniBar);

  expect(screen.queryByTestId("player-now-playing-sheet")).toBeNull();
});

test("the mini player X closes the player without opening the full player", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  await renderPlayer({ onClose });

  await user.click(
    within(screen.getByTestId("player-mini-bar")).getByRole("button", { name: "Close player" }),
  );

  expect(onClose).toHaveBeenCalledOnce();
  expect(screen.queryByTestId("player-now-playing-sheet")).toBeNull();
});

test("the queue sheet has no Close player row", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(within(screen.getByTestId("player-mini-bar")).getByLabelText("Open queue"));
  const sheet = await screen.findByRole("dialog");

  expect(within(sheet).queryByRole("button", { name: "Close player" })).toBeNull();
});

test("a drag that starts on the mini player X does not skip", async () => {
  const onNext = vi.fn();
  await renderPlayer({ onNext, hasNext: true, hasPrevious: true });
  const miniBar = screen.getByTestId("player-mini-bar");
  const closeButton = within(miniBar).getByRole("button", { name: "Close player" });
  const init = { pointerId: 1, isPrimary: true, button: 0, pointerType: "touch" };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(miniBar, "getBoundingClientRect").mockReturnValue({ width: 300 } as DOMRect);

  fireEvent.pointerDown(closeButton, { ...init, clientX: 280, clientY: 10 });
  fireEvent.pointerMove(closeButton, { ...init, clientX: 100, clientY: 10 });
  fireEvent.pointerUp(closeButton, { ...init, clientX: 100, clientY: 10 });
  await flushSwipeAnimation();

  expect(onNext).not.toHaveBeenCalled();
  expect(miniBar.style.transform).toBe("");
});

test("the mini player is a region labelled Now playing", async () => {
  await renderPlayer();
  expect(screen.getByRole("region", { name: "Now playing" })).toBe(
    screen.getByTestId("player-mini-bar"),
  );
});

test("next is disabled at the end of the queue on the desktop bar", async () => {
  await renderPlayer({ hasNext: false, hasPrevious: true });
  const desktopBar = screen.getByTestId("player-desktop-bar");
  expect(within(desktopBar).getByRole("button", { name: /next/i })).toBeDisabled();
});

function setPaused(audioEl: HTMLAudioElement, paused: boolean) {
  Object.defineProperty(audioEl, "paused", { configurable: true, value: paused });
}

function setProgress(audioEl: HTMLAudioElement, currentTime: number, duration: number) {
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    value: currentTime,
    writable: true,
  });
  Object.defineProperty(audioEl, "duration", { configurable: true, value: duration });
}

function scrubSeekTo(audioEl: HTMLAudioElement, seconds: number, duration: number) {
  setProgress(audioEl, seconds, duration);
  Object.defineProperty(audioEl, "readyState", {
    configurable: true,
    value: HTMLMediaElement.HAVE_METADATA,
  });
  const seek = within(screen.getByTestId("player-desktop-bar")).getByLabelText("Seek");
  fireEvent.change(seek, { target: { value: String(seconds) } });
  Object.defineProperty(audioEl, "seeking", { configurable: true, value: false });
  fireEvent.timeUpdate(audioEl);
}

function mockPlay() {
  return vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    setPaused(this, false);
    return Promise.resolve();
  });
}

/**
 * The transport button swaps its label between Play and Pause, but the handler
 * branches on `audio.paused`, which these tests drive directly via setPaused.
 */
function clickTransport(user: ReturnType<typeof userEvent.setup>) {
  const miniBar = screen.getByTestId("player-mini-bar");
  return user.click(within(miniBar).getByRole("button", { name: /^(Play|Pause) / }));
}

test("reports play_started once per track, and again once the track changes", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl, rerender } = await renderPlayer();

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });
  expect(reportPlayEvent).toHaveBeenCalledTimes(1);

  // Pausing and resuming the same track must not count as a second play.
  setPaused(audioEl, true);
  await clickTransport(user);
  expect(reportPlayEvent).toHaveBeenCalledTimes(1);

  const nextTrack: FullTrack = { ...mockTrack, id: "track-2", title: "Second Song" };
  rerender(playerUi({ track: nextTrack }));
  setPaused(audioEl, true);

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-2", expect.any(String));
  });
});

test("reports play_completed once playback passes the halfway mark", async () => {
  vi.mocked(reportPlayEvent).mockClear();
  const { audioEl } = await renderPlayer();

  setProgress(audioEl, 40, 100);
  fireEvent.timeUpdate(audioEl);
  expect(reportPlayEvent).not.toHaveBeenCalledWith("play_completed", "track-1");

  setProgress(audioEl, 50, 100);
  fireEvent.timeUpdate(audioEl);
  expect(reportPlayEvent).toHaveBeenCalledWith("play_completed", "track-1", null);

  // Further progress on the same track must not report again.
  setProgress(audioEl, 90, 100);
  fireEvent.timeUpdate(audioEl);
  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_completed"),
  ).toHaveLength(1);
});

test("reports play_completed when a short track ends without passing the halfway check", async () => {
  vi.mocked(reportPlayEvent).mockClear();
  const { audioEl } = await renderPlayer();

  fireEvent.ended(audioEl);

  expect(reportPlayEvent).toHaveBeenCalledWith("play_completed", "track-1", null);
});

test("does not report play_completed twice when a track ends after passing halfway", async () => {
  vi.mocked(reportPlayEvent).mockClear();
  const { audioEl } = await renderPlayer();

  setProgress(audioEl, 60, 100);
  fireEvent.timeUpdate(audioEl);
  fireEvent.ended(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_completed"),
  ).toHaveLength(1);
});

test("gapless unlock handoff emits play_started with a distinct playId for the advanced track", async () => {
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const unlockAutoplayRef: AudioPlayerTestProps["unlockAutoplayRef"] = { current: null };
  const user = userEvent.setup();
  await renderPlayer({ unlockAutoplayRef });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });
  const track1PlayId = vi
    .mocked(reportPlayEvent)
    .mock.calls.find(([type]) => type === "play_started")?.[2];
  expect(track1PlayId).toBeTypeOf("string");

  vi.mocked(reportPlayEvent).mockClear();
  expect(unlockAutoplayRef.current?.("track-2", "https://cdn.example/track-2.mp3")).toBe(true);

  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-2", expect.any(String));
  });
  const track2PlayId = vi
    .mocked(reportPlayEvent)
    .mock.calls.find(([type]) => type === "play_started")?.[2];
  expect(track2PlayId).toBeTypeOf("string");
  expect(track2PlayId).not.toBe(track1PlayId);
});

test("repeat-one: swapPlaybackSource head restore after offline swap emits no spurious play_started", async () => {
  const { resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");

  let resolveOfflineUrl: ((url: string | null) => void) | undefined;
  vi.mocked(resolvePlaybackAudioUrl).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveOfflineUrl = resolve;
      }),
  );

  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();
  window.dispatchEvent(new Event("online"));

  const track = { ...mockTrack, duration: 1.2 };
  const user = userEvent.setup();
  const { audioEl } = await renderPlayer({
    loopMode: "one",
    track,
  });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1.mp3");
  });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 0.9, 1.2);
  fireEvent.timeUpdate(audioEl);

  let currentTime = 0.25;
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    get: () => currentTime,
    set: (value: number) => {
      currentTime = value;
    },
  });

  setPaused(audioEl, false);
  vi.mocked(reportPlayEvent).mockClear();

  window.dispatchEvent(new Event("offline"));

  await waitFor(() => {
    expect(resolveOfflineUrl).toBeTypeOf("function");
  });

  resolveOfflineUrl?.("blob:cached-repeat-one");

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "blob:cached-repeat-one");
  });
  expect(currentTime).toBe(0.25);

  setProgress(audioEl, 0.25, 1.2);
  fireEvent.timeUpdate(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(0);
});

test("repeat-one: media error offline swap restore emits no spurious play_started", async () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const { resolveTrackPlaybackSource, resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("https://cdn.example/track-1.mp3");
  vi.mocked(resolvePlaybackAudioUrl).mockResolvedValue("blob:media-head-restore");

  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const track = { ...mockTrack, duration: 1.2 };
  const user = userEvent.setup();
  const { audioEl } = await renderPlayer({ loopMode: "one", track });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 0.9, 1.2);
  fireEvent.timeUpdate(audioEl);
  vi.mocked(reportPlayEvent).mockClear();

  let currentTime = 0.25;
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    get: () => currentTime,
    set: (value: number) => {
      currentTime = value;
    },
  });
  Object.defineProperty(audioEl, "error", {
    configurable: true,
    value: { code: 2, message: "Network error" },
  });
  audioEl.dispatchEvent(new Event("error"));

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "blob:media-head-restore");
  });
  expect(currentTime).toBe(0.25);

  vi.mocked(reportPlayEvent).mockClear();
  setProgress(audioEl, 0.25, 1.2);
  fireEvent.timeUpdate(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(0);

  consoleSpy.mockRestore();
});

test("repeat-one: natural wrap still counts once after offline format swap", async () => {
  const { resolvePlaybackAudioUrl } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");

  vi.mocked(resolvePlaybackAudioUrl).mockResolvedValue("blob:cached-repeat-one-wrap");

  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();
  window.dispatchEvent(new Event("online"));

  const track = { ...mockTrack, duration: 1.2 };
  const user = userEvent.setup();
  const { audioEl } = await renderPlayer({
    loopMode: "one",
    track,
  });

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "https://cdn.example/track-1.mp3");
  });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  let currentTime = 0.5;
  Object.defineProperty(audioEl, "currentTime", {
    configurable: true,
    get: () => currentTime,
    set: (value: number) => {
      currentTime = value;
    },
  });
  setPaused(audioEl, false);
  window.dispatchEvent(new Event("offline"));

  await waitFor(() => {
    expect(audioEl).toHaveAttribute("src", "blob:cached-repeat-one-wrap");
  });

  vi.mocked(reportPlayEvent).mockClear();

  setProgress(audioEl, 1.1, 1.2);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.05, 1.2);
  fireEvent.timeUpdate(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(1);
});

test("repeat-one: playback-token seek to 0 after cache miss emits no spurious play_started", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const wantsAutoPlayRef = { current: false };
  const { audioEl, rerender } = await renderPlayer({
    loopMode: "one",
    playbackToken: 1,
    wantsAutoPlayRef,
    track: { ...mockTrack, duration: 100 },
  });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 40.8, 100);
  fireEvent.timeUpdate(audioEl);

  vi.mocked(reportPlayEvent).mockClear();

  rerender(
    playerUi({
      loopMode: "one",
      playbackToken: 2,
      wantsAutoPlayRef: { current: true },
      track: { ...mockTrack, duration: 100 },
    }),
  );

  await waitFor(() => {
    expect(audioEl.currentTime).toBe(0);
  });

  setProgress(audioEl, 0.05, 100);
  fireEvent.timeUpdate(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(0);
});

test("repeat-one: unlockAutoplay seek to 0 emits no spurious play_started", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const unlockAutoplayRef: AudioPlayerTestProps["unlockAutoplayRef"] = { current: null };
  const { audioEl } = await renderPlayer({
    loopMode: "one",
    unlockAutoplayRef,
    track: { ...mockTrack, duration: 100 },
  });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 40.8, 100);
  fireEvent.timeUpdate(audioEl);

  vi.mocked(reportPlayEvent).mockClear();

  expect(unlockAutoplayRef.current?.("track-1", "https://cdn.example/track-1.mp3")).toBe(true);

  setProgress(audioEl, 0.05, 100);
  fireEvent.timeUpdate(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(0);
});

test("repeat-one: natural browser loop wrap still counts exactly once", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({
    loopMode: "one",
    track: { ...mockTrack, duration: 100 },
  });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  vi.mocked(reportPlayEvent).mockClear();

  setProgress(audioEl, 99.6, 100);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.05, 100);
  fireEvent.timeUpdate(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(1);
});

test("repeat-one long track: two passes via wrap detect backward jump", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({ loopMode: "one" });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });
  const passOnePlayId = vi
    .mocked(reportPlayEvent)
    .mock.calls.find(([type]) => type === "play_started")?.[2];
  expect(passOnePlayId).toBeTypeOf("string");

  vi.mocked(reportPlayEvent).mockClear();

  setProgress(audioEl, 95, 100);
  fireEvent.timeUpdate(audioEl);
  fireEvent.ended(audioEl);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 99.6, 100);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.5, 100);
  fireEvent.timeUpdate(audioEl);

  setProgress(audioEl, 50, 100);
  fireEvent.timeUpdate(audioEl);
  fireEvent.ended(audioEl);
  setProgress(audioEl, 99.6, 100);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.5, 100);
  fireEvent.timeUpdate(audioEl);

  const started = vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started");
  const completed = vi
    .mocked(reportPlayEvent)
    .mock.calls.filter(([type]) => type === "play_completed");
  expect(started).toHaveLength(2);
  expect(completed).toHaveLength(2);
  expect(completed[0]?.[2]).toBe(passOnePlayId);
  expect(completed[1]?.[2]).toBe(started[0]?.[2]);
  expect(started[0]?.[2]).not.toBe(started[1]?.[2]);
});

test("repeat-one short track: two wraps emit correct started and completed counts", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({
    loopMode: "one",
    track: { ...mockTrack, duration: 1.5 },
  });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 1.2, 1.5);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.4, 1.5);
  fireEvent.timeUpdate(audioEl);

  setProgress(audioEl, 1.2, 1.5);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.4, 1.5);
  fireEvent.timeUpdate(audioEl);

  const started = vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started");
  const completed = vi
    .mocked(reportPlayEvent)
    .mock.calls.filter(([type]) => type === "play_completed");
  expect(started).toHaveLength(3);
  expect(completed).toHaveLength(2);
  expect(completed[0]?.[2]).not.toBe(completed[1]?.[2]);
});

test("repeat-one: ended with no wrap emits nothing extra", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({ loopMode: "one" });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  vi.mocked(reportPlayEvent).mockClear();

  setProgress(audioEl, 55, 100);
  fireEvent.timeUpdate(audioEl);
  fireEvent.ended(audioEl);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(0);
  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_completed"),
  ).toHaveLength(1);
});

test("repeat-one: backward seek 80→20 emits no extra play_started or play_completed", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({ loopMode: "one" });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 55, 100);
  fireEvent.timeUpdate(audioEl);
  vi.mocked(reportPlayEvent).mockClear();

  setProgress(audioEl, 80, 100);
  fireEvent.timeUpdate(audioEl);
  scrubSeekTo(audioEl, 20, 100);

  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(0);
  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_completed"),
  ).toHaveLength(0);
});

test("repeat-one: seek 90→60 emits no new play events", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({ loopMode: "one" });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 55, 100);
  fireEvent.timeUpdate(audioEl);
  vi.mocked(reportPlayEvent).mockClear();

  setProgress(audioEl, 90, 100);
  fireEvent.timeUpdate(audioEl);
  scrubSeekTo(audioEl, 60, 100);

  expect(vi.mocked(reportPlayEvent).mock.calls).toHaveLength(0);
});

test("repeat-one: scrub landing near 0 emits no new play events", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({ loopMode: "one" });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  vi.mocked(reportPlayEvent).mockClear();

  setProgress(audioEl, 40, 100);
  fireEvent.timeUpdate(audioEl);
  scrubSeekTo(audioEl, 0.3, 100);

  expect(vi.mocked(reportPlayEvent).mock.calls).toHaveLength(0);
});

test("repeat-one 0.45s track: two wraps count two restarts", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({
    loopMode: "one",
    track: { ...mockTrack, duration: 0.45 },
  });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 0.44, 0.45);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.02, 0.45);
  fireEvent.timeUpdate(audioEl);

  setProgress(audioEl, 0.44, 0.45);
  fireEvent.timeUpdate(audioEl);
  setProgress(audioEl, 0.02, 0.45);
  fireEvent.timeUpdate(audioEl);

  const started = vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started");
  expect(started).toHaveLength(3);
});

test("repeat-one 1.2s at 4× playback: sparse timeupdates count all four wraps", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({
    loopMode: "one",
    track: { ...mockTrack, duration: 1.2 },
  });

  Object.defineProperty(audioEl, "playbackRate", { configurable: true, value: 4 });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  const wrapPairs: [number, number][] = [
    [1.072, 0.07],
    [0.492, 0.07],
    [0.483, 0.07],
    [0.504, 0.07],
  ];
  for (const [prev, next] of wrapPairs) {
    setProgress(audioEl, prev, 1.2);
    fireEvent.timeUpdate(audioEl);
    setProgress(audioEl, next, 1.2);
    fireEvent.timeUpdate(audioEl);
  }

  const started = vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started");
  expect(started).toHaveLength(5);
});

test("non-loop playback: one started at play, one completed at 50%, ended silent", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer({ loopMode: "off" });

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });
  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(1);

  setProgress(audioEl, 55, 100);
  fireEvent.timeUpdate(audioEl);
  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_completed"),
  ).toHaveLength(1);

  fireEvent.ended(audioEl);
  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_started"),
  ).toHaveLength(1);
  expect(
    vi.mocked(reportPlayEvent).mock.calls.filter(([type]) => type === "play_completed"),
  ).toHaveLength(1);
});

test("correlates a track's play_started and play_completed with the same playId", async () => {
  const user = userEvent.setup();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const { audioEl } = await renderPlayer();

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  const startedPlayId = vi
    .mocked(reportPlayEvent)
    .mock.calls.find(([type]) => type === "play_started")?.[2];
  expect(startedPlayId).toBeTypeOf("string");

  setProgress(audioEl, 60, 100);
  fireEvent.timeUpdate(audioEl);

  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_completed", "track-1", startedPlayId);
  });
});

type MediaSessionAction = "play" | "pause" | "previoustrack" | "nexttrack" | "seekto" | "stop";

function stubMediaSession() {
  const handlers = new Map<MediaSessionAction, (details?: { seekTime?: number }) => void>();
  Object.defineProperty(globalThis.navigator, "mediaSession", {
    configurable: true,
    value: {
      metadata: null,
      playbackState: "none",
      setActionHandler: (
        action: MediaSessionAction,
        handler: ((details?: { seekTime?: number }) => void) | null,
      ) => {
        if (handler) handlers.set(action, handler);
        else handlers.delete(action);
      },
      setPositionState: vi.fn(),
    },
  });
  // Called with `new`: the instance is `this`.
  function MediaMetadata(this: object, init: Record<string, unknown>) {
    Object.assign(this, init);
  }
  vi.stubGlobal("MediaMetadata", MediaMetadata);
  return handlers;
}

test("media session play after autoplay block emits play_started", async () => {
  const handlers = stubMediaSession();
  const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    if ((this as HTMLMediaElement & { __blockedOnce?: boolean }).__blockedOnce) {
      setPaused(this, false);
      return Promise.resolve();
    }
    (this as HTMLMediaElement & { __blockedOnce?: boolean }).__blockedOnce = true;
    return Promise.reject(new Error("NotAllowedError"));
  });

  vi.mocked(reportPlayEvent).mockClear();
  const { audioEl } = await renderPlayer({
    wantsAutoPlayRef: { current: true },
  });

  await waitFor(() => {
    expect(playSpy).toHaveBeenCalled();
  });
  expect(reportPlayEvent).not.toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  setPaused(audioEl, true);

  await waitFor(() => expect(handlers.get("play")).toBeTypeOf("function"));
  handlers.get("play")!();

  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });
});

test("media session play after a completed prior track emits play_started and play_completed", async () => {
  const user = userEvent.setup();
  const handlers = stubMediaSession();
  mockPlay();
  vi.mocked(reportPlayEvent).mockClear();

  const onNext = vi.fn();
  const { audioEl, rerender } = await renderPlayer({ onNext, hasNext: true });

  await waitFor(() => expect(handlers.get("play")).toBeTypeOf("function"));

  await clickTransport(user);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-1", expect.any(String));
  });

  setProgress(audioEl, 60, 100);
  fireEvent.timeUpdate(audioEl);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_completed", "track-1", expect.any(String));
  });

  const firstPlayId = vi
    .mocked(reportPlayEvent)
    .mock.calls.find(([type]) => type === "play_started")?.[2];
  expect(firstPlayId).toBeTypeOf("string");

  fireEvent.ended(audioEl);
  expect(onNext).toHaveBeenCalled();

  vi.mocked(reportPlayEvent).mockClear();
  setPaused(audioEl, true);

  rerender(
    playerUi({
      track: mockTrack2,
      hasNext: false,
      playbackToken: 1,
    }),
  );

  const advancedAudio = await waitFor(() => {
    const element = document.querySelector("audio");
    if (!element) throw new Error("Audio element not mounted yet");
    return element;
  });

  setProgress(advancedAudio, 55, 100);
  handlers.get("play")!();

  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_started", "track-2", expect.any(String));
  });

  const resumedPlayId = vi
    .mocked(reportPlayEvent)
    .mock.calls.find(([type]) => type === "play_started")?.[2];
  expect(resumedPlayId).not.toBe(firstPlayId);

  fireEvent.timeUpdate(advancedAudio);
  await waitFor(() => {
    expect(reportPlayEvent).toHaveBeenCalledWith("play_completed", "track-2", resumedPlayId);
  });
});

test("rejected media session play clears keepPlaying and surfaces playback error", async () => {
  const handlers = stubMediaSession();
  vi.mocked(toast).mockClear();

  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    setPaused(this, true);
    return Promise.reject(new Error("NotSupportedError"));
  });

  const { audioEl } = await renderPlayer();

  audioEl.dispatchEvent(new Event("play"));
  setPaused(audioEl, false);
  await waitFor(() => {
    expect(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Pause")).toBeTruthy();
  });

  setPaused(audioEl, true);

  await waitFor(() => expect(handlers.get("play")).toBeTypeOf("function"));
  handlers.get("play")!();

  await waitFor(() => {
    expect(screen.getByTestId("player-playback-error")).toHaveTextContent(
      "Unable to play this track. Try again or check your connection.",
    );
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Playback failed",
        variant: "destructive",
      }),
    );
  });

  audioEl.dispatchEvent(new Event("pause"));
  await waitFor(() => {
    expect(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Play")).toBeTruthy();
  });
});

test("admin sees stream source indicator in now playing sheet", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("admin");
  await renderPlayer();

  const sheet = await openNowPlayingSheet(user);
  await waitFor(() => {
    expect(within(sheet).getByTestId("player-source-indicator")).toHaveAttribute(
      "data-source",
      "stream",
    );
  });
});

test("admin tapping the source icon sees what it means and the sheet stays open", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("admin");
  const { resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("blob:cached-track-1");
  await renderPlayer();

  const sheet = await openNowPlayingSheet(user);
  await waitFor(() => {
    expect(within(sheet).getByTestId("player-source-indicator")).toHaveAttribute(
      "data-source",
      "cache",
    );
  });
  // Query after the source settles: a source change remounts the trigger.
  await user.click(within(sheet).getByTestId("player-source-trigger"));

  const message = await screen.findByTestId("player-source-explanation");
  expect(message).toHaveTextContent("Playing from cache");
  await user.click(message);
  expect(screen.getByTestId("player-now-playing-sheet")).toBeInTheDocument();
  expect(screen.getByTestId("player-source-explanation")).toBeInTheDocument();
});

test("admin sees cache source indicator for blob playback", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("admin");
  const { resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("blob:cached-track-1");
  await renderPlayer();

  const sheet = await openNowPlayingSheet(user);
  await waitFor(() => {
    expect(within(sheet).getByTestId("player-source-indicator")).toHaveAttribute(
      "data-source",
      "cache",
    );
  });
});

test("admin sees downloaded source indicator for pinned blob playback", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("admin");
  offlineTrackStatusState.isDownloaded = true;
  offlineTrackStatusState.isPinned = true;
  const { resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockResolvedValue("blob:cached-track-1");
  await renderPlayer();

  const sheet = await openNowPlayingSheet(user);
  await waitFor(() => {
    expect(within(sheet).getByTestId("player-source-indicator")).toHaveAttribute(
      "data-source",
      "downloaded",
    );
  });
});

test("non-admin does not see playback source indicator", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("user");
  await renderPlayer();

  const sheet = await openNowPlayingSheet(user);
  expect(within(sheet).queryByTestId("player-source-indicator")).toBeNull();
});

test("signed-out user does not see playback source indicator", async () => {
  const user = userEvent.setup();
  userState.current = undefined;
  await renderPlayer();

  const sheet = await openNowPlayingSheet(user);
  expect(within(sheet).queryByTestId("player-source-indicator")).toBeNull();
});

test("admin sees no indicator while audio source is loading", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("admin");
  const { resolveTrackPlaybackSource } =
    await import("#app/features/offline-storage/resolve-playback-url.client.ts");
  vi.mocked(resolveTrackPlaybackSource).mockImplementation(() => new Promise(() => {}));
  await renderPlayer();

  const sheet = await openNowPlayingSheet(user);
  expect(within(sheet).queryByTestId("player-source-indicator")).toBeNull();
});

test("admin opening now playing refreshes offline track status", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("admin");
  await renderPlayer();

  offlineTrackStatusState.refresh.mockClear();
  await openNowPlayingSheet(user);

  await waitFor(() => {
    expect(offlineTrackStatusState.refresh).toHaveBeenCalled();
  });
});

function setPageVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

test("full player: modal dialog with record peek, morph ring and seeking, closed by every path with focus back on the mini player", async () => {
  const user = userEvent.setup();
  const { audioEl } = await renderPlayer();
  setProgress(audioEl, 64, 168);
  Object.defineProperty(audioEl, "readyState", {
    configurable: true,
    value: HTMLMediaElement.HAVE_METADATA,
  });
  audioEl.dispatchEvent(new Event("loadedmetadata"));
  audioEl.dispatchEvent(new Event("timeupdate"));

  const opener = screen.getByLabelText("Open full player");
  await user.click(opener);
  const sheet = await screen.findByRole("dialog", { name: "Now playing" });
  expect(sheet).toHaveAttribute("aria-modal", "true");
  // A bottom sheet sized to its content, not a full-screen panel.
  expect(sheet).toHaveClass("bottom-0", "max-h-[85dvh]");
  expect(sheet).not.toHaveClass("inset-0");

  // Paused: the disc is tucked behind the cover, nothing spins, no ring yet. The desktop bar's
  // cover has its own disc that follows play/pause the same way.
  const disc = within(sheet).getByTestId("record-disc");
  expect(disc).toHaveAttribute("data-out", "false");
  expect(disc).toHaveAttribute("data-spinning", "false");
  const desktopDisc = within(screen.getByTestId("desktop-cover-stage")).getByTestId("record-disc");
  expect(desktopDisc).toHaveAttribute("data-out", "false");
  expect(within(sheet).queryByTestId("play-ring")).toBeNull();
  // A tucked disc reserves no room: the cover stays centred and the desktop title sits close.
  // Room for the peek (a half-peek shift, a right margin) applies only while the stage is out.
  const coverStage = within(sheet).getByTestId("full-player-cover");
  const desktopStage = screen.getByTestId("desktop-cover-stage");
  for (const stage of [coverStage, desktopStage]) {
    expect(stage).toHaveAttribute("data-record-out", "false");
    expect(stage.style.marginRight).toBe("");
  }
  expect(coverStage).toHaveClass("data-[record-out=true]:-translate-x-[17.5%]");
  expect(desktopStage).toHaveClass("data-[record-out=true]:mr-[calc(3.5rem*0.35)]");

  // The progress bar is a slider with value text; arrows seek +-5 s, Page Down -30 s.
  const slider = within(sheet).getByRole("slider", { name: "Seek" });
  await waitFor(() => expect(slider).toHaveAttribute("aria-valuetext", "1:04 of 2:48"));
  slider.focus();
  await user.keyboard("{ArrowRight}");
  expect(audioEl.currentTime).toBe(69);
  await user.keyboard("{PageDown}");
  expect(audioEl.currentTime).toBe(39);

  // Playback starts: the disc slides out and spins, and the play button rings once.
  audioEl.dispatchEvent(new Event("play"));
  setPaused(audioEl, false);
  await waitFor(() => expect(disc).toHaveAttribute("data-spinning", "true"));
  expect(disc).toHaveAttribute("data-out", "true");
  expect(within(sheet).getAllByTestId("play-ring")).toHaveLength(1);
  expect(desktopDisc).toHaveAttribute("data-out", "true");
  expect(desktopDisc).toHaveAttribute("data-spinning", "true");
  expect(coverStage).toHaveAttribute("data-record-out", "true");
  expect(desktopStage).toHaveAttribute("data-record-out", "true");

  // A hidden page stops the spin; it resumes only when playing and visible.
  act(() => setPageVisibility("hidden"));
  expect(disc).toHaveAttribute("data-spinning", "false");
  act(() => setPageVisibility("visible"));
  expect(disc).toHaveAttribute("data-spinning", "true");

  // Pausing stops the spin and slides the disc back behind the cover, in the sheet and the
  // desktop bar alike.
  await user.click(within(sheet).getByRole("button", { name: "Pause" }));
  setPaused(audioEl, true);
  audioEl.dispatchEvent(new Event("pause"));
  await waitFor(() => expect(disc).toHaveAttribute("data-spinning", "false"));
  expect(disc).toHaveAttribute("data-out", "false");
  expect(desktopDisc).toHaveAttribute("data-out", "false");
  expect(desktopDisc).toHaveAttribute("data-spinning", "false");
  expect(coverStage).toHaveAttribute("data-record-out", "false");
  expect(desktopStage).toHaveAttribute("data-record-out", "false");

  // Every close path returns to the mini player; reopened while paused, the disc stays tucked in.
  const closers: Array<(open: HTMLElement) => Promise<void> | void> = [
    () => user.keyboard("{Escape}"),
    (open) => user.click(within(open).getByRole("button", { name: "Close" })),
    (open) => {
      const handle = within(open).getByRole("button", { name: "Close" }).parentElement!;
      fireEvent.pointerDown(handle, { clientY: 100, isPrimary: true });
      fireEvent.pointerMove(handle, { clientY: 260, isPrimary: true });
      fireEvent.pointerUp(handle, { clientY: 260, isPrimary: true });
    },
    () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    },
  ];
  for (const [i, close] of closers.entries()) {
    if (i > 0) await user.click(opener);
    const open = await screen.findByRole("dialog", { name: "Now playing" });
    if (i > 0) {
      expect(within(open).getByTestId("record-disc")).toHaveAttribute("data-out", "false");
    }
    await close(open);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Now playing" })).toBeNull());
    expect(opener).toHaveFocus();
  }
});

test("full player: a track-actions sheet opens above it and the back press closes that sheet first", async () => {
  const user = userEvent.setup();
  await renderPlayer();

  await user.click(screen.getByLabelText("Open full player"));
  const sheet = await screen.findByTestId("player-now-playing-sheet");
  await user.click(within(sheet).getByLabelText("More actions"));
  await screen.findByRole("dialog", { name: "Track actions" });

  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Track actions" })).toBeNull());
  expect(screen.getByTestId("player-now-playing-sheet")).toHaveAttribute("data-state", "open");
});

test("autoplay blocked shows a calm status line and one tap on play clears it", async () => {
  const user = userEvent.setup();
  let blocked = true;
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    if (blocked) return Promise.reject(new Error("NotAllowedError"));
    setPaused(this, false);
    return Promise.resolve();
  });

  const { audioEl } = await renderPlayer({ wantsAutoPlayRef: { current: true } });

  const status = await screen.findByRole("status");
  await waitFor(() => expect(status).toHaveTextContent("Tap play to start."));
  // Neutral line, not the red playback error, and the play button pulses once.
  expect(screen.queryByTestId("player-playback-error")).not.toBeInTheDocument();
  expect(status.querySelector(".text-destructive")).toBeNull();
  expect(screen.getAllByTestId("play-pulse").length).toBeGreaterThan(0);
  const miniBar = screen.getByTestId("player-mini-bar");
  expect(within(miniBar).getByRole("button", { name: /^Play / })).toBeEnabled();

  blocked = false;
  await clickTransport(user);
  audioEl.dispatchEvent(new Event("play"));

  await waitFor(() => expect(status).not.toHaveTextContent("Tap play to start."));
  expect(screen.queryByTestId("play-pulse")).not.toBeInTheDocument();
});

test("buffering swaps the play icon for a ring spinner and freezes the bars until playing resumes", async () => {
  const { audioEl } = await renderPlayer();
  const miniBar = screen.getByTestId("player-mini-bar");

  setPaused(audioEl, false);
  audioEl.dispatchEvent(new Event("play"));
  await waitFor(() =>
    expect(within(miniBar).getByTestId("now-playing-bars")).toHaveAttribute("data-playing", "true"),
  );
  expect(within(miniBar).queryByTestId("play-spinner")).not.toBeInTheDocument();

  audioEl.dispatchEvent(new Event("waiting"));
  await waitFor(() => expect(within(miniBar).getByTestId("play-spinner")).toBeInTheDocument());
  expect(within(miniBar).getByTestId("now-playing-bars")).toHaveAttribute("data-playing", "false");
  expect(within(miniBar).getByRole("button", { name: /^Pause / })).toHaveAttribute(
    "aria-busy",
    "true",
  );

  audioEl.dispatchEvent(new Event("playing"));
  await waitFor(() =>
    expect(within(miniBar).queryByTestId("play-spinner")).not.toBeInTheDocument(),
  );
  expect(within(miniBar).getByTestId("now-playing-bars")).toHaveAttribute("data-playing", "true");
});
