/**
 * @vitest-environment jsdom
 *
 * An offline library row still opens track details: the real row and the real dialog, with the
 * network down, show what the row already knows.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type OfflineTrackSummary } from "#app/features/offline-storage/types.ts";
import { OfflineLibraryView } from "./offline-library-view.tsx";

vi.mock("@tanstack/react-virtual", () => ({
  useWindowVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 72,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 72 })),
    measureElement: () => {},
  }),
}));

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return {
    ...actual,
    useOptionalUser: () => ({ id: "user-1", roles: [{ name: "user", permissions: [] }] }),
  };
});

vi.mock("#app/components/audio-player-provider", () => ({
  AudioPlayerProvider: ({ children }: { children: ReactNode }) => children,
  useAudioPlayer: () => ({
    currentTrack: null,
    currentIndex: 0,
    isPlayerVisible: false,
    isPlaying: false,
    playTrack: vi.fn(),
    pauseTrack: vi.fn(),
    resumeTrack: vi.fn(),
    playNextTrack: vi.fn(),
    addToUpNext: vi.fn(),
    addToQueue: vi.fn(),
  }),
}));

vi.mock("#app/hooks/use-lock", () => ({
  useLock: () => ({ lock: null, isLockedByOther: false, refresh: vi.fn() }),
}));

vi.mock("#app/features/offline-storage/offline-storage.client.ts", () => ({
  getOfflineStorage: () => ({
    removeTrack: vi.fn(),
    downloadTrack: vi.fn(),
    getRecord: vi.fn(async () => null),
    hasTrack: vi.fn(async () => true),
  }),
}));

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
});

const detailsLoader = vi.fn(() => {
  throw new Error("track details must not be requested offline");
});

let onLine: { mockRestore: () => void };
beforeEach(() => {
  detailsLoader.mockClear();
  onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
});
afterEach(() => {
  onLine.mockRestore();
});

const offlineTrack: OfflineTrackSummary = {
  trackId: "t1",
  title: "Offline Song",
  artistId: "a1",
  artistName: "Offline Artist",
  duration: 245,
  coverObjectKey: null,
  audioFormat: "mp3",
  fileSizeBytes: 1000,
  lastAccessedAt: 0,
  isPinned: true,
  isQueueCached: false,
};

test("an offline library row shows the track's artist and duration after View track details", async () => {
  const user = userEvent.setup();
  const router = createMemoryRouter(
    [
      { path: "/", element: <OfflineLibraryView tracks={[offlineTrack]} /> },
      { path: "/resources/track-details", loader: detailsLoader },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  await user.click(screen.getByRole("button", { name: /more actions/i }));
  await user.click(await screen.findByRole("menuitem", { name: "View track details" }));

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Artist: Offline Artist")).toBeDefined();
  expect(within(dialog).getByText("Duration: 4:05")).toBeDefined();
  expect(within(dialog).queryByRole("status", { name: "Loading track" })).toBeNull();
  expect(detailsLoader).not.toHaveBeenCalled();
});
