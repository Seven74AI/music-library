/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import SearchPage from "./search.tsx";

/**
 * Listener now-playing bar offset (room-speaker-bridge) plus the bar's own height.
 * The overlay stays at z-52, under dialogs (z-53), and must end above this bar.
 */
const ROOM_BAR_CLEARANCE =
  "calc(var(--bottom-bar-height, 64px) + var(--player-error-height, 0px) + env(safe-area-inset-bottom) + 4rem)";

type MockParty = {
  room: null | {
    status: string;
    code: string;
    me?: { id: string; role: string };
    currentHostParticipantId?: string;
    queue?: Array<{
      id: string;
      position: number;
      trackId: string;
      track: {
        id: string;
        title: string;
        artistName: string;
        duration: number | null;
        coverObjectKey: string | null;
        hasAudio: boolean;
      };
      addedByParticipantId: string;
      addedByDisplayName: string;
      createdAt: string;
    }>;
    playback?: { isPlaying: boolean; currentIndex: number; currentTrackId: string | null };
  };
  isHost: boolean;
};

let mockParty: MockParty = { room: null, isHost: false };

vi.mock("#app/features/party-room/party-room-provider.tsx", () => ({
  useOptionalPartyRoom: () => mockParty,
}));

const loveAlbum = {
  type: "album" as const,
  id: "album-love",
  name: "Love Album",
  artistName: "Tester",
  artistId: "artist-1",
  relevance: 1,
};

function renderSearch(initialEntry: string) {
  const urls: string[] = [];
  const router = createMemoryRouter(
    [
      {
        path: "/search",
        loader: () => ({ playlists: [] }),
        HydrateFallback: () => null,
        Component: SearchPage,
      },
      {
        path: "/api/search",
        loader: ({ request }) => {
          urls.push(request.url);
          const query = new URL(request.url).searchParams.get("q");
          return {
            results: query === "love" ? [loveAlbum] : [],
            pagination: { limit: 20, hasNext: false, nextCursor: null },
          };
        },
      },
      { path: "/rooms/:code", element: <p>Opened room</p> },
    ],
    { initialEntries: [initialEntry] },
  );

  const view = render(<RouterProvider router={router} />);
  return { urls, router, ...view };
}

function overlay() {
  return screen.getByTestId("search-overlay");
}

beforeEach(() => {
  localStorage.clear();
  mockParty = { room: null, isHost: false };
});

test("runs /search?q=love on open without another keystroke", async () => {
  const { urls } = renderSearch("/search?q=love");

  expect(await screen.findByPlaceholderText(/what do you want to listen to/i)).toHaveValue("love");

  await waitFor(() => {
    expect(urls.some((url) => new URL(url).searchParams.get("q") === "love")).toBe(true);
  });
  expect(await screen.findByText("Love Album")).toBeInTheDocument();
});

