/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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

vi.mock("#app/components/track-list-item.tsx", () => ({
  TrackListItem: ({ track }: { track: { title: string } }) => (
    <div role="listitem">{track.title}</div>
  ),
}));

const catalogTrack = {
  type: "track" as const,
  id: "track-catalog",
  title: "Catalog Song",
  artistName: "Tester",
  artistId: "artist-1",
  relevance: 1,
  audioFiles: [],
};

type YoutubeReply = (query: string) => unknown;

function youtubeRows(query: string, count = 10) {
  return Array.from({ length: count }, (_, i) => {
    const id = `vid${String(i).padStart(8, "0")}`;
    return {
      id,
      title: `${query} video ${i}`,
      artist: `Channel ${i}`,
      duration: 200 + i,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
      serviceUrl: `https://www.youtube.com/watch?v=${id}`,
      publishedAt: "2026-01-01T00:00:00Z",
    };
  });
}

const youtubeOk: YoutubeReply = (query) => ({
  status: "ok",
  results: youtubeRows(query),
  fetchedAt: new Date().toISOString(),
  fromCache: false,
});

type YoutubeAddReply = (videoId: string) => Response | Promise<Response>;

function renderSearch(
  initialEntry: string,
  options: {
    youtubeSearchAvailable?: boolean;
    youtube?: YoutubeReply;
    youtubeAdd?: YoutubeAddReply;
    catalog?: (query: string | null) => unknown[];
  } = {},
) {
  const urls: string[] = [];
  const youtubeUrls: string[] = [];
  const addedVideoIds: string[] = [];
  const addBodyKeys: string[][] = [];
  const router = createMemoryRouter(
    [
      {
        path: "/search",
        loader: () => ({
          playlists: [],
          youtubeSearchAvailable: options.youtubeSearchAvailable ?? false,
        }),
        HydrateFallback: () => null,
        Component: SearchPage,
      },
      {
        path: "/api/search",
        loader: ({ request }) => {
          urls.push(request.url);
          const query = new URL(request.url).searchParams.get("q");
          return {
            results: options.catalog
              ? options.catalog(query)
              : query === "love"
                ? [loveAlbum]
                : query === "abc"
                  ? [catalogTrack]
                  : [],
            pagination: { limit: 20, hasNext: false, nextCursor: null },
          };
        },
      },
      { path: "/rooms/:code", element: <p>Opened room</p> },
    ],
    { initialEntries: [initialEntry] },
  );

  // The page calls /api/youtube-search and /api/youtube-add with a plain fetch (not a
  // fetcher, so nothing is revalidated); answer them here and record every call.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/youtube-add" && init?.method === "POST") {
        const body = init.body as FormData;
        addBodyKeys.push([...body.keys()]);
        const videoId = String(body.get("videoId"));
        addedVideoIds.push(videoId);
        return (options.youtubeAdd ?? (() => Response.json({ status: "added" })))(videoId);
      }
      if (url.pathname !== "/api/youtube-search") throw new Error(`Unexpected fetch ${url}`);
      youtubeUrls.push(url.toString());
      const body = await (options.youtube ?? youtubeOk)(url.searchParams.get("q") ?? "");
      return Response.json(body);
    }),
  );

  const queryClient = new QueryClient();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { urls, youtubeUrls, addedVideoIds, addBodyKeys, router, queryClient, ...view };
}

