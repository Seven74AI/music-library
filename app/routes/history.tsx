import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { rerunOn } from "#app/utils/rerun-on.ts";
import { data, Link } from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-provider";
import { PageErrorBoundary } from "#app/components/page-error.tsx";
import { TrackThumbnail } from "#app/components/track-thumbnail";
import { toast } from "#app/components/ui/use-toast.ts";
import { Button } from "#app/components/ui/button";
import { Checkbox } from "#app/components/ui/checkbox.tsx";
import { Icon } from "#app/components/ui/icon";
import { Label } from "#app/components/ui/label.tsx";
import { collapsePlayHistoryByTrack } from "#app/features/play-history/collapse-history.ts";
import {
  getPlayHistory,
  parseHistoryCursor,
  type PlayHistoryTrack,
} from "#app/features/play-history/play-history.server.ts";
import { useOfflineRowUnavailable } from "#app/hooks/use-offline-row-unavailable.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { isInvalidCursorError } from "#app/utils/search-validation.server.ts";
import { formatDuration } from "#app/utils/format-duration.ts";
import { formatRelativeTime } from "#app/utils/format-relative-time.ts";
import { isPlayableTrack } from "#app/utils/playable-track";
import { type Route } from "./+types/history.ts";

export type HistoryItem = {
  id: string;
  playId: string | null;
  completed: boolean;
  playedAt: string | Date;
  track: PlayHistoryTrack;
};

export async function loader({ request, url }: Route.LoaderArgs) {
  try {
    const userId = await requireUserId(request);
    const cursor = parseHistoryCursor(url.searchParams.get("cursor"));
    const { items, nextCursor } = await getPlayHistory({ userId, cursor });
    return data({ items, nextCursor });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (isInvalidCursorError(error)) {
      throw data({ error: "Invalid cursor" }, { status: 400 });
    }
    throw error;
  }
}

function formatPlayedAt(playedAt: string | Date): string {
  return new Date(playedAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function HistoryRow({ item }: { item: HistoryItem }) {
  const { playTrack, pauseTrack, resumeTrack, currentTrack, isPlaying } = useAudioPlayer();
  const track = item.track;
  const playable = isPlayableTrack({ audioFiles: track.audioFiles });
  const isCurrent = currentTrack?.id === track.id;
  const showPauseIcon = isCurrent && isPlaying;
  // Offline and not on this device: dim the row and say so on tap.
  const offlineUnavailable = useOfflineRowUnavailable(track.id) && !isCurrent;

  const handlePlay = () => {
    if (!playable) return;
    if (offlineUnavailable) {
      toast({ title: "Not available offline." });
      return;
    }
    if (isCurrent && isPlaying) {
      pauseTrack();
      return;
    }
    if (isCurrent && !isPlaying) {
      resumeTrack();
      return;
    }
    playTrack(track, { type: "track", trackId: track.id });
  };

  return (
    <li
      data-offline-unavailable={offlineUnavailable ? "true" : undefined}
      // Full-strength secondary text keeps 3:1 contrast at 50% opacity.
      className={`flex items-center gap-4 px-4 py-3 ${offlineUnavailable ? "opacity-50 [&_.text-muted-foreground]:text-foreground" : ""}`}
    >
      <Button
        variant="ghost"
        size="sm"
        className="h-10 w-10 shrink-0 p-0"
        aria-label={
          playable
            ? showPauseIcon
              ? `Pause ${track.title}`
              : isCurrent
                ? `Resume ${track.title}`
                : `Play ${track.title}`
            : `${track.title} is not playable`
        }
        disabled={!playable}
        onClick={handlePlay}
      >
        <Icon name={showPauseIcon ? "pause" : "play"} className="h-5 w-5" />
      </Button>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          <TrackThumbnail
            title={track.title}
            artist={track.artist.name}
            coverImage={track.coverImage}
            alt={track.title}
            size="sm"
          />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{track.title}</div>
            <div className="truncate text-xs text-muted-foreground">{track.artist.name}</div>
          </div>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className={
              item.completed ? "font-medium text-emerald-600 dark:text-emerald-400" : undefined
            }
          >
            {item.completed ? "Completed" : "Skipped"}
          </span>
          <span aria-hidden="true">-</span>
          <time
            dateTime={new Date(item.playedAt).toISOString()}
            title={formatPlayedAt(item.playedAt)}
          >
            {formatRelativeTime(item.playedAt)}
          </time>
        </div>
      </div>

      <div className="hidden shrink-0 text-xs text-muted-foreground sm:block">
        {formatDuration(track.duration)}
      </div>
    </li>
  );
}

export default function HistoryPage({ loaderData }: Route.ComponentProps) {
  // `loaderData` may be an offline stub (`{}`) when the offline middleware
  // patches this route, so default to empty instead of crashing.
  const initialItems = (loaderData.items ?? []) as HistoryItem[];
  const initialNextCursor = loaderData.nextCursor ?? null;
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const [collapseTracks, setCollapseTracks] = useState(false);

  const {
    data: queryData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isPending,
  } = useInfiniteQuery({
    queryKey: ["play-history"],
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams();
      if (pageParam) params.set("cursor", String(pageParam));
      const res = await fetch(`/api/history?${params}`);
      if (!res.ok) throw new Error("Failed to load history");
      return (await res.json()) as { items: HistoryItem[]; nextCursor: string | null };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
    initialPageParam: undefined as string | undefined,
    initialData: {
      pages: [{ items: initialItems as HistoryItem[], nextCursor: initialNextCursor }],
      pageParams: [undefined],
    },
  });

  const items = queryData?.pages.flatMap((page) => page.items) ?? [];
  const visibleItems = collapseTracks ? collapsePlayHistoryByTrack(items) : items;

  useEffect(() => {
    // A loaded page observes again, so a sentinel still in view asks for the next one.
    rerunOn(items.length);
    const el = loadMoreRef.current;
    if (!el || !hasNextPage || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchNextPage();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  return (
    <div className="py-8">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="heading-page">Play History</h1>
          <p className="text-muted-foreground mt-2">
            Tracks you've recently played, most recent first.
          </p>
        </div>
        <div className="flex items-center gap-2 sm:pt-1">
          <Checkbox
            id="collapse-tracks"
            checked={collapseTracks}
            onCheckedChange={(checked) => setCollapseTracks(checked === true)}
          />
          <Label htmlFor="collapse-tracks" className="text-sm font-normal cursor-pointer">
            Collapse tracks
          </Label>
        </div>
      </div>

      {isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <h3 className="text-lg font-semibold mb-4">Nothing here yet.</h3>
          <Button asChild>
            <Link to="/library">Go to your library</Link>
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border">
          {visibleItems.map((item) => (
            <HistoryRow key={item.id} item={item} />
          ))}
        </ul>
      )}

      <div
        ref={loadMoreRef}
        className="flex h-16 items-center justify-center text-sm text-muted-foreground"
      >
        {isFetchingNextPage ? (
          <Icon name="update" className="h-5 w-5 animate-spin" />
        ) : hasNextPage ? (
          "Scroll to load more"
        ) : items.length > 0 ? (
          "You're all caught up"
        ) : null}
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  return <PageErrorBoundary />;
}
