import { useEffect } from "react";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { Icon } from "#app/components/ui/icon";
import { cn } from "#app/utils/misc.tsx";
import { SoundSwitch } from "./sound-switch";
import { useTrackVideo } from "./track-video-provider";
import { frameButtonClass, VideoFrame } from "./video-frame";

type TrackVideoSectionProps = {
  track: {
    id: string;
    title: string;
    artist: string;
    /** Needed to show a standalone watch in the player bar. */
    artistId?: string;
    coverImage: { objectKey: string } | null | undefined;
  };
  /** The page's Play: plays this track from the start with the page's context. */
  onPlay: () => void;
  /**
   * False: no audio, or the listener cannot play the track. The poster then watches the video on
   * video sound only (a standalone watch, arch AD-8); the queue stays paused where it was.
   */
  playable?: boolean;
  className?: string;
};

/**
 * Track detail › Video (MV-5 to MV-7): a poster with Watch video; pressing it does what the
 * page's Play does, then shows the picture in place. Watching here ends when another track becomes
 * current, on Close video, or when the page goes away.
 */
export function TrackVideoSection({
  track,
  onPlay,
  playable = true,
  className,
}: TrackVideoSectionProps) {
  const trackVideo = useTrackVideo();
  const { currentTrack, isPlaying, pauseTrack, resumeTrack } = useAudioPlayer();
  const isCurrent = currentTrack?.id === track.id;
  const session = trackVideo?.session ?? null;
  const watching =
    session !== null && session.trackId === track.id && session.surfaces.includes("track-detail");
  const failed = watching && session?.status === "failed";
  const standalone = watching && Boolean(session?.standalone);
  // The picture's track is heard right now: the current track, or this standalone watch.
  const live = isCurrent || standalone;
  const playing = standalone ? Boolean(trackVideo?.videoPlaying) : isPlaying;
  const showsPicture = watching && trackVideo?.activeSurface === "track-detail";

  const close = trackVideo?.close;
  useEffect(() => {
    if (!close) return;
    return () => close("track-detail", track.id);
  }, [close, track.id]);

  const watch = () => {
    if (!playable) {
      // No playable audio: the video is heard on its own, created and played in this tap.
      trackVideo?.openStandalone({
        id: track.id,
        title: track.title,
        artist: { id: track.artistId ?? "", name: track.artist },
        coverImage: track.coverImage?.objectKey ? { objectKey: track.coverImage.objectKey } : null,
      });
      return;
    }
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
            {live && !failed ? (
              <button
                type="button"
                aria-label={`${playing ? "Pause" : "Play"} ${track.title}`}
                // Through the player: it acts on whichever source is heard (ADR-048).
                onClick={() => (playing ? pauseTrack() : resumeTrack())}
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
            {live ? (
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
      {showsPicture ? <SoundSwitch className="mt-3" /> : null}
    </section>
  );
}
