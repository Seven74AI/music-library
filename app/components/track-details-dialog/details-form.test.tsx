/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { type TrackDetails } from "../track-details-dialog";
import { DetailsForm, toDateInputValue } from "./details-form";

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  const React = await import("react");
  return {
    ...actual,
    useFetcher: () => {
      const [data, setData] = React.useState<Record<string, unknown> | undefined>(undefined);
      return {
        state: "idle" as const,
        data,
        load: (url: string) => {
          if (url.startsWith("/api/albums/search")) {
            const query = new URL(url, "http://localhost").searchParams.get("q") ?? "";
            setData({
              albums: query
                ? [
                    {
                      id: "album-blue",
                      name: "Kind of Blue",
                      artistName: "Miles Davis",
                      year: 1959,
                      trackCount: 5,
                    },
                  ]
                : [],
            });
            return;
          }
          if (url.startsWith("/api/artists/search")) {
            setData({ artists: [{ id: "artist-miles", name: "Miles Davis", trackCount: 3 }] });
            return;
          }
          setData({ genres: [] });
        },
        submit: vi.fn(),
      };
    },
  };
});

const track: TrackDetails = {
  id: "track-coca",
  title: "Coca-Cola Mentos",
  artist: { id: "artist-meryl", name: "Meryl" },
  albumRecord: { id: "album-ozoror", name: "Ozoror" },
  duration: 180,
  createdAt: "2023-01-01T00:00:00.000Z",
  releaseDate: new Date("2018-04-21T00:00:00.000Z"),
  originalDate: null,
  coverImage: null,
  service: null,
  serviceUrl: null,
  genres: [{ id: "genre-pop", name: "Pop" }],
  year: 2023,
  trackNumber: 7,
  albumArtist: null,
  bpm: 120,
  label: "Old Label",
  isrc: null,
  originalYear: null,
  totalTracks: 14,
  totalDiscs: null,
  lyrics: "Line one\nLine two",
};

const saveBar = () => screen.getByTestId("details-save-bar");
const field = (name: RegExp) =>
  screen.getByRole("textbox", { name }) as HTMLInputElement | HTMLTextAreaElement;
const number = (name: RegExp) => screen.getByRole("spinbutton", { name }) as HTMLInputElement;
const saveButton = () => screen.getByRole("button", { name: "Save changes" });

test("toDateInputValue reads UTC calendar days from Date and ISO strings", () => {
  expect(toDateInputValue(new Date("2018-04-21T00:00:00.000Z"))).toBe("2018-04-21");
  expect(toDateInputValue("2016-11-02T00:00:00.000Z")).toBe("2016-11-02");
  expect(toDateInputValue(null)).toBe("");
});