function overlay() {
  return screen.getByTestId("search-overlay");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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

function youtubeToggle() {
  return screen.queryByRole("button", { name: "Include YouTube results" });
}

function youtubeSection() {
  return screen.queryByRole("region", { name: "From YouTube" });
}

async function typeAndWaitForCatalog(urls: string[], value: string) {
  const input = await screen.findByPlaceholderText(/what do you want to listen to/i);
  fireEvent.change(input, { target: { value } });
  await waitFor(() =>
    expect(urls.some((url) => new URL(url).searchParams.get("q") === value)).toBe(true),
  );
  return input;
}

/** Enter re-runs the catalog search through the URL; wait for it to settle. */
async function pressEnter(input: HTMLElement, urls: string[]) {
  const form = input.closest("form");
  if (!form) throw new Error("search form not found");
  const before = urls.length;
  fireEvent.submit(form);
  await waitFor(() => expect(urls.length).toBeGreaterThan(before));
}

test("the YouTube toggle shows only when the loader offers it, starts off, and hides in My Library", async () => {
  // Guest, downloads off or no key: the loader flag is false and there is no toggle.
  const first = renderSearch("/search");
  await screen.findByPlaceholderText(/what do you want to listen to/i);
  expect(youtubeToggle()).not.toBeInTheDocument();
  first.unmount();

  const { urls, youtubeUrls } = renderSearch("/search", { youtubeSearchAvailable: true });
  const toggle = await screen.findByRole("button", { name: "Include YouTube results" });
  expect(toggle).toHaveAttribute("aria-pressed", "false");
  // An add-on next to the scope pills, not one of them.
  expect(screen.getByRole("group", { name: "Search scope" })).not.toContainElement(toggle);
  expect(localStorage.length).toBe(0);

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent(/YouTube results on/i);
  expect(localStorage.length).toBe(0);

  // My Library: hidden, not disabled; nothing is sent while hidden.
  await typeAndWaitForCatalog(urls, "abc");
  expect(youtubeSection()).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Search my library" }));
  expect(youtubeToggle()).not.toBeInTheDocument();
  expect(youtubeSection()).not.toBeInTheDocument();
  await pressEnter(screen.getByPlaceholderText(/what do you want to listen to/i), urls);
  // The state survives the round trip.
  fireEvent.click(screen.getByRole("button", { name: "Search all tracks" }));
  expect(youtubeToggle()).toHaveAttribute("aria-pressed", "true");
  expect(youtubeUrls).toEqual([]);
});

test("with YouTube on, typing never searches YouTube; Enter shows up to 10 linked rows under All and Tracks only", async () => {
  const { urls, youtubeUrls } = renderSearch("/search", { youtubeSearchAvailable: true });
  fireEvent.click(await screen.findByRole("button", { name: "Include YouTube results" }));

  const input = await typeAndWaitForCatalog(urls, "abc");
  expect(await screen.findByText("Catalog Song")).toBeInTheDocument();
  const prompt = screen.getByRole("button", { name: /search youtube for “abc”/i });
  expect(youtubeSection()).toContainElement(prompt);
  expect(youtubeUrls).toEqual([]);

  await pressEnter(input, urls);
  expect(await screen.findByText("Catalog Song")).toBeInTheDocument();
  const section = await screen.findByRole("region", { name: "From YouTube" });
  const links = await within(section).findAllByRole("link", { name: /on youtube/i });
  expect(youtubeUrls).toHaveLength(1);
  expect(new URL(youtubeUrls[0]!).searchParams.get("q")).toBe("abc");
  expect(new URL(youtubeUrls[0]!).searchParams.has("refresh")).toBe(false);

  expect(links.length).toBeGreaterThan(0);
  expect(links.length).toBeLessThanOrEqual(10);
  for (const link of links) {
    expect(link.getAttribute("href")).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=/);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  expect(within(section).getByText("abc video 0")).toBeInTheDocument();
  expect(within(section).getByText("Channel 0")).toBeInTheDocument();

  // Enter again on the same query keeps the rows and sends no second YouTube request.
  await act(async () => {
    fireEvent.submit(input.closest("form")!);
  });
  expect(within(section).getByText("abc video 0")).toBeInTheDocument();
  expect(youtubeUrls).toHaveLength(1);
  // The server already dropped the catalog track: it shows once, as a catalog row.
  expect(screen.getAllByText("Catalog Song")).toHaveLength(1);
  // Catalog first, YouTube after.
  expect(
    screen.getByText("Catalog Song").compareDocumentPosition(section) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  // Tracks keeps the section; the other types never show it.
  fireEvent.click(screen.getByRole("button", { name: "Filter by tracks" }));
  expect(youtubeSection()).toBeInTheDocument();
  for (const type of ["albums", "artists", "playlists"]) {
    fireEvent.click(screen.getByRole("button", { name: `Filter by ${type}` }));
    expect(youtubeSection()).not.toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole("button", { name: "Filter by all" }));
  expect(await screen.findByRole("region", { name: "From YouTube" })).toBeInTheDocument();

  // Editing the input hides the old rows behind a prompt for the new text.
  fireEvent.change(input, { target: { value: "abcd" } });
  expect(screen.queryByText("abc video 0")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /search youtube for “abcd”/i })).toBeInTheDocument();
  // Retyping the submitted text brings them back without a new request.
  fireEvent.change(input, { target: { value: "ABC " } });
  expect(await screen.findByText("abc video 0")).toBeInTheDocument();

  // Refresh bypasses the cache.
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(youtubeUrls).toHaveLength(2));
  expect(new URL(youtubeUrls[1]!).searchParams.get("refresh")).toBe("1");
  expect(youtubeUrls.length).toBe(2);

  // Turning it off removes the section.
  fireEvent.click(screen.getByRole("button", { name: "Include YouTube results" }));
  expect(youtubeSection()).not.toBeInTheDocument();
});

