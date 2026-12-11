import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useAudioPlayer } from "#app/components/audio-player-context";
import { TrackThumbnail } from "#app/components/track-thumbnail";
import { Button } from "#app/components/ui/button";
import { Icon } from "#app/components/ui/icon";
import {
  closeVideoFullscreen,
  enterVideoSound,
  exitVideoSound,
  getTrackVideoModeState,
  openVideoFullscreen,
  releaseVideoSoundToFullscreen,
  useTrackVideoModeState,
  videoModeFor,
} from "#app/features/track-video/track-video-mode.ts";
import { coverImageUrl } from "#app/utils/cover-image-url.ts";
import { cn } from "#app/utils/misc.tsx";

/** Resync the muted video when it drifts further than this from the audio clock. */
const VIDEO_DRIFT_SECONDS = 0.3;
const POSTER_PIXEL_SIZE = 640;
/**
 * Seeks driven by the video stop this far short of the track's end. Parking the
 * paused audio on its end fires `ended`, which would advance the queue.
 */
const TRACK_END_GUARD_SECONDS = 0.25;

/** The playback clock the video follows. Read only: never used to control playback. */
export type VideoClock = { getTime(): number; isPaused(): boolean };

export type TrackVideoPlayerProps = {
  trackId: string;
  title: string;
  coverImage: { objectKey: string } | null;
  artistName: string;
  variant: "inline" | "sheet" | "fullscreen";
  /** Defaults to the player's `<audio>` element (read only). */
  clock?: VideoClock;
  /** Called after the fullscreen view is requested (e.g. close a modal sheet first). */
  onOpenFullscreen?: () => void;
};

export function trackVideoSrc(trackId: string) {
  return `/resources/video/${encodeURIComponent(trackId)}`;
}

/** Keep the muted video following the audio clock; never touches the audio. */
function syncVideo(video: HTMLVideoElement, clock: VideoClock) {
  const t = clock.getTime();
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
  if (clock.isPaused()) {
    if (!video.paused) video.pause();
  } else if (video.paused) {
    void video.play()?.catch(() => {});
  }
}

/**
 * A track's music video. When the track is the current one, the video is
 * muted and follows the player's audio clock ("track audio"); "Video sound"
 * pauses the track and plays the video's own sound instead, moving the audio
 * clock with it. The playback clock is only ever changed through the player
 * context (`seekToTime`, `pauseTrack`, `resumeTrack`).
 *
 * For a track that is not current it is a plain video with controls; playing
 * it pauses the current track so two sounds never overlap.
 */
