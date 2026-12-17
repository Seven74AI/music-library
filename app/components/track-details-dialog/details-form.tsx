import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { AlbumAutocomplete } from "#app/components/album-autocomplete";
import { ArtistAutocomplete } from "#app/components/artist-autocomplete";
import { GenreSelector, type Genre } from "#app/components/genre-selector";
import { Button } from "#app/components/ui/button";
import { Input } from "#app/components/ui/input";
import { Label } from "#app/components/ui/label";
import { Textarea } from "#app/components/ui/textarea";
import { type TrackMetadataChanges } from "#app/types/track-metadata";
import { cn } from "#app/utils/misc";
import { type TrackDetails } from "../track-details-dialog";

type Draft = Record<string, unknown>;

/** What the editor's close prompt asks of the form (Save changes / Discard changes). */
export interface DetailsFormActions {
  /** Saves like the save bar (same checks). False when nothing was sent. */
  save: () => boolean;
  /** Puts every field back to the saved value. */
  discard: () => void;
  /** Labels of the changed fields, in section order; empty when nothing changed. */
  changedLabels: () => string[];
}

interface DetailsFormProps {
  track: TrackDetails;
  onSave: (changes: TrackMetadataChanges) => void;
  /** Every field and Save are read-only (a lock, or a reload in flight). */
  disabled?: boolean;
  /** The edit request is in flight. */
  saving?: boolean;
  initialDraft?: Draft | null;
  onDraftChange?: (draft: Draft | null) => void;
  /** Name of the curator who holds the lock: the form is read-only and the save bar says so. */
  lockedBy?: string | null;
  /** The last save failed: the save bar offers Retry. */
  saveError?: boolean;
  /** Retry sends the current changes again (no comment prompt). */
  onRetry?: (changes: TrackMetadataChanges) => void;
  /** Discard put every field back to the saved value. */
  onDiscard?: () => void;
  /** The optional history note sent with the save ("Why this change?"). */
  note?: string;
  onNoteChange?: (note: string) => void;
  /** Lets the editor's close prompt save or discard through the form. */
  actionsRef?: React.Ref<DetailsFormActions>;
}

/** Date inputs need YYYY-MM-DD. Single-fetch revives Prisma dates as Date objects. */
export function toDateInputValue(value: string | Date | null | undefined): string {
  if (!value) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return value.toISOString().slice(0, 10);
  }
  if (typeof value !== "string") return "";
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match?.[1] ?? "";
}

const TEXT_KEYS = [
  "title",
  "year",
  "releaseDate",
  "trackNumber",
  "totalTracks",
  "totalDiscs",
  "label",
  "originalDate",
  "originalYear",
  "albumArtist",
  "bpm",
  "isrc",
  "lyrics",
] as const;
type TextKey = (typeof TEXT_KEYS)[number];

type Values = Record<TextKey, string> & {
  artistId: string;
  artistName: string;
  /** "" when the track has no album. */
  albumId: string;
  albumName: string;
  genres: Genre[];
};

type FieldKey = TextKey | "artist" | "album" | "genres";

/** Section order: drives the change list, the names in the save bar and the dots. */
const FIELDS: ReadonlyArray<{ key: FieldKey; label: string }> = [
  { key: "title", label: "Title" },
  { key: "artist", label: "Artist" },
  { key: "album", label: "Album" },
  { key: "genres", label: "Genres" },
  { key: "year", label: "Year" },
  { key: "releaseDate", label: "Release date" },
  { key: "trackNumber", label: "Track number" },
  { key: "totalTracks", label: "Total tracks" },
  { key: "totalDiscs", label: "Discs" },
  { key: "label", label: "Label" },
  { key: "originalDate", label: "Original date" },
  { key: "originalYear", label: "Original year" },
  { key: "albumArtist", label: "Album artist" },
  { key: "bpm", label: "BPM" },
  { key: "isrc", label: "ISRC" },
  { key: "lyrics", label: "Lyrics" },
];

type SectionId = "essentials" | "release" | "credits" | "lyrics";

