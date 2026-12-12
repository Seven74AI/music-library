import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { PlayPauseMorphButton } from "#app/components/play-pause-morph-button";
import type { PlayerChromeProps } from "#app/components/player-chrome";
import { PlayerSeekSlider } from "#app/components/player-seek-slider";
import { useBackToClose } from "#app/components/ui/bottom-sheet";
import { Icon } from "#app/components/ui/icon";
import { cn } from "#app/utils/misc.tsx";
import { SoundSwitch } from "./sound-switch";
import { useTrackVideo } from "./track-video-provider";
import { VideoFrame } from "./video-frame";

/** Controls hide after this long without input while playing (MV-13). */
const CONTROLS_IDLE_MS = 3000;

const viewButtonClass =
  "inline-flex size-11 items-center justify-center rounded-full text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:pointer-events-none disabled:opacity-40";

function isKeyboardFocus(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  try {
    return target.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * The video view (MV-11 to MV-14): a full-window dialog over everything, showing the current
 * track's video with the player's own seek slider, Previous, Play/Pause and Next. Rendered by the
 * player chrome only, so every control is the full player's handler (a room speaker's seek goes
 * through the same path as the slider, I-5). Close, Escape or back close it; focus returns to the
 * control that opened it, and playback is never touched by closing.
 */
export function TrackVideoView({
  track,
  isPlaying,
  isAudioLoading,
  isBuffering,
  autoplayBlocked,
  currentTime,
  duration,
  hasNext,
  hasPrevious,
  onPrevious,
  onNext,
  onTogglePlayPause,
  onSeekTo,
}: PlayerChromeProps) {
  const trackVideo = useTrackVideo();
  const session = trackVideo?.session ?? null;
  const open = Boolean(session?.surfaces.includes("video-view"));
  const close = trackVideo?.close;
  const onOpenChange = (next: boolean) => {
    if (!next) close?.("video-view");
  };
  useBackToClose(open, onOpenChange);

  const sameTrack = session?.trackId === track.id;
  const hasVideo = Boolean(sameTrack && session?.hasVideo);
  const status = session?.status ?? null;
  const contentRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);

  // Controls: hidden after 3 s without input while playing; never while paused, while keyboard
  // focus is inside them, or while the video loads or failed.
  const [controlsShown, setControlsShown] = useState(true);
  // The idle timer, set while it runs. `reveal` starts it over on each input.
  const idleTimerRef = useRef<number | null>(null);
  const [keyboardInside, setKeyboardInside] = useState(false);
  const canHide =
    isPlaying &&
    !keyboardInside &&
    !(hasVideo && (status === "loading" || status === "failed" || trackVideo?.isBuffering));
  const shown = controlsShown || !canHide;

  useEffect(() => {
    if (!open || !canHide || !controlsShown) return;
    idleTimerRef.current = window.setTimeout(() => setControlsShown(false), CONTROLS_IDLE_MS);
    return () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    };
  }, [open, canHide, controlsShown]);

  useEffect(() => {
    if (open) {
      setControlsShown(true);
      setKeyboardInside(false);
    }
  }, [open]);

  const reveal = () => {
    setControlsShown(true);
    // Input while the idle timer runs starts it over. When it is not running, the effect above
    // starts it once the controls can hide.
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => setControlsShown(false), CONTROLS_IDLE_MS);
    }
  };

  if (!trackVideo) return null;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          ref={contentRef}
          aria-modal="true"
          aria-describedby={undefined}
          data-testid="track-video-view"
          onOpenAutoFocus={(event) => {
            const play = contentRef.current?.querySelector<HTMLButtonElement>(
              "[data-video-view-play] button",
            );
            if (play) {
              event.preventDefault();
              play.focus();
            }
          }}
          onCloseAutoFocus={(event) => {
            const opener = trackVideo.openerRef.current;
            if (opener?.isConnected) {
              event.preventDefault();
              opener.focus();
            }
          }}
          onPointerMove={reveal}
          // Pointer input ends keyboard mode: the controls may hide again.
          onPointerDown={() => setKeyboardInside(false)}
          onKeyDown={reveal}
          onFocus={(event) => {
            // Only focus on a control counts, not the dialog itself taking focus.
            const onControl = controlsRef.current?.contains(event.target as Node) ?? false;
            setKeyboardInside(onControl && isKeyboardFocus(event.target));
            reveal();
          }}
          className="track-video-view fixed inset-0 z-60 flex flex-col bg-black text-white focus-visible:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">Video: {track.title}</DialogPrimitive.Title>
          <div
            className="absolute inset-0 flex items-center justify-center"
            onClick={() => {
              if (shown && canHide) setControlsShown(false);
              else reveal();
            }}
          >
            <VideoFrame
              title={track.title}
              artist={track.artist.name}
              coverImage={track.coverImage}
              surface="video-view"
              watching={sameTrack}
              hasVideo={hasVideo}
              className="max-h-full"
            />
          </div>

          <div
            ref={controlsRef}
            data-testid="track-video-view-controls"
            data-shown={shown ? "true" : "false"}
            className={cn(
              "pointer-events-none absolute inset-0 flex flex-col justify-between transition-opacity duration-200 motion-reduce:transition-none",
              shown ? "opacity-100" : "opacity-0",
            )}
          >
            <div
              data-testid="track-video-view-top"
              className={cn(
                shown ? "pointer-events-auto" : "pointer-events-none",
                "flex items-start justify-between gap-4 bg-linear-to-b from-black/80 to-transparent px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-8",
              )}
            >
              <div className="min-w-0">
                <p className="truncate text-base font-semibold">{track.title}</p>
                <p className="truncate text-sm text-white/75">{track.artist.name}</p>
              </div>
              <DialogPrimitive.Close
                aria-label="Close video"
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-black/70 px-4 text-sm font-semibold text-white hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              >
                <Icon name="x-mark" className="size-5" aria-hidden="true" />
                Close
              </DialogPrimitive.Close>
            </div>

            <div
              data-testid="track-video-view-bottom"
              className={cn(
                shown ? "pointer-events-auto" : "pointer-events-none",
                "grid grid-cols-1 gap-2 bg-linear-to-t from-black/85 to-transparent px-4 pt-10 pb-[max(1rem,env(safe-area-inset-bottom))] [--muted-foreground:rgb(255_255_255/0.75)] [--progress-track:rgb(255_255_255/0.3)] md:grid-cols-[1fr_auto_1fr]",
              )}
            >
              {/* The sound switch: its own row above the seek bar on narrow windows, at the right
                  of the transport on wide ones (MV-12). Only while this view shows the picture. */}
              {trackVideo.activeSurface === "video-view" ? (
                <SoundSwitch
                  variant="video-view"
                  className="justify-center md:col-start-3 md:row-start-2 md:justify-end"
                />
              ) : null}
              <div className="md:col-span-3 md:row-start-1">
                <PlayerSeekSlider
                  currentTime={currentTime}
                  duration={duration}
                  onSeekTo={onSeekTo}
                />
              </div>
              <div className="flex items-center justify-center gap-4 md:col-start-2 md:row-start-2">
                <button
                  type="button"
                  onClick={onPrevious}
                  disabled={!hasPrevious}
                  aria-label="Previous track"
                  className={viewButtonClass}
                >
                  <Icon name="arrow-left" className="size-5" aria-hidden="true" />
                </button>
                <span data-video-view-play className="contents">
                  <PlayPauseMorphButton
                    isPlaying={isPlaying}
                    disabled={isAudioLoading}
                    autoplayBlocked={autoplayBlocked}
                    isBuffering={isBuffering}
                    onClick={onTogglePlayPause}
                    className="focus-visible:ring-offset-black"
                  />
                </span>
                <button
                  type="button"
                  onClick={onNext}
                  disabled={!hasNext}
                  aria-label="Next track"
                  className={viewButtonClass}
                >
                  <Icon name="arrow-right" className="size-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
