/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KaraokeOverlay } from "#app/components/party-room/karaoke-overlay.tsx";
import {
  getKaraokeLyricsState,
  setKaraokeLyricsAvailability,
  showKaraokeLyrics,
} from "#app/features/party-room/karaoke-lyrics-store.ts";

const LINES = [
  [
    { word: "Hello", start: 1, end: 2 },
    { word: "world", start: 2, end: 3 },
  ],
  [{ word: "second", start: 4, end: 5 }],
  [{ word: "third", start: 6, end: 7 }],
  [{ word: "fourth", start: 8, end: 9 }],
];

let rafCallbacks: Map<number, FrameRequestCallback>;
let rafId: number;
let audio: { currentTime: number; paused: boolean };
let fetchMock: ReturnType<typeof vi.fn>;

function tick() {
  const pending = [...rafCallbacks.entries()];
  rafCallbacks.clear();
  act(() => {
    for (const [, cb] of pending) cb(performance.now());
  });
}

beforeEach(() => {
  rafCallbacks = new Map();
  rafId = 0;
  audio = { currentTime: 0, paused: false };
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    rafId += 1;
    rafCallbacks.set(rafId, cb);
    return rafId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    rafCallbacks.delete(id);
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  fetchMock = vi.fn(async () => Response.json({ versionId: "v1", lines: LINES }));
  vi.stubGlobal("fetch", fetchMock);
  setKaraokeLyricsAvailability(null);
  showKaraokeLyrics();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type OverlayProps = React.ComponentProps<typeof KaraokeOverlay>;

function overlayProps(props: Partial<OverlayProps> = {}): OverlayProps {
  return {
    trackId: "t1",
    startKey: "room:t1:0",
    hasReady: true,
    getAudioElement: () => audio as unknown as HTMLAudioElement,
    roomCode: "AB3K9Q",
    qrDataUrl: "data:image/png;base64,qr",
    title: "Night Drive",
    artistName: "Artist",
    coverObjectKey: null,
    visible: true,
    ...props,
  };
}

function renderOverlay(props: Partial<OverlayProps> = {}) {
  return render(<KaraokeOverlay {...overlayProps(props)} />);
}

async function waitForOverlay() {
  await waitFor(() => expect(screen.getByTestId("karaoke-overlay")).toBeVisible());
}

describe("KaraokeOverlay", () => {
  it("renders nothing and fetches nothing for a track without ready karaoke", () => {
    const { container } = renderOverlay({ hasReady: false });
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders a muted video from the room video route plus lyrics for a ready track", async () => {
    renderOverlay();
    await waitFor(() => expect(screen.getByTestId("karaoke-overlay")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith("/resources/rooms/karaoke/t1", expect.anything());
    const video = screen.getByTestId("karaoke-video") as HTMLVideoElement;
    expect(video.muted).toBe(true);
    // Pinned to the version the lyrics came from.
    expect(video.getAttribute("src")).toBe("/resources/rooms/video/t1?v=v1");
    expect(video.playsInline).toBe(true);
  });

  it("does not refetch or hide when hasReady toggles mid-song", async () => {
    const { rerender } = renderOverlay({ startKey: "k" });
    await waitForOverlay();
    rerender(<KaraokeOverlay {...overlayProps({ startKey: "k", hasReady: false })} />);
    expect(screen.getByTestId("karaoke-overlay")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("hide and show toggle the overlay within one song without refetching; a new song starts shown", async () => {
    const { rerender } = renderOverlay({ startKey: "k1" });
    await waitForOverlay();
    expect(getKaraokeLyricsState()).toEqual({ roomCode: "AB3K9Q", available: true, hidden: false });
    expect(screen.getByTestId("karaoke-hide").textContent).not.toContain("✕");
    const video = screen.getByTestId("karaoke-video");
    // The first show of a song leaves focus alone, so Space still starts playback.
    expect(document.activeElement).toBe(document.body);

    for (let i = 0; i < 3; i++) {
      act(() => screen.getByTestId("karaoke-hide").click());
      expect(screen.getByTestId("karaoke-overlay")).not.toBeVisible();
      expect(getKaraokeLyricsState().hidden).toBe(true);
      // Show lyrics from the player bar: its button unmounts, focus falls to body.
      (document.activeElement as HTMLElement | null)?.blur();
      act(() => showKaraokeLyrics());
      expect(screen.getByTestId("karaoke-overlay")).toBeVisible();
      expect(document.activeElement).toBe(screen.getByTestId("karaoke-hide"));
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The video element (and its buffer) survives hide/show.
    expect(screen.getByTestId("karaoke-video")).toBe(video);

    act(() => screen.getByTestId("karaoke-hide").click());
    rerender(<KaraokeOverlay {...overlayProps({ trackId: "t2", startKey: "k2" })} />);
    await waitForOverlay();
    expect(getKaraokeLyricsState().hidden).toBe(false);
  });

  it("stays mounted but invisible off the room page, keeping its snapshot and availability", async () => {
    const { rerender, unmount } = renderOverlay({ visible: false });
    await waitFor(() => expect(getKaraokeLyricsState().available).toBe(true));
    expect(screen.getByTestId("karaoke-overlay")).not.toBeVisible();
    rerender(<KaraokeOverlay {...overlayProps({ visible: true })} />);
    expect(screen.getByTestId("karaoke-overlay")).toBeVisible();
    // Returning to the room with lyrics already up does not take focus.
    expect(document.activeElement).toBe(document.body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    unmount();
    expect(getKaraokeLyricsState().available).toBe(false);
  });

  it("Escape hides the lyrics and moves focus to the main content", async () => {
    const main = document.createElement("div");
    main.id = "main-content";
    document.body.append(main);
    try {
      renderOverlay();
      await waitForOverlay();
      screen.getByTestId("karaoke-hide").focus();
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(screen.getByTestId("karaoke-overlay")).not.toBeVisible();
      expect(getKaraokeLyricsState().hidden).toBe(true);
      expect(document.activeElement).toBe(main);
    } finally {
      main.remove();
    }
  });

  it("shows the before-play card while paused at the start, then the lyrics once playing", async () => {
    audio.paused = true;
    audio.currentTime = 0;
    renderOverlay();
    await waitForOverlay();
    await waitFor(() => {
      tick();
      expect(screen.getByTestId("karaoke-before-play")).toBeInTheDocument();
    });
    const card = screen.getByTestId("karaoke-before-play");
    expect(card).toHaveTextContent("Night Drive");
    expect(card).toHaveTextContent("Artist");
    expect(screen.queryAllByTestId("karaoke-line")).toHaveLength(0);

    audio.paused = false;
    audio.currentTime = 1.2;
    tick();
    expect(screen.queryByTestId("karaoke-before-play")).toBeNull();
    expect(screen.getAllByTestId("karaoke-line").length).toBeGreaterThan(0);
  });

  it("counts lead-in dots down before the first line, and shows them static under reduced motion", async () => {
    const { unmount } = renderOverlay();
    await waitForOverlay();
    const litDots = () =>
      screen.getByTestId("karaoke-lead-in").querySelectorAll('[data-dot-lit="true"]').length;

    audio.currentTime = 0;
    await waitFor(() => {
      tick();
      expect(litDots()).toBe(1);
    });
    audio.currentTime = 1.5;
    tick();
    expect(screen.queryByTestId("karaoke-lead-in")).toBeNull();
    unmount();

    const lateStart = [[{ word: "late", start: 10, end: 11 }]];
    fetchMock.mockResolvedValueOnce(Response.json({ versionId: "v1", lines: lateStart }));
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      renderOverlay({ startKey: "late" });
      await waitForOverlay();
      audio.currentTime = 8.5;
      await waitFor(() => {
        tick();
        expect(screen.getByTestId("karaoke-lead-in")).toHaveAttribute(
          "data-reduced-motion",
          "true",
        );
      });
      expect(litDots()).toBe(3);
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it("falls back to the blurred cover when the video fails", async () => {
    renderOverlay({ coverObjectKey: "covers/night.jpg" });
    await waitForOverlay();
    const cover = screen.getByTestId("karaoke-cover");
    expect(cover.getAttribute("src")).toContain(encodeURIComponent("covers/night.jpg"));
    fireEvent.error(screen.getByTestId("karaoke-video"));
    expect(screen.queryByTestId("karaoke-video")).toBeNull();
    expect(screen.getByTestId("karaoke-cover")).toBeInTheDocument();
  });

  it("shows a neutral backdrop when there is no cover", async () => {
    renderOverlay({ coverObjectKey: null });
    await waitForOverlay();
    expect(screen.queryByTestId("karaoke-cover")).toBeNull();
    expect(screen.getByTestId("karaoke-cover-fallback")).toBeInTheDocument();
  });

  it("shows the room code and a small join QR in a corner, code only without a QR", async () => {
    const { unmount } = renderOverlay();
    await waitForOverlay();
    const invite = screen.getByTestId("karaoke-invite");
    expect(invite).toHaveTextContent("AB3K9Q");
    expect(screen.getByAltText("QR code to join room AB3K9Q")).toHaveAttribute(
      "src",
      "data:image/png;base64,qr",
    );
    unmount();

    renderOverlay({ qrDataUrl: null, startKey: "no-qr" });
    await waitForOverlay();
    expect(screen.getByTestId("karaoke-invite")).toHaveTextContent("AB3K9Q");
    expect(screen.getByTestId("karaoke-invite").querySelector("img")).toBeNull();
  });

  it("stops seeking and calling play() once the video has ended", async () => {
    renderOverlay();
    await waitFor(() => expect(screen.getByTestId("karaoke-overlay")).toBeInTheDocument());
    const video = screen.getByTestId("karaoke-video") as HTMLVideoElement;
    Object.defineProperty(video, "ended", { value: true, configurable: true });
    Object.defineProperty(video, "paused", { value: true, configurable: true });
    const playSpy = vi.mocked(HTMLMediaElement.prototype.play);
    playSpy.mockClear();
    audio.currentTime = 30;
    tick();
    expect(playSpy).not.toHaveBeenCalled();
    expect(video.currentTime).toBe(0);
  });

  it("shows current + next two lines and advances the word highlight with the audio clock", async () => {
    renderOverlay();
    await waitFor(() => expect(screen.getByTestId("karaoke-overlay")).toBeInTheDocument());

    audio.currentTime = 1.2;
    // Drive the rAF loop until the first frame renders the lyric lines. The
    // overlay (`snapshot`) can appear before the rAF effect registers its first
    // frame, so asserting synchronously after one `tick()` races CI.
    await waitFor(() => {
      tick();
      expect(screen.getAllByTestId("karaoke-line")).toHaveLength(3);
    });
    expect(screen.getByText("Hello")).toHaveAttribute("data-word-state", "active");
    expect(screen.getByText("Hello").className).toContain("text-karaoke-highlight");
    expect(screen.getByText("world")).toHaveAttribute("data-word-state", "upcoming");
    expect(screen.queryByText("fourth")).toBeNull();

    audio.currentTime = 2.4;
    tick();
    expect(screen.getByText("Hello")).toHaveAttribute("data-word-state", "sung");
    expect(screen.getByText("world")).toHaveAttribute("data-word-state", "active");

    // instrumental gap: upcoming lines only, no active word
    audio.currentTime = 3.5;
    tick();
    expect(screen.queryByText("Hello")).toBeNull();
    expect(screen.getByText("second")).toHaveAttribute("data-word-state", "upcoming");
    expect(
      screen.getByTestId("karaoke-overlay").querySelector('[data-word-state="active"]'),
    ).toBeNull();
  });

  it("fetches lyrics once per track start, not on every frame", async () => {
    renderOverlay();
    await waitFor(() => expect(screen.getByTestId("karaoke-overlay")).toBeInTheDocument());
    for (let i = 0; i < 5; i++) tick();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when the lyrics fetch fails (audio-only fallback)", async () => {
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 404 }));
    const { container } = renderOverlay();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
  });
});