/** The four sections, in order, with the fields each holds (drives the nav and its dots). */
const SECTIONS: ReadonlyArray<{ id: SectionId; title: string; keys: readonly FieldKey[] }> = [
  { id: "essentials", title: "Essentials", keys: ["title", "artist", "album", "genres"] },
  {
    id: "release",
    title: "Release",
    keys: [
      "year",
      "releaseDate",
      "trackNumber",
      "totalTracks",
      "totalDiscs",
      "label",
      "originalDate",
      "originalYear",
    ],
  },
  { id: "credits", title: "Credits & tags", keys: ["albumArtist", "bpm", "isrc"] },
  { id: "lyrics", title: "Lyrics", keys: ["lyrics"] },
];

const sectionOf = (key: FieldKey) =>
  SECTIONS.find((section) => section.keys.includes(key))?.id ?? "essentials";

const toInt = (value: string) => (value ? parseInt(value, 10) : null);

type Errors = Partial<Record<FieldKey, string>>;

/** Whole number within [min, max]; empty is valid. */
function outOfRange(value: string, min: number, max: number) {
  if (value.trim() === "") return false;
  const n = Number(value);
  return !Number.isInteger(n) || n < min || n > max;
}

function validate(values: Values): Errors {
  const errors: Errors = {};
  const nextYear = new Date().getFullYear() + 1;
  const yearMessage = `Use a year between 1900 and ${nextYear}.`;
  if (!values.title.trim()) errors.title = "Add a title.";
  if (!values.artistId) errors.artist = "Choose an artist.";
  if (outOfRange(values.year, 1900, nextYear)) errors.year = yearMessage;
  if (outOfRange(values.originalYear, 1900, nextYear)) errors.originalYear = yearMessage;
  if (outOfRange(values.bpm, 1, 300)) errors.bpm = "Use a BPM between 1 and 300.";
  const trackNumber = toInt(values.trackNumber);
  const totalTracks = toInt(values.totalTracks);
  if (trackNumber != null && totalTracks != null && trackNumber > totalTracks) {
    errors.trackNumber = "Track number is higher than the total.";
  }
  return errors;
}

/** The element a failed Save focuses for a field. */
function fieldElement(key: FieldKey): HTMLElement | null {
  if (key === "artist") {
    return document.getElementById("details-artist-field")?.querySelector("input") ?? null;
  }
  return document.getElementById(`details-${key}`);
}

const numberText = (value: number | null) => (value == null ? "" : String(value));

function toValues(track: TrackDetails): Values {
  return {
    title: track.title,
    artistId: track.artist.id,
    artistName: track.artist.name,
    albumId: track.albumRecord?.id ?? "",
    albumName: track.albumRecord?.name ?? "",
    genres: track.genres.map((g) => ({ id: g.id, name: g.name, trackCount: 0 })),
    year: numberText(track.year),
    releaseDate: toDateInputValue(track.releaseDate),
    trackNumber: numberText(track.trackNumber),
    totalTracks: numberText(track.totalTracks),
    totalDiscs: numberText(track.totalDiscs),
    label: track.label ?? "",
    originalDate: toDateInputValue(track.originalDate),
    originalYear: numberText(track.originalYear),
    albumArtist: track.albumArtist ?? "",
    bpm: numberText(track.bpm),
    isrc: track.isrc ?? "",
    lyrics: track.lyrics ?? "",
  };
}

const genreKey = (genres: Genre[]) =>
  genres
    .map((g) => g.id)
    .sort()
    .join("\n");

function differs(values: Values, saved: Values, key: FieldKey) {
  if (key === "artist") return values.artistId !== saved.artistId;
  if (key === "album") return values.albumId !== saved.albumId;
  if (key === "genres") return genreKey(values.genres) !== genreKey(saved.genres);
  return values[key] !== saved[key];
}

function draftString(draft: Draft, key: string) {
  const value = draft[key];
  return typeof value === "string" ? value : undefined;
}

function isDraftGenre(value: unknown): value is { id: string; name: string } {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { name?: unknown }).name === "string"
  );
}

