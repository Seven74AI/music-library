import { useEffect, useId, useRef, useState } from "react";
import { Link, useFetcher } from "react-router";
import { TrackThumbnail } from "#app/components/track-thumbnail.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#app/components/ui/dialog.tsx";
import { Input } from "#app/components/ui/input.tsx";
import { type SearchResult, type TrackSearchResult } from "#app/types/search.ts";

type SearchData = { results?: SearchResult[]; error?: string };

/**
 * "Add karaoke to a track": search the library for a track, then open its
 * create-karaoke form (`/library/{id}/karaoke/new`).
 */
export function KaraokeTrackPicker({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const fetcher = useFetcher<SearchData>();
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputId = useId();

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  const handleChange = (value: string) => {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = value.trim();
    if (!trimmed) {
      setSearched("");
      return;
    }
    debounceRef.current = setTimeout(() => {
      setSearched(trimmed);
      const params = new URLSearchParams({ q: trimmed, type: "tracks", limit: "10" });
      void fetcher.load(`/api/search?${params.toString()}`);
    }, 300);
  };

  const blank = !query.trim();
  const loading = fetcher.state !== "idle" || (!blank && query.trim() !== searched);
  const tracks = (fetcher.data?.results ?? []).filter(
    (result): result is TrackSearchResult => result.type === "track",
  );

  let body: React.ReactNode;
  if (blank) {
    body = <p className="text-sm text-muted-foreground">Type a title or artist.</p>;
  } else if (loading) {
    body = (
      <p role="status" className="text-sm text-muted-foreground">
        Searching…
      </p>
    );
  } else if (fetcher.data?.error) {
    body = (
      <p role="alert" className="text-sm text-destructive">
        Couldn't search. Try again.
      </p>
    );
  } else if (tracks.length === 0) {
    body = <p className="text-sm text-muted-foreground">No tracks found.</p>;
  } else {
    body = (
      <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
        {tracks.map((track) => (
          <li key={track.id}>
            <Link
              to={`/library/${track.id}/karaoke/new`}
              onClick={() => onOpenChange(false)}
              className="flex min-h-11 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <TrackThumbnail
                title={track.title}
                artist={track.artistName}
                coverImage={track.coverImage}
                alt=""
                size="sm"
                className="shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{track.title}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {track.artistName}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add karaoke to a track</DialogTitle>
          <DialogDescription>Pick a track to open its karaoke form.</DialogDescription>
        </DialogHeader>
        <label htmlFor={inputId} className="sr-only">
          Search tracks
        </label>
        <Input
          id={inputId}
          type="search"
          value={query}
          onChange={(event) => handleChange(event.currentTarget.value)}
          placeholder="Search by title or artist"
          autoComplete="off"
          className="h-11"
        />
        <div aria-live="polite">{body}</div>
      </DialogContent>
    </Dialog>
  );
}