export function TrackVideoPlayer({
  trackId,
  title,
  coverImage,
  artistName,
  variant,
  clock,
  onOpenFullscreen,
}: TrackVideoPlayerProps) {
  const {
    currentTrack,
    isPlaying,
    pauseTrack,
    resumeTrack,
    seekToTime,
    roomSpeaker,
    audioElementRef,
  } = useAudioPlayer();
  const instanceId = useId();
  const modeState = useTrackVideoModeState();
  // Keyed by track: the sheet and fullscreen hosts keep one instance across track changes.
  const [failedTrackId, setFailedTrackId] = useState<string | null>(null);
  const failed = failedTrackId === trackId;
  const setFailed = () => setFailedTrackId(trackId);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastVideoRef = useRef<HTMLVideoElement | null>(null);

  const currentTrackId = currentTrack?.id ?? null;
  const synced = currentTrackId === trackId;
  const videoMode = synced && videoModeFor(modeState, trackId) === "video";
  const isOwner = videoMode && modeState.owner === instanceId;
  const coveredByFullscreen = variant !== "fullscreen" && modeState.fullscreenTrackId === trackId;
  const showVideo = !failed && !coveredByFullscreen;

  const defaultClock = useMemo<VideoClock>(
    () => ({
      getTime: () => audioElementRef.current?.currentTime ?? 0,
      isPaused: () => audioElementRef.current?.paused ?? true,
    }),
    [audioElementRef],
  );
  const activeClock = clock ?? defaultClock;

  /**
   * Move the track's position to a time taken from the video, short of the track's
   * end: a video longer than the song (or scrubbed to its end) never ends the track.
   */
  const seekTrackFromVideo = useCallback(
    (t: number) => {
      const audioDuration = audioElementRef.current?.duration;
      const target =
        typeof audioDuration === "number" && Number.isFinite(audioDuration) && audioDuration > 0
          ? Math.min(t, Math.max(0, audioDuration - TRACK_END_GUARD_SECONDS))
          : t;
      seekToTime(target);
    },
    [audioElementRef, seekToTime],
  );

  // Latest values for rAF, media events and unmount cleanup.
  const latest = useRef({ activeClock, seekTrackFromVideo, resumeTrack, currentTrackId });
  latest.current = { activeClock, seekTrackFromVideo, resumeTrack, currentTrackId };

  const setVideoEl = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el) lastVideoRef.current = el;
  }, []);

  // A seek the video could not take yet (no metadata): applied on `loadedmetadata`. Until
  // it lands, the video's own clock (still at 0) must not move the track.
  const pendingSeekRef = useRef<{
    video: HTMLVideoElement;
    time: number;
    cancel: () => void;
  } | null>(null);

  const cancelPendingSeek = useCallback(() => {
    pendingSeekRef.current?.cancel();
    pendingSeekRef.current = null;
  }, []);

  /** The video's position, or the time it is about to seek to. */
  const videoTime = useCallback((video: HTMLVideoElement) => {
    const pending = pendingSeekRef.current;
    return pending && pending.video === video ? pending.time : video.currentTime;
  }, []);

  /**
   * Seek the video to `time`, then run `then`. A just-mounted video throws on a seek
   * before its metadata has loaded; the seek (and `then`) wait for `loadedmetadata`.
   */
  const seekVideoThen = useCallback(
    (video: HTMLVideoElement, time: number, then: () => void) => {
      cancelPendingSeek();
      const trySeek = () => {
        try {
          video.currentTime = time;
          return true;
        } catch {
          return false;
        }
      };
      if (trySeek()) {
        then();
        return;
      }
      const onLoaded = () => {
        if (pendingSeekRef.current?.video !== video) return;
        cancelPendingSeek();
        trySeek();
        then();
      };
      video.addEventListener("loadedmetadata", onLoaded);
      pendingSeekRef.current = {
        video,
        time,
        cancel: () => video.removeEventListener("loadedmetadata", onLoaded),
      };
    },
    [cancelPendingSeek],
  );

  const isOwnerNow = useCallback(() => {
    const s = getTrackVideoModeState();
    return (
      latest.current.currentTrackId === trackId &&
      videoModeFor(s, trackId) === "video" &&
      s.owner === instanceId
    );
  }, [trackId, instanceId]);

  /** Video sound off: the track takes over at the video's position. */
  const handBack = useCallback(
    (video: HTMLVideoElement | null, { stopVideo }: { stopVideo: boolean }) => {
      if (!video) {
        exitVideoSound();
        return;
      }
      const t = videoTime(video);
      const wasPlaying = !video.paused || pendingSeekRef.current?.video === video;
      cancelPendingSeek();
      video.muted = true;
      if (stopVideo) video.pause();
      exitVideoSound();
      if (latest.current.currentTrackId !== trackId) return;
      latest.current.seekTrackFromVideo(t);
      if (wasPlaying) latest.current.resumeTrack();
    },
    [trackId, videoTime, cancelPendingSeek],
  );

  /**
   * The fullscreen view of this track takes over: release the sound to it at the
   * video's position instead of handing it back to the track.
   */
  const passToFullscreen = useCallback(
    (video: HTMLVideoElement | null) => {
      const pending = video !== null && pendingSeekRef.current?.video === video;
      const playing = video ? !video.paused || pending : false;
      const time = video ? videoTime(video) : latest.current.activeClock.getTime();
      cancelPendingSeek();
      if (video) {
        video.muted = true;
        video.pause();
      }
      releaseVideoSoundToFullscreen({ time, playing });
    },
    [videoTime, cancelPendingSeek],
  );

  // A new track (or none) resets video sound: each track load starts in track-audio mode.
  useEffect(() => {
    const s = getTrackVideoModeState();
    if (s.mode === "video" && s.trackId !== currentTrackId) exitVideoSound();
  }, [currentTrackId]);

  // Muted unless this instance owns the video sound.
  useEffect(() => {
    const video = videoRef.current;
    if (video && synced) video.muted = !isOwner;
  }, [synced, isOwner]);

  // The owner's video went away: fullscreen covered it (the sound moves there) or it
  // failed (the sound goes back to the track).
  useEffect(() => {
    if (!isOwner || showVideo) return;
    if (coveredByFullscreen && !failed) passToFullscreen(lastVideoRef.current);
    else handBack(lastVideoRef.current, { stopVideo: true });
  }, [isOwner, showVideo, coveredByFullscreen, failed, passToFullscreen, handBack]);

  // Unmounting the owner hands the sound back to the track, unless the fullscreen view of
  // this track is taking over (e.g. the now-playing sheet closes to open it).
  useEffect(() => {
    return () => {
      if (!isOwnerNow()) return;
      if (variant !== "fullscreen" && getTrackVideoModeState().fullscreenTrackId === trackId) {
        passToFullscreen(lastVideoRef.current);
      } else {
        handBack(lastVideoRef.current, { stopVideo: true });
      }
    };
  }, [isOwnerNow, handBack, passToFullscreen, variant, trackId]);

  // Runs after the handover above on unmount, which reads the pending seek's time.
  useEffect(() => cancelPendingSeek, [cancelPendingSeek]);

  // A released sound: the fullscreen player claims it and plays on from the same position.
  // With no fullscreen view left to claim it, the track takes over at that position.
  const { owner, handoff, fullscreenTrackId } = modeState;
  useEffect(() => {
    if (!videoMode || owner !== null || !handoff) return;
    const fullscreenOpen = fullscreenTrackId === trackId;
    if (variant === "fullscreen" && fullscreenOpen) {
      const video = videoRef.current;
      if (video && showVideo) {
        video.muted = false;
        enterVideoSound(trackId, instanceId);
        seekVideoThen(video, handoff.time, () => {
          if (handoff.playing) void video.play()?.catch(() => {});
        });
        return;
      }
    } else if (fullscreenOpen) {
      return;
    }
    exitVideoSound();
    latest.current.seekTrackFromVideo(handoff.time);
    if (handoff.playing) latest.current.resumeTrack();
  }, [
    videoMode,
    owner,
    handoff,
    fullscreenTrackId,
    trackId,
    variant,
    showVideo,
    instanceId,
    seekVideoThen,
  ]);

  // Not the current track: the player starting (bar play, queue advance) stops this video,
  // so two sounds never overlap.
  useEffect(() => {
    if (synced || !isPlaying) return;
    const video = videoRef.current;
    if (video && !video.paused) video.pause();
  }, [synced, isPlaying]);

  // Not the current track while this device is a room speaker: the video stays silent so
  // it never plays a second soundtrack over the room.
  const silentFreeVideo = !synced && roomSpeaker != null;
  useEffect(() => {
    const video = videoRef.current;
    if (video && silentFreeVideo) video.muted = true;
  }, [silentFreeVideo]);

  // Follow the audio clock on every frame while synced.
  useEffect(() => {
    if (!synced || !showVideo) return;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const video = videoRef.current;
      if (!video) return;
      const { activeClock: c } = latest.current;
      if (isOwnerNow()) {
        // Play pressed in the player bar while the video had the sound: back to track audio.
        if (!c.isPaused()) {
          video.muted = true;
          exitVideoSound();
        }
        return;
      }
      syncVideo(video, c);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [synced, showVideo, isOwnerNow]);

  const enterVideo = () => {
    const video = videoRef.current;
    if (!video || roomSpeaker) return;
    const t = activeClock.getTime();
    pauseTrack();
    video.muted = false;
    enterVideoSound(trackId, instanceId);
    seekVideoThen(video, t, () => {
      void video.play()?.catch(() => {});
    });
  };

  const onVideoClockChange = () => {
    const video = videoRef.current;
    if (!video || pendingSeekRef.current?.video === video) return;
    if (isOwnerNow()) seekTrackFromVideo(video.currentTime);
  };

  const openFullscreen = () => {
    openVideoFullscreen(trackId);
    onOpenFullscreen?.();
  };

  const posterUrl = coverImage ? coverImageUrl(coverImage.objectKey, POSTER_PIXEL_SIZE) : undefined;
  const label = `Music video: ${title} by ${artistName}`;

  return (
    <div
      data-testid="track-video-player"
      data-variant={variant}
      className={cn(
        "flex min-w-0 flex-col gap-2",
        variant === "fullscreen" ? "h-full w-full" : "w-full",
      )}
    >
      <div
        className={cn(
          "relative flex items-center justify-center overflow-hidden bg-black",
          variant === "fullscreen" ? "min-h-0 flex-1" : "aspect-video w-full rounded-lg",
        )}
      >
        {showVideo ? (
          synced ? (
            <video
              key="synced"
              ref={setVideoEl}
              data-testid="track-video"
              aria-label={label}
              className="h-full w-full object-contain"
              src={trackVideoSrc(trackId)}
              poster={posterUrl}
              muted={!isOwner}
              playsInline
              preload="metadata"
              controls={isOwner}
              onTimeUpdate={onVideoClockChange}
              onSeeked={onVideoClockChange}
              onError={setFailed}
            />
          ) : (
            <video
              key="free"
              ref={setVideoEl}
              data-testid="track-video"
              aria-label={label}
              className="h-full w-full object-contain"
              src={trackVideoSrc(trackId)}
              poster={posterUrl}
              controls
              muted={silentFreeVideo}
              playsInline
              preload="metadata"
              // A room speaker's pause would pause the whole room: leave room playback alone.
              onPlay={() => {
                if (!roomSpeaker) pauseTrack();
              }}
              // Native controls can unmute it; while hosting it stays silent.
              onVolumeChange={(event) => {
                if (silentFreeVideo && !event.currentTarget.muted) {
                  event.currentTarget.muted = true;
                }
              }}
              onError={setFailed}
            />
          )
        ) : (
          <TrackThumbnail
            title={title}
            artist={artistName}
            coverImage={coverImage}
            alt={title}
            size="lg"
            radius="player"
            pixelSize={POSTER_PIXEL_SIZE}
            className="aspect-square h-full w-auto max-w-full"
          />
        )}
      </div>
      {showVideo && synced && !videoMode && variant === "fullscreen" ? (
        <FullscreenTransport clock={activeClock} />
      ) : null}
      {showVideo ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {synced ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={videoMode}
              disabled={roomSpeaker != null}
              title={
                roomSpeaker
                  ? "The room host controls playback"
                  : videoMode
                    ? "Play track audio"
                    : "Play video sound"
              }
              onClick={() =>
                videoMode ? handBack(videoRef.current, { stopVideo: false }) : enterVideo()
              }
              className={cn(variant === "fullscreen" && "border-white/40 bg-black text-white")}
            >
              <Icon name={videoMode ? "speaker-wave" : "speaker-x-mark"} className="h-4 w-4" />
              Video sound
            </Button>
          ) : null}
          {variant !== "fullscreen" ? (
            <Button type="button" variant="outline" size="sm" onClick={openFullscreen}>
              <Icon name="eye-open" className="h-4 w-4" />
              Fullscreen
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function formatClock(seconds: number) {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Transport for the fullscreen view in track-audio mode: the modal makes the player
 * chrome inert, so pause, seek and skip on the playback clock live here. Everything
 * goes through the player context; the audio element is only read.
 */
function FullscreenTransport({ clock }: { clock: VideoClock }) {
  const {
    isPlaying,
    pauseTrack,
    resumeTrack,
    seekToTime,
    playNext,
    playPrevious,
    hasNext,
    hasPrevious,
    roomSpeaker,
    audioElementRef,
  } = useAudioPlayer();
  const read = useCallback(() => {
    const d = audioElementRef.current?.duration;
    return {
      time: clock.getTime(),
      duration: typeof d === "number" && Number.isFinite(d) && d > 0 ? d : 0,
    };
  }, [clock, audioElementRef]);
  const [position, setPosition] = useState(read);
  useEffect(() => {
    setPosition(read());
    const id = setInterval(() => setPosition(read()), 250);
    return () => clearInterval(id);
  }, [read]);

  // A room speaker's queue is the room's: skipping is the room host's (player bar) job.
  const canSkip = roomSpeaker == null;
  const buttonClass = "h-11 w-11 border-white/40 bg-black p-0 text-white";
  return (
    <div data-testid="track-video-transport" className="flex flex-col gap-2">
      <div className="flex items-center gap-3 text-xs text-white/70 tabular-nums">
        <span>{formatClock(position.time)}</span>
        <input
          type="range"
          aria-label="Seek"
          className="min-w-0 flex-1 accent-white"
          min={0}
          max={position.duration || 0}
          step={0.1}
          value={Math.min(position.time, position.duration || position.time)}
          disabled={position.duration === 0}
          onChange={(event) => {
            const t = parseFloat(event.target.value);
            seekToTime(t);
            setPosition((p) => ({ ...p, time: t }));
          }}
        />
        <span>{formatClock(position.duration)}</span>
      </div>
      <div className="flex items-center justify-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Previous track"
          disabled={!canSkip || !hasPrevious}
          onClick={playPrevious}
          className={buttonClass}
        >
          <Icon name="backward" className="h-5 w-5" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={isPlaying ? "Pause" : "Play"}
          onClick={() => (isPlaying ? pauseTrack() : resumeTrack())}
          className={buttonClass}
        >
          <Icon name={isPlaying ? "pause" : "play"} className="h-5 w-5" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Next track"
          disabled={!canSkip || !hasNext}
          onClick={playNext}
          className={buttonClass}
        >
          <Icon name="forward" className="h-5 w-5" />
        </Button>
      </div>
    </div>
  );
}

/**
 * Fullscreen music-video view for `trackId`: a modal dialog (focus trapped,
 * page inert) open while the shared mode store says so. Escape or Close
 * closes it, focus starts on Close and returns where it was. Unmounting the
 * host (e.g. leaving the track page) closes it too.
 *
 * `hostedElsewhere`: another host shows this track's view (the player chrome
 * hosts the current track's). This host renders nothing and its unmount
 * leaves the open view alone, so the view survives the track becoming current.
 */
export function TrackVideoFullscreen({
  hostedElsewhere = false,
  ...props
}: Omit<TrackVideoPlayerProps, "variant"> & { hostedElsewhere?: boolean }) {
  const { fullscreenTrackId } = useTrackVideoModeState();
  const closeRef = useRef<HTMLButtonElement>(null);
  const { trackId } = props;
  const hostedElsewhereRef = useRef(hostedElsewhere);
  hostedElsewhereRef.current = hostedElsewhere;

  useEffect(() => {
    return () => {
      if (hostedElsewhereRef.current) return;
      if (getTrackVideoModeState().fullscreenTrackId === trackId) closeVideoFullscreen();
    };
  }, [trackId]);

  if (hostedElsewhere) return null;

  return (
    <DialogPrimitive.Root
      open={fullscreenTrackId === trackId}
      onOpenChange={(open) => {
        if (!open) closeVideoFullscreen();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          data-testid="track-video-fullscreen"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeRef.current?.focus();
          }}
          className="fixed inset-0 z-[100] flex flex-col gap-3 bg-black p-4 text-white focus-visible:outline-none"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <DialogPrimitive.Title className="truncate text-sm font-semibold">
                <span className="sr-only">{`${props.title} music video`}</span>
                <span aria-hidden="true">{props.title}</span>
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="truncate text-xs text-white/70">
                {props.artistName}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button
                ref={closeRef}
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 border-white/40 bg-black text-white hover:bg-white hover:text-black"
              >
                <Icon name="x-mark" className="h-4 w-4" />
                Close
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1">
            <TrackVideoPlayer {...props} variant="fullscreen" />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
