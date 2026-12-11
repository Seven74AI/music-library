import { useEffect } from "react";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { Icon } from "#app/components/ui/icon";
import { cn } from "#app/utils/misc.tsx";
import { useTrackVideo } from "./track-video-provider";
import { frameButtonClass, VideoFrame } from "./video-frame";

type TrackVideoSectionProps = {
  track: {
    id: string;
    title: string;
    artist: string;
    coverImage: { objectKey: string } | null | undefined;
  };
  /** The page's Play: plays this track from the start with the page's context. */
  onPlay: () => void;
  className?: string;
};

/**
 * Track detail › Video (MV-5 to MV-7): a poster with Watch video; pressing it does what the
 * page's Play does, then shows the picture in place. Watching here ends when another track becomes
 * current, on Close video, or when the page goes away.
 */
export function TrackVideoSection({ track, onPlay, className }: TrackVideoSectionProps) {
  const trackVideo = useTrackVideo();
  const { currentTrack, isPlaying, pauseTrack, resumeTrack } = useAudioPlayer();
  const isCurrent = currentTrack?.id === track.id;
  const session = trackVideo?.session ?? null;
  const watching =
    session !== null && session.trackId === track.id && session.surfaces.includes("track-detail");
  const failed = watching && session?.status === "failed";

  const close = trackVideo?.close;
  useEffect(() => {
    if (!close) return;
    return () => close("track-detail", track.id);
  }, [close, track.id]);

  const watch = () => {
    // MV-7: exactly what Play does, then the picture joins at the track's position.
    if (!isCurrent) onPlay();
    else if (!isPlaying) resumeTrack();
    trackVideo?.open(track.id, "track-detail");
  };

  return (
    <section className={className}>
      <h2 className="heading-section mb-4">Video</h2>
      <VideoFrame
        title={track.title}
        artist={track.artist}
        coverImage={track.coverImage}
        surface="track-detail"
        watching={watching}
        className="rounded-2xl"
      >
        {watching ? (
          <>
            {isCurrent && !failed ? (
              <button
                type="button"
                aria-label={`${isPlaying ? "Pause" : "Play"} ${track.title}`}
                onClick={() => (isPlaying ? pauseTrack() : resumeTrack())}
                className="absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              />
            ) : null}
            <button
              type="button"
              aria-label="Close video"
              title="Close video"
              onClick={() => trackVideo?.close("track-detail", track.id)}
              className={cn(frameButtonClass, "absolute top-2 right-2")}
            >
              <Icon name="x-mark" className="size-5" aria-hidden="true" />
            </button>
            {isCurrent ? (
              <button
                type="button"
                aria-label="Full screen"
                title="Full screen"
                onClick={(event) => trackVideo?.open(track.id, "video-view", event.currentTarget)}
                className={cn(frameButtonClass, "absolute right-2 bottom-2")}
              >
                <Icon name="arrows-pointing-out" className="size-5" aria-hidden="true" />
              </button>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            aria-label={`Watch the video for ${track.title}`}
            onClick={watch}
            className="group absolute inset-0 flex flex-col items-center justify-center gap-2 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span className="inline-flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-colors group-hover:bg-primary/90">
              <Icon name="play" className="ml-1 size-7" aria-hidden="true" />
            </span>
            <span className="rounded-full bg-black/70 px-3 py-1 text-sm font-semibold">
              Watch video
            </span>
          </button>
        )}
      </VideoFrame>
    </section>
  );
}
