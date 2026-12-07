/** @vitest-environment jsdom */
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, expect, test } from "vitest";
import { ShowLyricsButton } from "#app/components/player-chrome.tsx";
import {
  getKaraokeLyricsState,
  hideKaraokeLyrics,
  setKaraokeLyricsAvailability,
  showKaraokeLyrics,
} from "#app/features/party-room/karaoke-lyrics-store.ts";

function Page() {
  return (
    <>
      <p data-testid="path">{useLocation().pathname}</p>
      <ShowLyricsButton variant="desktop" />
    </>
  );
}

function renderAt(path: string) {
  const router = createMemoryRouter([{ path: "*", element: <Page /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
}

afterEach(() => {
  act(() => {
    setKaraokeLyricsAvailability(null);
    showKaraokeLyrics();
  });
});

test("Show lyrics opens the room with lyrics up from another page, and un-hides them on the room page", () => {
  renderAt("/library");
  // No lyrics for the current song: audio-only bar.
  expect(screen.queryByTestId("karaoke-show-lyrics")).toBeNull();

  act(() => setKaraokeLyricsAvailability("AB3K9Q"));
  const button = screen.getByTestId("karaoke-show-lyrics");
  expect(button).toHaveTextContent("Show lyrics");
  act(() => button.click());
  expect(screen.getByTestId("path")).toHaveTextContent("/rooms/AB3K9Q");
  expect(getKaraokeLyricsState().hidden).toBe(false);
  // Lyrics are on screen on the room page: nothing to show.
  expect(screen.queryByTestId("karaoke-show-lyrics")).toBeNull();

  for (let i = 0; i < 3; i++) {
    act(() => hideKaraokeLyrics());
    act(() => screen.getByTestId("karaoke-show-lyrics").click());
    expect(getKaraokeLyricsState().hidden).toBe(false);
    expect(screen.getByTestId("path")).toHaveTextContent("/rooms/AB3K9Q");
    expect(screen.queryByTestId("karaoke-show-lyrics")).toBeNull();
  }
});
