import { useCallback, useId } from "react";
import { PlayButtonSpinner } from "#app/components/play-button-states";
import { TrackThumbnail } from "#app/components/track-thumbnail";
import { type VideoSurface } from "#app/features/track-video/watch-session.ts";
import { cn } from "#app/utils/misc.tsx";
import { useTrackVideo } from "./track-video-provider";

/** 44 px round button on the frame, white on a dark scrim, focus ring offset against black. */
export const frameButtonClass =
  "inline-flex size-11 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-black";

type VideoFrameProps = {
  title: string;
  artist: string;
  coverImage: { objectKey: string } | null | undefined;
  /** The slot this frame offers the picture to while `watching`. */
  surface: VideoSurface;
  /** The session holds this surface for this frame's track. */
  watching: boolean;
  /** False: the track has no video (a view carried across tracks): poster only. */
  hasVideo?: boolean;
  className?: string;
  /** Buttons over the frame (poster button, Close video, Full screen). */
  children?: React.ReactNode;
};

/**
 * The 16:9 video frame (MV-6, MV-18, States): black, picture fitted inside. Before or without a
 * picture it shows the poster (the cover at full height over a blurred, dimmed copy). The picture
 * cross-fades over the poster in 200 ms (instant with reduced motion). While loading or stalled, a
 * ring spinner; when the video cannot load, "Couldn't load the video." with Try again.
 */
export function VideoFrame({
  title,
  artist,
  coverImage,
  surface,
  watching,
  hasVideo = true,
  className,
  children,
}: VideoFrameProps) {
  const trackVideo = useTrackVideo();
  const failureId = useId();
  const status = trackVideo?.session?.status ?? null;
  const showsVideo = watching && hasVideo;
  const pictureShown = showsVideo && trackVideo?.activeSurface === surface && status === "ready";
  const loading =
    showsVideo && (status === "loading" || (status === "ready" && trackVideo?.isBuffering));
  const failed = showsVideo && status === "failed";

  const registerSlot = trackVideo?.registerSlot;
  const slotRef = useCallback(
    (element: HTMLDivElement | null) => registerSlot?.(surface, element),
    [registerSlot, surface],
  );

  return (
    <div
      role="group"
      aria-label={`Music video for ${title}`}
      data-testid={`video-frame-${surface}`}
      className={cn("relative aspect-video w-full overflow-hidden bg-black", className)}
    >
      <div aria-hidden="true" className="absolute inset-0">
        <TrackThumbnail
          title={title}
          artist={artist}
          coverImage={coverImage}
          alt=""
          size="lg"
          loading="eager"
          pixelSize={160}
          className="absolute inset-0 h-full w-full scale-110 rounded-none opacity-50 blur-2xl"
        />
        <div className="absolute inset-0 bg-black/40" />
        <div className="absolute inset-0 flex justify-center">
          <TrackThumbnail
            title={title}
            artist={artist}
            coverImage={coverImage}
            alt=""
            size="lg"
            loading="eager"
            pixelSize={640}
            className="h-full w-auto rounded-none"
          />
        </div>
      </div>
      {showsVideo ? (
        <div
          ref={slotRef}
          data-testid={`video-slot-${surface}`}
          className={cn(
            "absolute inset-0 transition-opacity duration-200 motion-reduce:transition-none",
            pictureShown ? "opacity-100" : "opacity-0",
          )}
        />
      ) : null}
      {loading ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="inline-flex size-16 items-center justify-center rounded-full bg-black/70 text-white">
            <PlayButtonSpinner className="size-7" />
          </span>
        </div>
      ) : null}
      {/* Always mounted so the loading line and the failure are announced when they appear. */}
      <div role="status">
        {loading ? <span className="sr-only">Loading video…</span> : null}
        {failed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-4 text-center text-white">
            <p id={failureId} className="text-sm">
              Couldn't load the video.
            </p>
            <button
              type="button"
              aria-describedby={failureId}
              onClick={() => trackVideo?.retry()}
              className="inline-flex min-h-11 items-center rounded-full bg-white px-5 text-sm font-semibold text-black hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-black"
            >
              Try again
            </button>
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
