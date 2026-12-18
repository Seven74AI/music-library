/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLoaderData } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type HomeRecentTrack } from "#app/utils/home.server.ts";
import { HomeRecentTrackRow } from "./home-recent-track-row.tsx";

const mockPlayPlaylist = vi.fn();

vi.mock("#app/components/audio-player-provider.tsx", () => ({
  useAudioPlayer: () => ({
    currentTrack: null,
    currentIndex: 0,
    playPlaylist: mockPlayPlaylist,
  }),
}));

type MakeTrackOverrides = Omit<Partial<HomeRecentTrack>, "track"> & {
  track?: Partial<HomeRecentTrack["track"]>;
};

const makeTrack = (overrides: MakeTrackOverrides = {}): HomeRecentTrack => {
  const { track: trackOverrides, ...userTrackOverrides } = overrides;

  return {
    id: "user-track-1",
    createdAt: new Date("2024-01-01"),
    track: {
      id: "track-1",
      title: "Midnight City",
      duration: 245,
      serviceUrl: "https://youtube.com/watch?v=test",
      artist: { id: "artist-1", name: "M83" },
      coverImage: { objectKey: "covers/midnight-city.jpg" },
      service: { name: "youtube", displayName: "YouTube", logoUrl: null },
      audioFiles: [{ id: "af-1", format: "mp3", objectKey: "audio/midnight.mp3" }],
      ...trackOverrides,
    },
    ...userTrackOverrides,
  };
};

let visibility: DocumentVisibilityState = "visible";

beforeEach(() => {
  mockPlayPlaylist.mockClear();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function RowFromLoader() {
  const { recentTracks } = useLoaderData() as { recentTracks: HomeRecentTrack[] };
  return <HomeRecentTrackRow recentTracks={recentTracks} />;
}

/** Renders the row under a data router whose loader serves `getTracks()` on every load. */
function renderRow(getTracks: () => HomeRecentTrack[]) {
  const loader = vi.fn(() => ({ recentTracks: getTracks() }));
  const router = createMemoryRouter([
    { path: "/", loader, element: <RowFromLoader />, HydrateFallback: () => null },
  ]);
  const queryClient = new QueryClient();
  const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { loader, invalidateQueries };
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Drains real macrotasks so a poll's fetch → revalidate chain settles. Only `setInterval` is
 * faked, so Testing Library's `waitFor` cannot re-check on its own interval and would miss a
 * revalidation that changes nothing in the DOM.
 */
async function flush() {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

async function tick() {
  await act(async () => {
    vi.advanceTimersByTime(15_000);
  });
  await flush();
}

test("shows empty state when there are no tracks", async () => {
  renderRow(() => []);

  expect(await screen.findByText("No tracks yet")).toBeInTheDocument();
});

test("renders track title and artist in compact cards, without polling when all have audio", async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  renderRow(() => [
    makeTrack(),
    makeTrack({
      id: "user-track-2",
      track: {
        id: "track-2",
        title: "La Femme d'argent",
        artist: { id: "artist-2", name: "Air" },
      },
    }),
  ]);

  expect(await screen.findByText("Midnight City")).toBeInTheDocument();
  expect(screen.getByText("M83")).toBeInTheDocument();
  expect(screen.getByText("La Femme d'argent")).toBeInTheDocument();
  expect(screen.getByText("Air")).toBeInTheDocument();

  await tick();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("plays the visible strip in display order when a card is clicked", async () => {
  const user = userEvent.setup();
  const first = makeTrack();
  const second = makeTrack({
    id: "user-track-2",
    track: {
      id: "track-2",
      title: "La Femme d'argent",
      artist: { id: "artist-2", name: "Air" },
      audioFiles: [{ id: "af-2", format: "mp3", objectKey: "audio/air.mp3" }],
    },
  });
  const archiving = makeTrack({
    id: "user-track-3",
    track: {
      id: "track-3",
      title: "Still Archiving",
      artist: { id: "artist-3", name: "Wait" },
      audioFiles: [],
    },
  });

  renderRow(() => [first, archiving, second]);

  await user.click(await screen.findByRole("button", { name: /la femme d'argent/i }));

  expect(mockPlayPlaylist).toHaveBeenCalledWith(
    [first.track, second.track],
    { type: "library" },
    1,
  );
});

test("does not play tracks that are still archiving", async () => {
  const user = userEvent.setup();

  renderRow(() => [makeTrack({ track: { audioFiles: [] } })]);

  const card = await screen.findByRole("button", { name: /midnight city/i });
  expect(card).toBeDisabled();

  await user.click(card);
  expect(mockPlayPlaylist).not.toHaveBeenCalled();
});

test("an archiving card becomes playable once its archive job completes, then polling stops", async () => {
  let recentTracks = [makeTrack({ track: { id: "track-completes", audioFiles: [] } })];
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  visibility = "hidden";

  const { loader, invalidateQueries } = renderRow(() => recentTracks);
  expect(await screen.findByRole("button", { name: /\(archiving\)/ })).toBeDisabled();

  // Hidden page: no request.
  await tick();
  expect(fetchMock).not.toHaveBeenCalled();

  // Becoming visible checks right away; still processing means no reload.
  fetchMock.mockResolvedValueOnce(jsonResponse({ audioProcessing: true }));
  visibility = "visible";
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await flush();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    "/resources/track-audio-status?trackId=track-completes",
  );

  // A network error changes nothing.
  fetchMock.mockRejectedValueOnce(new TypeError("offline"));
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(loader).toHaveBeenCalledTimes(1);
  expect(invalidateQueries).not.toHaveBeenCalled();

  // The job completes: one loader reload, My Library's snapshot invalidated, card playable.
  recentTracks = [makeTrack({ track: { id: "track-completes" } })];
  fetchMock.mockResolvedValueOnce(jsonResponse({ audioProcessing: false }));
  await tick();
  expect(loader).toHaveBeenCalledTimes(2);
  expect(invalidateQueries).toHaveBeenCalledTimes(1);
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["user-tracks"] });
  const card = await screen.findByRole("button", { name: "Midnight City by M83" });
  expect(card).toBeEnabled();

  await tick();
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

test("a track whose job failed revalidates once and is not polled again", async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ audioProcessing: false }));
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });

  const failedTrack = () => [makeTrack({ track: { id: "track-failed", audioFiles: [] } })];
  const { loader, invalidateQueries } = renderRow(failedTrack);
  await screen.findByRole("button", { name: /\(archiving\)/ });

  await tick();
  expect(loader).toHaveBeenCalledTimes(2);
  expect(invalidateQueries).toHaveBeenCalledTimes(1);

  await tick();
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(loader).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: /\(archiving\)/ })).toBeDisabled();

  // Another Home visit (remount) neither polls nor revalidates that track again.
  cleanup();
  const remount = renderRow(failedTrack);
  await screen.findByRole("button", { name: /\(archiving\)/ });
  await tick();
  await tick();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(remount.loader).toHaveBeenCalledTimes(1);
  expect(remount.invalidateQueries).not.toHaveBeenCalled();
});
