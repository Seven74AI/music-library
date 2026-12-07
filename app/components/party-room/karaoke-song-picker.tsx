/**
 * Karaoke room: lets a Host or DJ queue the next song from the room page.
 * A dialog on desktop and a bottom sheet on phones, listing singable tracks
 * (`GET /api/rooms/:code/karaoke-tracks`) with a client-side search. Choosing a
 * row appends the track through `onAdd` (the `add_track` queue intent) and keeps
 * the picker open so the host can queue several songs in a row.
 */

import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { CoverArt } from "#app/components/cover-art.tsx";
import { BottomSheet } from "#app/components/ui/bottom-sheet.tsx";
import { Button } from "#app/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#app/components/ui/dialog.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { Input } from "#app/components/ui/input.tsx";
import { Label } from "#app/components/ui/label.tsx";
import { Skeleton } from "#app/components/ui/skeleton.tsx";
import { ToastAction } from "#app/components/ui/toast.tsx";
import { toast } from "#app/components/ui/use-toast.ts";
import { coverImageUrl, trackThumbnailPixelSizes } from "#app/utils/cover-image-url.ts";
import { useIsMobile } from "#app/utils/use-mobile.ts";

const TITLE = "Add a karaoke song";
/** Toasts with an action stay 8 s (EXPERIENCE.md › Toast). */
const ACTION_TOAST_MS = 8000;

type SingableTrack = {
  id: string;
  title: string;
  artist: string;
  coverObjectKey: string | null;
};

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; tracks: SingableTrack[] };

function matches(track: SingableTrack, query: string): boolean {
  if (!query) return true;
  return track.title.toLowerCase().includes(query) || track.artist.toLowerCase().includes(query);
}

export function KaraokeSongPicker({
  code,
  onAdd,
  showKaraokeListLink,
}: {
  code: string;
  onAdd: (trackId: string) => Promise<void>;
  /** The karaoke list needs a login: guests do not get the link. */
  showKaraokeListLink: boolean;
}) {
  const isMobile = useIsMobile();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        className="min-h-11"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="microphone" className="mr-2 h-4 w-4" aria-hidden="true" />
        {TITLE}
      </Button>
      {isMobile ? (
        <BottomSheet
          open={open}
          onOpenChange={setOpen}
          title={TITLE}
          header={<span>{TITLE}</span>}
          returnFocusRef={triggerRef}
          className="h-[70vh]"
          data-testid="karaoke-song-picker-sheet"
        >
          {open ? (
            <PickerBody code={code} onAdd={onAdd} showKaraokeListLink={showKaraokeListLink} />
          ) : null}
        </BottomSheet>
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="flex max-h-[80vh] flex-col">
            <DialogHeader>
              <DialogTitle>{TITLE}</DialogTitle>
              <DialogDescription className="sr-only">
                Choose a song to add to the end of the queue.
              </DialogDescription>
            </DialogHeader>
            <PickerBody code={code} onAdd={onAdd} showKaraokeListLink={showKaraokeListLink} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function PickerBody({
  code,
  onAdd,
  showKaraokeListLink,
}: {
  code: string;
  onAdd: (trackId: string) => Promise<void>;
  showKaraokeListLink: boolean;
}) {
  const searchId = useId();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [query, setQuery] = useState("");
  // Rows already adding ignore further taps (a ref, so two quick taps cannot both pass).
  const addingIds = useRef(new Set<string>());
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setState({ status: "loading" });
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/karaoke-tracks`, {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { tracks?: SingableTrack[] };
      if (seq === loadSeq.current) setState({ status: "ready", tracks: body.tracks ?? [] });
    } catch {
      if (seq === loadSeq.current) setState({ status: "error" });
    }
  }, [code]);

  useEffect(() => {
    void load();
    return () => {
      // Ignore a response that lands after the picker closed.
      loadSeq.current += 1;
    };
  }, [load]);

  // A plain function: the Retry action calls it again for the same track.
  async function add(track: SingableTrack) {
    if (addingIds.current.has(track.id)) return;
    addingIds.current.add(track.id);
    setBusyIds(new Set(addingIds.current));
    try {
      await onAdd(track.id);
      toast({ description: "Added to the queue.", variant: "success", check: true });
    } catch {
      toast({
        description: "Couldn't add it. Try again.",
        variant: "error",
        duration: ACTION_TOAST_MS,
        action: (
          <ToastAction altText={`Retry adding ${track.title}`} onClick={() => void add(track)}>
            Retry
          </ToastAction>
        ),
      });
    } finally {
      addingIds.current.delete(track.id);
      setBusyIds(new Set(addingIds.current));
    }
  }

  const normalizedQuery = query.trim().toLowerCase();
  const visible = useMemo(
    () => (state.status === "ready" ? state.tracks.filter((t) => matches(t, normalizedQuery)) : []),
    [state, normalizedQuery],
  );

  let content: ReactNode;
  if (state.status === "loading") {
    content = (
      <div role="status" aria-busy="true" className="space-y-1">
        <span className="sr-only">Loading songs</span>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex min-h-[52px] items-center gap-3" aria-hidden="true">
            <Skeleton className="h-10 w-10 shrink-0" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (state.status === "error") {
    content = (
      <div className="space-y-3 py-4">
        <p className="text-sm text-muted-foreground" role="alert">
          Couldn't load the songs.
        </p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  } else if (state.tracks.length === 0) {
    content = (
      <div className="space-y-3 py-4">
        <p className="text-sm text-muted-foreground">No karaoke ready to sing.</p>
        {showKaraokeListLink ? (
          <Button asChild className="min-h-11">
            <Link to="/karaoke">Open the karaoke list</Link>
          </Button>
        ) : null}
      </div>
    );
  } else if (visible.length === 0) {
    content = <p className="py-4 text-sm text-muted-foreground">No songs match.</p>;
  } else {
    content = (
      <ul className="space-y-0.5" aria-label="Karaoke songs">
        {visible.map((track) => (
          <li key={track.id}>
            <button
              type="button"
              aria-label={`Add ${track.title} by ${track.artist} to the queue`}
              aria-busy={busyIds.has(track.id) || undefined}
              onClick={() => void add(track)}
              className="press-feedback flex min-h-[52px] w-full items-center gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset"
            >
              <CoverArt
                seed={{ title: track.title, artist: track.artist }}
                src={coverImageUrl(track.coverObjectKey, trackThumbnailPixelSizes.sm) || null}
                loading="lazy"
                className="h-10 w-10"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{track.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{track.artist}</span>
              </span>
              <Icon
                name="plus"
                className="h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div>
        <Label htmlFor={searchId} className="sr-only">
          Search karaoke songs
        </Label>
        <Input
          id={searchId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="Search songs or artists"
          autoComplete="off"
          className="h-11"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{content}</div>
    </div>
  );
}
