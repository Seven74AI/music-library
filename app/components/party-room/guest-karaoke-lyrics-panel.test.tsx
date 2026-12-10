/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { GuestKaraokeLyricsPanel } from "#app/components/party-room/guest-karaoke-lyrics-panel.tsx";

let mockParty: { room: Record<string, unknown> | null } = { room: null };
const playbackPosition = vi.fn<(opts?: unknown) => number | null>(() => null);

vi.mock("#app/features/party-room/party-room-provider.tsx", () => ({
  useOptionalPartyRoom: () => mockParty,
  useRoomPlaybackPosition: (opts?: unknown) => playbackPosition(opts),
}));

const SONG_A = [
  [
    { word: "Hello", start: 1, end: 1.5 },
    { word: "world", start: 1.5, end: 2 },
  ],
  [{ word: "Second", start: 3, end: 4 }],
  [{ word: "Third", start: 5, end: 6 }],
];
const SONG_C = [[{ word: "Encore", start: 0.5, end: 1 }]];
// First word at 0, and an instrumental spacer between two sung lines.
const SONG_D = [
  [
    { word: "Right", start: 0, end: 0.5 },
    { word: "away", start: 0.5, end: 1 },
  ],
  [
    { word: "three", start: 4, end: 5 },
    { word: "four", start: 5, end: 6 },
  ],
  [],
  [{ word: "five", start: 10, end: 11 }],
];

function item(id: string, position: number, hasReady: boolean) {
  return {
    id,
    position,
    trackId: `track-${id}`,
    track: {
      id: `track-${id}`,
      title: `Song ${id}`,
      artistName: "Artist",
      duration: 180,
      coverObjectKey: null,
      hasAudio: true,
      karaoke: { hasReady, versionId: hasReady ? `v-${id}` : null },
    },
    addedByParticipantId: "host-1",
    addedByDisplayName: "Kody",
    createdAt: new Date().toISOString(),
  };
}

function room({ meId = "guest-1", currentIndex = 0 }: { meId?: string; currentIndex?: number }) {
  return {
    id: "room-1",
    code: "AB3K9Q",
    status: "open",
    kind: "karaoke",
    currentHostParticipantId: "host-1",
    me: { id: meId, role: meId === "host-1" ? "host" : "listener", displayName: "Me" },
    participants: [],
    queue: [item("a", 0, true), item("b", 1, false), item("c", 2, true), item("d", 3, true)],
    playback: { isPlaying: true, currentIndex, currentTrackId: null },
  };
}

function tree(path = "/rooms/AB3K9Q") {
  return (
    <MemoryRouter initialEntries={[path]}>
      <GuestKaraokeLyricsPanel />
    </MemoryRouter>
  );
}

function renderPanel(path?: string) {
  return render(tree(path));
}

function lineTexts() {
  return screen
    .getAllByTestId("karaoke-line")
    .map((line) =>
      Array.from(line.querySelectorAll("[data-word-state]"), (word) => word.textContent).join(" "),
    );
}

describe("GuestKaraokeLyricsPanel", () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/track-a")) return Response.json({ versionId: "v-a", lines: SONG_A });
    if (url.endsWith("/track-c")) return Response.json({ versionId: "v-c", lines: SONG_C });
    if (url.endsWith("/track-d")) return Response.json({ versionId: "v-d", lines: SONG_D });
    return new Response("nope", { status: 404 });
  });

  beforeEach(() => {
    fetchMock.mockClear();
    playbackPosition.mockReset();
    playbackPosition.mockReturnValue(null);
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows the speaker's song: lines, highlight, pause/seek, skip, no video", async () => {
    mockParty = { room: room({}) };
    const view = renderPanel();

    // No anchor yet: the opening lines, nothing highlighted.
    const panel = await screen.findByRole("region", { name: "Karaoke lyrics" });
    expect(panel).toHaveAttribute("id", "karaoke-lyrics");
    expect(within(panel).getByRole("heading", { name: "Song a" })).toBeInTheDocument();
    expect(lineTexts()).toEqual(["Hello world", "Second"]);
    expect(panel.querySelector('[data-word-state="active"]')).toBeNull();
    expect(playbackPosition).toHaveBeenCalledWith({ animationFrame: true });

    // Speaker is mid-word: current + next line only, sung word highlighted.
    playbackPosition.mockReturnValue(1_600);
    view.rerender(tree());
    await waitFor(() =>
      expect(panel.querySelector('[data-word-state="active"]')).toHaveTextContent("world"),
    );
    expect(panel.querySelector('[data-word-state="active"]')).toHaveClass("text-karaoke-highlight");
    expect(panel.querySelector('[data-word-state="sung"]')).toHaveTextContent("Hello");
    expect(screen.getAllByTestId("karaoke-line")).toHaveLength(2);

    // Host seeks (or the paused anchor sits) further on: the lines jump there.
    playbackPosition.mockReturnValue(5_200);
    view.rerender(tree());
    await waitFor(() => expect(lineTexts()).toEqual(["Third"]));

    // Lyrics only: never a video, never anything but the lyrics endpoint.
    expect(document.querySelector("video")).toBeNull();
    expect(fetchMock.mock.calls.map(([u]) => String(u))).toEqual([
      "/resources/rooms/karaoke/track-a",
    ]);

    // Skip to a song that cannot be sung: no panel and no fetch.
    mockParty = { room: room({ currentIndex: 1 }) };
    view.rerender(tree());
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Skip to the next singable song: its own lyrics.
    playbackPosition.mockReturnValue(600);
    mockParty = { room: room({ currentIndex: 2 }) };
    view.rerender(tree());
    const next = await screen.findByRole("region", { name: "Karaoke lyrics" });
    expect(within(next).getByRole("heading", { name: "Song c" })).toBeInTheDocument();
    expect(lineTexts()).toEqual(["Encore"]);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/resources/rooms/karaoke/track-c",
      expect.anything(),
    );
  });

  it("highlights nothing before an anchor even when the first word starts at 0", async () => {
    mockParty = { room: room({ currentIndex: 3 }) };
    renderPanel();
    const panel = await screen.findByRole("region", { name: "Karaoke lyrics" });
    expect(lineTexts()).toEqual(["Right away", "three four"]);
    expect(panel.querySelector('[data-word-state="active"]')).toBeNull();
    expect(screen.queryByTestId("karaoke-lead-in")).toBeNull();
  });

  it("shows the next sung line past an instrumental spacer", async () => {
    playbackPosition.mockReturnValue(4_500);
    mockParty = { room: room({ currentIndex: 3 }) };
    renderPanel();
    const panel = await screen.findByRole("region", { name: "Karaoke lyrics" });
    expect(lineTexts()).toEqual(["three four", "five"]);
    expect(panel.querySelector('[data-word-state="active"]')).toHaveTextContent("three");
  });

  it("is absent on the speaker's device and when the lyrics request fails", async () => {
    mockParty = { room: room({ meId: "host-1" }) };
    const host = renderPanel();
    await act(async () => {});
    expect(screen.queryByRole("region")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    host.unmount();

    fetchMock.mockImplementationOnce(async () => new Response("forbidden", { status: 403 }));
    mockParty = { room: room({}) };
    renderPanel();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("scrolls to and focuses the panel when opened from the sing-along link", async () => {
    // jsdom has no scrollIntoView; define it for this test only.
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });
    onTestFinished(() => {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    });
    mockParty = { room: room({}) };
    renderPanel("/rooms/AB3K9Q#karaoke-lyrics");
    const panel = await screen.findByRole("region", { name: "Karaoke lyrics" });
    await waitFor(() => expect(panel).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