/** Missing or malformed keys fall back to the saved value. */
function fromDraft(saved: Values, draft: Draft | null | undefined): Values {
  if (!draft) return saved;
  const values: Values = { ...saved };
  for (const key of TEXT_KEYS) {
    const value = draftString(draft, key);
    if (value !== undefined) values[key] = value;
  }
  const artistId = draftString(draft, "artistId");
  if (artistId !== undefined) {
    values.artistId = artistId;
    values.artistName = draftString(draft, "artistName") ?? "";
  }
  if ("albumId" in draft) {
    const albumId = draft.albumId;
    if (albumId === null || albumId === "") {
      values.albumId = "";
      values.albumName = "";
    } else if (typeof albumId === "string") {
      values.albumId = albumId;
      values.albumName = draftString(draft, "albumName") ?? "";
    }
  }
  if (Array.isArray(draft.genres) && draft.genres.every(isDraftGenre)) {
    values.genres = draft.genres.map((g) => ({ id: g.id, name: g.name, trackCount: 0 }));
  }
  return values;
}

function copyField(target: Values, source: Values, key: FieldKey) {
  if (key === "artist") {
    target.artistId = source.artistId;
    target.artistName = source.artistName;
  } else if (key === "album") {
    target.albumId = source.albumId;
    target.albumName = source.albumName;
  } else if (key === "genres") {
    target.genres = source.genres;
  } else {
    target[key] = source[key];
  }
}

/** What the server stores for the trimmed text fields (see `toChanges`). */
function normalized(values: Values): Values {
  return {
    ...values,
    title: values.title.trim(),
    albumArtist: values.albumArtist.trim(),
    label: values.label.trim(),
    isrc: values.isrc.trim(),
    lyrics: values.lyrics.trim(),
  };
}

/**
 * The saved track changed (a save, an undo, another curator): untouched fields follow it, and so
 * do edited fields the new saved value now matches once trimmed (the save just landed).
 */
function rebase(values: Values, oldSaved: Values, newSaved: Values): Values {
  const next: Values = { ...values };
  const trimmed = normalized(values);
  for (const field of FIELDS) {
    if (!differs(values, oldSaved, field.key) || !differs(trimmed, newSaved, field.key)) {
      copyField(next, newSaved, field.key);
    }
  }
  return next;
}

/** Changed fields only; `null` when nothing changed. */
function toDraft(values: Values, changed: ReadonlySet<FieldKey>): Draft | null {
  if (changed.size === 0) return null;
  const draft: Draft = {};
  for (const key of changed) {
    if (key === "artist") {
      draft.artistId = values.artistId;
      draft.artistName = values.artistName;
    } else if (key === "album") {
      draft.albumId = values.albumId || null;
      draft.albumName = values.albumName;
    } else if (key === "genres") {
      draft.genres = values.genres.map((g) => ({ id: g.id, name: g.name }));
    } else {
      draft[key] = values[key];
    }
  }
  return draft;
}

function toChanges(values: Values): TrackMetadataChanges {
  return {
    title: values.title.trim(),
    artistId: values.artistId,
    albumId: values.albumId || null,
    genreIds: values.genres.map((g) => g.id),
    year: toInt(values.year),
    trackNumber: toInt(values.trackNumber),
    albumArtist: values.albumArtist.trim() || null,
    bpm: toInt(values.bpm),
    label: values.label.trim() || null,
    isrc: values.isrc.trim() || null,
    releaseDate: values.releaseDate || null,
    originalDate: values.originalDate || null,
    originalYear: toInt(values.originalYear),
    totalTracks: toInt(values.totalTracks),
    totalDiscs: toInt(values.totalDiscs),
    lyrics: values.lyrics.trim() || null,
  };
}

function ChangeDot() {
  return (
    <>
      {/* The space keeps the accessible name "Title changed", not "Titlechanged". */}{" "}
      <span aria-hidden className="inline-block size-[7px] shrink-0 rounded-full bg-primary" />
      <span className="sr-only">changed</span>
    </>
  );
}

/** Label content: the name, then the change dot when the field differs from the saved value. */
function labelText(text: string, changed: boolean) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {text}
      {changed ? <ChangeDot /> : null}
    </span>
  );
}