test("keeps the room bar uncovered and the in-room chip above results", async () => {
  mockParty = {
    isHost: false,
    room: {
      status: "open",
      code: "AB3K9Q",
      me: { id: "listener-1", role: "listener" },
      currentHostParticipantId: "host-1",
      queue: [
        {
          id: "q1",
          position: 0,
          trackId: "t1",
          track: {
            id: "t1",
            title: "Now Playing",
            artistName: "Artist",
            duration: 180,
            coverObjectKey: null,
            hasAudio: true,
          },
          addedByParticipantId: "host-1",
          addedByDisplayName: "Host",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      playback: { isPlaying: true, currentIndex: 0, currentTrackId: "t1" },
    },
  };

  const { router } = renderSearch("/search?q=love");
  await screen.findByPlaceholderText(/what do you want to listen to/i);
  const surface = overlay();

  // Dialogs use z-53. Stay under them; do not grow to cover the z-50 bar.
  expect(surface).toHaveClass("z-52");
  expect(surface.className).not.toMatch(/\bz-(5[3-9]|\d{3,})\b/);
  expect(surface).not.toHaveClass("inset-0");
  expect(surface).not.toHaveClass("h-dvh");
  expect(surface.style.bottom).toBe(ROOM_BAR_CLEARANCE);

  const chip = screen.getByRole("link", { name: /in room AB3K9Q/i });
  expect(surface).toContainElement(chip);
  expect(chip).toHaveAttribute("href", "/rooms/AB3K9Q");

  const result = await screen.findByText("Love Album");
  expect(chip.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );

  fireEvent.click(chip);
  await waitFor(() => expect(router.state.location.pathname).toBe("/rooms/AB3K9Q"));
});

test("leaves search full-screen when no party room is open", async () => {
  renderSearch("/search");
  await screen.findByPlaceholderText(/what do you want to listen to/i);
  const surface = overlay();
  expect(surface).toHaveClass("inset-0");
  expect(surface).toHaveClass("z-52");
  expect(surface.style.bottom).toBe("");
  expect(screen.queryByRole("link", { name: /in room/i })).not.toBeInTheDocument();
});

test("shows the in-room chip for the host without reserving the listener bar", async () => {
  mockParty = {
    isHost: true,
    room: {
      status: "open",
      code: "AB3K9Q",
      me: { id: "host-1", role: "host" },
      currentHostParticipantId: "host-1",
      queue: [],
      playback: { isPlaying: false, currentIndex: 0, currentTrackId: null },
    },
  };

  renderSearch("/search");
  await screen.findByPlaceholderText(/what do you want to listen to/i);
  const surface = overlay();
  expect(screen.getByRole("link", { name: /in room AB3K9Q/i })).toHaveAttribute(
    "href",
    "/rooms/AB3K9Q",
  );
  expect(surface).toHaveClass("inset-0");
  expect(surface.style.bottom).toBe("");
});

function listenerParty(): MockParty {
  return {
    isHost: false,
    room: {
      status: "open",
      code: "AB3K9Q",
      me: { id: "listener-1", role: "listener" },
      currentHostParticipantId: "host-1",
      queue: [
        {
          id: "q1",
          position: 0,
          trackId: "t1",
          track: {
            id: "t1",
            title: "Now Playing",
            artistName: "Artist",
            duration: 180,
            coverObjectKey: null,
            hasAudio: true,
          },
          addedByParticipantId: "host-1",
          addedByDisplayName: "Host",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      playback: { isPlaying: true, currentIndex: 0, currentTrackId: "t1" },
    },
  };
}

function mockVisualViewport(height: number, offsetTop = 0) {
  const vv = Object.assign(new EventTarget(), { height, offsetTop, scale: 1 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
  return vv;
}

test("puts the search dock below recents and keeps it above an overlaying keyboard", async () => {
  localStorage.setItem(
    "music-library:recent-searches",
    JSON.stringify(["newest", "middle", "oldest"]),
  );
  // Android resizes the layout viewport: the gap stays small and the overlay is untouched.
  const vv = mockVisualViewport(window.innerHeight - 40);
  try {
    const { unmount } = renderSearch("/search");
    const input = await screen.findByPlaceholderText(/what do you want to listen to/i);
    const surface = overlay();
    expect(surface.style.height).toBe("");
    expect(surface.style.top).toBe("");

    const dock = screen.getByRole("search", { name: "Search music library" });
    expect(dock).toHaveClass("pb-[max(env(safe-area-inset-bottom),0.5rem)]");
    const scope = screen.getByRole("group", { name: "Search scope" });
    const type = screen.getByRole("group", { name: "Result type" });
    for (const el of [scope, type, input]) expect(dock).toContainElement(el);

    // Mobile DOM order equals visual order: recents, scope row, type row, input row.
    const recents = screen.getByRole("list", { name: "Recent searches, newest last" });
    const following = (a: Node, b: Node) =>
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    following(recents, scope);
    following(scope, type);
    following(type, input);
    expect(Array.from(recents.querySelectorAll("li"), (li) => li.textContent?.trim())).toEqual([
      "oldest",
      "middle",
      "newest",
    ]);
    expect(screen.queryByText(/search for tracks, albums, artists/i)).not.toBeInTheDocument();

    // Pills toggle aria-pressed through the existing handlers and accessible names.
    const allTracks = screen.getByRole("button", { name: "Search all tracks" });
    const myLibrary = screen.getByRole("button", { name: "Search my library" });
    expect(allTracks).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(myLibrary);
    expect(myLibrary).toHaveAttribute("aria-pressed", "true");
    expect(allTracks).toHaveAttribute("aria-pressed", "false");
    const albums = screen.getByRole("button", { name: "Filter by albums" });
    fireEvent.click(albums);
    expect(albums).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Filter by all" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    for (const button of [...dock.querySelectorAll("button")]) {
      expect(button).toHaveAttribute("type", "button");
    }

    // Pinch zoom shrinks the visual viewport too, but it is not a keyboard.
    act(() => {
      vv.height = 400;
      vv.scale = 2;
      vv.dispatchEvent(new Event("resize"));
    });
    expect(surface.style.height).toBe("");

    // iOS keyboard overlays the page: pin the overlay to the visual viewport.
    act(() => {
      vv.scale = 1;
      vv.offsetTop = 20;
      vv.dispatchEvent(new Event("resize"));
    });
    expect(surface.style.height).toBe("400px");
    expect(surface.style.top).toBe("20px");
    expect(surface.style.bottom).toBe("auto");
    expect(dock).toHaveClass("pb-2");

    // Removing every recent restores the centered empty state.
    for (const q of ["oldest", "middle", "newest"]) {
      fireEvent.click(
        await screen.findByRole("button", { name: `Remove "${q}" from recent searches` }),
      );
    }
    expect(screen.getByText(/search for tracks, albums, artists/i)).toBeInTheDocument();
    unmount();

    // With the listener room bar, the clearance already holds the safe-area inset.
    act(() => {
      vv.height = window.innerHeight;
      vv.offsetTop = 0;
    });
    mockParty = listenerParty();
    renderSearch("/search");
    await screen.findByPlaceholderText(/what do you want to listen to/i);
    expect(overlay().style.bottom).toBe(ROOM_BAR_CLEARANCE);
    const roomDock = screen.getByRole("search", { name: "Search music library" });
    expect(roomDock).toHaveClass("pb-2");
    expect(roomDock.className).not.toMatch(/safe-area/);
  } finally {
    Reflect.deleteProperty(window, "visualViewport");
  }
});

test("at md and up lists recents newest first, opens at the top, and centers the empty state", async () => {
  localStorage.setItem(
    "music-library:recent-searches",
    JSON.stringify(["newest", "middle", "oldest"]),
  );
  const listeners = new Set<() => void>();
  const mql = {
    matches: true,
    media: "(min-width: 48rem)",
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  const original = window.matchMedia;
  window.matchMedia = (() => mql) as unknown as typeof window.matchMedia;
  try {
    renderSearch("/search");
    await screen.findByPlaceholderText(/what do you want to listen to/i);
    const recents = screen.getByRole("list", { name: "Recent searches" });
    const rows = () => Array.from(recents.querySelectorAll("li"), (li) => li.textContent?.trim());
    expect(rows()).toEqual(["newest", "middle", "oldest"]);
    const body = overlay().querySelector(".overflow-y-auto");
    expect(body?.scrollTop).toBe(0);

    // Dropping below md flips to oldest first so the newest sits by the dock.
    act(() => {
      mql.matches = false;
      for (const fn of listeners) fn();
    });
    expect(screen.getByRole("list", { name: "Recent searches, newest last" })).toBe(recents);
    expect(rows()).toEqual(["oldest", "middle", "newest"]);

    for (const q of ["oldest", "middle", "newest"]) {
      fireEvent.click(screen.getByRole("button", { name: `Remove "${q}" from recent searches` }));
    }
    const empty = screen.getByText(/search for tracks, albums, artists/i).parentElement;
    expect(empty).toHaveClass("flex-1", "justify-center", "items-center");
  } finally {
    window.matchMedia = original;
  }
});

function captureResizeObserver() {
  const callbacks: Array<() => void> = [];
  const original = globalThis.ResizeObserver;
  class CapturingResizeObserver {
    constructor(callback: () => void) {
      callbacks.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", CapturingResizeObserver);
  return {
    resize: () => act(() => callbacks.forEach((fn) => fn())),
    restore: () => vi.stubGlobal("ResizeObserver", original),
  };
}

function bodyScroller() {
  const body = overlay().querySelector<HTMLElement>(".overflow-y-auto");
  if (!body) throw new Error("search body scroller not found");
  return body;
}

test("below md keeps the newest recent by the dock when the body shrinks without a keyboard box", async () => {
  localStorage.setItem(
    "music-library:recent-searches",
    JSON.stringify(Array.from({ length: 8 }, (_, i) => `recent ${i}`)),
  );
  // Android resizes the layout viewport: no keyboard box, the body just gets shorter.
  const observer = captureResizeObserver();
  try {
    renderSearch("/search");
    await screen.findByPlaceholderText(/what do you want to listen to/i);
    const body = bodyScroller();
    body.scrollTop = 0;
    Object.defineProperty(body, "scrollHeight", { configurable: true, value: 400 });

    observer.resize();

    expect(body.scrollTop).toBe(400);
  } finally {
    observer.restore();
  }
});

test("typing a query after an overflowing recent list starts the results at the top", async () => {
  localStorage.setItem(
    "music-library:recent-searches",
    JSON.stringify(Array.from({ length: 8 }, (_, i) => `recent ${i}`)),
  );
  renderSearch("/search");
  const input = await screen.findByPlaceholderText(/what do you want to listen to/i);
  const body = bodyScroller();
  // The keyboard (or the opening pin) has scrolled recents to the end.
  body.scrollTop = 400;

  fireEvent.change(input, { target: { value: "love" } });
  expect(body.scrollTop).toBe(0);

  // Later result updates (as with load more) keep the scroll position.
  body.scrollTop = 50;
  expect(await screen.findByText("Love Album")).toBeInTheDocument();
  expect(body.scrollTop).toBe(50);
});
