/**
 * @vitest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  formatPlayedAgo,
  PlaylistsStrip,
  type ProfileRecentItem,
  RecentlyPlayedProfileStrip,
  TopArtistsStrip,
} from "./profile-strips.tsx";

const player = vi.hoisted(() => ({
  currentTrack: null as { id: string } | null,
  isPlaying: false,
  isBuffering: false,
  pauseTrack: vi.fn(),
  resumeTrack: vi.fn(),
  playPlaylist: vi.fn(),
  playUserPlaylist: vi.fn(),
}));

vi.mock("#app/components/audio-player-provider.tsx", () => ({
  useAudioPlayer: () => player,
}));

beforeAll(() => {
  // PlaylistCard reads useIsMobile.
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: true,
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

beforeEach(() => {
  player.currentTrack = null;
  player.isPlaying = false;
  player.pauseTrack.mockClear();
  player.resumeTrack.mockClear();
  player.playPlaylist.mockClear();
  player.playUserPlaylist.mockClear();
});

function renderInRouter(element: ReactNode) {
  const router = createMemoryRouter([{ path: "/users/:username", element }], {
    initialEntries: ["/users/kody"],
  });
  return render(<RouterProvider router={router} />);
}

const NOW = Date.parse("2026-12-10T12:00:00Z");

function recentItem(
  n: number,
  {
    playable = true,
    archiving,
    playedAt = new Date(NOW - n * 3_600_000),
  }: { playable?: boolean; archiving?: boolean; playedAt?: Date } = {},
): ProfileRecentItem {
  return {
    playedAt,
    playable,
    ...(archiving ? { archiving } : {}),
    track: {
      id: `track-${n}`,
      title: `Song ${n}`,
      duration: 200,
      serviceUrl: null,
      artist: { id: `artist-${n}`, name: `Artist ${n}` },
      coverImage: null,
      service: null,
      audioFiles: playable ? [{ id: `af-${n}`, format: "mp3", objectKey: `audio/${n}.mp3` }] : [],
    },
  };
}

test("top artists link to the artist page with a round cover, name and plays", () => {
  const { container } = renderInRouter(
    <TopArtistsStrip
      artists={[
        {
          count: 12,
          artist: {
            id: "a1",
            name: "A Very Long Artist Name That Wraps",
            imageUrl: "artists/a1.jpg",
          },
        },
        { count: 1, artist: { id: "a2", name: "Solo", imageUrl: null } },
      ]}
    />,
  );

  const list = screen.getByRole("list");
  expect(list.className).toMatch(/overflow-x-auto/);
  const links = within(list).getAllByRole("link");
  expect(links.map((link) => link.getAttribute("href"))).toEqual(["/artists/a1", "/artists/a2"]);
  expect(links[0]).toHaveTextContent("A Very Long Artist Name That Wraps");
  expect(links[0]).toHaveTextContent("12 plays");
  expect(links[1]).toHaveTextContent("1 play");
  // Real artwork goes through the image proxy; an artist without one gets only the generated cover.
  const images = Array.from(container.querySelectorAll("img"));
  expect(
    images.filter((img) => img.getAttribute("src")?.startsWith("/resources/images")),
  ).toHaveLength(1);
  expect(images.filter((img) => img.getAttribute("src")?.startsWith("data:"))).toHaveLength(2);
});

test("recent cards play for a viewer who may play them and link otherwise", async () => {
  const user = userEvent.setup();
  const items = [
    recentItem(1),
    recentItem(2, { playable: false }),
    recentItem(3),
    recentItem(4, { playable: false, archiving: true }),
  ];
  renderInRouter(<RecentlyPlayedProfileStrip items={items} now={NOW} />);

  // Playable: a button with an always-visible play badge.
  const play = screen.getByRole("button", { name: "Play Song 3 by Artist 3, 3 h ago" });
  expect(within(play).getByTestId("recent-play-badge")).toBeInTheDocument();
  expect(play).toHaveTextContent("Artist 3 · 3 h ago");
  await user.click(play);
  expect(player.playPlaylist).toHaveBeenCalledWith(
    [items[0]!.track, items[2]!.track],
    { type: "music" },
    1,
  );

  // Not playable: a link to the track page with no play control.
  const link = screen.getByRole("link", { name: "Song 2 by Artist 2, 2 h ago" });
  expect(link).toHaveAttribute("href", "/library/track-2");
  expect(within(link).queryByTestId("recent-play-badge")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /song 2/i })).not.toBeInTheDocument();
  expect(within(link).queryByText("Archiving")).not.toBeInTheDocument();

  // The owner's archiving flag shows a badge; it is still a link.
  const archiving = screen.getByRole("link", { name: "Song 4 by Artist 4, 4 h ago, Archiving" });
  expect(archiving).toHaveAttribute("href", "/library/track-4");
  expect(within(archiving).getByText("Archiving")).toBeInTheDocument();
  expect(screen.getAllByText("Archiving")).toHaveLength(1);
});

test("the current recent card pauses and resumes", async () => {
  const user = userEvent.setup();
  player.currentTrack = { id: "track-1" };
  player.isPlaying = true;
  const { unmount } = renderInRouter(
    <RecentlyPlayedProfileStrip items={[recentItem(1)]} now={NOW} />,
  );

  const pause = screen.getByRole("button", {
    name: "Pause Song 1 by Artist 1, 1 h ago, Now playing",
  });
  expect(screen.getByTestId("now-playing-bars")).toHaveAttribute("data-playing", "true");
  await user.click(pause);
  expect(player.pauseTrack).toHaveBeenCalledTimes(1);

  unmount();
  player.isPlaying = false;
  renderInRouter(<RecentlyPlayedProfileStrip items={[recentItem(1)]} now={NOW} />);
  await user.click(
    screen.getByRole("button", { name: "Play Song 1 by Artist 1, 1 h ago, Now playing" }),
  );
  expect(player.resumeTrack).toHaveBeenCalledTimes(1);
  expect(player.playPlaylist).not.toHaveBeenCalled();
});

test("played labels are relative, then a fixed en-US UTC date", () => {
  const ago = (ms: number) => formatPlayedAgo(new Date(NOW - ms), NOW);
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  expect(ago(20_000)).toBe("Just now");
  expect(ago(12 * min)).toBe("12 min ago");
  expect(ago(3 * hour)).toBe("3 h ago");
  expect(ago(30 * hour)).toBe("Yesterday");
  expect(ago(4 * day)).toBe("4 days ago");
  expect(formatPlayedAgo("2026-11-03T23:30:00Z", NOW)).toBe("Nov 3");
});

test("playlist cards link to the playlist with cover, title and track count, no play button", () => {
  const { container } = renderInRouter(
    <PlaylistsStrip
      playlists={[
        {
          id: "p1",
          title: "Road Trip",
          trackCount: 12,
          createdAt: new Date("2026-01-01T00:00:00Z"),
          updatedAt: new Date("2026-02-01T00:00:00Z"),
          tracks: [
            {
              id: "t1",
              title: "Song",
              duration: 100,
              artist: { id: "a", name: "Artist" },
              coverImage: { objectKey: "covers/t1.jpg" },
            },
          ],
        },
        {
          id: "p2",
          title: "Empty",
          trackCount: 0,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          tracks: [],
        },
      ]}
    />,
  );

  const cards = screen.getAllByTestId("playlist-card");
  expect(cards.map((card) => card.getAttribute("href"))).toEqual([
    "/playlists/p1",
    "/playlists/p2",
  ]);
  expect(cards[0]).toHaveAttribute("data-variant", "grid");
  expect(within(cards[0]!).getByRole("heading", { name: "Road Trip" })).toBeInTheDocument();
  expect(cards[0]).toHaveTextContent("12 tracks");
  expect(cards[1]).toHaveTextContent("0 tracks");
  expect(container.querySelector("img")).not.toBeNull();
  // A visitor cannot play another listener's playlist from here.
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
