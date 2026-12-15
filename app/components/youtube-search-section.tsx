/**
 * "From YouTube" section on the search page (gh-802, PRD R4/R7/R20/R21/R24).
 *
 * Sits below the catalog results. It is keyed to the submitted query: until the
 * input matches what was submitted, it only offers a prompt row, so typing never
 * spends a YouTube search. Each row links out to YouTube and carries an Add button
 * (gh-803, PRD R9/R13); the add state lives in the page so it survives the rows
 * unmounting when the input stops matching the submitted query.
 */

import { useId } from "react";
import { Button } from "#app/components/ui/button.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { formatDuration } from "#app/utils/format-duration.ts";
import { cn } from "#app/utils/misc.tsx";
import { type VideoData } from "#app/utils/youtube-utils.ts";

/** Mirrors the server cache key: trimmed, lower-cased, whitespace collapsed. */
export function normaliseYoutubeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Per-video add state, keyed by video id. A missing key is Idle. */
export type YoutubeAddState = "adding" | "added" | "failed";

type YoutubeSectionData =
  | { status: "ok"; results: VideoData[]; fetchedAt: string }
  | { status: "limit-reached" }
  | { status: "unavailable" };

/** Anything without a known `status` (a 400 `{ error }`, a thrown response) is unavailable. */
function toSectionData(raw: unknown): YoutubeSectionData | null {
  if (raw == null) return null;
  if (typeof raw !== "object" || !("status" in raw)) return { status: "unavailable" };
  const value = raw as { status: unknown; results?: unknown; fetchedAt?: unknown };
  if (value.status === "ok" && Array.isArray(value.results)) {
    return {
      status: "ok",
      results: value.results as VideoData[],
      fetchedAt: typeof value.fetchedAt === "string" ? value.fetchedAt : "",
    };
  }
  if (value.status === "limit-reached") return { status: "limit-reached" };
  return { status: "unavailable" };
}

function updatedAgo(fetchedAt: string, now: number): string {
  const at = Date.parse(fetchedAt);
  if (!Number.isFinite(at)) return "just now";
  const minutes = Math.floor((now - at) / 60_000);
  return minutes < 1 ? "just now" : `${minutes} min ago`;
}

interface YoutubeSearchSectionProps {
  /** Current input text. */
  query: string;
  /** Query the last YouTube request was made for, or null when none was made. */
  submittedQuery: string | null;
  /** Raw JSON from `/api/youtube-search` (anything without a `status` reads as unavailable). */
  data: unknown;
  isLoading: boolean;
  isRefreshing: boolean;
  /** Same as pressing Enter: search YouTube (and the catalog) for the current input. */
  onSearch: () => void;
  /** Re-request the submitted query, bypassing the cache (`refresh=1`). */
  onRefresh: () => void;
  /** Re-request the submitted query after an error. */
  onRetry: () => void;
  /** Add state per video id; ids not present are Idle. */
  addStates: Record<string, YoutubeAddState>;
  /** Add a video to the signed-in user's library. */
  onAdd: (videoId: string) => void;
}

