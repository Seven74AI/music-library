import { useState } from "react";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { NowPlayingBars } from "#app/components/now-playing-bars.tsx";
import { TrackThumbnail } from "#app/components/track-thumbnail.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { type FullTrack } from "#app/types/frontend/shared.ts";
import { useRowReveal } from "#app/hooks/use-row-reveal.tsx";
import { nowPlayingCoverPixelSize } from "#app/utils/cover-image-url.ts";
import { cn } from "#app/utils/misc.tsx";

type HomeRecentTrackCardProps = {
  track: FullTrack;
  index: number;
  playableTracks: FullTrack[];
};

export function HomeRecentTrackCard({ track, index, playableTracks }: HomeRecentTrackCardProps) {
  const [isHovered, setIsHovered] = useState(false);
  const { currentTrack, isPlaying, isBuffering, pauseTrack, resumeTrack, playPlaylist } =
    useAudioPlayer();
  const hasAudio = (track.audioFiles?.length ?? 0) > 0;
  const isCurrent = currentTrack?.id === track.id;
  const showPauseIcon = isCurrent && isPlaying;
  const reveal = useRowReveal(index);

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
    playPlaylist(playableTracks, { type: "library" }, startIndex);
  };

  return (
    <button
      type="button"
      className={cn(
        "press-feedback group w-36 shrink-0 text-left sm:w-40",
        !hasAudio && "cursor-not-allowed",
        reveal.className,
      )}
      style={reveal.style}
      onClick={handlePlay}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      disabled={!hasAudio}
      aria-label={`${track.title} by ${track.artist.name}${hasAudio ? "" : " (archiving)"}${isCurrent ? ", Now playing" : ""}`}
    >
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

        {hasAudio ? (
          <div
            className={cn(
              "absolute inset-0 flex items-center justify-center bg-black/40 transition-opacity",
              isHovered || isCurrent ? "opacity-100" : "opacity-0",
            )}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md">
              <Icon name={showPauseIcon ? "pause" : "play"} className="h-5 w-5" />
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 flex items-end justify-start bg-black/30 p-2">
            <span className="rounded bg-background/90 px-2 py-0.5 text-xs font-medium">
              Archiving
            </span>
          </div>
        )}
      </div>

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
      </div>
    </button>
  );
}