test("one form in four sections tracks changes across sections and saves every field at once", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  const onDraftChange = vi.fn();
  render(<DetailsForm track={track} onSave={onSave} onDraftChange={onDraftChange} />);

  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
    "Essentials",
    "Release",
    "Credits & tags",
    "Lyrics",
  ]);
  expect(field(/^title/i)).toHaveValue("Coca-Cola Mentos");
  expect(screen.getByRole("combobox", { name: /^artist/i })).toHaveValue("Meryl");
  expect(screen.getByRole("combobox", { name: /^album/i })).toHaveValue("Ozoror");
  expect(screen.getByLabelText(/^Release date/)).toHaveValue("2018-04-21");
  const trackGroup = screen.getByRole("group", { name: "Track" });
  expect(within(trackGroup).getByRole("spinbutton", { name: /^Track number/ })).toHaveValue(7);
  expect(within(trackGroup).getByRole("spinbutton", { name: /^Total tracks/ })).toHaveValue(14);
  expect(field(/^lyrics/i)).toHaveValue("Line one\nLine two");
  expect(screen.getByText("Karaoke timing is edited in the karaoke editor.")).toBeInTheDocument();

  // As loaded: nothing changed.
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("No changes");
  expect(saveButton()).toBeDisabled();
  expect(screen.queryByText("changed")).toBeNull();
  expect(onDraftChange).toHaveBeenLastCalledWith(null);

  // Title and Year: count, names, dots and tinted borders.
  await user.type(field(/^title/i), "!");
  await user.clear(number(/^year/i));
  await user.type(number(/^year/i), "1999");
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("2 unsaved changes");
  expect(saveBar()).toHaveTextContent("Title, Year");
  expect(field(/^title.*changed/i).className).toContain("border-primary/70");
  expect(number(/^year changed/i).className).toContain("border-primary/70");
  expect(number(/^bpm$/i).className).not.toContain("border-primary/70");

  // Retyping the saved value clears its marker.
  await user.clear(number(/^year/i));
  await user.type(number(/^year/i), "2023");
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("1 unsaved change");
  expect(number(/^year$/i).className).not.toContain("border-primary/70");

  // More than three: the first three names, then "+n more".
  await user.clear(field(/^label/i));
  await user.type(field(/^label/i), "New Label");
  await user.clear(number(/^bpm/i));
  await user.type(number(/^bpm/i), "90");
  await user.type(field(/^isrc/i), "USRC17607839");
  await user.type(field(/^lyrics/i), "!");
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("5 unsaved changes");
  expect(saveBar()).toHaveTextContent("Title, Label, BPM +2 more");
  expect(onDraftChange).toHaveBeenLastCalledWith({
    title: "Coca-Cola Mentos!",
    label: "New Label",
    bpm: "90",
    isrc: "USRC17607839",
    lyrics: "Line one\nLine two!",
  });

  await user.click(saveButton());
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave).toHaveBeenCalledWith({
    title: "Coca-Cola Mentos!",
    artistId: "artist-meryl",
    albumId: "album-ozoror",
    genreIds: ["genre-pop"],
    year: 2023,
    trackNumber: 7,
    albumArtist: null,
    bpm: 90,
    label: "New Label",
    isrc: "USRC17607839",
    releaseDate: "2018-04-21",
    originalDate: null,
    originalYear: null,
    totalTracks: 14,
    totalDiscs: null,
    lyrics: "Line one\nLine two!",
  });

  // Discard puts every field back.
  await user.click(within(saveBar()).getByRole("button", { name: "Discard" }));
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("No changes");
  expect(field(/^title/i)).toHaveValue("Coca-Cola Mentos");
  expect(field(/^label/i)).toHaveValue("Old Label");
  expect(field(/^lyrics/i)).toHaveValue("Line one\nLine two");
  expect(saveButton()).toBeDisabled();
  expect(onDraftChange).toHaveBeenLastCalledWith(null);
});

test("required title and artist block the save; album changes and clears", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(<DetailsForm track={track} onSave={onSave} />);

  await user.clear(field(/^title/i));
  await user.clear(screen.getByRole("combobox", { name: /^artist/i }));
  await user.click(saveButton());
  expect(onSave).not.toHaveBeenCalled();
  expect(field(/^title/i)).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("combobox", { name: /^artist/i })).toHaveAttribute(
    "aria-invalid",
    "true",
  );

  await user.click(within(saveBar()).getByRole("button", { name: "Discard" }));
  expect(screen.getByRole("combobox", { name: /^artist/i })).toHaveValue("Meryl");

  const album = screen.getByRole("combobox", { name: /^album/i });
  await user.clear(album);
  await user.type(album, "Kind");
  await user.click(await screen.findByRole("option", { name: /Kind of Blue/ }));
  expect(saveBar()).toHaveTextContent("Album");
  await user.click(saveButton());
  expect(onSave).toHaveBeenLastCalledWith(
    expect.objectContaining({ artistId: "artist-meryl", albumId: "album-blue" }),
  );

  await user.clear(screen.getByRole("combobox", { name: /^album/i }));
  await user.click(saveButton());
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ albumId: null }));
});

test("original date opens on its own when set, and behind the disclosure otherwise", async () => {
  const user = userEvent.setup();
  const { unmount } = render(<DetailsForm track={track} onSave={vi.fn()} />);

  const disclosure = screen.getByRole("button", { name: /First released earlier/ });
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByLabelText(/^Original date/)).toBeNull();
  await user.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByLabelText(/^Original date/)).toHaveValue("");
  unmount();

  render(<DetailsForm track={{ ...track, originalYear: 2016 }} onSave={vi.fn()} />);
  expect(screen.getByRole("spinbutton", { name: /^Original year/ })).toHaveValue(2016);
  expect(screen.getByLabelText(/^Original date/)).toBeInTheDocument();
});

