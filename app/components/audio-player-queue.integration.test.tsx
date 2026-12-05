/**
 * @vitest-environment jsdom
 *
 * Integration tests for queue actions: real AudioPlayerProvider + AudioPlayer,
 * only network/storage mocked. Catches bugs that unit tests with mocked hooks miss.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, StrictMode, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { consoleError } from "#tests/setup/setup-test-env.ts";
import { toast } from "#app/components/ui/use-toast.ts";
import { type FullTrack } from "#app/types/frontend/shared";
import * as playableTrackModule from "#app/utils/playable-track";
import { AudioPlayerProvider, useAudioPlayer } from "./audio-player-provider";
import { TrackListItem } from "./track-list-item";

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return {
    ...actual,
    useOptionalUser: () => undefined,
  };
});

vi.mock("#app/components/track-details-dialog", () => ({
  TrackDetailsDialog: vi.fn(() => null),
}));

vi.mock("#app/components/pwa/install-app-banner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/components/pwa/install-app-banner")>();
  return {
    ...actual,
    InstallAppBanner: () => null,
  };
});

vi.mock("#app/components/ui/use-toast.ts", () => ({
  toast: vi.fn(),
}));

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return {
    ...actual,
    useOptionalUser: () => ({ id: "user-1", roles: [] }),
  };
});

vi.mock("#app/features/offline-storage/resolve-playback-url.client.ts", () => ({
  resolveTrackPlaybackSource: vi.fn().mockResolvedValue("https://cdn.example/track.mp3"),
  resolvePlaybackAudioUrl: vi.fn().mockResolvedValue(null),
  prefetchPlaybackAudioUrl: vi.fn(),
  revokePlaybackAudioUrl: vi.fn(),
  clearBlobUrlCache: vi.fn(),
  peekCachedPlaybackUrl: vi.fn().mockReturnValue(null),
  invalidateRemotePlaybackUrl: vi.fn(),
}));

vi.mock("#app/features/offline-storage/offline-storage.client.ts", () => ({
  getOfflineStorage: () => ({
    cacheQueueTrack: vi.fn().mockResolvedValue(undefined),
    listDownloaded: vi.fn().mockResolvedValue([]),
    listPinned: vi.fn().mockResolvedValue([]),
    listForPlaylist: vi.fn().mockResolvedValue([]),
  }),
}));

const trackA: FullTrack = {
  id: "track-a",
  title: "Spine-Alpha-Now",
  artist: { id: "artist-1", name: "Artist One" },
  duration: 180,
  coverImage: { objectKey: "covers/a.jpg" },
  audioFiles: [{ id: "af-a", format: "mp3", objectKey: "audio/a.mp3" }],
};

const trackB: FullTrack = {
  ...trackA,
  id: "track-b",
  title: "Spine-Bravo-Upcoming",
  audioFiles: [{ id: "af-b", format: "mp3", objectKey: "audio/b.mp3" }],
};

const trackC: FullTrack = {
  ...trackA,
  id: "track-c",
  title: "Spine-Charlie-Upcoming",
  audioFiles: [{ id: "af-c", format: "mp3", objectKey: "audio/c.mp3" }],
};

/** Not on the library spine — injected only via queue actions in tests. */
const trackD: FullTrack = {
  ...trackA,
  id: "track-d",
  title: "Inject-Delta-99",
  artist: { id: "artist-2", name: "Inject Artist" },
  audioFiles: [{ id: "af-d", format: "mp3", objectKey: "audio/d.mp3" }],
};

const trackE: FullTrack = {
  ...trackA,
  id: "track-e",
  title: "Inject-Echo-88",
  artist: { id: "artist-2", name: "Inject Artist" },
  audioFiles: [{ id: "af-e", format: "mp3", objectKey: "audio/e.mp3" }],
};

const spineTracks = [
  { id: "track-a", title: trackA.title, artist: trackA.artist },
  { id: "track-b", title: trackB.title, artist: trackB.artist },
  { id: "track-c", title: trackC.title, artist: trackC.artist },
];

const allKnownTracks = [trackA, trackB, trackC, trackD, trackE];

function mockSpineAndHydration(fetchMock: ReturnType<typeof vi.fn>) {
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/queue-spine")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ tracks: spineTracks, total: spineTracks.length }),
      } as Response);
    }
    if (url.includes("/api/tracks/playback")) {
      const ids = new URL(url, "http://test").searchParams.get("ids")?.split(",") ?? [];
      const tracks = allKnownTracks.filter((track) => ids.includes(track.id));
      return Promise.resolve({
        ok: true,
        json: async () => ({ tracks }),
      } as Response);
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  });
}

function QueueControls({ actions }: { actions: Array<{ label: string; onClick: () => void }> }) {
  return (
    <>
      {actions.map((action) => (
        <button key={action.label} type="button" onClick={action.onClick}>
          {action.label}
        </button>
      ))}
    </>
  );
}

function WarmPlaybackControls() {
  const { playTrack, playNextTrack, addToUpNext, addToQueue } = useAudioPlayer();

  return (
    <QueueControls
      actions={[
        {
          label: "Start library playback",
          onClick: () => playTrack(trackA, { type: "library" }, 0),
        },
        { label: "Play next Delta", onClick: () => playNextTrack(trackD) },
        { label: "Play next Echo", onClick: () => playNextTrack(trackE) },
        { label: "Add Bravo to up next", onClick: () => addToUpNext(trackB) },
        { label: "Add Charlie to up next", onClick: () => addToUpNext(trackC) },
        { label: "Add Delta to up next", onClick: () => addToUpNext(trackD) },
        { label: "Add Charlie to queue", onClick: () => addToQueue(trackC) },
      ]}
    />
  );
}

function IdleQueueControls() {
  const { addToUpNext, addToQueue, playNextTrack } = useAudioPlayer();

  return (
    <QueueControls
      actions={[
        { label: "Add Delta to up next", onClick: () => addToUpNext(trackD) },
        { label: "Add Charlie to queue", onClick: () => addToQueue(trackC) },
        { label: "Play next Echo", onClick: () => playNextTrack(trackE) },
      ]}
    />
  );
}

function libraryTrackListItem(
  track: FullTrack,
  _index: number,
): ComponentProps<typeof TrackListItem>["track"] {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    duration: track.duration,
    coverImage: track.coverImage,
    thumbnailUrl: null,
    serviceUrl: null,
    service: null,
    audioFiles: track.audioFiles,
  };
}

function LibraryRowPlayInjectDelta() {
  return (
    <TrackListItem
      track={libraryTrackListItem(trackD, 99)}
      userTrack={{ createdAt: new Date().toISOString() }}
      index={99}
      playlistContext={{ type: "library" }}
    />
  );
}

function LibraryRowPlayAlpha() {
  return (
    <TrackListItem
      track={libraryTrackListItem(trackA, 0)}
      userTrack={{ createdAt: new Date().toISOString() }}
      index={0}
      playlistContext={{ type: "library" }}
    />
  );
}