test("the YouTube limit, error and empty states leave the catalog results in place", async () => {
  let reply: unknown = { status: "limit-reached", reason: "daily-cap" };
  const { urls, youtubeUrls } = renderSearch("/search", {
    youtubeSearchAvailable: true,
    youtube: () => reply,
  });
  fireEvent.click(await screen.findByRole("button", { name: "Include YouTube results" }));
  const input = await typeAndWaitForCatalog(urls, "abc");

  await pressEnter(input, urls);
  expect(await screen.findByText("Catalog Song")).toBeInTheDocument();
  expect(await screen.findByText("YouTube search limit reached, try later")).toBeInTheDocument();
  const limitLink = screen.getByRole("link", { name: /search “abc” on youtube/i });
  expect(limitLink).toHaveAttribute("href", "https://www.youtube.com/results?search_query=abc");
  expect(limitLink).toHaveAttribute("target", "_blank");
  expect(limitLink).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.getByText("Catalog Song")).toBeInTheDocument();
  expect(youtubeUrls).toHaveLength(1);

  // A recent click is an explicit submit; an error offers Try again.
  reply = { status: "unavailable" };
  fireEvent.change(input, { target: { value: "" } });
  fireEvent.click(await screen.findByRole("button", { name: "abc" }));
  expect(await screen.findByText("YouTube search is unavailable right now")).toBeInTheDocument();
  expect(youtubeUrls).toHaveLength(2);
  expect(await screen.findByText("Catalog Song")).toBeInTheDocument();

  reply = { status: "ok", results: [], fetchedAt: new Date().toISOString(), fromCache: true };
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("No YouTube results for “abc”.")).toBeInTheDocument();
  expect(youtubeUrls).toHaveLength(3);

  // No catalog hits: a compact line instead of the dead-end empty state.
  fireEvent.change(input, { target: { value: "nothing here" } });
  expect(await screen.findByText("Nothing in the catalog for “nothing here”.")).toBeInTheDocument();
  expect(screen.queryByText("No results found")).not.toBeInTheDocument();
});

