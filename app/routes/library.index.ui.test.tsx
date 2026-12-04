/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import LibraryIndexRoute from "./library.index.tsx";

vi.mock("#app/components/track-list-item", () => ({
  TrackListItem: ({ track }: { track: { title: string } }) => <div>{track.title}</div>,
}));

vi.mock("#app/components/bulk-edit-dialog", () => ({
  BulkEditDialog: () => null,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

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

function renderLibrary(loaderData: Record<string, unknown>, url = "/library") {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
        staleTime: Infinity,
      },
    },
  });
  const router = createMemoryRouter(
    [
      {
        path: "/library",
        element: <LibraryIndexRoute loaderData={loaderData as never} />,
      },
    ],
    { initialEntries: [url] },
  );

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const baseLoaderData = {
  userTracks: [],
  pagination: { hasNext: false, nextCursor: null, limit: 50 },
  hasAudioOnly: false,
  sort: "dateAdded",
  direction: "desc",
  playlists: [],
  isCurator: false,
  genreId: null,
  genre: null,
};

test("shows an empty state when the genre filter matches no library tracks", async () => {
  renderLibrary({
    ...baseLoaderData,
    genreId: "genre-jazz",
    genre: { id: "genre-jazz", name: "Jazz" },
  });

  expect(
    await screen.findByRole("heading", { name: "No tracks tagged with Jazz" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Nothing here yet." })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Clear filter" })).toHaveAttribute("href", "/library");
});

test("says the genre filter matches nothing when the genre id is unknown", async () => {
  renderLibrary(
    {
      ...baseLoaderData,
      genreId: "missing-genre",
      genre: null,
    },
    "/library?hasAudio=1&genre=missing-genre",
  );

  expect(
    await screen.findByRole("heading", { name: "No tracks match this genre" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Clear filter" })).toHaveAttribute(
    "href",
    "/library?hasAudio=1",
  );
});

test("shows one calm line and one primary action when the library is empty", async () => {
  renderLibrary(baseLoaderData);

  expect(await screen.findByRole("heading", { name: "Nothing here yet." })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Find music" })).toHaveAttribute("href", "/discover");
  expect(screen.queryByRole("link", { name: "Clear filter" })).not.toBeInTheDocument();
  // No illustration next to the line.
  const empty = screen.getByRole("heading", { name: "Nothing here yet." }).parentElement!;
  expect(empty.querySelector("svg, img")).toBeNull();
});

test("names the active genre when matching tracks are shown", async () => {
  renderLibrary({
    ...baseLoaderData,
    genreId: "genre-jazz",
    genre: { id: "genre-jazz", name: "Jazz" },
    userTracks: [
      {
        id: "ut-1",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        track: {
          id: "track-1",
          title: "Kind of Blue",
          artist: { id: "artist-1", name: "Miles Davis" },
          duration: 180,
          coverImage: null,
          serviceUrl: null,
          audioFiles: [],
        },
      },
    ],
  });

  expect(await screen.findByText(/Showing tracks tagged with/)).toBeInTheDocument();
  expect(screen.getByText("Jazz")).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "No tracks tagged with Jazz" }),
  ).not.toBeInTheDocument();
});

function libraryUserTrack(id: string, title: string) {
  return {
    id: `ut-${id}`,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    track: {
      id,
      title,
      artist: { id: "artist-1", name: "Miles Davis" },
      duration: 180,
      coverImage: null,
      serviceUrl: null,
      audioFiles: [],
    },
  };
}

test("surfaces an error when the user-tracks API fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: "Server error" }),
    }),
  );

  renderLibrary(baseLoaderData, "/library?sort=mostPlayedMonth");

  const message = await screen.findByTestId("page-error");
  expect(message).toHaveAttribute("role", "status");
  expect(message).toHaveTextContent("Try again");
  // No error codes or server text leak into the page.
  expect(message).not.toHaveTextContent(/500|Server error/);

  // Retry asks for the data again and keeps the page usable.
  const fetchMock = vi.mocked(fetch);
  const callsBefore = fetchMock.mock.calls.length;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore));
});

test("scrolls library tracks with the page and keeps row spacing at the real row height", async () => {
  renderLibrary({
    ...baseLoaderData,
    userTracks: [
      libraryUserTrack("track-1", "Kind of Blue"),
      libraryUserTrack("track-2", "So What"),
    ],
  });

  const list = await screen.findByTestId("library-track-list");
  expect(list.querySelector("[data-radix-scroll-area-viewport]")).toBeNull();

  const first = list.querySelector<HTMLElement>("[data-index='1']");
  const second = list.querySelector<HTMLElement>("[data-index='2']");
  expect(first?.style.transform).toBe("translateY(64px)");
  expect(second?.style.transform).toBe("translateY(144px)");
  expect(
    list.querySelector<HTMLElement>("[data-testid='library-virtual-spacer']")?.style.height,
  ).toBe("224px");
});