function buildPlayableTracks(count: number, titlePrefix: string): FullTrack[] {
  return Array.from({ length: count }, (_, index) => ({
    ...trackA,
    id: `bulk-${titlePrefix.toLowerCase()}-${index}`,
    title: `${titlePrefix} ${index + 1}`,
    audioFiles: [
      {
        id: `af-${titlePrefix.toLowerCase()}-${index}`,
        format: "mp3" as const,
        objectKey: `audio/${titlePrefix.toLowerCase()}-${index}.mp3`,
      },
    ],
  }));
}

function QueueStateProbe() {
  const { upNext, spine, currentTrack, hasNext, upNextPlayNextCount } = useAudioPlayer();
  return (
    <div
      data-testid="queue-state-probe"
      data-up-next-ids={upNext.map((track) => track.id).join(",")}
      data-spine-ids={spine.map((track) => track.id).join(",")}
      data-current-track-id={currentTrack?.id ?? ""}
      data-has-next={String(hasNext)}
      data-up-next-play-next-count={String(upNextPlayNextCount)}
    />
  );
}

function renderQueueApp(children: ReactNode, { strict = false }: { strict?: boolean } = {}) {
  const tree = (
    <AudioPlayerProvider>
      <QueueStateProbe />
      {children}
    </AudioPlayerProvider>
  );
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: strict ? <StrictMode>{tree}</StrictMode> : tree,
      },
    ],
    { initialEntries: ["/"] },
  );
  return render(<RouterProvider router={router} />);
}

function queueProbe() {
  return screen.getByTestId("queue-state-probe");
}

function upNextIdsFromProbe(): string[] {
  const raw = queueProbe().getAttribute("data-up-next-ids") ?? "";
  return raw ? raw.split(",") : [];
}

function spineIdsFromProbe(): string[] {
  const raw = queueProbe().getAttribute("data-spine-ids") ?? "";
  return raw ? raw.split(",") : [];
}

async function expectUpNextIds(ids: string[]) {
  await waitFor(() => {
    expect(upNextIdsFromProbe()).toEqual(ids);
  });
}

async function openQueueSheet(user: ReturnType<typeof userEvent.setup>) {
  const queueButtons = screen.getAllByLabelText("Open queue");
  await user.click(queueButtons[0]!);
  return await screen.findByRole("dialog");
}

function upNextTitlesInSheet(sheet: HTMLElement): string[] {
  const upNextHeading = within(sheet).getByText("Up Next");
  const section = upNextHeading.closest("section");
  if (!section) return [];
  return within(section)
    .getAllByRole("button", { name: /Remove .+ from queue/ })
    .map(
      (button) =>
        button
          .getAttribute("aria-label")
          ?.replace(/^Remove /, "")
          .replace(/ from queue$/, "") ?? "",
    );
}

async function startWarmLibraryPlayback(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Start library playback" }));
  await waitFor(() => {
    expect(screen.getByTestId("player-desktop-bar")).toBeTruthy();
  });
  await waitFor(() => {
    expect(
      within(screen.getByTestId("player-desktop-bar")).getByText("Spine-Alpha-Now"),
    ).toBeTruthy();
  });
}

function spineTitlesInSheet(sheet: HTMLElement): string[] {
  const spineHeading =
    within(sheet).queryByText("From Library") ??
    within(sheet).queryByText("From Queue") ??
    within(sheet).queryByText("From Playlist");
  if (!spineHeading) return [];
  const section = spineHeading.closest("section");
  if (!section) return [];
  return within(section)
    .getAllByRole("button", { name: /Remove .+ from queue/ })
    .map(
      (button) =>
        button
          .getAttribute("aria-label")
          ?.replace(/^Remove /, "")
          .replace(/ from queue$/, "") ?? "",
    );
}

function queueTrackRemoveButtonsInSheet(sheet: HTMLElement) {
  return within(sheet).getAllByRole("button", { name: /Remove .+ from queue/ });
}

function removeTrackInSection(section: HTMLElement, title: string) {
  return within(section).getByRole("button", { name: `Remove ${title} from queue` });
}

function nowPlayingTitleInSheet(sheet: HTMLElement): string | null {
  const heading = within(sheet).queryByText("Now playing");
  if (!heading) return null;
  const section = heading.closest("section");
  if (!section) return null;
  const removeButton = within(section).getByRole("button", { name: /Remove .+ from queue/ });
  return (
    removeButton
      .getAttribute("aria-label")
      ?.replace(/^Remove /, "")
      .replace(/ from queue$/, "") ?? null
  );
}

async function clickNextTrack(user: ReturnType<typeof userEvent.setup>) {
  const desktopBar = screen.getByTestId("player-desktop-bar");
  await user.click(within(desktopBar).getByLabelText("Next track"));
}

function buildLargeSpineTracks(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `track-${index}`,
    title: `Library Track ${index + 1}`,
    artist: { id: "artist-1", name: "Artist One" },
  }));
}

function mockLargeLibrarySpine(fetchMock: ReturnType<typeof vi.fn>, spineCount: number) {
  const largeSpine = buildLargeSpineTracks(spineCount);
  fetchMock.mockImplementation((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/queue-spine")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({ tracks: largeSpine, total: largeSpine.length }),
      } as Response);
    }
    if (url.includes("/api/tracks/playback")) {
      const ids = new URL(url, "http://test").searchParams.get("ids")?.split(",") ?? [];
      const tracks = ids.map((id) => {
        const index = Number.parseInt(id.replace("track-", ""), 10);
        return Object.assign({}, trackA, {
          id,
          title: `Library Track ${index + 1}`,
        });
      });
      return Promise.resolve({
        ok: true,
        json: async () => ({ tracks }),
      } as Response);
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  });
  return largeSpine;
}

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });

  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  });
});

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  window.localStorage.clear();
  // MSW warns on unhandled requests (e.g., /api/tracks/playback with 20+ IDs)
  // which triggers console.error, and setup-test-env throws on it.
  consoleError.mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  // During React cleanup between tests, Remix may call fetch() to
  // localhost:3000. Stub with a pending promise so it never resolves
  // — the real fetch never fires, and no response is ever processed.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
});

