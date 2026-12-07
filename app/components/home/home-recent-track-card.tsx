import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { NowPlayingBars } from "#app/components/now-playing-bars.tsx";
import { TrackThumbnail } from "#app/components/track-thumbnail.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { type FullTrack } from "#app/types/frontend/shared.ts";
import { useRowReveal } from "#app/hooks/use-row-reveal.tsx";
import { type PlaylistContext } from "#app/components/audio-player-play-context.ts";
import { nowPlayingCoverPixelSize } from "#app/utils/cover-image-url.ts";
import { cn } from "#app/utils/misc.tsx";

type HomeRecentTrackCardProps = {
  track: FullTrack;
  index: number;
  playableTracks: FullTrack[];
  /** Extra muted line under the artist (e.g. "3 h ago"). */
  subtitle?: string;
  /** Render a link to this URL instead of a play button: no play overlay. */
  href?: string;
  /** Show the "Archiving" badge on a track without audio. Default true. */
  showArchivingBadge?: boolean;
  /** `home` (default) keeps the Home strip width; `profile` is narrower and shows play without hover. */
  size?: "home" | "profile";
  /** Queue source passed to `playPlaylist`. Default `{ type: "library" }`. */
  queueSource?: PlaylistContext;
};

const libraryQueueSource: PlaylistContext = { type: "library" };

export function HomeRecentTrackCard({
  track,
  index,
  playableTracks,
  subtitle,
  href,
  showArchivingBadge = true,
  size = "home",
  queueSource = libraryQueueSource,
}: HomeRecentTrackCardProps) {
  const [isHovered, setIsHovered] = useState(false);
  const { currentTrack, isPlaying, isBuffering, pauseTrack, resumeTrack, playPlaylist } =
    useAudioPlayer();
  const hasAudio = (track.audioFiles?.length ?? 0) > 0;
  const isCurrent = currentTrack?.id === track.id;
  const showPauseIcon = isCurrent && isPlaying;
  const reveal = useRowReveal(index);
  const isProfile = size === "profile";
  const showBadge = !hasAudio && showArchivingBadge;

  const handlePlay = () => {
    if (!hasAudio) return;
    if (isCurrent && isPlaying) {
      pauseTrack();
      return;
    }
    if (isCurrent && !isPlaying) {
      resumeTrack();
      return;
    }
    if (playableTracks.length === 0) return;
    const startIndex = playableTracks.findIndex((playable) => playable.id === track.id);
    if (startIndex < 0) return;
    playPlaylist(playableTracks, queueSource, startIndex);
  };

  const cardClassName = cn(
    "press-feedback group shrink-0 text-left",
    isProfile ? "block w-[136px] md:w-36" : "w-36 sm:w-40",
    reveal.className,
  );

  const archivingBadge = showBadge ? (
    <div className="absolute inset-0 flex items-end justify-start bg-black/30 p-2">
      <span className="rounded bg-background/90 px-2 py-0.5 text-xs font-medium">Archiving</span>
    </div>
  ) : null;

  const cover = (overlay: ReactNode) => (
    <div className="relative aspect-square overflow-hidden rounded-[10px] bg-muted">
      <TrackThumbnail
        title={track.title}
        artist={track.artist.name}
        coverImage={track.coverImage}
        alt={track.title}
        size="lg"
        radius="grid"
        pixelSize={nowPlayingCoverPixelSize}
        className="h-full w-full"
      />

      {isCurrent ? (
        <NowPlayingBars
          playing={isPlaying && !isBuffering}
          chip
          className="absolute right-1.5 top-1.5 z-10"
        />
      ) : null}

      {overlay}
    </div>
  );

  const text = (
    <div className="mt-2 space-y-0.5">
      <p
        className={cn(
          "line-clamp-2 text-sm font-medium leading-snug",
          isCurrent ? "text-brand-ink" : "group-hover:text-primary",
        )}
      >
        {track.title}
        {isCurrent ? <span className="sr-only"> (Now playing)</span> : null}
      </p>
      <p className="truncate text-xs text-muted-foreground">{track.artist.name}</p>
      {subtitle ? <p className="truncate text-xs text-muted-foreground">{subtitle}</p> : null}
    </div>
  );

  if (href) {
    return (
      <Link
        to={href}
        prefetch="intent"
        className={cardClassName}
        style={reveal.style}
        aria-label={`${track.title} by ${track.artist.name}${showBadge ? " (archiving)" : ""}${subtitle ? `, ${subtitle}` : ""}`}
      >
        {cover(archivingBadge)}
        {text}
      </Link>
    );
  }

  const playOverlay = hasAudio ? (
    <div
      className={cn(
        "absolute inset-0 flex items-center justify-center transition-opacity",
        isProfile
          ? cn("transition-colors", isHovered || isCurrent ? "bg-black/40" : "bg-transparent")
          : cn("bg-black/40", isHovered || isCurrent ? "opacity-100" : "opacity-0"),
      )}
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md">
        <Icon name={showPauseIcon ? "pause" : "play"} className="h-5 w-5" />
      </div>
    </div>
  ) : (
    archivingBadge
  );

  const verb = isProfile ? (showPauseIcon ? "Pause " : "Play ") : "";

  return (
    <button
      type="button"
      className={cn(cardClassName, !hasAudio && "cursor-not-allowed")}
      style={reveal.style}
      onClick={handlePlay}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      disabled={!hasAudio}
      aria-label={`${verb}${track.title} by ${track.artist.name}${hasAudio || !showArchivingBadge ? "" : " (archiving)"}${subtitle ? `, ${subtitle}` : ""}${isCurrent ? ", Now playing" : ""}`}
    >
      {cover(playOverlay)}
      {text}
    </button>
  );
}