test("a restored draft shows its values with dots, and saving or a lock makes fields read-only", () => {
  const { rerender } = render(
    <DetailsForm
      track={track}
      onSave={vi.fn()}
      initialDraft={{
        label: "Draft Label",
        albumId: "album-blue",
        albumName: "Kind of Blue",
        genres: [{ id: "genre-jazz", name: "Jazz" }],
        year: 1959,
      }}
    />,
  );

  expect(screen.getByRole("textbox", { name: /^Label changed/ })).toHaveValue("Draft Label");
  expect(screen.getByRole("combobox", { name: /^Album changed/ })).toHaveValue("Kind of Blue");
  expect(screen.getByText("Jazz")).toBeInTheDocument();
  // A malformed key falls back to the saved value.
  expect(number(/^year$/i)).toHaveValue(2023);
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("3 unsaved changes");

  // The save lands and the track reloads: its markers clear; untouched fields follow the reload.
  const reloaded = { ...track, label: "Draft Label", bpm: 128 };
  rerender(<DetailsForm track={reloaded} onSave={vi.fn()} />);
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("2 unsaved changes");
  expect(screen.getByRole("textbox", { name: /^Label$/ })).toHaveValue("Draft Label");
  expect(number(/^bpm$/i)).toHaveValue(128);

  rerender(<DetailsForm track={reloaded} onSave={vi.fn()} saving />);
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(field(/^label/i)).toBeDisabled();
  expect(screen.getByRole("combobox", { name: /^artist/i })).toBeDisabled();

  rerender(<DetailsForm track={track} onSave={vi.fn()} disabled />);
  expect(field(/^title/i)).toBeDisabled();
  expect(field(/^lyrics/i)).toBeDisabled();
  expect(screen.getByRole("combobox", { name: /^genres/i })).toBeDisabled();
  expect(saveButton()).toBeDisabled();
});

test("a save the server trims clears its markers when the track reloads", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<DetailsForm track={track} onSave={vi.fn()} />);

  await user.type(field(/^lyrics/i), "{Enter}Line three{Enter}");
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("1 unsaved change");

  rerender(
    <DetailsForm track={{ ...track, lyrics: "Line one\nLine two\nLine three" }} onSave={vi.fn()} />,
  );
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("No changes");
  expect(field(/^lyrics$/i)).toHaveValue("Line one\nLine two\nLine three");
});

test("the Sections nav moves to a section, follows changes, and marks the section in view", async () => {
  const user = userEvent.setup();
  render(<DetailsForm track={track} onSave={vi.fn()} />);

  const nav = screen.getByRole("navigation", { name: "Sections" });
  const link = (name: RegExp) => within(nav).getByRole("link", { name });
  expect(within(nav).getAllByRole("link")).toHaveLength(4);
  expect(link(/^Essentials/)).toHaveAttribute("aria-current", "true");
  expect(link(/^Release/)).toHaveAttribute("href", "#section-release");

  await user.click(link(/^Release/));
  expect(screen.getByRole("heading", { name: "Release" })).toHaveFocus();
  expect(link(/^Release/)).toHaveAttribute("aria-current", "true");
  expect(link(/^Essentials/)).not.toHaveAttribute("aria-current");

  // An unsaved change dots its section; changing it back removes the dot.
  expect(link(/^Release$/)).toBeInTheDocument();
  await user.clear(number(/^year/i));
  await user.type(number(/^year/i), "2001");
  expect(link(/^Release changed$/)).toBeInTheDocument();
  expect(link(/^Essentials$/)).toBeInTheDocument();
  await user.clear(number(/^year/i));
  await user.type(number(/^year/i), "2023");
  expect(link(/^Release$/)).toBeInTheDocument();
});