describe("queue sheet integration", () => {
  test("previous puts the audio element back on the track shown in the bar", async () => {
    const user = userEvent.setup();
    const { peekCachedPlaybackUrl } =
      await import("#app/features/offline-storage/resolve-playback-url.client.ts");
    vi.mocked(peekCachedPlaybackUrl).mockImplementation(
      (id: string) => `https://cdn.example/${id}.mp3`,
    );
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const audio = document.querySelector("audio");
    if (!(audio instanceof HTMLAudioElement)) throw new Error("missing audio element");
    await waitFor(() => {
      expect(audio).toHaveAttribute("src", "https://cdn.example/track-a.mp3");
    });

    await clickNextTrack(user);
    const bar = screen.getByTestId("player-desktop-bar");
    await waitFor(() => {
      expect(within(bar).getByText("Spine-Bravo-Upcoming")).toBeTruthy();
      expect(audio).toHaveAttribute("src", "https://cdn.example/track-b.mp3");
    });

    Object.defineProperty(audio, "duration", { configurable: true, value: 222 });
    audio.dispatchEvent(new Event("loadedmetadata"));
    await waitFor(() => {
      expect(within(bar).getByLabelText("Seek")).toHaveAttribute("max", "222");
    });

    await user.click(within(bar).getByLabelText("Previous track"));

    await waitFor(() => {
      expect(within(bar).getByText("Spine-Alpha-Now")).toBeTruthy();
      expect(audio).toHaveAttribute("src", "https://cdn.example/track-a.mp3");
    });
    expect(within(bar).getByLabelText("Seek")).not.toHaveAttribute("max", "222");
  });

  test("shows upcoming spine tracks while library playback is active", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const sheet = await openQueueSheet(user);

    expect(within(sheet).queryByText("Queue is Empty")).toBeNull();
    expect(queueTrackRemoveButtonsInSheet(sheet).length).toBeGreaterThanOrEqual(3);
    expect(within(sheet).getByText("Now playing")).toBeTruthy();
    expect(within(sheet).getByText("Spine-Alpha-Now")).toBeTruthy();
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
  });

  test("shows spine tracks when library has more than the virtual list threshold", async () => {
    const user = userEvent.setup();
    const largeSpine = mockLargeLibrarySpine(vi.mocked(fetch), 25);

    function LargeLibraryPlayback() {
      const { playTrack } = useAudioPlayer();
      return (
        <button
          type="button"
          onClick={() =>
            playTrack(
              {
                ...trackA,
                id: largeSpine[0]!.id,
                title: largeSpine[0]!.title,
              },
              { type: "library" },
              0,
            )
          }
        >
          Start large library playback
        </button>
      );
    }

    renderQueueApp(<LargeLibraryPlayback />);
    await user.click(screen.getByRole("button", { name: "Start large library playback" }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Library Track 1"),
      ).toBeTruthy();
    });

    const sheet = await openQueueSheet(user);

    expect(within(sheet).queryByText("Queue is Empty")).toBeNull();
    expect(within(sheet).getByText("Now playing")).toBeTruthy();
    expect(within(sheet).getByText("Library Track 1")).toBeTruthy();
    expect(within(sheet).getByText("From Library")).toBeTruthy();
    expect(queueTrackRemoveButtonsInSheet(sheet).length).toBeGreaterThan(20);
    expect(spineTitlesInSheet(sheet).slice(0, 3)).toEqual([
      "Library Track 2",
      "Library Track 3",
      "Library Track 4",
    ]);
  });

  test("hydrates cover art for queue tracks beyond playback lookahead", async () => {
    const user = userEvent.setup();
    const spineCount = 8;
    const largeSpine = buildLargeSpineTracks(spineCount);
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/queue-spine")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks: largeSpine, total: largeSpine.length }),
        } as Response);
      }
      if (url.includes("/api/tracks/playback")) {
        const ids = new URL(url, "http://test").searchParams.get("ids")?.split(",") ?? [];
        const tracks = ids.map((id) => {
          const index = Number.parseInt(id.replace("track-", ""), 10);
          return Object.assign({}, trackA, {
            id,
            title: `Library Track ${index + 1}`,
            coverImage: { objectKey: `covers/${id}.jpg` },
          });
        });
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks }),
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    function LargeLibraryPlayback() {
      const { playTrack } = useAudioPlayer();
      return (
        <button
          type="button"
          onClick={() =>
            playTrack(
              {
                ...trackA,
                id: largeSpine[0]!.id,
                title: largeSpine[0]!.title,
                coverImage: { objectKey: "covers/track-0.jpg" },
              },
              { type: "library" },
              0,
            )
          }
        >
          Start library playback
        </button>
      );
    }

    renderQueueApp(<LargeLibraryPlayback />);
    await user.click(screen.getByRole("button", { name: "Start library playback" }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Library Track 1"),
      ).toBeTruthy();
    });

    const sheet = await openQueueSheet(user);

    await waitFor(() => {
      expect(within(sheet).getAllByRole("img").length).toBeGreaterThanOrEqual(6);
    });
  });

  test("add to up next shows track in Up Next while playing", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Bravo to up next" }));

    await expectUpNextIds(["track-b"]);
    expect(spineIdsFromProbe()).toEqual(["track-b", "track-c"]);

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming"]);
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
  });

  test("play next inserts at the front of Up Next, before add-to-up-next tail", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Bravo to up next" }));
    await user.click(screen.getByRole("button", { name: "Play next Delta" }));

    await expectUpNextIds(["track-d", "track-b"]);

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Inject-Delta-99", "Spine-Bravo-Upcoming"]);
  });

  test("play next under StrictMode still inserts before add-to-up-next tail", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />, { strict: true });
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Bravo to up next" }));
    await user.click(screen.getByRole("button", { name: "Play next Delta" }));

    await expectUpNextIds(["track-d", "track-b"]);
  });

  test("play next on queue-only bar inserts at front of Up Next instead of replacing current", async () => {
    const user = userEvent.setup();

    renderQueueApp(<IdleQueueControls />);
    await user.click(screen.getByRole("button", { name: "Add Delta to up next" }));
    await user.click(screen.getByRole("button", { name: "Play next Echo" }));

    await expectUpNextIds(["track-e", "track-d"]);

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Inject-Echo-88", "Inject-Delta-99"]);
    expect(within(sheet).queryByText("Now playing")).toBeNull();
  });

  test("stacked play next puts the most recent track at the front of Up Next", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Play next Delta" }));
    await user.click(screen.getByRole("button", { name: "Play next Echo" }));

    await expectUpNextIds(["track-e", "track-d"]);

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Inject-Echo-88", "Inject-Delta-99"]);
  });

  test("play next inserts before add-to-up-next tail even after another play-next item", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Play next Delta" }));
    await user.click(screen.getByRole("button", { name: "Add Charlie to up next" }));
    await user.click(screen.getByRole("button", { name: "Play next Echo" }));

    await expectUpNextIds(["track-e", "track-d", "track-c"]);

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual([
      "Inject-Echo-88",
      "Inject-Delta-99",
      "Spine-Charlie-Upcoming",
    ]);
  });

  test("player next control plays the play-next track before the spine", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Play next Delta" }));

    await expectUpNextIds(["track-d"]);
    await clickNextTrack(user);

    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Inject-Delta-99"),
      ).toBeTruthy();
    });
  });

  test("failed next-track hydration keeps hasNext and surfaces an error toast", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    let playbackCalls = 0;
    const twoTrackSpine = spineTracks.slice(0, 2);

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/queue-spine")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks: twoTrackSpine, total: twoTrackSpine.length }),
        } as Response);
      }
      if (url.includes("/api/tracks/playback")) {
        playbackCalls += 1;
        // Initial hydrate: return only the current track so lookahead stubs stay unplayable.
        if (playbackCalls === 1) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ tracks: [trackA] }),
          } as Response);
        }
        // Advance hydrate: network failure (flaky mobile connection).
        return Promise.resolve({
          ok: false,
          status: 503,
          statusText: "Service Unavailable",
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    await waitFor(() => {
      expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-a");
      expect(queueProbe().getAttribute("data-has-next")).toBe("true");
    });

    await clickNextTrack(user);

    await waitFor(() => {
      expect(vi.mocked(toast)).toHaveBeenCalled();
    });

    // Pointer must not commit on failure — otherwise hasNext dies and Next cannot recover.
    expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-a");
    expect(queueProbe().getAttribute("data-has-next")).toBe("true");
    expect(
      within(screen.getByTestId("player-desktop-bar")).getByLabelText("Next track"),
    ).not.toBeDisabled();
  });

  test("Next advances past a non-playable spine row within a bounded skip", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    const spineTrackCharlie = {
      id: "track-c-playable",
      title: "Spine-Charlie-Upcoming",
      artist: trackC.artist,
    };
    const threeTrackSpine = [spineTracks[0]!, spineTracks[1]!, spineTrackCharlie];
    let playbackCalls = 0;

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/queue-spine")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks: threeTrackSpine, total: threeTrackSpine.length }),
        } as Response);
      }
      if (url.includes("/api/tracks/playback")) {
        playbackCalls += 1;
        if (playbackCalls === 1) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ tracks: [trackA] }),
          } as Response);
        }
        if (playbackCalls === 2) {
          return Promise.resolve({
            ok: true,
            json: async () => ({ tracks: [] }),
          } as Response);
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({
            tracks: [
              {
                ...trackA,
                id: "track-c-playable",
                title: "Spine-Charlie-Upcoming",
              },
            ],
          }),
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    await waitFor(() => {
      expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-a");
      expect(queueProbe().getAttribute("data-has-next")).toBe("true");
    });

    await clickNextTrack(user);

    await waitFor(() => {
      expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-c-playable");
    });
    expect(playbackCalls).toBeGreaterThanOrEqual(3);
  });

  test("add to queue appends after the spine and shows in the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Charlie to queue" }));

    const sheet = await openQueueSheet(user);

    expect(spineTitlesInSheet(sheet)).toEqual([
      "Spine-Bravo-Upcoming",
      "Spine-Charlie-Upcoming",
      "Spine-Charlie-Upcoming",
    ]);
  });

  test("idle add to up next opens queue-only bar and lists the track", async () => {
    const user = userEvent.setup();

    renderQueueApp(<IdleQueueControls />);
    await user.click(screen.getByRole("button", { name: "Add Delta to up next" }));

    await expectUpNextIds(["track-d"]);
    expect(screen.getByTestId("player-queue-only-bar")).toBeTruthy();

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Inject-Delta-99"]);
  });

  test("idle add to queue lists the track in the spine section", async () => {
    const user = userEvent.setup();

    renderQueueApp(<IdleQueueControls />);
    await user.click(screen.getByRole("button", { name: "Add Charlie to queue" }));

    const sheet = await openQueueSheet(user);

    expect(within(sheet).getByText("From Queue")).toBeTruthy();
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Charlie-Upcoming"]);
  });

  test("next track updates now playing in the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    let sheet = await openQueueSheet(user);
    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Alpha-Now");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);

    await user.keyboard("{Escape}");
    await clickNextTrack(user);
    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Spine-Bravo-Upcoming"),
      ).toBeTruthy();
    });

    sheet = await openQueueSheet(user);
    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Bravo-Upcoming");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Charlie-Upcoming"]);
  });

  test("removing an up next track updates the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Bravo to up next" }));

    const sheet = await openQueueSheet(user);
    expect(upNextTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming"]);

    const upNextSection = within(sheet).getByText("Up Next").closest("section");
    if (!upNextSection) throw new Error("Expected Up Next section");
    await user.click(removeTrackInSection(upNextSection, "Spine-Bravo-Upcoming"));

    expect(within(sheet).queryByText("Up Next")).toBeNull();
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
  });

  test("removing a spine track updates the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const sheet = await openQueueSheet(user);
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);

    await user.click(
      within(sheet).getByRole("button", { name: "Remove Spine-Bravo-Upcoming from queue" }),
    );

    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Charlie-Upcoming"]);
  });

  test("removing the now-playing spine track advances to the next remaining track", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const sheet = await openQueueSheet(user);
    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Alpha-Now");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);

    await user.click(
      within(sheet).getByRole("button", { name: "Remove Spine-Alpha-Now from queue" }),
    );

    await waitFor(() => {
      expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Bravo-Upcoming");
    });
    expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-b");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Charlie-Upcoming"]);
    expect(within(sheet).queryByText("Spine-Alpha-Now")).toBeNull();
  });

  test("clicking a spine row jumps playback and drops the skipped tracks", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const sheet = await openQueueSheet(user);
    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Alpha-Now");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);

    // Jump straight to Charlie, skipping Bravo — Bravo is discarded.
    await user.click(within(sheet).getByRole("button", { name: "Play Spine-Charlie-Upcoming" }));

    await waitFor(() => {
      expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Charlie-Upcoming");
    });
    // Charlie was the last upcoming spine track — nothing remains.
    expect(within(sheet).getByText("No more tracks in this queue.")).toBeTruthy();
  });

  test("playing a queue row keeps the remaining rows mounted, so their covers do not reload", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const sheet = await openQueueSheet(user);
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
    const charlieRow = within(sheet).getByRole("button", { name: "Play Spine-Charlie-Upcoming" });

    // Playing Bravo moves Charlie from the second row to the first; its row is the same DOM node.
    await user.click(within(sheet).getByRole("button", { name: "Play Spine-Bravo-Upcoming" }));
    await waitFor(() => {
      expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Bravo-Upcoming");
    });
    expect(within(sheet).getByRole("button", { name: "Play Spine-Charlie-Upcoming" })).toBe(
      charlieRow,
    );
  });

  test("skipping unplayable play-next rows decrements play-next count by each skipped row", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    const noPlay1: FullTrack = { ...trackD, id: "no-play-1", title: "NoPlay-1" };
    const noPlay2: FullTrack = { ...trackE, id: "no-play-2", title: "NoPlay-2" };
    const noPlay3: FullTrack = { ...trackD, id: "no-play-3", title: "NoPlay-3" };
    const extendedKnown = [...allKnownTracks, noPlay1, noPlay2, noPlay3];
    const blocked = new Set(["no-play-1", "no-play-2", "no-play-3"]);

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/queue-spine")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks: spineTracks, total: spineTracks.length }),
        } as Response);
      }
      if (url.includes("/api/tracks/playback")) {
        const ids = new URL(url, "http://test").searchParams.get("ids")?.split(",") ?? [];
        const tracks = extendedKnown.filter(
          (track) => ids.includes(track.id) && !blocked.has(track.id),
        );
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks }),
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    function UnplayablePlayNextControls() {
      const { playTrack, playNextTrack, addToUpNext, playQueueTrack } = useAudioPlayer();
      return (
        <QueueControls
          actions={[
            {
              label: "Start library playback",
              onClick: () => playTrack(trackA, { type: "library" }, 0),
            },
            { label: "Play next NoPlay-1", onClick: () => playNextTrack(noPlay1) },
            { label: "Play next NoPlay-2", onClick: () => playNextTrack(noPlay2) },
            { label: "Play next NoPlay-3", onClick: () => playNextTrack(noPlay3) },
            { label: "Add Delta to up next", onClick: () => addToUpNext(trackD) },
            {
              label: "Jump to Delta",
              onClick: () => playQueueTrack({ zone: "upNext", index: 3 }),
            },
          ]}
        />
      );
    }

    renderQueueApp(<UnplayablePlayNextControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-1" }));
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-2" }));
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-3" }));
    await user.click(screen.getByRole("button", { name: "Add Delta to up next" }));
    expect(queueProbe().getAttribute("data-up-next-play-next-count")).toBe("3");

    await user.click(screen.getByRole("button", { name: "Jump to Delta" }));

    await waitFor(() => {
      expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-d");
    });
    expect(queueProbe().getAttribute("data-up-next-play-next-count")).toBe("0");
  });

  test("jumping onto an unplayable up next row drops the play-next prefix and zeroes the count", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    const noPlay1: FullTrack = { ...trackD, id: "no-play-1", title: "NoPlay-1" };
    const noPlay2: FullTrack = { ...trackE, id: "no-play-2", title: "NoPlay-2" };
    const noPlay3: FullTrack = { ...trackD, id: "no-play-3", title: "NoPlay-3" };
    const extendedKnown = [...allKnownTracks, noPlay1, noPlay2, noPlay3];
    const blocked = new Set(["no-play-1", "no-play-2", "no-play-3"]);

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/queue-spine")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks: spineTracks, total: spineTracks.length }),
        } as Response);
      }
      if (url.includes("/api/tracks/playback")) {
        const ids = new URL(url, "http://test").searchParams.get("ids")?.split(",") ?? [];
        const tracks = extendedKnown.filter(
          (track) => ids.includes(track.id) && !blocked.has(track.id),
        );
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks }),
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    function JumpUnplayableUpNextControls() {
      const { playTrack, playNextTrack, addToUpNext, playQueueTrack } = useAudioPlayer();
      return (
        <QueueControls
          actions={[
            {
              label: "Start library playback",
              onClick: () => playTrack(trackA, { type: "library" }, 0),
            },
            { label: "Play next NoPlay-1", onClick: () => playNextTrack(noPlay1) },
            { label: "Play next NoPlay-2", onClick: () => playNextTrack(noPlay2) },
            { label: "Play next NoPlay-3", onClick: () => playNextTrack(noPlay3) },
            { label: "Add Delta to up next", onClick: () => addToUpNext(trackD) },
            {
              label: "Jump to NoPlay-1",
              onClick: () => playQueueTrack({ zone: "upNext", index: 2 }),
            },
          ]}
        />
      );
    }

    renderQueueApp(<JumpUnplayableUpNextControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-1" }));
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-2" }));
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-3" }));
    await user.click(screen.getByRole("button", { name: "Add Delta to up next" }));
    expect(queueProbe().getAttribute("data-up-next-play-next-count")).toBe("3");

    const { isPlayableTrack: isPlayableTrackActual } = await vi.importActual<
      typeof import("#app/utils/playable-track")
    >("#app/utils/playable-track");
    const isPlayableSpy = vi
      .spyOn(playableTrackModule, "isPlayableTrack")
      .mockImplementation((track) => {
        if ("id" in track && typeof track.id === "string" && blocked.has(track.id)) {
          return false;
        }
        return isPlayableTrackActual(track);
      });

    await user.click(screen.getByRole("button", { name: "Jump to NoPlay-1" }));

    await waitFor(() => {
      expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-d");
    });
    expect(queueProbe().getAttribute("data-up-next-play-next-count")).toBe("0");
    isPlayableSpy.mockRestore();
  });

  test("jumping onto an unplayable up next row clears play-next count when playback continues on the spine", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    const noPlay1: FullTrack = { ...trackD, id: "no-play-1", title: "NoPlay-1" };
    const noPlay2: FullTrack = { ...trackE, id: "no-play-2", title: "NoPlay-2" };
    const noPlay3: FullTrack = { ...trackD, id: "no-play-3", title: "NoPlay-3" };
    const extendedKnown = [...allKnownTracks, noPlay1, noPlay2, noPlay3];
    const blocked = new Set(["no-play-1", "no-play-2", "no-play-3"]);

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/queue-spine")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks: spineTracks, total: spineTracks.length }),
        } as Response);
      }
      if (url.includes("/api/tracks/playback")) {
        const ids = new URL(url, "http://test").searchParams.get("ids")?.split(",") ?? [];
        const tracks = extendedKnown.filter(
          (track) => ids.includes(track.id) && !blocked.has(track.id),
        );
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks }),
        } as Response);
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    function JumpUnplayableToSpineControls() {
      const { playTrack, playNextTrack, playQueueTrack } = useAudioPlayer();
      return (
        <QueueControls
          actions={[
            {
              label: "Start library playback",
              onClick: () => playTrack(trackA, { type: "library" }, 0),
            },
            { label: "Play next NoPlay-1", onClick: () => playNextTrack(noPlay1) },
            { label: "Play next NoPlay-2", onClick: () => playNextTrack(noPlay2) },
            { label: "Play next NoPlay-3", onClick: () => playNextTrack(noPlay3) },
            {
              label: "Jump to NoPlay-1",
              onClick: () => playQueueTrack({ zone: "upNext", index: 2 }),
            },
          ]}
        />
      );
    }

    renderQueueApp(<JumpUnplayableToSpineControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-1" }));
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-2" }));
    await user.click(screen.getByRole("button", { name: "Play next NoPlay-3" }));
    expect(queueProbe().getAttribute("data-up-next-play-next-count")).toBe("3");

    const { isPlayableTrack: isPlayableTrackActual } = await vi.importActual<
      typeof import("#app/utils/playable-track")
    >("#app/utils/playable-track");
    const isPlayableSpy = vi
      .spyOn(playableTrackModule, "isPlayableTrack")
      .mockImplementation((track) => {
        if ("id" in track && typeof track.id === "string" && blocked.has(track.id)) {
          return false;
        }
        return isPlayableTrackActual(track);
      });

    await user.click(screen.getByRole("button", { name: "Jump to NoPlay-1" }));

    await waitFor(() => {
      expect(queueProbe().getAttribute("data-current-track-id")).toBe("track-b");
    });
    expect(queueProbe().getAttribute("data-up-next-play-next-count")).toBe("0");
    expect(queueProbe().getAttribute("data-up-next-ids")).toBe("");
    isPlayableSpy.mockRestore();
  });

  test("clicking an up next row plays it and drops it and everything before it", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    // Build Up Next = [Echo (play-next), Delta].
    await user.click(screen.getByRole("button", { name: "Add Delta to up next" }));
    await user.click(screen.getByRole("button", { name: "Play next Echo" }));
    await expectUpNextIds(["track-e", "track-d"]);

    const sheet = await openQueueSheet(user);
    expect(upNextTitlesInSheet(sheet)).toEqual(["Inject-Echo-88", "Inject-Delta-99"]);

    // Jump to the second Up Next row (Delta) — Echo and Delta are both dropped.
    await user.click(within(sheet).getByRole("button", { name: "Play Inject-Delta-99" }));

    await waitFor(() => {
      expect(nowPlayingTitleInSheet(sheet)).toBe("Inject-Delta-99");
    });
    await expectUpNextIds([]);
  });

  test("clicking the now playing row toggles pause/resume without rebuilding the queue", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    // jsdom leaves the media element's play/pause unimplemented (and
    // `restoreMocks: true` clears `beforeAll` spies before each test), so mock
    // them per-test and fire the matching events a real browser would.
    vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, "paused", { configurable: true, value: false });
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, "paused", { configurable: true, value: true });
      this.dispatchEvent(new Event("pause"));
    });

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    // Autoplay settles into a "playing" state before we toggle.
    const desktopBar = screen.getByTestId("player-desktop-bar");
    await waitFor(() => {
      expect(within(desktopBar).getByLabelText("Pause")).toBeTruthy();
    });

    const sheet = await openQueueSheet(user);
    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Alpha-Now");

    const nowPlayingSection = within(sheet).getByText("Now playing").closest("section");
    if (!nowPlayingSection) throw new Error("Expected Now playing section");

    // Playing → click pauses.
    await user.click(
      within(nowPlayingSection).getByRole("button", { name: "Pause Spine-Alpha-Now" }),
    );
    await waitFor(() => {
      expect(
        within(nowPlayingSection).getByRole("button", { name: "Play Spine-Alpha-Now" }),
      ).toBeTruthy();
    });

    // No rebuild/reorder — now playing and spine are unchanged.
    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Alpha-Now");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);

    // Paused → click resumes.
    await user.click(
      within(nowPlayingSection).getByRole("button", { name: "Play Spine-Alpha-Now" }),
    );
    await waitFor(() => {
      expect(
        within(nowPlayingSection).getByRole("button", { name: "Pause Spine-Alpha-Now" }),
      ).toBeTruthy();
    });
  });

  test("shows up next tracks when more than the virtual list threshold", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));
    const bulkTracks = buildPlayableTracks(25, "UpNext");

    function BulkUpNextControls() {
      const { playTrack, playNextTrack } = useAudioPlayer();
      return (
        <>
          <button type="button" onClick={() => playTrack(trackA, { type: "library" }, 0)}>
            Start library playback
          </button>
          <button
            type="button"
            onClick={() => {
              for (const track of [...bulkTracks].reverse()) {
                playNextTrack(track);
              }
            }}
          >
            Stack bulk up next
          </button>
        </>
      );
    }

    renderQueueApp(<BulkUpNextControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Stack bulk up next" }));

    const sheet = await openQueueSheet(user);

    expect(within(sheet).getByText("Up Next")).toBeTruthy();
    expect(upNextTitlesInSheet(sheet).length).toBeGreaterThan(20);
    expect(upNextTitlesInSheet(sheet).slice(0, 3)).toEqual(["UpNext 1", "UpNext 2", "UpNext 3"]);
  });

  test("uses a single scroll region wrapping Up Next and spine", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    function Controls() {
      const { playTrack, addToUpNext } = useAudioPlayer();
      return (
        <>
          <button type="button" onClick={() => playTrack(trackA, { type: "library" }, 0)}>
            Start library playback
          </button>
          <button type="button" onClick={() => addToUpNext(trackD)}>
            Add Delta to up next
          </button>
        </>
      );
    }

    renderQueueApp(<Controls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Delta to up next" }));

    const sheet = await openQueueSheet(user);
    const scroll = within(sheet).getByTestId("queue-sheet-scroll");
    const upNextSection = within(sheet).getByText("Up Next").closest("section");
    const spineSection = within(sheet).getByText("From Library").closest("section");
    const nowPlayingSection = within(sheet).getByText("Now playing").closest("section");

    expect(upNextSection).toBeTruthy();
    expect(spineSection).toBeTruthy();
    expect(nowPlayingSection).toBeTruthy();
    expect(scroll.contains(upNextSection!)).toBe(true);
    expect(scroll.contains(spineSection!)).toBe(true);
    expect(scroll.contains(nowPlayingSection!)).toBe(false);
    expect(upNextSection!.querySelector("[class*='overflow-y-auto']")).toBeNull();
    expect(spineSection!.querySelector("[class*='overflow-y-auto']")).toBeNull();
    expect(sheet.querySelectorAll("[data-testid='queue-sheet-scroll']")).toHaveLength(1);
  });

  test("keeps a single scroll region when Up Next and spine are both virtualized", async () => {
    const user = userEvent.setup();
    const largeSpine = mockLargeLibrarySpine(vi.mocked(fetch), 25);
    const bulkTracks = buildPlayableTracks(25, "UpNext");

    function Controls() {
      const { playTrack, playNextTrack } = useAudioPlayer();
      return (
        <>
          <button
            type="button"
            onClick={() =>
              playTrack(
                {
                  ...trackA,
                  id: largeSpine[0]!.id,
                  title: largeSpine[0]!.title,
                },
                { type: "library" },
                0,
              )
            }
          >
            Start large library playback
          </button>
          <button
            type="button"
            onClick={() => {
              for (const track of [...bulkTracks].reverse()) {
                playNextTrack(track);
              }
            }}
          >
            Stack bulk up next
          </button>
        </>
      );
    }

    renderQueueApp(<Controls />);
    await user.click(screen.getByRole("button", { name: "Start large library playback" }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Library Track 1"),
      ).toBeTruthy();
    });
    await user.click(screen.getByRole("button", { name: "Stack bulk up next" }));

    const sheet = await openQueueSheet(user);
    const scroll = within(sheet).getByTestId("queue-sheet-scroll");
    const upNextSection = within(sheet).getByText("Up Next").closest("section");
    const spineSection = within(sheet).getByText("From Library").closest("section");

    expect(scroll.contains(upNextSection!)).toBe(true);
    expect(scroll.contains(spineSection!)).toBe(true);
    expect(upNextSection!.querySelector("[class*='overflow-y-auto']")).toBeNull();
    expect(spineSection!.querySelector("[class*='overflow-y-auto']")).toBeNull();
    expect(upNextTitlesInSheet(sheet).length).toBeGreaterThan(20);
    expect(spineTitlesInSheet(sheet).length).toBeGreaterThan(0);
  });

  test("places first virtualized spine row flush under From Library when Up Next precedes it", async () => {
    const user = userEvent.setup();
    const largeSpine = mockLargeLibrarySpine(vi.mocked(fetch), 25);
    const bulkTracks = buildPlayableTracks(25, "UpNext");
    const viewportHeight = 480;
    const rowHeight = 60;
    const headingHeight = 32;
    const upNextBlockHeight = headingHeight + bulkTracks.length * rowHeight;
    const spineListOffset = upNextBlockHeight + headingHeight;
    const scrollTopOnScreen = 120;

    function Controls() {
      const { playTrack, playNextTrack } = useAudioPlayer();
      return (
        <>
          <button
            type="button"
            onClick={() =>
              playTrack(
                {
                  ...trackA,
                  id: largeSpine[0]!.id,
                  title: largeSpine[0]!.title,
                },
                { type: "library" },
                0,
              )
            }
          >
            Start large library playback
          </button>
          <button
            type="button"
            onClick={() => {
              for (const track of [...bulkTracks].reverse()) {
                playNextTrack(track);
              }
            }}
          >
            Stack bulk up next
          </button>
        </>
      );
    }

    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const prototypeDescriptors = {
      offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight"),
      offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth"),
      offsetTop: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop"),
      offsetParent: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent"),
      clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
      scrollHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight"),
    };

    function parseTranslateY(element: HTMLElement): number {
      const match = /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(element.style.transform);
      return match ? Number.parseFloat(match[1]!) : 0;
    }

    function isQueueScroll(element: HTMLElement) {
      return element.getAttribute("data-testid") === "queue-sheet-scroll";
    }

    function isSpineListRoot(element: HTMLElement) {
      return (
        element.parentElement?.tagName === "SECTION" &&
        element.parentElement.querySelector("h3")?.textContent === "From Library" &&
        element.style.position === "relative"
      );
    }

    function isSpineVirtualRow(element: HTMLElement) {
      return element.style.position === "absolute" && Boolean(element.style.transform);
    }

    function contentOffsetTop(element: HTMLElement): number | null {
      if (isQueueScroll(element)) return 0;
      if (element.tagName === "H3" && element.textContent === "From Library") {
        return upNextBlockHeight;
      }
      if (isSpineListRoot(element)) return spineListOffset;
      if (isSpineVirtualRow(element)) return spineListOffset + parseTranslateY(element);

      const virtualRow = element.parentElement;
      if (virtualRow && isSpineVirtualRow(virtualRow)) {
        return spineListOffset + parseTranslateY(virtualRow);
      }
      return null;
    }

    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (isQueueScroll(this)) return viewportHeight;
        return rowHeight;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return 390;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (isQueueScroll(this)) return viewportHeight;
        return prototypeDescriptors.clientHeight?.get?.call(this) ?? 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (isQueueScroll(this)) {
          return upNextBlockHeight + headingHeight + largeSpine.length * rowHeight;
        }
        return prototypeDescriptors.scrollHeight?.get?.call(this) ?? 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        // Prefer offset relative to the queue scrollport (offsetParent mock below).
        if (isSpineListRoot(this)) return spineListOffset;
        if (this.tagName === "H3" && this.textContent === "From Library") {
          return upNextBlockHeight;
        }
        return prototypeDescriptors.offsetTop?.get?.call(this) ?? 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
      configurable: true,
      get(this: HTMLElement) {
        const scroll = this.closest("[data-testid='queue-sheet-scroll']");
        if (scroll instanceof HTMLElement && this !== scroll) return scroll;
        return prototypeDescriptors.offsetParent?.get?.call(this) ?? null;
      },
    });

    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const scroll = document.querySelector(
        "[data-testid='queue-sheet-scroll']",
      ) as HTMLElement | null;

      // Force the legacy rect formula to a stale/zero margin at mount (and keep it
      // from discovering the real list offset later). Geometry assertions for the
      // heading + rows still use content offsets below.
      if (isQueueScroll(this) || isSpineListRoot(this)) {
        return {
          x: 0,
          y: scrollTopOnScreen,
          top: scrollTopOnScreen,
          left: 0,
          bottom: scrollTopOnScreen + (isQueueScroll(this) ? viewportHeight : 0),
          right: 390,
          width: 390,
          height: isQueueScroll(this) ? viewportHeight : Number.parseFloat(this.style.height) || 0,
          toJSON() {
            return this;
          },
        };
      }

      if (!(scroll instanceof HTMLElement)) {
        return originalGetBoundingClientRect.call(this);
      }

      const rowHost =
        !isSpineVirtualRow(this) && this.parentElement && isSpineVirtualRow(this.parentElement)
          ? this.parentElement
          : this;

      const contentY = contentOffsetTop(rowHost);
      if (contentY === null) {
        return originalGetBoundingClientRect.call(this);
      }

      const top = scrollTopOnScreen + (contentY - scroll.scrollTop);
      const height = this.tagName === "H3" ? headingHeight : rowHeight;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        bottom: top + height,
        right: 390,
        width: 390,
        height,
        toJSON() {
          return this;
        },
      };
    };

    try {
      renderQueueApp(<Controls />);
      await user.click(screen.getByRole("button", { name: "Start large library playback" }));
      await waitFor(() => {
        expect(
          within(screen.getByTestId("player-desktop-bar")).getByText("Library Track 1"),
        ).toBeTruthy();
      });
      await user.click(screen.getByRole("button", { name: "Stack bulk up next" }));

      const sheet = await openQueueSheet(user);
      const scroll = within(sheet).getByTestId("queue-sheet-scroll");
      const spineHeading = within(sheet).getByText("From Library");
      const spineSection = spineHeading.closest("section");
      expect(spineSection).toBeTruthy();
      expect(within(sheet).getByText("Up Next")).toBeTruthy();

      await waitFor(() => {
        const virtualRows = Array.from(spineSection!.querySelectorAll("div")).filter(
          (node) => node instanceof HTMLElement && isSpineVirtualRow(node),
        );
        expect(virtualRows.length).toBeGreaterThan(0);
      });

      // Bring "From Library" near the top of the shared scrollport. The white band
      // appears when the virtualizer sees this scroll offset with a too-small margin.
      scroll.scrollTop = upNextBlockHeight;
      expect(scroll.scrollTop).toBe(upNextBlockHeight);
      scroll.dispatchEvent(new Event("scroll"));

      await waitFor(() => {
        const virtualRows = Array.from(spineSection!.querySelectorAll("div")).filter(
          (node): node is HTMLDivElement =>
            node instanceof HTMLDivElement && isSpineVirtualRow(node),
        );
        expect(virtualRows.length).toBeGreaterThan(0);

        const topmostRow = virtualRows.reduce((best, row) =>
          parseTranslateY(row) < parseTranslateY(best) ? row : best,
        );

        const headingRect = spineHeading.getBoundingClientRect();
        const rowRect = topmostRow.getBoundingClientRect();
        expect(Math.abs(rowRect.top - headingRect.bottom)).toBeLessThan(2);
      });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      for (const [name, descriptor] of Object.entries(prototypeDescriptors)) {
        if (descriptor) {
          Object.defineProperty(HTMLElement.prototype, name, descriptor);
        }
      }
    }
  });

  test("shuffle toggle keeps upcoming spine tracks visible in the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const desktopBar = screen.getByTestId("player-desktop-bar");
    await user.click(within(desktopBar).getByLabelText("Shuffle: off"));

    const sheet = await openQueueSheet(user);

    expect(within(sheet).queryByText("Queue is Empty")).toBeNull();
    expect(spineTitlesInSheet(sheet)).toHaveLength(2);
    expect(queueTrackRemoveButtonsInSheet(sheet).length).toBeGreaterThanOrEqual(3);
  });

  test("loop all toggle keeps upcoming spine tracks visible in the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<WarmPlaybackControls />);
    await startWarmLibraryPlayback(user);

    const desktopBar = screen.getByTestId("player-desktop-bar");
    await user.click(within(desktopBar).getByLabelText("Loop: off"));

    const sheet = await openQueueSheet(user);

    expect(within(sheet).queryByText("Queue is Empty")).toBeNull();
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
  });
});

