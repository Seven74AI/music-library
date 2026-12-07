import { useEffect, useRef, useState } from "react";
import { Icon } from "#app/components/ui/icon.tsx";
import {
  hideKaraokeLyrics,
  setKaraokeLyricsAvailability,
  showKaraokeLyrics,
  useKaraokeLyrics,
} from "#app/features/party-room/karaoke-lyrics-store.ts";
import {
  KARAOKE_LEAD_IN_SECONDS,
  selectKaraokeLeadIn,
  selectKaraokeView,
  type KaraokeLeadIn,
  type KaraokeView,
} from "#app/features/track-video/karaoke-active.ts";
import { type KaraokeLines } from "#app/features/track-video/karaoke-lines.ts";
import { coverImageUrl } from "#app/utils/cover-image-url.ts";
import { cn } from "#app/utils/misc.tsx";

/** Re-seek the muted video only when it drifts further than this from the audio clock. */
const VIDEO_DRIFT_SECONDS = 0.3;
/** Paused this close to the start counts as "not started yet" (before-play card). */
const BEFORE_PLAY_SECONDS = 0.25;
/** Retina size for the blurred full-screen cover fallback. */
const FALLBACK_COVER_PIXEL_SIZE = 640;

type KaraokeSnapshot = { trackId: string; lines: KaraokeLines; videoSrc: string };

type KaraokeFrame = {
  view: KaraokeView;
  leadIn: KaraokeLeadIn | null;
  beforePlay: boolean;
};