test("fields are checked on blur and on Save, and a failed Save moves to the first invalid field", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(<DetailsForm track={track} onSave={onSave} />);
  const nextYear = new Date().getFullYear() + 1;
  const messages = {
    title: "Add a title.",
    artist: "Choose an artist.",
    year: `Use a year between 1900 and ${nextYear}.`,
    bpm: "Use a BPM between 1 and 300.",
    trackNumber: "Track number is higher than the total.",
  };
  const expectInvalid = (input: HTMLElement, message: string) => {
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toBeTruthy();
    expect(input).toHaveAccessibleDescription(message);
  };
  const expectValid = (input: HTMLElement) => {
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAccessibleDescription(/\S/);
  };

  // Title: nothing while typing; checked when it loses focus.
  await user.clear(field(/^title/i));
  expectValid(field(/^title/i));
  await user.tab();
  expectInvalid(field(/^title/i), messages.title);
  await user.type(field(/^title/i), "Coca");
  expectInvalid(field(/^title/i), messages.title);
  await user.tab();
  expectValid(field(/^title/i));

  // Artist: empty on blur; choosing one clears the message.
  const artist = screen.getByRole("combobox", { name: /^artist/i });
  await user.clear(artist);
  await user.tab();
  expectInvalid(artist, messages.artist);
  await user.type(artist, "Mil");
  await user.click(await screen.findByRole("option", { name: /Miles Davis/ }));
  expectValid(artist);

  // Year: 1900 to next year; empty is fine.
  for (const [value, valid] of [
    ["1899", false],
    [String(nextYear + 1), false],
    [String(nextYear), true],
    ["", true],
  ] as const) {
    await user.clear(number(/^year/i));
    if (value) await user.type(number(/^year/i), value);
    await user.tab();
    if (valid) expectValid(number(/^year/i));
    else expectInvalid(number(/^year/i), messages.year);
  }

  // BPM: 1 to 300.
  for (const [value, valid] of [
    ["0", false],
    ["301", false],
    ["300", true],
  ] as const) {
    await user.clear(number(/^bpm/i));
    await user.type(number(/^bpm/i), value);
    await user.tab();
    if (valid) expectValid(number(/^bpm/i));
    else expectInvalid(number(/^bpm/i), messages.bpm);
  }

  // Track number above the total: the message sits on Track number, rechecked from either field.
  await user.clear(number(/^Track number/));
  await user.type(number(/^Track number/), "15");
  await user.tab();
  expectInvalid(number(/^Track number/), messages.trackNumber);
  await user.clear(number(/^Total tracks/));
  await user.type(number(/^Total tracks/), "16");
  await user.tab();
  expectValid(number(/^Track number/));

  // Several invalid fields: nothing is sent; the first in section order gets focus.
  await user.clear(field(/^title/i));
  await user.clear(number(/^bpm/i));
  await user.type(number(/^bpm/i), "500");
  await user.click(saveButton());
  expect(onSave).not.toHaveBeenCalled();
  expect(field(/^title/i)).toHaveFocus();
  expectInvalid(field(/^title/i), messages.title);
  expectInvalid(number(/^bpm/i), messages.bpm);

  // Only an Original year left invalid, behind the closed disclosure: Save reopens and focuses it.
  await user.type(field(/^title/i), "Coca-Cola Mentos");
  await user.clear(number(/^bpm/i));
  await user.type(number(/^bpm/i), "120");
  const disclosure = screen.getByRole("button", { name: /First released earlier/ });
  await user.click(disclosure);
  await user.type(number(/^Original year/), "1800");
  await user.click(disclosure);
  expect(screen.queryByRole("spinbutton", { name: /^Original year/ })).toBeNull();
  await user.click(saveButton());
  expect(onSave).not.toHaveBeenCalled();
  expect(number(/^Original year/)).toHaveFocus();
  expectInvalid(number(/^Original year/), messages.year);
  const nav = screen.getByRole("navigation", { name: "Sections" });
  expect(within(nav).getByRole("link", { name: /^Release changed$/ })).toHaveAttribute(
    "aria-current",
    "true",
  );

  await user.clear(number(/^Original year/));
  await user.click(saveButton());
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ artistId: "artist-miles", bpm: 120, originalYear: null }),
  );
});

