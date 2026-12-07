/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KaraokeSongPicker } from "#app/components/party-room/karaoke-song-picker.tsx";
import { toast } from "#app/components/ui/use-toast.ts";

vi.mock("#app/components/ui/use-toast.ts", () => ({ toast: vi.fn() }));

let mobile = false;
vi.mock("#app/utils/use-mobile.ts", () => ({ useIsMobile: () => mobile }));

const TRACKS = [
  { id: "t1", title: "Bohemian Rhapsody", artist: "Queen", coverObjectKey: "covers/t1.jpg" },
  { id: "t2", title: "Dancing Queen", artist: "ABBA", coverObjectKey: null },
  { id: "t3", title: "Wonderwall", artist: "Oasis", coverObjectKey: null },
];

function mockFetch(...responses: Array<Response | Error>) {
  const spy = vi.spyOn(globalThis, "fetch");
  for (const r of responses) {
    if (r instanceof Error) spy.mockRejectedValueOnce(r);
    else spy.mockResolvedValueOnce(r);
  }
  return spy;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderPicker(props: Partial<Parameters<typeof KaraokeSongPicker>[0]> = {}) {
  const onAdd = props.onAdd ?? vi.fn().mockResolvedValue(undefined);
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <KaraokeSongPicker code="AB3K9Q" onAdd={onAdd} showKaraokeListLink {...props} />,
      },
      { path: "/karaoke", element: <p>Karaoke list</p> },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
  return { onAdd };
}

function openPicker() {
  fireEvent.click(screen.getByRole("button", { name: "Add a karaoke song" }));
  return screen.getByRole("dialog", { name: "Add a karaoke song" });
}

describe("KaraokeSongPicker", () => {
  beforeEach(() => {
    mobile = false;
    vi.mocked(toast).mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists singable songs, filters by title or artist, and queues a song without closing", async () => {
    const fetchSpy = mockFetch(json({ tracks: TRACKS }));
    const onAdd = vi.fn().mockResolvedValue(undefined);
    renderPicker({ onAdd });

    // Nothing is fetched until the picker opens.
    expect(fetchSpy).not.toHaveBeenCalled();
    const dialog = openPicker();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/rooms/AB3K9Q/karaoke-tracks",
      expect.objectContaining({ credentials: "same-origin" }),
    );
    await within(dialog).findByRole("button", { name: "Add Wonderwall by Oasis to the queue" });
    expect(within(dialog).getAllByRole("button", { name: /to the queue$/ })).toHaveLength(3);

    const search = within(dialog).getByRole("searchbox", { name: "Search karaoke songs" });
    fireEvent.change(search, { target: { value: "queen" } });
    const rows = within(dialog).getAllByRole("button", { name: /to the queue$/ });
    // "queen" matches a title (Dancing Queen) and an artist (Queen).
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Add Bohemian Rhapsody by Queen to the queue",
      "Add Dancing Queen by ABBA to the queue",
    ]);

    fireEvent.click(rows[1]!);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: "Added to the queue.", variant: "success" }),
      ),
    );
    expect(onAdd).toHaveBeenCalledWith("t2");
    // The picker stays open with the search kept, so the host can queue another.
    expect(screen.getByRole("dialog", { name: "Add a karaoke song" })).toBeInTheDocument();
    expect(search).toHaveValue("queen");

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(within(dialog).getByText("No songs match.")).toBeInTheDocument();
  });

  it("shows an error toast when adding fails", async () => {
    mockFetch(json({ tracks: TRACKS }));
    const onAdd = vi.fn().mockRejectedValue(new Error("nope"));
    renderPicker({ onAdd });
    const dialog = openPicker();
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Add Wonderwall by Oasis to the queue" }),
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "error" })),
    );
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
    expect(screen.getByRole("dialog", { name: "Add a karaoke song" })).toBeInTheDocument();
  });

  it("ignores taps on a row that is still adding", async () => {
    mockFetch(json({ tracks: TRACKS }));
    const pending: Array<() => void> = [];
    const onAdd = vi.fn(
      (_trackId: string) => new Promise<void>((resolve) => pending.push(resolve)),
    );
    renderPicker({ onAdd });
    const dialog = openPicker();
    const a = await within(dialog).findByRole("button", {
      name: "Add Wonderwall by Oasis to the queue",
    });
    const b = within(dialog).getByRole("button", {
      name: "Add Dancing Queen by ABBA to the queue",
    });
    fireEvent.click(a);
    fireEvent.click(b);
    fireEvent.click(a);
    expect(onAdd.mock.calls.map(([id]) => id)).toEqual(["t3", "t2"]);
    pending.forEach((resolve) => resolve());
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
  });

  it("offers the karaoke list when nothing is ready", async () => {
    mockFetch(json({ tracks: [] }));
    renderPicker();
    const dialog = openPicker();
    expect(await within(dialog).findByText("No karaoke ready to sing.")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open the karaoke list" })).toHaveAttribute(
      "href",
      "/karaoke",
    );
  });

  it("hides the karaoke list link for guests", async () => {
    mockFetch(json({ tracks: [] }));
    renderPicker({ showKaraokeListLink: false });
    const dialog = openPicker();
    expect(await within(dialog).findByText("No karaoke ready to sing.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
  });

  it("says when the songs cannot load and retries", async () => {
    const fetchSpy = mockFetch(json({ error: "x" }, 500), json({ tracks: TRACKS }));
    renderPicker();
    const dialog = openPicker();
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(
      await within(dialog).findByRole("button", { name: "Add Wonderwall by Oasis to the queue" }),
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("opens as a bottom sheet with 52 px rows on phones", async () => {
    mobile = true;
    mockFetch(json({ tracks: TRACKS }));
    renderPicker();
    openPicker();
    const sheet = screen.getByTestId("karaoke-song-picker-sheet");
    const row = await within(sheet).findByRole("button", {
      name: "Add Wonderwall by Oasis to the queue",
    });
    expect(row).toHaveClass("min-h-[52px]");
  });
});
