import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { NowPlayingBars } from "#app/components/now-playing-bars.tsx";
import { TrackThumbnail } from "#app/components/track-thumbnail.tsx";
import { Button } from "#app/components/ui/button.tsx";
import { type HeavyRotationTrack } from "#app/features/listening-insights/heavy-rotation.ts";
import { cn } from "#app/utils/misc.tsx";

export type MostPlayedPeriod = "month" | "all";

export type MostPlayedRow = {
  count: number;
  /** The viewer may play this track (audio route rule) and it has audio. */
  playable: boolean;
  track: HeavyRotationTrack["track"];
};

export type MostPlayedData = {
  period: MostPlayedPeriod;
  tracks: MostPlayedRow[];
};

/** Rows shown before "Show all". */
const COLLAPSED_ROWS = 5;

const PERIODS: Array<{ value: MostPlayedPeriod; label: string; empty: string }> = [
  { value: "month", label: "This month", empty: "No plays this month." },
  { value: "all", label: "All time", empty: "No plays yet." },
];

const focusRing =
  "outline-hidden ring-ring ring-offset-background ring-offset-2 focus-visible:ring-2";

function formatPlays(count: number) {
  return `${count} ${count === 1 ? "play" : "plays"}`;
}

/**
 * The profile's one Most played section (ADR-046): a This month / All time switch kept in
 * `?period=`, and track rows that play for a viewer who may play the track, or link to the
 * track page otherwise. `headerAction` (the owner's privacy switch) sits beside the heading
 * and is never dimmed; `dimmed` marks the section as hidden from visitors.
 */
export function MostPlayedSection({
  mostPlayed,
  headerAction,
  dimmed = false,
}: {
  mostPlayed: MostPlayedData;
  headerAction?: React.ReactNode;
  dimmed?: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div
          className={cn(
            "flex flex-wrap items-center gap-3",
            headerAction && "flex-1",
            dimmed && "opacity-50",
          )}
        >
          <h2 id={headingId} className="heading-section">
            Most played
          </h2>
          <PeriodSwitch active={mostPlayed.period} />
        </div>
        {headerAction}
      </div>
      {/* Keyed by period: switching resets "Show all". */}
      <div className={cn(dimmed && "opacity-50")}>
        <MostPlayedList key={mostPlayed.period} {...mostPlayed} />
      </div>
    </section>
  );
}

function PeriodSwitch({ active }: { active: MostPlayedPeriod }) {
  // Keep the other params (such as `?as=visitor`) when switching period.
  const [searchParams] = useSearchParams();
  const searchFor = (period: MostPlayedPeriod) => {
    const next = new URLSearchParams(searchParams);
    next.set("period", period);
    return `?${next.toString()}`;
  };
  return (
    <div role="group" aria-label="Period" className="inline-flex rounded-full bg-muted p-1">
      {PERIODS.map((period) => {
        const isActive = period.value === active;
        return (
          <Link
            key={period.value}
            to={{ search: searchFor(period.value) }}
            preventScrollReset
            aria-current={isActive ? "true" : undefined}
            className={cn(
              "press-feedback inline-flex h-11 items-center rounded-full px-4 text-sm font-medium transition-colors md:h-9",
              focusRing,
              isActive
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {period.label}
          </Link>
        );
      })}
    </div>
  );
}

function MostPlayedList({ period, tracks }: MostPlayedData) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);

  if (tracks.length === 0) {
    const empty = PERIODS.find((p) => p.value === period)?.empty ?? "No plays yet.";
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }

  const playableTracks = tracks.filter((row) => row.playable).map((row) => row.track);
  const canExpand = tracks.length > COLLAPSED_ROWS;
  const visible = expanded ? tracks : tracks.slice(0, COLLAPSED_ROWS);

  return (
    <>
      <ol id={listId} className="flex flex-col">
        {visible.map((row, index) => (
          <li key={row.track.id} className="flex min-h-14 items-center gap-2">
            <span
              aria-hidden="true"
              className="w-6 shrink-0 text-right text-sm text-muted-foreground tabular-nums"
            >
              {index + 1}
            </span>
            {row.playable ? (
              <PlayableRow row={row} playableTracks={playableTracks} />
            ) : (
              <LinkRow row={row} />
            )}
          </li>
        ))}
      </ol>
      {canExpand ? (
        <Button
          type="button"
          variant="ghost"
          className="mt-2 h-11 md:h-10"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show fewer" : `Show all ${tracks.length}`}
        </Button>
      ) : null}
    </>
  );
}

const rowClass = cn(
  "press-feedback flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-muted",
  focusRing,
);

function RowBody({
  row,
  isCurrent,
  playing,
}: {
  row: MostPlayedRow;
  isCurrent: boolean;
  playing: boolean;
}) {
  const { track } = row;
  return (
    <>
      <TrackThumbnail
        title={track.title}
        artist={track.artist.name}
        coverImage={track.coverImage}
        alt=""
        size="sm"
        className="shrink-0"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate text-sm font-medium", isCurrent && "text-brand-ink")}>
          {track.title}
        </span>
        <span className="truncate text-sm text-muted-foreground">{track.artist.name}</span>
      </span>
      {isCurrent ? (
        <>
          <NowPlayingBars playing={playing} className="shrink-0" />
          <span className="sr-only">Now playing</span>
        </>
      ) : null}
      <span className="shrink-0 text-sm whitespace-nowrap text-muted-foreground">
        {formatPlays(row.count)}
      </span>
    </>
  );
}

function PlayableRow({
  row,
  playableTracks,
}: {
  row: MostPlayedRow;
  playableTracks: Array<MostPlayedRow["track"]>;
}) {
  const { currentTrack, isPlaying, isBuffering, pauseTrack, resumeTrack, playPlaylist } =
    useAudioPlayer();
  const { track } = row;
  const isCurrent = currentTrack?.id === track.id;
  const verb = isCurrent && isPlaying ? "Pause" : "Play";

  const handleClick = () => {
    if (isCurrent && isPlaying) {
      pauseTrack();
      return;
    }
    if (isCurrent) {
      resumeTrack();
      return;
    }
    const startIndex = playableTracks.findIndex((candidate) => candidate.id === track.id);
    if (startIndex < 0) return;
    // "music" has no spine reconstruction: a reload never rebuilds the viewer's library.
    playPlaylist(playableTracks, { type: "music" }, startIndex);
  };

  return (
    <button
      type="button"
      className={rowClass}
      onClick={handleClick}
      aria-label={`${verb} ${track.title} by ${track.artist.name}, ${formatPlays(row.count)}${isCurrent ? ", Now playing" : ""}`}
    >
      <RowBody row={row} isCurrent={isCurrent} playing={isPlaying && !isBuffering} />
    </button>
  );
}

function LinkRow({ row }: { row: MostPlayedRow }) {
  const { track } = row;
  return (
    <Link
      to={`/library/${track.id}`}
      prefetch="intent"
      className={rowClass}
      aria-label={`${track.title} by ${track.artist.name}, ${formatPlays(row.count)}`}
    >
      <RowBody row={row} isCurrent={false} playing={false} />
    </Link>
  );
}