test("the save bar names the curator holding the lock, and offers Retry after a failed save", async () => {
  const user = userEvent.setup();
  const onRetry = vi.fn();
  const { rerender } = render(<DetailsForm track={track} onSave={vi.fn()} lockedBy="Ana" />);

  expect(within(saveBar()).getByRole("status")).toHaveTextContent(/Ana/);
  expect(within(saveBar()).queryByRole("button")).toBeNull();
  expect(field(/^title/i)).toBeDisabled();
  // Section links still work while locked.
  await user.click(screen.getByRole("link", { name: /^Lyrics/ }));
  expect(screen.getByRole("heading", { name: "Lyrics" })).toHaveFocus();

  const onSave = vi.fn();
  const onDiscard = vi.fn();
  rerender(
    <DetailsForm track={track} onSave={onSave} saveError onRetry={onRetry} onDiscard={onDiscard} />,
  );
  // With nothing to resend, the bar is the usual one.
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("No changes");
  await user.type(field(/^label/i), "!");
  expect(saveBar()).toHaveTextContent("Label");
  expect(within(saveBar()).queryByRole("button", { name: "Save changes" })).toBeNull();
  await user.click(within(saveBar()).getByRole("button", { name: "Retry" }));
  expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ label: "Old Label!" }));
  // Enter in a field retries too, never the comment prompt of a fresh save.
  await user.type(field(/^label/i), "{Enter}");
  expect(onRetry).toHaveBeenCalledTimes(2);
  expect(onSave).not.toHaveBeenCalled();
  // Discard tells the parent, which drops the failed save.
  await user.click(within(saveBar()).getByRole("button", { name: "Discard" }));
  expect(onDiscard).toHaveBeenCalledTimes(1);
  await user.type(field(/^label/i), "!");

  rerender(<DetailsForm track={track} onSave={vi.fn()} onRetry={onRetry} />);
  expect(within(saveBar()).getByRole("status")).toHaveTextContent("1 unsaved change");
  expect(within(saveBar()).queryByRole("button", { name: "Retry" })).toBeNull();
});

test("the highlighted section follows the scroll, and the bottom of the form highlights Lyrics", () => {
  let observe = () => {};
  class FakeIntersectionObserver {
    constructor(callback: () => void) {
      observe = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  try {
    render(<DetailsForm track={track} onSave={vi.fn()} />);
    const nav = screen.getByRole("navigation", { name: "Sections" });
    const current = () =>
      within(nav)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "true")
        .map((link) => link.getAttribute("href"));

    const container = document.getElementById("section-essentials")!.parentElement!;
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
      top: 0,
      height: 1000,
    } as DOMRect);
    const tops: Record<string, number> = {
      essentials: 0,
      release: 600,
      credits: 1100,
      lyrics: 1500,
    };
    for (const id of Object.keys(tops)) {
      vi.spyOn(
        document.getElementById(`details-${id}`)!,
        "getBoundingClientRect",
      ).mockImplementation(() => ({ top: tops[id] }) as DOMRect);
    }
    const scrollTo = (next: Record<string, number>) => {
      Object.assign(tops, next);
      act(() => observe());
    };

    scrollTo({});
    expect(current()).toEqual(["#section-essentials"]);
    // Release's heading enters the top 40% of the form.
    scrollTo({ essentials: -400, release: 300, credits: 700, lyrics: 1100 });
    expect(current()).toEqual(["#section-release"]);
    scrollTo({ release: -200, credits: 350, lyrics: 750 });
    expect(current()).toEqual(["#section-credits"]);
    // Scrolling back up inside Release highlights Release again.
    scrollTo({ release: 100, credits: 650, lyrics: 1050 });
    expect(current()).toEqual(["#section-release"]);

    // Scrolled to the bottom: Lyrics, even though its heading never reaches the top 40%.
    Object.defineProperty(container, "scrollTop", { configurable: true, value: 800 });
    Object.defineProperty(container, "clientHeight", { configurable: true, value: 1000 });
    Object.defineProperty(container, "scrollHeight", { configurable: true, value: 1800 });
    act(() => {
      fireEvent.scroll(container);
    });
    expect(current()).toEqual(["#section-lyrics"]);
  } finally {
    vi.unstubAllGlobals();
  }
});