function frameKey(frame: KaraokeFrame): string {
  const { view } = frame;
  return `${view.currentLineIndex}|${view.activeWordIndex}|${view.sungWordCount}|${view.visible
    .map((l) => l.index)
    .join(",")}|${frame.leadIn?.secondsLeft ?? 0}|${frame.beforePlay ? 1 : 0}`;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(prefersReducedMotion());
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

/** Hide the overlay and move focus out of it (it is about to unmount). */
function hideAndRestoreFocus() {
  hideKaraokeLyrics();
  const main = document.getElementById("main-content");
  if (main) {
    if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
    main.focus();
  } else if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

/**
 * Host-device karaoke overlay: muted fullscreen video + word-highlighted lyrics.
 *
 * The track's `<audio>` element is the only clock. Its `currentTime` is read on
 * a requestAnimationFrame loop (sub-100ms), and this component never controls
 * audio playback. `lines` and the video URL are snapshotted once per
 * `startKey` (one per track start) so a mid-song version repoint cannot swap
 * words or video.
 *
 * The component stays mounted app-wide for the host so the snapshot survives
 * navigation, but it only shows on the room page (`visible`) and while the
 * host has not hidden it. Whether lyrics are loaded and hidden is shared with
 * the player bar's Show lyrics button through the karaoke lyrics store.
 */
export function KaraokeOverlay({
  trackId,
  startKey,
  hasReady,
  getAudioElement,
  roomCode,
  qrDataUrl = null,
  title,
  artistName,
  coverObjectKey = null,
  visible = true,
}: {
  trackId: string;
  /** Changes on every track start (room id + track + queue index). */
  startKey: string;
  hasReady: boolean;
  getAudioElement: () => HTMLAudioElement | null;
  roomCode: string;
  qrDataUrl?: string | null;
  title: string;
  artistName: string;
  coverObjectKey?: string | null;
  /** The host is on the room page; elsewhere the overlay stays out of the way. */
  visible?: boolean;
}) {
  const [snapshot, setSnapshot] = useState<KaraokeSnapshot | null>(null);
  const [frame, setFrame] = useState<KaraokeFrame | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const [qrFailedSrc, setQrFailedSrc] = useState<string | null>(null);
  const { hidden } = useKaraokeLyrics();
  const reducedMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideButtonRef = useRef<HTMLButtonElement>(null);
  const getAudioElementRef = useRef(getAudioElement);
  getAudioElementRef.current = getAudioElement;
  // Read at track start only: a mid-song `hasReady` change must not refetch or hide.
  const hasReadyRef = useRef(hasReady);
  hasReadyRef.current = hasReady;

  // One snapshot per track start (`startKey` pins track + version).
  useEffect(() => {
    setSnapshot(null);
    setFrame(null);
    setVideoFailed(false);
    // A new song always starts with lyrics shown.
    showKaraokeLyrics();
    if (!hasReadyRef.current) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/resources/rooms/karaoke/${trackId}`, {
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = (await response.json()) as { versionId?: string; lines?: KaraokeLines };
        if (controller.signal.aborted || !Array.isArray(data.lines)) return;
        // Pin the video to the same version the lyrics came from.
        const videoSrc = data.versionId
          ? `/resources/rooms/video/${trackId}?v=${encodeURIComponent(data.versionId)}`
          : `/resources/rooms/video/${trackId}`;
        setSnapshot({ trackId, lines: data.lines, videoSrc });
      } catch {
        // Fall back to the audio-only player bar.
      }
    })();
    return () => controller.abort();
    // `startKey` is a deliberate re-run trigger (new track start / skip / failover).
    // eslint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
  }, [trackId, startKey]);

  // Tell the player bar whether this song has lyrics on this device.
  useEffect(() => {
    setKaraokeLyricsAvailability(snapshot ? roomCode : null);
  }, [snapshot, roomCode]);
  useEffect(() => () => setKaraokeLyricsAvailability(null), []);

  // rAF loop over the audio element's currentTime (runs while hidden too, so
  // showing again is instant).
  useEffect(() => {
    if (!snapshot) return;
    let raf = 0;
    let lastKey = "";
    const loop = () => {
      const audio = getAudioElementRef.current();
      if (audio) {
        const t = audio.currentTime;
        const next: KaraokeFrame = {
          view: selectKaraokeView(snapshot.lines, t),
          leadIn: selectKaraokeLeadIn(snapshot.lines, t),
          beforePlay: audio.paused && t < BEFORE_PLAY_SECONDS,
        };
        const key = frameKey(next);
        if (key !== lastKey) {
          lastKey = key;
          setFrame(next);
        }
        syncVideo(videoRef.current, audio, t);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [snapshot]);

  const shown = Boolean(snapshot) && visible && !hidden;

  // Escape hides the lyrics while they are on screen.
  useEffect(() => {
    if (!shown) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A sheet or dialog above the overlay owns Escape.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      hideAndRestoreFocus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [shown]);

  // Show lyrics after Hide lyrics unmounts the button the host pressed: give
  // focus a home in the overlay. Only on hidden -> shown, never on the first
  // show of a song or when the host returns to the room page, so Space and the
  // player shortcuts keep working there.
  const wasHiddenRef = useRef(hidden);
  useEffect(() => {
    const cameBack = wasHiddenRef.current && !hidden;
    wasHiddenRef.current = hidden;
    if (!cameBack || !shown) return;
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) {
      hideButtonRef.current?.focus();
    }
  }, [hidden, shown]);

  // Stays mounted while a snapshot exists so the video keeps its buffer across
  // hide/show and page changes; `hidden` takes it off screen.
  if (!snapshot) return null;

  const lines = snapshot.lines;
  const view = frame?.view ?? null;
  const leadIn = frame?.leadIn ?? null;
  const coverSrc = coverImageUrl(coverObjectKey, FALLBACK_COVER_PIXEL_SIZE);
  const showQr = Boolean(qrDataUrl) && qrFailedSrc !== qrDataUrl;

  return (
    <div
      data-testid="karaoke-overlay"
      hidden={!shown}
      role="region"
      aria-label="Karaoke lyrics"
      // Below the player chrome (z-50) so the host keeps play/pause/skip.
      className="fixed inset-0 z-40 bg-black"
    >
      {coverSrc ? (
        <img
          data-testid="karaoke-cover"
          src={coverSrc}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl"
        />
      ) : (
        <div
          data-testid="karaoke-cover-fallback"
          aria-hidden="true"
          className="absolute inset-0 bg-linear-to-b from-slate-800 to-black"
        />
      )}
      {videoFailed ? null : (
        <video
          ref={videoRef}
          data-testid="karaoke-video"
          src={snapshot.videoSrc}
          muted
          playsInline
          preload="auto"
          onError={() => setVideoFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <div
        data-testid="karaoke-invite"
        className="absolute top-20 left-4 z-10 flex items-center md:top-4 gap-3 rounded-xl bg-black/70 p-3 text-white"
      >
        {showQr ? (
          <img
            src={qrDataUrl!}
            alt={`QR code to join room ${roomCode}`}
            className="size-20 rounded-md bg-white p-1"
            onError={() => setQrFailedSrc(qrDataUrl)}
          />
        ) : null}
        <div className="flex flex-col">
          <span className="text-sm text-white/80">Join room</span>
          <span className="font-mono text-2xl font-bold tracking-widest">{roomCode}</span>
        </div>
      </div>
      <button
        type="button"
        ref={hideButtonRef}
        data-testid="karaoke-hide"
        title="Hide lyrics"
        onClick={hideAndRestoreFocus}
        className="absolute top-4 right-4 z-10 inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-white/80 bg-black/80 px-5 py-2 text-base font-semibold text-white shadow-lg hover:bg-white hover:text-black focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none"
      >
        <Icon name="x-mark" className="size-5" aria-hidden="true" />
        Hide lyrics
      </button>
      <div className="absolute inset-x-0 bottom-0 flex min-h-1/2 flex-col justify-end gap-3 bg-linear-to-t from-black/85 via-black/50 to-transparent px-6 pb-40 text-center">
        {frame?.beforePlay ? (
          <div data-testid="karaoke-before-play" className="flex flex-col gap-2 text-white">
            <p className="font-heading text-4xl font-extrabold md:text-6xl">{title}</p>
            <p className="text-2xl text-white/80 md:text-3xl">{artistName}</p>
            <p className="mt-4 text-xl text-white/80">Press play to start.</p>
          </div>
        ) : (
          <>
            {leadIn ? <LeadInDots leadIn={leadIn} reducedMotion={reducedMotion} /> : null}
            {view?.visible.map((entry) => {
              const line = lines[entry.index] ?? [];
              const isCurrent = entry.state === "current";
              return (
                <p
                  key={entry.index}
                  data-testid="karaoke-line"
                  data-line-state={entry.state}
                  className={cn(
                    "min-h-[1.5em] font-semibold text-white transition-opacity duration-300 motion-reduce:transition-none",
                    isCurrent ? "text-4xl md:text-6xl" : "text-2xl opacity-60 md:text-4xl",
                  )}
                >
                  {line.map((word, i) => {
                    const state = !isCurrent
                      ? "upcoming"
                      : i === view.activeWordIndex
                        ? "active"
                        : i < view.sungWordCount
                          ? "sung"
                          : "upcoming";
                    return (
                      <span
                        // Index key is safe: words come from a fixed snapshot and never reorder.
                        // eslint-disable-next-line react/no-array-index-key
                        key={i}
                        data-word-state={state}
                        className={cn(
                          "mr-[0.25em] inline-block transition-colors duration-100 motion-reduce:transition-none",
                          state === "active" && "text-karaoke-highlight",
                          state === "sung" && "text-white",
                          state === "upcoming" && isCurrent && "text-white/60",
                        )}
                      >
                        {word.word}
                      </span>
                    );
                  })}
                </p>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * "Get ready" countdown above the next line: one dot per second left, the
 * last one going out as the first word starts. Reduced motion: all three dots,
 * static.
 */
function LeadInDots({ leadIn, reducedMotion }: { leadIn: KaraokeLeadIn; reducedMotion: boolean }) {
  return (
    <div
      data-testid="karaoke-lead-in"
      data-reduced-motion={reducedMotion ? "true" : undefined}
      aria-hidden="true"
      className="flex justify-center gap-3"
    >
      {Array.from({ length: KARAOKE_LEAD_IN_SECONDS }, (_, i) => {
        const lit = reducedMotion || i < leadIn.secondsLeft;
        return (
          <span
            // Fixed-length decorative dots.
            // eslint-disable-next-line react/no-array-index-key
            key={i}
            data-dot-lit={lit ? "true" : "false"}
            className={cn(
              "size-4 rounded-full bg-karaoke-highlight",
              !reducedMotion && "transition-opacity duration-200",
              lit ? "opacity-100" : "opacity-20",
            )}
          />
        );
      })}
    </div>
  );
}

/** Keep the muted video following the audio clock; never touches the audio. */
function syncVideo(video: HTMLVideoElement | null, audio: HTMLAudioElement, t: number) {
  if (!video) return;
  // Video shorter than the audio: hold the last frame; re-seeking/play() would restart it.
  if (video.ended || (Number.isFinite(video.duration) && t >= video.duration)) {
    if (!video.paused) video.pause();
    return;
  }
  if (Math.abs(video.currentTime - t) > VIDEO_DRIFT_SECONDS) {
    try {
      video.currentTime = t;
    } catch {
      // Metadata not loaded yet; next frame retries.
    }
  }
  if (audio.paused) {
    if (!video.paused) video.pause();
  } else if (video.paused) {
    void video.play()?.catch(() => {});
  }
}