const changedBorder = "border-primary/70";
const changedComboboxBorder = "[&_[role=combobox]]:border-primary/70";

function summarize(names: string[]) {
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} +${names.length - 3} more`;
}

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} className="pt-1 text-[13px] text-destructive">
      {message}
    </p>
  );
}

/** Time a nav click owns the highlight before the scroll observer takes over again. */
const NAV_CLICK_HOLD_MS = 800;

export function DetailsForm({
  track,
  onSave,
  disabled = false,
  saving = false,
  initialDraft = null,
  onDraftChange,
  lockedBy = null,
  saveError = false,
  onRetry,
  onDiscard,
  note = "",
  onNoteChange,
  actionsRef,
}: DetailsFormProps) {
  const saved = useMemo(() => toValues(track), [track]);
  const [values, setValues] = useState<Values>(() => fromDraft(saved, initialDraft));
  const [base, setBase] = useState(saved);
  if (base !== saved) {
    setBase(saved);
    setValues((prev) => rebase(prev, base, saved));
  }
  const [errors, setErrors] = useState<Errors>({});
  const [originalOpen, setOriginalOpen] = useState(
    () => values.originalDate !== "" || values.originalYear !== "",
  );
  const [activeSection, setActiveSection] = useState<SectionId>("essentials");
  const scrollRef = useRef<HTMLDivElement>(null);
  const navHoldUntil = useRef(0);
  // A new object per failed Save, so the same field is focused again on the next one.
  const [focusRequest, setFocusRequest] = useState<{ key: FieldKey } | null>(null);
  const locked = lockedBy != null;
  const readOnly = disabled || saving || locked;

  const changed = useMemo(
    () => FIELDS.filter((field) => differs(values, saved, field.key)),
    [values, saved],
  );
  const changedKeys = useMemo(() => new Set(changed.map((field) => field.key)), [changed]);
  const isChanged = (key: FieldKey) => changedKeys.has(key);
  const draft = useMemo(() => toDraft(values, changedKeys), [values, changedKeys]);

  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);

  // The section in view follows the scroll: the last section whose heading has reached the top
  // 40% of the form, or the last section once the form is scrolled to the bottom.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const headings = SECTIONS.map((section) => document.getElementById(`details-${section.id}`));
    const update = () => {
      if (Date.now() < navHoldUntil.current) return;
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2 && root.scrollTop > 0) {
        setActiveSection(SECTIONS[SECTIONS.length - 1]!.id);
        return;
      }
      const box = root.getBoundingClientRect();
      const line = box.top + box.height * 0.4;
      let active: SectionId = SECTIONS[0]!.id;
      SECTIONS.forEach((section, index) => {
        const heading = headings[index];
        if (heading && heading.getBoundingClientRect().top <= line) active = section.id;
      });
      setActiveSection(active);
    };
    const observer = new IntersectionObserver(update, {
      root,
      rootMargin: "0px 0px -60% 0px",
    });
    for (const heading of headings) if (heading) observer.observe(heading);
    root.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", update);
    };
  }, []);

  // After a failed Save: move to the first invalid field once it is rendered (Original may have
  // just opened).
  useEffect(() => {
    if (!focusRequest) return;
    const element = fieldElement(focusRequest.key);
    element?.scrollIntoView?.({ block: "center" });
    element?.focus({ preventScroll: true });
  }, [focusRequest]);

  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  /** Re-checks fields when one loses focus; never on each keystroke. */
  const recheck = (...keys: FieldKey[]) => {
    const next = validate(values);
    setErrors((prev) => {
      const merged = { ...prev };
      for (const key of keys) merged[key] = next[key];
      return merged;
    });
  };

  const errorProps = (key: FieldKey, describedBy?: string) => {
    const ids = [errors[key] ? `details-${key}-error` : null, describedBy].filter(Boolean);
    return {
      "aria-invalid": errors[key] ? true : undefined,
      "aria-describedby": ids.length > 0 ? ids.join(" ") : undefined,
    };
  };

  const textInput = (key: TextKey) => ({
    id: `details-${key}`,
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(key, e.target.value),
    disabled: readOnly,
    className: cn(isChanged(key) && changedBorder, errors[key] && "border-input-invalid"),
    ...errorProps(key),
  });

  const handleArtistChange = (id: string | null, name: string) => {
    setValues((prev) => ({ ...prev, artistId: id ?? "", artistName: name }));
    if (id && errors.artist) setErrors((prev) => ({ ...prev, artist: undefined }));
  };

  const handleCreateArtist = async (name: string) => {
    try {
      const response = await fetch("/api/artists/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        const errorData = (await response.json()) as { error?: string };
        throw new Error(errorData.error || "Failed to create artist");
      }
      const data = (await response.json()) as { artist: { id: string; name: string } };
      handleArtistChange(data.artist.id, data.artist.name);
    } catch (error) {
      console.error("Error creating artist:", error);
      throw error;
    }
  };

  const handleCreateGenre = async (name: string): Promise<Genre> => {
    try {
      const response = await fetch("/api/genres", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        const errorData = (await response.json()) as { error?: string };
        throw new Error(errorData.error || "Failed to create genre");
      }
      const data = (await response.json()) as {
        genre: { id: string; name: string; trackCount: number };
      };
      return data.genre;
    } catch (error) {
      console.error("Error creating genre:", error);
      throw error;
    }
  };

  /** Checks every field; on failure shows the messages and moves to the first invalid field. */
  const validateAll = () => {
    const nextErrors = validate(values);
    setErrors(nextErrors);
    const first = FIELDS.find((field) => nextErrors[field.key]);
    if (!first) return true;
    if (first.key === "originalYear") setOriginalOpen(true);
    navHoldUntil.current = Date.now() + NAV_CLICK_HOLD_MS;
    setActiveSection(sectionOf(first.key));
    setFocusRequest({ key: first.key });
    return false;
  };

  /** Save, or Retry after a failed save; false when nothing was sent. */
  const submitChanges = () => {
    if (readOnly || changed.length === 0) return false;
    if (!validateAll()) return false;
    if (saveError) onRetry?.(toChanges(values));
    else onSave(toChanges(values));
    return true;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // After a failed save, Enter retries like the Retry button.
    submitChanges();
  };

  const handleDiscard = () => {
    setValues(saved);
    setErrors({});
    onDiscard?.();
  };

  useImperativeHandle(actionsRef, () => ({
    save: submitChanges,
    discard: handleDiscard,
    changedLabels: () => changed.map((field) => field.label),
  }));

  // "Add a note" opens the note field above the save bar; it folds away once nothing is unsaved.
  const [noteOpen, setNoteOpen] = useState(false);
  const noteRef = useRef<HTMLInputElement>(null);
  const focusNote = useRef(false);
  useEffect(() => {
    if (!noteOpen || !focusNote.current) return;
    focusNote.current = false;
    noteRef.current?.focus();
  }, [noteOpen]);

  const goToSection = (e: React.MouseEvent<HTMLAnchorElement>, id: SectionId) => {
    e.preventDefault();
    navHoldUntil.current = Date.now() + NAV_CLICK_HOLD_MS;
    setActiveSection(id);
    const heading = document.getElementById(`details-${id}`);
    heading?.scrollIntoView?.({ block: "start" });
    heading?.focus({ preventScroll: true });
  };

  const sectionMarked = (id: SectionId) => {
    const section = SECTIONS.find((s) => s.id === id)!;
    const hasChange = section.keys.some((key) => changedKeys.has(key));
    const hasError = section.keys.some((key) => errors[key]);
    return hasChange ? "changed" : hasError ? "has an error" : null;
  };

  const count = changed.length;
  if (noteOpen && count === 0) setNoteOpen(false);
  // Nothing left to save: the note goes too, so it never rides along with a later, unrelated change.
  useEffect(() => {
    if (count === 0 && note !== "") onNoteChange?.("");
  }, [count, note, onNoteChange]);
  const showNote = !locked && count > 0 && (noteOpen || note !== "");
  const showSaveError = saveError && !locked && count > 0;
  const status = locked
    ? `${lockedBy} is editing this track.`
    : showSaveError
      ? "Couldn't save. Try again."
      : count === 0
        ? "No changes"
        : `${count} unsaved change${count === 1 ? "" : "s"}`;

  return (
    // noValidate: the form checks its own fields (min/max would block Save without a message).
    // Phones: 44 px fields (touch targets).
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col max-md:[&_input]:h-11"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row md:gap-6">
        <nav aria-label="Sections" className="min-w-0 shrink-0 md:w-[168px]">
          <ul className="flex gap-2 overflow-x-auto px-1 pt-1 pb-1 whitespace-nowrap md:flex-col md:gap-1 md:overflow-visible md:whitespace-normal">
            {SECTIONS.map((section) => {
              const active = activeSection === section.id;
              const mark = sectionMarked(section.id);
              return (
                <li key={section.id} className="shrink-0">
                  <a
                    href={`#section-${section.id}`}
                    aria-current={active ? "true" : undefined}
                    onClick={(e) => goToSection(e, section.id)}
                    className={cn(
                      "flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none md:rounded-md md:border-transparent md:px-3",
                      active
                        ? "border-transparent bg-brand-tint text-brand-ink"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {section.title}
                    {mark ? (
                      <>
                        {" "}
                        <span
                          aria-hidden
                          className="inline-block size-[7px] shrink-0 rounded-full bg-primary"
                        />
                        <span className="sr-only">{mark}</span>
                      </>
                    ) : null}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        <div
          ref={scrollRef}
          data-editor-scroll
          className="min-h-0 min-w-0 flex-1 space-y-8 overflow-y-auto px-1 pt-1 pb-6"
        >
          <section
            id="section-essentials"
            aria-labelledby="details-essentials"
            className="space-y-4"
          >
            <h2 id="details-essentials" tabIndex={-1} className="heading-card">
              Essentials
            </h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
              <div className="col-span-2 md:col-span-3">
                <Label htmlFor="details-title">
                  <span className="inline-flex items-center gap-1.5">
                    Title <span className="text-destructive">*</span>
                    {isChanged("title") ? <ChangeDot /> : null}
                  </span>
                </Label>
                <Input
                  {...textInput("title")}
                  onBlur={() => recheck("title")}
                  placeholder="Track title"
                />
                <FieldError id="details-title-error" message={errors.title} />
              </div>

              <div
                id="details-artist-field"
                className={cn(
                  "col-span-2 md:col-span-3",
                  isChanged("artist") && changedComboboxBorder,
                )}
              >
                <ArtistAutocomplete
                  value={values.artistId || null}
                  artistName={values.artistId ? values.artistName : null}
                  onChange={handleArtistChange}
                  onCreateNew={handleCreateArtist}
                  onBlur={() => recheck("artist")}
                  label={labelText("Artist", isChanged("artist"))}
                  error={errors.artist}
                  required
                  disabled={readOnly}
                />
              </div>

              <div
                className={cn(
                  "col-span-2 md:col-span-3",
                  isChanged("album") && changedComboboxBorder,
                )}
              >
                <AlbumAutocomplete
                  value={values.albumId || null}
                  albumName={values.albumId ? values.albumName : null}
                  onChange={(id, name) =>
                    setValues((prev) => ({ ...prev, albumId: id ?? "", albumName: name }))
                  }
                  label={labelText("Album", isChanged("album"))}
                  disabled={readOnly}
                />
                <p className="pt-1 text-[13px] text-muted-foreground">
                  Choose an existing album. Clear the field to remove it.
                </p>
              </div>

              <div
                className={cn(
                  "relative col-span-2 md:col-span-3",
                  isChanged("genres") && changedComboboxBorder,
                )}
              >
                <GenreSelector
                  selectedGenres={values.genres}
                  onChange={(genres) => set("genres", genres)}
                  onCreateNew={handleCreateGenre}
                  label={labelText("Genres", isChanged("genres"))}
                  disabled={readOnly}
                />
              </div>
            </div>
          </section>

          <section id="section-release" aria-labelledby="details-release" className="space-y-4">
            <h2 id="details-release" tabIndex={-1} className="heading-card">
              Release
            </h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
              <div className="col-span-1 md:col-span-2">
                <Label htmlFor="details-year">{labelText("Year", isChanged("year"))}</Label>
                <Input
                  {...textInput("year")}
                  onBlur={() => recheck("year")}
                  type="number"
                  placeholder="Release year"
                  min="1900"
                  max={new Date().getFullYear() + 1}
                />
                <FieldError id="details-year-error" message={errors.year} />
              </div>
              <div className="col-span-1 md:col-span-2">
                <Label htmlFor="details-releaseDate">
                  {labelText("Release date", isChanged("releaseDate"))}
                </Label>
                <Input {...textInput("releaseDate")} type="date" />
              </div>
              <div
                role="group"
                aria-labelledby="details-track-group"
                className="col-span-2 md:col-span-2"
              >
                <span
                  id="details-track-group"
                  className="inline-flex items-center gap-1.5 text-sm font-medium"
                >
                  Track
                  {isChanged("trackNumber") || isChanged("totalTracks") ? (
                    <span aria-hidden className="inline-block size-[7px] rounded-full bg-primary" />
                  ) : null}
                </span>
                <div className="flex items-center gap-2">
                  <Label htmlFor="details-trackNumber" className="sr-only">
                    {labelText("Track number", isChanged("trackNumber"))}
                  </Label>
                  <Input
                    {...textInput("trackNumber")}
                    onBlur={() => recheck("trackNumber")}
                    type="number"
                    placeholder="1"
                    min="1"
                  />
                  <span aria-hidden className="text-sm text-muted-foreground">
                    of
                  </span>
                  <Label htmlFor="details-totalTracks" className="sr-only">
                    {labelText("Total tracks", isChanged("totalTracks"))}
                  </Label>
                  <Input
                    {...textInput("totalTracks")}
                    onBlur={() => recheck("trackNumber")}
                    type="number"
                    placeholder="12"
                    min="1"
                  />
                </div>
                <FieldError id="details-trackNumber-error" message={errors.trackNumber} />
              </div>
              <div className="col-span-2 md:col-span-2">
                <Label htmlFor="details-totalDiscs">
                  {labelText("Discs", isChanged("totalDiscs"))}
                </Label>
                <Input {...textInput("totalDiscs")} type="number" placeholder="1" min="1" />
              </div>
              <div className="col-span-2 md:col-span-4">
                <Label htmlFor="details-label">{labelText("Label", isChanged("label"))}</Label>
                <Input {...textInput("label")} placeholder="Record label" />
              </div>
            </div>

            <Button
              type="button"
              variant="ghost"
              className="min-h-11 px-2"
              aria-expanded={originalOpen}
              aria-controls="details-original"
              onClick={() => setOriginalOpen((open) => !open)}
            >
              + First released earlier{" "}
              <span className="text-muted-foreground">(original date)</span>
            </Button>
            {originalOpen ? (
              <div id="details-original" className="grid grid-cols-2 gap-4 md:grid-cols-6">
                <div className="col-span-2 md:col-span-2">
                  <Label htmlFor="details-originalDate">
                    {labelText("Original date", isChanged("originalDate"))}
                  </Label>
                  <Input {...textInput("originalDate")} type="date" />
                </div>
                <div className="col-span-2 md:col-span-2">
                  <Label htmlFor="details-originalYear">
                    {labelText("Original year", isChanged("originalYear"))}
                  </Label>
                  <Input
                    {...textInput("originalYear")}
                    onBlur={() => recheck("originalYear")}
                    type="number"
                    placeholder="Original release year"
                    min="1900"
                    max={new Date().getFullYear() + 1}
                  />
                  <FieldError id="details-originalYear-error" message={errors.originalYear} />
                </div>
              </div>
            ) : null}
          </section>

          <section id="section-credits" aria-labelledby="details-credits" className="space-y-4">
            <h2 id="details-credits" tabIndex={-1} className="heading-card">
              Credits &amp; tags
            </h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-6">
              <div className="col-span-2 md:col-span-2">
                <Label htmlFor="details-albumArtist">
                  {labelText("Album artist", isChanged("albumArtist"))}
                </Label>
                <Input {...textInput("albumArtist")} placeholder="Album artist name" />
              </div>
              <div className="col-span-2 md:col-span-2">
                <Label htmlFor="details-bpm">{labelText("BPM", isChanged("bpm"))}</Label>
                <Input
                  {...textInput("bpm")}
                  onBlur={() => recheck("bpm")}
                  type="number"
                  placeholder="120"
                  min="1"
                  max="300"
                />
                <FieldError id="details-bpm-error" message={errors.bpm} />
              </div>
              <div className="col-span-2 md:col-span-2">
                <Label htmlFor="details-isrc">{labelText("ISRC", isChanged("isrc"))}</Label>
                <Input {...textInput("isrc")} placeholder="USRC17607839" />
              </div>
            </div>
          </section>

          <section id="section-lyrics" aria-labelledby="details-lyrics" className="space-y-4">
            <h2 id="details-lyrics" tabIndex={-1} className="heading-card">
              Lyrics
            </h2>
            <div>
              <Label htmlFor="details-lyrics-input">
                {labelText("Lyrics", isChanged("lyrics"))}
              </Label>
              <Textarea
                id="details-lyrics-input"
                value={values.lyrics}
                onChange={(e) => set("lyrics", e.target.value)}
                placeholder="Song lyrics..."
                rows={8}
                aria-describedby="details-lyrics-hint"
                className={cn(
                  "field-sizing-content min-h-[12rem]",
                  isChanged("lyrics") && changedBorder,
                )}
                disabled={readOnly}
              />
              <p id="details-lyrics-hint" className="pt-1 text-[13px] text-muted-foreground">
                Karaoke timing is edited in the karaoke editor.
              </p>
            </div>
          </section>
        </div>
      </div>

      <div
        data-testid="details-save-bar"
        className="shrink-0 space-y-3 border-t bg-background pt-4"
      >
        {showNote ? (
          <div>
            <Label htmlFor="details-note">Why this change? (optional)</Label>
            <Input
              ref={noteRef}
              id="details-note"
              value={note}
              onChange={(e) => onNoteChange?.(e.target.value)}
              disabled={readOnly}
              maxLength={500}
            />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 text-sm">
            <p
              role="status"
              aria-live="polite"
              className={cn(
                "flex items-center gap-2 font-medium",
                showSaveError && "text-destructive",
              )}
            >
              {count > 0 && !locked && !showSaveError ? (
                <span aria-hidden className="inline-block size-[7px] rounded-full bg-primary" />
              ) : null}
              {status}
            </p>
            {count > 0 && !locked ? (
              <p className="truncate text-muted-foreground">
                {summarize(changed.map((field) => field.label))}
              </p>
            ) : null}
            {count > 0 && !locked && !showNote ? (
              <button
                type="button"
                className="min-h-11 text-primary underline-offset-4 hover:underline md:min-h-0"
                onClick={() => {
                  focusNote.current = true;
                  setNoteOpen(true);
                }}
                disabled={readOnly}
              >
                Add a note
              </button>
            ) : null}
          </div>
          {locked ? null : (
            <>
              {count > 0 ? (
                // Desktop only: on phones Discard lives in the close prompt.
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 max-md:hidden md:min-h-10"
                  onClick={handleDiscard}
                  disabled={readOnly}
                >
                  Discard
                </Button>
              ) : null}
              {showSaveError ? (
                // A submit button, so Enter in a field retries as well (see handleSubmit).
                <Button type="submit" className="min-h-11 md:min-h-10" disabled={readOnly}>
                  {saving ? "Saving…" : "Retry"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  className="min-h-11 md:min-h-10"
                  disabled={count === 0 || readOnly}
                >
                  {saving ? (
                    "Saving…"
                  ) : (
                    <>
                      Save <span className="max-md:hidden">changes</span>
                    </>
                  )}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </form>
  );
}
