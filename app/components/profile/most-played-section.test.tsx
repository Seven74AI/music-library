/**
 * @vitest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import {
  type MostPlayedData,
  type MostPlayedRow,
  MostPlayedSection,
} from "./most-played-section.tsx";

const player = vi.hoisted(() => ({
  currentTrack: null as { id: string } | null,
  isPlaying: false,
  isBuffering: false,
  pauseTrack: vi.fn(),
  resumeTrack: vi.fn(),
  playPlaylist: vi.fn(),
}));

vi.mock("#app/components/audio-player-provider.tsx", () => ({
  useAudioPlayer: () => player,
}));

beforeEach(() => {
  player.currentTrack = null;
  player.isPlaying = false;
  player.pauseTrack.mockClear();
  player.resumeTrack.mockClear();
  player.playPlaylist.mockClear();
});

function makeRow(
  n: number,
  { playable = true, title }: { playable?: boolean; title?: string } = {},
): MostPlayedRow {
  return {
    count: 11 - n,
    playable,
    track: {
      id: `track-${n}`,
      title: title ?? `Song ${n}`,
      duration: 200,
      serviceUrl: null,
      artist: { id: `artist-${n}`, name: `Artist ${n}` },
      coverImage: null,
      service: null,
      audioFiles: playable ? [{ id: `af-${n}`, format: "mp3", objectKey: `audio/${n}.mp3` }] : [],
    },
  };
}

function renderSection(mostPlayed: MostPlayedData) {
  const router = createMemoryRouter(
    [{ path: "/users/:username", element: <MostPlayedSection mostPlayed={mostPlayed} /> }],
    { initialEntries: ["/users/kody"] },
  );
  return render(<RouterProvider router={router} />);
}

test("the period switch links both periods and marks the active one", () => {
  renderSection({ period: "all", tracks: [makeRow(1)] });

  expect(screen.getByRole("heading", { level: 2, name: "Most played" })).toBeInTheDocument();
  const month = screen.getByRole("link", { name: "This month" });
  const all = screen.getByRole("link", { name: "All time" });
  expect(month).toHaveAttribute("href", "/users/kody?period=month");
  expect(all).toHaveAttribute("href", "/users/kody?period=all");
  expect(all).toHaveAttribute("aria-current", "true");
  expect(month).not.toHaveAttribute("aria-current");
});

test("an empty month keeps the switch and says so", () => {
  renderSection({ period: "month", tracks: [] });
  expect(screen.getByRole("link", { name: "All time" })).toBeInTheDocument();
  expect(screen.getByText("No plays this month.")).toBeInTheDocument();
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});

test("Show all reveals ten rows, keeps focus, and only appears above five", async () => {
  const user = userEvent.setup();
  const tracks = Array.from({ length: 10 }, (_, i) => makeRow(i + 1));
  const { unmount } = renderSection({ period: "month", tracks });

  const list = screen.getByRole("list");
  expect(within(list).getAllByRole("listitem")).toHaveLength(5);
  const toggle = screen.getByRole("button", { name: "Show all 10" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveAttribute("aria-controls", list.id);

  await user.click(toggle);
  expect(within(list).getAllByRole("listitem")).toHaveLength(10);
  expect(toggle).toHaveTextContent("Show fewer");
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(toggle).toHaveFocus();
  unmount();

  renderSection({ period: "month", tracks: tracks.slice(0, 5) });
  expect(screen.getAllByRole("listitem")).toHaveLength(5);
  expect(screen.queryByRole("button", { name: /show all|show fewer/i })).not.toBeInTheDocument();
});

test("a playable row plays the list from that row; a non-playable row is a link", async () => {
  const user = userEvent.setup();
  const tracks = [makeRow(1), makeRow(2, { playable: false }), makeRow(3)];
  renderSection({ period: "month", tracks });

  await user.click(screen.getByRole("button", { name: /^play song 3 by artist 3, 8 plays/i }));
  expect(player.playPlaylist).toHaveBeenCalledTimes(1);
  const [queue, context, startIndex] = player.playPlaylist.mock.calls[0]!;
  // Only playable tracks are queued; playback starts at the clicked one.
  expect(queue.map((t: { id: string }) => t.id)).toEqual(["track-1", "track-3"]);
  expect(context).toEqual({ type: "music" });
  expect(startIndex).toBe(1);

  const link = screen.getByRole("link", { name: /song 2 by artist 2/i });
  expect(link).toHaveAttribute("href", "/library/track-2");
  expect(screen.queryByRole("button", { name: /song 2/i })).not.toBeInTheDocument();
});

test("the current track shows brand ink, bars and Now playing, and pauses or resumes", async () => {
  const user = userEvent.setup();
  player.currentTrack = { id: "track-1" };
  player.isPlaying = true;
  const { unmount } = renderSection({ period: "month", tracks: [makeRow(1), makeRow(2)] });

  const row = screen.getByRole("button", { name: /^pause song 1.*now playing$/i });
  expect(within(row).getByText("Song 1")).toHaveClass("text-brand-ink");
  expect(within(row).getByTestId("now-playing-bars")).toHaveAttribute("data-playing", "true");
  expect(within(row).getByText("Now playing")).toHaveClass("sr-only");
  expect(screen.getAllByTestId("now-playing-bars")).toHaveLength(1);

  await user.click(row);
  expect(player.pauseTrack).toHaveBeenCalledTimes(1);
  expect(player.playPlaylist).not.toHaveBeenCalled();

  player.isPlaying = false;
  unmount();
  renderSection({ period: "month", tracks: [makeRow(1), makeRow(2)] });
  await user.click(screen.getByRole("button", { name: /^play song 1.*now playing$/i }));
  expect(player.resumeTrack).toHaveBeenCalledTimes(1);
});

test("a long title truncates on one line and the count never wraps", () => {
  const title = "A".repeat(80);
  renderSection({
    period: "month",
    tracks: [makeRow(1, { title }), makeRow(2, { playable: false, title })],
  });

  for (const titleEl of screen.getAllByText(title)) expect(titleEl).toHaveClass("truncate");
  for (const countEl of screen.getAllByText(/^\d+ plays?$/))
    expect(countEl).toHaveClass("whitespace-nowrap");
  for (const item of screen.getAllByRole("listitem")) expect(item).toHaveClass("min-h-14");
});