describe("track list item queue integration", () => {
  test("library row shows Pause only while the desktop player is playing", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    // jsdom does not emit play/pause. Mirror a real element so the row follows
    // the same isPlaying state as the desktop transport.
    vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, "paused", { configurable: true, value: false });
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    });
    vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      Object.defineProperty(this, "paused", { configurable: true, value: true });
      this.dispatchEvent(new Event("pause"));
    });

    renderQueueApp(<LibraryRowPlayAlpha />);
    const row = screen.getByRole("listitem", { name: /Track 1: Spine-Alpha-Now/i });
    await user.click(row);

    await waitFor(() => {
      expect(within(row).getByRole("button", { name: "Pause track" })).toBeTruthy();
    });

    await user.click(within(screen.getByTestId("player-desktop-bar")).getByLabelText("Pause"));

    await waitFor(() => {
      expect(within(row).getByRole("button", { name: "Play Spine-Alpha-Now" })).toBeTruthy();
    });
    expect(within(row).queryByRole("button", { name: "Pause track" })).toBeNull();
  });

  test("clicking a library row starts playback and shows upcoming tracks in the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(<LibraryRowPlayAlpha />);
    await user.click(screen.getByRole("listitem", { name: /Track 1: Spine-Alpha-Now/i }));

    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Spine-Alpha-Now"),
      ).toBeTruthy();
    });

    const sheet = await openQueueSheet(user);

    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Alpha-Now");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
  });

  test("Add to up next from track row menu shows the track in the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(
      <>
        <WarmPlaybackControls />
        <LibraryRowPlayInjectDelta />
      </>,
    );
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByText("Add to up next"));

    await expectUpNextIds(["track-d"]);

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Inject-Delta-99"]);
  });

  test("Play next from track row menu inserts at the front of Up Next", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    renderQueueApp(
      <>
        <WarmPlaybackControls />
        <LibraryRowPlayInjectDelta />
      </>,
    );
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Bravo to up next" }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByText("Play next"));

    await expectUpNextIds(["track-d", "track-b"]);

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Inject-Delta-99", "Spine-Bravo-Upcoming"]);
  });

  test("uses From Playlist heading when play context is a playlist", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/queue-spine")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ tracks: spineTracks, total: spineTracks.length }),
        } as Response);
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ tracks: [trackA] }),
      } as Response);
    });

    function PlaylistPlayback() {
      const { playTrack } = useAudioPlayer();
      return (
        <button
          type="button"
          onClick={() => playTrack(trackA, { type: "playlist", playlistId: "p1" }, 0)}
        >
          Start playlist playback
        </button>
      );
    }

    renderQueueApp(<PlaylistPlayback />);
    await user.click(screen.getByRole("button", { name: "Start playlist playback" }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Spine-Alpha-Now"),
      ).toBeTruthy();
    });

    const sheet = await openQueueSheet(user);

    expect(within(sheet).getByText("From Playlist")).toBeTruthy();
    expect(
      await within(sheet).findByRole("heading", {
        name: "Queue (3 from playlist)",
      }),
    ).toBeTruthy();
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
  });

  test("playUserPlaylist loads playlist spine into the queue sheet", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    function PlaylistPlayAllControls() {
      const { playUserPlaylist } = useAudioPlayer();
      return (
        <button type="button" onClick={() => void playUserPlaylist("p1")}>
          Play playlist
        </button>
      );
    }

    renderQueueApp(<PlaylistPlayAllControls />);
    await user.click(screen.getByRole("button", { name: "Play playlist" }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId("player-desktop-bar")).getByText("Spine-Alpha-Now"),
      ).toBeTruthy();
    });

    const sheet = await openQueueSheet(user);

    expect(within(sheet).getByText("From Playlist")).toBeTruthy();
    expect(nowPlayingTitleInSheet(sheet)).toBe("Spine-Alpha-Now");
    expect(spineTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming", "Spine-Charlie-Upcoming"]);
  });

  test("non-playable tracks are not added to up next", async () => {
    const user = userEvent.setup();
    mockSpineAndHydration(vi.mocked(fetch));

    const metadataOnlyTrack: FullTrack = {
      ...trackB,
      id: "metadata-only",
      title: "Metadata Only",
      audioFiles: [],
    };

    function NonPlayableUpNextControls() {
      const { playTrack, addToUpNext } = useAudioPlayer();
      return (
        <>
          <button type="button" onClick={() => playTrack(trackA, { type: "library" }, 0)}>
            Start library playback
          </button>
          <button type="button" onClick={() => addToUpNext(trackB)}>
            Add Bravo to up next
          </button>
          <button type="button" onClick={() => addToUpNext(metadataOnlyTrack)}>
            Add metadata to up next
          </button>
        </>
      );
    }

    renderQueueApp(<NonPlayableUpNextControls />);
    await startWarmLibraryPlayback(user);
    await user.click(screen.getByRole("button", { name: "Add Bravo to up next" }));
    await user.click(screen.getByRole("button", { name: "Add metadata to up next" }));

    const sheet = await openQueueSheet(user);

    expect(upNextTitlesInSheet(sheet)).toEqual(["Spine-Bravo-Upcoming"]);
  });
});