test("adding a YouTube result: one request, failures can be retried, Added survives remounts, and a re-search shows it as a catalog track", async () => {
  const firstVideo = youtubeRows("abc")[0]!;
  let serverHasVideo = false;
  const addReplies: Array<() => Promise<Response>> = [
    async () => Response.json({ status: "unavailable" }, { status: 503 }),
    async () => {
      throw new TypeError("network down");
    },
  ];
  let resolveAdd: (response: Response) => void = () => {};
  let catalogHasVideo = false;
  const { urls, youtubeUrls, addedVideoIds, addBodyKeys, queryClient } = renderSearch("/search", {
    youtubeSearchAvailable: true,
    // Once added, the catalog has the track and YouTube's list drops it (server dedupe).
    catalog: (q) =>
      q === "abc"
        ? [
            catalogTrack,
            ...(catalogHasVideo
              ? [{ ...catalogTrack, id: "track-added", title: firstVideo.title }]
              : []),
          ]
        : [],
    youtube: (q) => ({
      ...(youtubeOk(q) as object),
      results: youtubeRows(q).filter((video) => !serverHasVideo || video.id !== firstVideo.id),
    }),
    youtubeAdd: () =>
      addReplies.shift()?.() ??
      new Promise<Response>((resolve) => {
        resolveAdd = resolve;
      }),
  });
  // The library list cache (gh-841) is dropped only after a successful add.
  const removeQueries = vi.spyOn(queryClient, "removeQueries");
  fireEvent.click(await screen.findByRole("button", { name: "Include YouTube results" }));
  const input = await typeAndWaitForCatalog(urls, "abc");
  await pressEnter(input, urls);
  const section = await screen.findByRole("region", { name: "From YouTube" });
  const row = () =>
    within(section)
      .getByRole("link", { name: `Open “${firstVideo.title}” on YouTube (opens in a new tab)` })
      .closest("li")!;
  await within(section).findByText(firstVideo.title);
  const addButton = () => within(row()).getByRole("button");
  expect(addButton()).toHaveAccessibleName(`Add “${firstVideo.title}” to my library`);
  expect(addButton()).toHaveTextContent("Add");

  // A server refusal and a network error both leave the row addable with an alert.
  fireEvent.click(addButton());
  expect(await within(row()).findByRole("alert")).toBeInTheDocument();
  expect(addButton()).toBeEnabled();
  expect(addButton()).toHaveTextContent("Try again");
  expect(addButton()).toHaveAccessibleName(/add/i);
  fireEvent.click(addButton());
  await waitFor(() => expect(addedVideoIds).toHaveLength(2));
  expect(await within(row()).findByRole("alert")).toBeInTheDocument();
  expect(addButton()).toBeEnabled();

  // A double click sends one request; the button is disabled while it runs.
  fireEvent.click(addButton());
  fireEvent.click(addButton());
  expect(addButton()).toBeDisabled();
  expect(addButton()).toHaveTextContent("Adding…");
  expect(within(row()).queryByRole("alert")).not.toBeInTheDocument();
  expect(addedVideoIds).toEqual([firstVideo.id, firstVideo.id, firstVideo.id]);
  // The link to YouTube stays usable throughout.
  expect(within(row()).getByRole("link")).toHaveAttribute("href", firstVideo.serviceUrl);

  serverHasVideo = true;
  expect(removeQueries).not.toHaveBeenCalled();
  await act(async () => resolveAdd(Response.json({ status: "added" })));
  expect(within(row()).getByRole("status")).toHaveTextContent("Added · audio processing");
  expect(removeQueries).toHaveBeenCalledWith({ queryKey: ["user-tracks"] });
  expect(within(row()).queryByRole("button")).not.toBeInTheDocument();
  // It stays in the YouTube section until the next submit.
  expect(within(section).getByText(firstVideo.title)).toBeInTheDocument();

  // Editing the query away and back remounts the rows; Added is kept, nothing is re-sent.
  fireEvent.change(input, { target: { value: "abcd" } });
  expect(screen.queryByText(firstVideo.title)).not.toBeInTheDocument();
  const beforeRetype = urls.length;
  fireEvent.change(input, { target: { value: "abc" } });
  expect(await within(row()).findByRole("status")).toHaveTextContent("Added · audio processing");
  expect(within(row()).queryByRole("button")).not.toBeInTheDocument();
  expect(youtubeUrls).toHaveLength(1);
  // Let the retype's debounced catalog search settle before the catalog gains the track.
  await waitFor(() => expect(urls.length).toBeGreaterThan(beforeRetype), { timeout: 2000 });
  catalogHasVideo = true;

  // Enter on the unchanged query (no edit before it) re-runs the catalog search and
  // re-asks YouTube (no refresh); the video is now a
  // catalog track and no longer a YouTube row.
  await pressEnter(input, urls);
  await waitFor(() => expect(youtubeUrls).toHaveLength(2));
  expect(new URL(youtubeUrls[1]!).searchParams.has("refresh")).toBe(false);
  const ytSection = await screen.findByRole("region", { name: "From YouTube" });
  await waitFor(() =>
    expect(within(ytSection).queryByText(firstVideo.title)).not.toBeInTheDocument(),
  );
  // Exactly one copy, and it is the catalog row (outside the YouTube section).
  const catalogCopy = await screen.findByText(firstVideo.title);
  expect(screen.getAllByText(firstVideo.title)).toHaveLength(1);
  expect(ytSection).not.toContainElement(catalogCopy);
  expect(addedVideoIds).toHaveLength(3);
  // Only the video id is sent; metadata stays server-side.
  expect(addBodyKeys).toEqual([["videoId"], ["videoId"], ["videoId"]]);
});

