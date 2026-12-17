/**
 * @vitest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";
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