export function YoutubeSearchSection({
  query,
  submittedQuery,
  data,
  isLoading,
  isRefreshing,
  onSearch,
  onRefresh,
  onRetry,
  addStates,
  onAdd,
}: YoutubeSearchSectionProps) {
  const headingId = useId();
  const trimmed = query.trim();
  const submitted = submittedQuery?.trim() ?? "";
  const matchesSubmitted =
    submittedQuery != null &&
    normaliseYoutubeQuery(query) === normaliseYoutubeQuery(submittedQuery);
  const sectionData = toSectionData(data);

  const heading = (
    <h2 id={headingId} tabIndex={-1} className="heading-section flex items-center gap-2">
      <Icon name="youtube" className="h-4 w-4 text-red-500" />
      From YouTube
    </h2>
  );

  let content: React.ReactNode;
  if (!matchesSubmitted || (!sectionData && !isLoading)) {
    content = (
      <>
        {heading}
        <button
          type="button"
          onClick={onSearch}
          className="mt-2 flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-muted"
        >
          <Icon name="magnifying-glass" className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">Search YouTube for “{trimmed}”</span>
          <span aria-hidden className="text-muted-foreground">
            ⏎
          </span>
        </button>
      </>
    );
  } else if (isLoading && !isRefreshing) {
    content = (
      <>
        {heading}
        <ul aria-busy="true" aria-label="Loading YouTube results" className="mt-2 space-y-2">
          {[0, 1, 2].map((i) => (
            <li key={i} className="flex items-center gap-3 py-2">
              <div className="h-[54px] w-24 shrink-0 animate-pulse rounded-md bg-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
                <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  } else if (sectionData?.status === "limit-reached") {
    content = (
      <>
        {heading}
        <p role="status" className="mt-2 text-sm">
          YouTube search limit reached, try later
        </p>
        <Button asChild variant="outline" className="mt-3 h-10 max-w-full">
          <a
            href={`https://www.youtube.com/results?search_query=${encodeURIComponent(submitted)}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Search “${submitted}” on YouTube (opens in a new tab)`}
          >
            <Icon name="link-2" className="mr-1.5 h-4 w-4 shrink-0" />
            <span className="truncate">Search “{submitted}” on YouTube</span>
          </a>
        </Button>
      </>
    );
  } else if (sectionData?.status === "ok") {
    content = (
      <>
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {heading}
            <p className="truncate text-xs text-muted-foreground">
              “{submitted}” · updated {updatedAgo(sectionData.fetchedAt, Date.now())}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 shrink-0"
            onClick={onRefresh}
            disabled={isRefreshing}
          >
            <Icon name="update" className={cn("mr-1.5 h-4 w-4", isRefreshing && "animate-spin")} />
            Refresh
          </Button>
        </header>
        {sectionData.results.length === 0 ? (
          <p className="mt-2 py-2 text-sm text-muted-foreground">
            No YouTube results for “{submitted}”.
          </p>
        ) : (
          <ul aria-busy={isRefreshing} className="mt-2 divide-y divide-border/60">
            {sectionData.results.slice(0, 10).map((video) => (
              <YoutubeResultRow
                key={video.id}
                video={video}
                addState={addStates[video.id]}
                onAdd={onAdd}
              />
            ))}
          </ul>
        )}
      </>
    );
  } else {
    content = (
      <>
        {heading}
        <p role="alert" className="mt-2 text-sm">
          YouTube search is unavailable right now
        </p>
        <Button type="button" variant="outline" className="mt-3 h-10" onClick={onRetry}>
          Try again
        </Button>
      </>
    );
  }

  return (
    <section aria-labelledby={headingId} className="mt-6 rounded-xl bg-muted/40 p-3">
      {content}
    </section>
  );
}

function YoutubeResultRow({
  video,
  addState,
  onAdd,
}: {
  video: VideoData;
  addState: YoutubeAddState | undefined;
  onAdd: (videoId: string) => void;
}) {
  const adding = addState === "adding";
  const failed = addState === "failed";
  return (
    <li className="flex items-center gap-3 py-2">
      <a
        href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-w-0 flex-1 items-center gap-3"
        aria-label={`Open “${video.title}” on YouTube (opens in a new tab)`}
      >
        <div className="relative h-[54px] w-24 shrink-0 overflow-hidden rounded-md bg-muted">
          {video.thumbnailUrl ? (
            <img
              src={video.thumbnailUrl}
              alt=""
              loading="lazy"
              className="h-full w-full object-cover"
            />
          ) : null}
          {video.duration != null ? (
            <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[10px] font-medium text-white">
              {formatDuration(video.duration)}
            </span>
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-medium">{video.title}</p>
          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <span className="truncate">{video.artist}</span>
            {video.duration != null ? (
              <span className="shrink-0">· {formatDuration(video.duration)}</span>
            ) : null}
            <Icon name="link-2" className="h-3 w-3 shrink-0" aria-hidden />
          </p>
          {addState === "added" ? (
            <p role="status" className="text-xs text-muted-foreground">
              Added · audio processing
            </p>
          ) : null}
          {failed ? (
            <p role="alert" className="text-xs text-destructive">
              Couldn't add this. Try again.
            </p>
          ) : null}
        </div>
      </a>
      {addState === "added" ? (
        <Icon name="check-circled" className="h-5 w-5 shrink-0 text-primary" aria-hidden />
      ) : (
        <Button
          type="button"
          variant="outline"
          className="h-10 shrink-0"
          disabled={adding}
          onClick={() => onAdd(video.id)}
          aria-label={
            failed
              ? `Try again: add “${video.title}” to my library`
              : adding
                ? `Adding “${video.title}” to my library`
                : `Add “${video.title}” to my library`
          }
        >
          <Icon
            name={adding ? "update" : "plus"}
            className={cn("mr-1.5 h-4 w-4", adding && "animate-spin")}
          />
          {failed ? "Try again" : adding ? "Adding…" : "Add"}
        </Button>
      )}
    </li>
  );
}