/**
 * YouTube on, "abc" submitted, first row added. Like the server, the catalog lists the
 * added video from then on (FTS trigger) and YouTube's list drops it (catalog dedupe).
 */
async function searchAndAddFirstVideo(options: { youtube?: YoutubeReply } = {}) {
  const firstVideo = youtubeRows("abc")[0]!;
  let added = false;
  const rendered = renderSearch("/search", {
    youtubeSearchAvailable: true,
    catalog: (q) =>
      q === "abc"
        ? [
            catalogTrack,
            ...(added ? [{ ...catalogTrack, id: "track-added", title: firstVideo.title }] : []),
          ]
        : [],
    youtube: (q) =>
      options.youtube?.(q) ?? {
        ...(youtubeOk(q) as object),
        results: youtubeRows(q).filter((video) => !added || video.id !== firstVideo.id),
      },
    youtubeAdd: () => {
      added = true;
      return Response.json({ status: "added" });
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Include YouTube results" }));
  const input = await typeAndWaitForCatalog(rendered.urls, "abc");
  await pressEnter(input, rendered.urls);
  const section = await screen.findByRole("region", { name: "From YouTube" });
  await within(section).findByText(firstVideo.title);
  fireEvent.click(
    within(section).getByRole("button", { name: `Add “${firstVideo.title}” to my library` }),
  );
  expect(await within(section).findByRole("status")).toHaveTextContent("Added · audio processing");
  return { ...rendered, input, firstVideo };
}

/** The title shows exactly once, as a catalog row outside the YouTube section. */
async function expectOnlyInCatalog(title: string) {
  // One waitFor for both: until the catalog reply renders, the title is shown once but
  // still as the YouTube row, so checking the section afterwards would race it.
  await waitFor(() => {
    expect(screen.getAllByText(title)).toHaveLength(1);
    const section = screen.queryByRole("region", { name: "From YouTube" });
    if (section) expect(within(section).queryByText(title)).not.toBeInTheDocument();
  });
}

test("Refresh after an add re-runs the catalog search, so the added track shows once, in the catalog", async () => {
  const { urls, youtubeUrls, firstVideo } = await searchAndAddFirstVideo();
  const beforeRefresh = urls.length;
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(youtubeUrls).toHaveLength(2));
  expect(new URL(youtubeUrls[1]!).searchParams.get("refresh")).toBe("1");
  await waitFor(() => expect(urls.length).toBeGreaterThan(beforeRefresh));
  await expectOnlyInCatalog(firstVideo.title);
});

test("a Refresh after an add that hits the limit still shows the added track in the catalog", async () => {
  let calls = 0;
  const { urls, youtubeUrls, firstVideo } = await searchAndAddFirstVideo({
    youtube: (q) => (++calls === 1 ? youtubeOk(q) : { status: "limit-reached" }),
  });
  const beforeRefresh = urls.length;
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(youtubeUrls).toHaveLength(2));
  await waitFor(() => expect(urls.length).toBeGreaterThan(beforeRefresh));
  await expectOnlyInCatalog(firstVideo.title);
});

test("a catalog reload after an add (type filter, query edited away and back) drops the added row from YouTube", async () => {
  const { urls, youtubeUrls, input, firstVideo } = await searchAndAddFirstVideo();

  // All → Tracks reloads only the catalog; the held YouTube rows must not repeat the track.
  const beforeType = urls.length;
  fireEvent.click(screen.getByRole("button", { name: "Filter by tracks" }));
  await waitFor(() => expect(urls.length).toBeGreaterThan(beforeType), { timeout: 2000 });
  await expectOnlyInCatalog(firstVideo.title);
  // The other YouTube rows are still there, and YouTube was not asked again.
  const section = screen.getByRole("region", { name: "From YouTube" });
  expect(within(section).getByText("abc video 1")).toBeInTheDocument();
  expect(youtubeUrls).toHaveLength(1);

  // Editing away and back also reloads only the catalog.
  fireEvent.change(input, { target: { value: "abcd" } });
  const beforeRetype = urls.length;
  fireEvent.change(input, { target: { value: "abc" } });
  await waitFor(() => expect(urls.length).toBeGreaterThan(beforeRetype), { timeout: 2000 });
  await expectOnlyInCatalog(firstVideo.title);
  expect(youtubeUrls).toHaveLength(1);
});
