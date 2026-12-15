import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type RoomAutoplayOutcome } from "#app/components/audio-player-room-playback.ts";
import { useAudioPlayerExternalMaster } from "./audio-player-external-master";
import {
  standaloneDisplayTrack,
  type ClaimExternalMaster,
  type HeardSource,
} from "./audio-player-heard-source";
import { useAudioPlayerMediaSession } from "./audio-player-media-session";
import {
  recoverPlaybackSourceAfterMediaError,
  useAudioPlayerOfflineSourceSwap,
  useAudioPlayerTrackSource,
  isPlaybackSourceReady,
  type PendingPlaybackSource,
} from "./audio-player-offline-source";
import { useAudioPlayerEmitPlayEvent } from "./audio-player-play-events";
import {
  runRoomSpeakerProgressHeartbeat,
  useAudioPlayerRequestRoomTransport,
  useAudioPlayerRoomSpeakerPlayback,
  useAudioPlayerRoomSpeakerPositionReports,
  useRoomAutoplayOutcomeRef,
  type RoomPlaybackCommand,
} from "./audio-player-room-speaker";
import { useAudioPlayerSleepTimer } from "./audio-player-sleep-timer";
import { recordAutoplayFailure } from "#app/hooks/use-autoplay-guide";
import { type FullTrack } from "#app/types/frontend/shared";
import { clearBlobUrlCache } from "#app/features/offline-storage/resolve-playback-url.client.ts";
import { type RoomTransportAction } from "#app/features/party-room/types.ts";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";
import { selectBestAudioFile } from "#app/domain/audio-format.ts";
import { useTrackAudioFileDownload } from "#app/hooks/use-track-audio-file-download.ts";
import { useOfflineTrackStatus } from "#app/hooks/use-offline-track-status.ts";
import { isAdmin } from "#app/utils/permissions.ts";
import { useOptionalUser } from "#app/utils/user.ts";
import { updateMediaSessionPositionState } from "#app/utils/media-session.client.ts";
import { coverImageUrl, nowPlayingCoverPixelSize } from "#app/utils/cover-image-url.ts";
import { adjustVolumeStep, getPlayerKeyboardAction } from "#app/utils/player-keyboard-shortcuts.ts";
import {
  DEFAULT_PLAYER_VOLUME,
  readStoredVolume,
  writeStoredVolume,
} from "#app/utils/player-preferences.ts";
import { toast } from "#app/components/ui/use-toast.ts";
import {
  generatePlayId,
  getMediaErrorMessage,
  isDurationKnown,
  isPlayInterrupted,
} from "./audio-player-format";
import {
  PlayerDesktopBar,
  PlayerMiniBar,
  PlayerNowPlayingSheet,
  type PlayerChromeProps,
} from "./player-chrome";
import { QueueOnlyPlayerBar } from "./queue-only-player-bar";
import { getPlaybackSource } from "./player-playback-source";
import { TrackVideoView } from "./track-video/track-video-view";

type Track = FullTrack;

interface AudioPlayerProps {
  track: Track | null;
  isVisible: boolean;
  onClose: () => void;
  onStartQueuePlayback?: () => void;
  hasQueuedPlayback?: boolean;
  onNext: () => void;
  onPrevious: () => void;
  onToggleLoop: () => void;
  onToggleShuffle: () => void;
  hasNext: boolean;
  hasPrevious: boolean;
  loopMode: "off" | "all" | "one";
  isShuffleEnabled: boolean;
  playbackToken?: number;
  wantsAutoPlayRef?: React.MutableRefObject<boolean>;
  /**
   * One-shot: the next track load stays paused unless `wantsAutoPlayRef` asks to play. Set by
   * restoring a saved queue and by closing the player, which offer the track paused. An explicit
   * play (play button, resume, gesture-applied source) clears it.
   */
  holdPausedRef?: React.MutableRefObject<boolean>;
  unlockAutoplayRef?: React.MutableRefObject<
    ((trackId: string, cachedUrl: string) => boolean) | null
  >;
  /** Provider-driven pause (e.g. track row) without restarting queue state. */
  pausePlaybackRef?: React.MutableRefObject<(() => void) | null>;
  /** Resume the current element from its paused position without a playback-token bump. */
  resumePlaybackRef?: React.MutableRefObject<(() => void) | null>;
  /** When set, emit room play events instead of personal UsageEvents. */
  roomSpeaker?: { roomId: string; code: string } | null;
  /**
   * Outlives transient `roomSpeaker` while room audio is still active after host-mode exit.
   */
  roomPlayEventTargetRef?: React.MutableRefObject<{ roomId: string; code: string } | null>;
  /**
   * The room's last play/pause command while in room speaker mode. Each command is a new
   * object, so a repeat of the same state applies again.
   */
  roomPlayback?: RoomPlaybackCommand | null;
  roomTransportRef?: React.MutableRefObject<
    | ((action: Extract<RoomTransportAction, { action: "play" } | { action: "pause" }>) => void)
    | null
  >;
  /**
   * Room speaker only. Fired after play() settles so a blocked autoplay can
   * leave the room paused without the personal toast/dialog stack.
   */
  onRoomAutoplayOutcome?: (outcome: RoomAutoplayOutcome) => void;
  /** Mirrors the `<audio>` element for read-only clock access (karaoke overlay). */
  audioElementRef?: React.MutableRefObject<HTMLAudioElement | null>;
  /** Prefer this audio URL (e.g. speaker grant) over personal /resources/audio. */
  audioSrcOverride?: string;
  /**
   * Reports whether the media element is actually playing. Track rows use this
   * so a paused current track does not keep a pause icon.
   */
  onPlayingChange?: (isPlaying: boolean) => void;
  /**
   * Reports whether playback is waiting for data. Track rows use this to
   * freeze their now-playing bars until playback resumes.
   */
  onBufferingChange?: (isBuffering: boolean) => void;
  /** Reports the heard source (ADR-048): track sound, or a video as external master. */
  onHeardSourceChange?: (source: HeardSource, standalone: boolean) => void;
  /** Filled by the player: the context's `claimExternalMaster` calls it (AD-4). */
  claimExternalMasterRef?: React.MutableRefObject<ClaimExternalMaster | null>;
  /** Filled by the player: takes an active claim back (close player, room speaker). */
  revokeExternalMasterRef?: React.MutableRefObject<(() => void) | null>;
}

/** The media events the player handles on its `<audio>`. */
const MEDIA_EVENTS = [
  "timeupdate",
  "loadedmetadata",
  "play",
  "pause",
  "seeking",
  "seeked",
  "ended",
  "error",
  "waiting",
  "playing",
  "canplay",
  "emptied",
] as const;

/** What each media event does, in order. */
type MediaHandlers = Record<
  (typeof MEDIA_EVENTS)[number],
  ReadonlyArray<(audio: HTMLAudioElement) => void>
>;

/**
 * Publishes how far the fixed player chrome reaches above the bottom of the viewport as
 * `--toast-bottom-offset`, so toasts clear it. Returns the function that stops publishing.
 */
function publishToastBottomOffset(node: HTMLElement) {
  const apply = () => {
    const offset = Math.max(0, Math.round(window.innerHeight - node.getBoundingClientRect().top));
    document.body.style.setProperty("--toast-bottom-offset", `${offset}px`);
    // Mirrored on <html> so the desktop `scroll-padding-bottom` rule can read it.
    document.documentElement.style.setProperty("--toast-bottom-offset", `${offset}px`);
  };

  apply();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
  observer?.observe(node);
  window.addEventListener("resize", apply);
  return () => {
    observer?.disconnect();
    window.removeEventListener("resize", apply);
    document.body.style.removeProperty("--toast-bottom-offset");
    document.documentElement.style.removeProperty("--toast-bottom-offset");
  };
}

/**
 * Publishes the height of the fixed player chrome (without the autoplay-error banner, which
 * `--player-error-height` covers) as `--mini-player-height` so page padding, toasts and scroll
 * padding clear the real card instead of a guessed constant. Measured with a ResizeObserver
 * because the card grows with text zoom and safe-area insets. Returns the function that stops
 * publishing.
 */
function publishPlayerHeight(node: HTMLElement, errorRef: React.RefObject<HTMLElement | null>) {
  const targets = [document.body, document.documentElement];
  const apply = () => {
    const height = Math.max(0, node.offsetHeight - (errorRef.current?.offsetHeight ?? 0));
    for (const target of targets) target.style.setProperty("--mini-player-height", `${height}px`);
  };

  apply();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
  observer?.observe(node);
  window.addEventListener("resize", apply);
  return () => {
    observer?.disconnect();
    window.removeEventListener("resize", apply);
    for (const target of targets) target.style.removeProperty("--mini-player-height");
  };
}

/**
 * Publishes the height of the playback-error or autoplay banner as `--player-error-height`: the
 * fixed player grows by it, and page padding scrolls the last rows clear of the bar. Returns the
 * function that stops publishing.
 */
function publishErrorBannerHeight(node: HTMLElement) {
  const apply = () => {
    document.body.style.setProperty("--player-error-height", `${node.offsetHeight}px`);
    document.documentElement.style.setProperty("--player-error-height", `${node.offsetHeight}px`);
  };
  apply();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
  observer?.observe(node);
  return () => {
    observer?.disconnect();
    document.body.style.removeProperty("--player-error-height");
    document.documentElement.style.removeProperty("--player-error-height");
  };
}

export function AudioPlayer(props: AudioPlayerProps) {
  const {
    track,
    isVisible,
    onClose,
    onStartQueuePlayback,
    hasQueuedPlayback = false,
    onNext,
    onPrevious,
    onToggleLoop,
    onToggleShuffle,
    hasNext,
    hasPrevious,
    loopMode,
    isShuffleEnabled,
    playbackToken = 0,
    wantsAutoPlayRef,
    holdPausedRef,
    unlockAutoplayRef,
    pausePlaybackRef,
    resumePlaybackRef,
    roomSpeaker = null,
    roomPlayEventTargetRef,
    roomPlayback = null,
    roomTransportRef,
    onRoomAutoplayOutcome,
    audioElementRef,
    audioSrcOverride,
    onPlayingChange,
    onBufferingChange,
    onHeardSourceChange,
    claimExternalMasterRef,
    revokeExternalMasterRef,
  } = props;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // What the `<audio>` events do. The effect that defines the handlers keeps this current; the
  // listeners bound in `setAudioNode` read it.
  const mediaHandlersRef = useRef<MediaHandlers | null>(null);
  const bindPositionReports = useAudioPlayerRoomSpeakerPositionReports({
    roomSpeaker,
    trackId: track?.id,
  });
  // The element remounts when the layout switches (hidden, queue-only bar, full player). Each
  // mounted element is exposed through the refs and gets the media listeners.
  const setAudioNode = useCallback(
    (node: HTMLAudioElement | null) => {
      if (!node) return;
      audioRef.current = node;
      if (audioElementRef) audioElementRef.current = node;
      const unbindPositionReports = bindPositionReports(node);
      const handle = (event: Event) => {
        const handlers = mediaHandlersRef.current?.[event.type as keyof MediaHandlers];
        if (handlers) for (const handler of handlers) handler(node);
      };
      for (const name of MEDIA_EVENTS) node.addEventListener(name, handle);
      return () => {
        unbindPositionReports();
        for (const name of MEDIA_EVENTS) node.removeEventListener(name, handle);
        audioRef.current = null;
        if (audioElementRef) audioElementRef.current = null;
      };
    },
    [audioElementRef, bindPositionReports],
  );
  const [isPlaying, setIsPlaying] = useState(false);
  // Waiting for data (media `waiting` until `playing`). Never true while paused.
  const [isBuffering, setIsBuffering] = useState(false);
  useLayoutEffect(() => {
    onBufferingChange?.(isBuffering);
  }, [isBuffering, onBufferingChange]);
  // The browser refused to start playback without a tap. Shown as a neutral line, not an error.
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(DEFAULT_PLAYER_VOLUME);
  const [isMuted, setIsMuted] = useState(false);
  const preMuteVolumeRef = useRef(DEFAULT_PLAYER_VOLUME);
  const previousPlaybackTokenRef = useRef<number | null>(null);
  const previousTrackIdRef = useRef<string | null>(null);
  const loadedTrackIdRef = useRef<string | null>(null);
  const pendingAudioSrcRef = useRef<PendingPlaybackSource | null>(null);
  const isManualPlayRef = useRef(false);
  // User intends playback; not cleared by incidental pause from network/src swaps.
  const keepPlayingRef = useRef(false);
  const playStartedForTrackRef = useRef<string | null>(null);
  /** Play pass that already emitted `play_completed` at 50% (keyed by playId, not track id). */
  const playCompletedForPlayIdRef = useRef<string | null>(null);
  const playIdRef = useRef<string | null>(null);
  /** Previous `timeupdate` playhead — detects repeat-one wrap by backward jump. */
  const prevCurrentTimeRef = useRef(0);
  /** Set when the user seeks; suppresses wrap detection on the next `timeupdate`. */
  const userSeekRef = useRef(false);
  // Playback-progress presence for a locked speaker. Page timers are throttled
  // while the screen is hidden; timeupdate keeps lastSeenAt fresh only while
  // the playhead is actually moving.
  const speakerProgressRef = useRef<{ time: number | null; sentAt: number }>({
    time: null,
    sentAt: 0,
  });
  const onRoomAutoplayOutcomeRef = useRoomAutoplayOutcomeRef(onRoomAutoplayOutcome);
  // Last room-speaker source we started. Queue snapshots recreate `track` /
  // `roomSpeaker` without changing this key and must not rewind.
  const roomPlayKeyRef = useRef<string | null>(null);
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState(false);
  // The mini player's open button: the full player returns focus here on close.
  const miniOpenButtonRef = useRef<HTMLButtonElement | null>(null);
  const user = useOptionalUser();
  const canSeePlaybackSource = isAdmin(user);
  const playbackStatusTrackId = canSeePlaybackSource && track ? track.id : null;
  const {
    isDownloaded,
    isPinned,
    refresh: refreshOfflineTrackStatus,
  } = useOfflineTrackStatus(playbackStatusTrackId);
  const isOnline = useOnlineStatus();

  const requestRoomTransport = useAudioPlayerRequestRoomTransport(roomTransportRef);

  const emitPlayEvent = useAudioPlayerEmitPlayEvent(roomPlayEventTargetRef, roomSpeaker);

  // Video sound (ADR-048): a claimed video is the heard source; the `<audio>` stays untouched.
  const externalMaster = useAudioPlayerExternalMaster({
    audioRef,
    track,
    loopMode,
    hasNext,
    onNext,
    volume,
    isMuted,
    audioDuration: duration,
    playbackToken,
    roomSpeaker,
    roomPlayEventTargetRef,
    wantsAutoPlayRef,
    keepPlayingRef,
    playStartedForTrackRef,
    playCompletedForPlayIdRef,
    playIdRef,
    userSeekRef,
    setIsPlaying,
    setCurrentTime,
    emitPlayEvent,
    onHeardSourceChange,
    claimExternalMasterRef,
    revokeExternalMasterRef,
  });
  const {
    claimRef: externalClaimRef,
    heard,
    controls: heardControls,
    completeTrack,
    revoke: revokeExternalMaster,
  } = externalMaster;
  const standaloneTrack = heard.standaloneTrack;
  const isStandalone = standaloneTrack !== null;
  // Download acts on the track the bar shows.
  const downloadTrack = standaloneTrack ?? track;
  const { isDownloading, downloadAudioFile: handleDownload } = useTrackAudioFileDownload(
    downloadTrack ? { id: downloadTrack.id, title: downloadTrack.title } : null,
  );
  // The queue stays paused while a standalone track is watched (AD-8).
  useLayoutEffect(() => {
    onPlayingChange?.(isStandalone ? false : isPlaying);
  }, [isPlaying, isStandalone, onPlayingChange]);

  // Expose a function to apply a prefetched track and play it synchronously within
  // a user gesture. This maintains autoplay permission across track changes.
  // Returns true if the track was applied and play() was initiated successfully.
  useEffect(() => {
    if (unlockAutoplayRef) {
      unlockAutoplayRef.current = (trackId: string, cachedUrl: string) => {
        // New playback takes the heard source back first (AD-6).
        revokeExternalMaster();
        const audio = audioRef.current;
        if (!audio) return false;

        // Explicit playback: a hold left by closing the player no longer applies.
        if (holdPausedRef) holdPausedRef.current = false;
        // Apply the cached source synchronously within the user gesture.
        // DO NOT call setAudioSrc here - it schedules a React update that will
        // interrupt the play() call by resetting the audio element.
        audio.src = cachedUrl;
        loadedTrackIdRef.current = trackId;
        if (previousTrackIdRef.current !== trackId) {
          previousTrackIdRef.current = trackId;
          setDuration(0);
          setCurrentTime(0);
        }
        userSeekRef.current = true;
        audio.currentTime = 0;
        audio.volume = isMuted ? 0 : volume;

        // Call play() synchronously to maintain the user-gesture-initiated playback
        keepPlayingRef.current = true;
        const playPromise = audio.play();

        if (playPromise) {
          playPromise
            .then(() => {
              setIsPlaying(true);
              keepPlayingRef.current = true;
              if (playStartedForTrackRef.current !== trackId) {
                playStartedForTrackRef.current = trackId;
                playCompletedForPlayIdRef.current = null;
                playIdRef.current = generatePlayId();
                emitPlayEvent("play_started", trackId, playIdRef.current);
              }
              // The audioSrc React state is intentionally not synced here to avoid
              // triggering a re-render that would reset the audio element mid-playback.
              // The state will naturally sync when the track fully loads via the effect.
            })
            .catch(() => {
              setIsPlaying(false);
              keepPlayingRef.current = false;
              setAutoplayBlocked(true);
              recordAutoplayFailure();
            });
        }

        return true;
      };
    }
    return () => {
      if (unlockAutoplayRef) {
        unlockAutoplayRef.current = null;
      }
    };
  }, [unlockAutoplayRef, holdPausedRef, isMuted, volume, emitPlayEvent, revokeExternalMaster]);

  useEffect(() => {
    if (pausePlaybackRef) {
      pausePlaybackRef.current = () => {
        if (roomSpeaker && roomTransportRef?.current) {
          requestRoomTransport("pause");
          return;
        }
        if (heardControls.pause()) return;
        const audio = audioRef.current;
        if (!audio) return;
        keepPlayingRef.current = false;
        audio.pause();
        setIsPlaying(false);
      };
    }
    return () => {
      if (pausePlaybackRef) {
        pausePlaybackRef.current = null;
      }
    };
  }, [pausePlaybackRef, requestRoomTransport, roomSpeaker, roomTransportRef, heardControls]);

  useEffect(() => {
    if (resumePlaybackRef) {
      resumePlaybackRef.current = () => {
        if (roomSpeaker && roomTransportRef?.current) {
          requestRoomTransport("play");
          return;
        }
        if (heardControls.play()) return;
        const audio = audioRef.current;
        if (!audio) return;
        if (holdPausedRef) holdPausedRef.current = false;
        keepPlayingRef.current = true;
        void audio
          .play()
          .then(() => {
            setIsPlaying(true);
            keepPlayingRef.current = true;
          })
          .catch(() => {
            setIsPlaying(false);
            keepPlayingRef.current = false;
          });
      };
    }
    return () => {
      if (resumePlaybackRef) {
        resumePlaybackRef.current = null;
      }
    };
  }, [
    resumePlaybackRef,
    holdPausedRef,
    requestRoomTransport,
    roomSpeaker,
    roomTransportRef,
    heardControls,
  ]);

  useEffect(() => {
    setVolume(readStoredVolume());
  }, []);

  useEffect(() => {
    return () => {
      clearBlobUrlCache();
    };
  }, []);

  // Clear the media element's "user gesture lock" on the first interaction.
  // Chromium blocks audible autoplay unless the element's lock is cleared by
  // calling play()/load() within a user gesture (chromium docs/media/autoplay.md).
  // On iOS the reliable unlock is a gesture-initiated play(); we mute+play+pause
  // so we do not audibly start playback from the unlock itself.
  useEffect(() => {
    let unlocked = false;
    const unlock = () => {
      if (unlocked) return;
      unlocked = true;
      const audio = audioRef.current;
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      // A click that leaves the room must not stop audio that is already playing.
      if (!audio || !audio.paused) return;
      // Video sound: the audio is not touched while a video is heard (I-1).
      if (externalClaimRef.current) return;
      const wasMuted = audio.muted;
      audio.muted = true;
      try {
        // jsdom's play() returns undefined; browsers return a Promise.
        void Promise.resolve(audio.play())
          .then(() => {
            audio.pause();
            audio.muted = wasMuted;
          })
          .catch(() => {
            audio.muted = wasMuted;
            audio.load();
          });
      } catch {
        audio.muted = wasMuted;
        audio.load();
      }
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [externalClaimRef]);

  const audioFile = track?.audioFiles?.length ? selectBestAudioFile(track.audioFiles) : null;
  const [audioSrc, setAudioSrc] = useState<string | undefined>(undefined);
  const audioSrcRef = useRef(audioSrc);
  audioSrcRef.current = audioSrc;
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [recoveredFromMediaError, setRecoveredFromMediaError] = useState(false);
  const playbackErrorRef = useRef<HTMLDivElement | null>(null);
  // Set when we had to write a URL onto the element because React state already
  // matched it. The autoplay effect must not copy the previous element's duration.
  const suppressStaleDurationRef = useRef(false);

  const stopFailedPlayback = useCallback((message: string) => {
    keepPlayingRef.current = false;
    setIsPlaying(false);
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
    setPlaybackError(message);
  }, []);

  // The hint goes away once playback starts, and never carries over to another track.
  useEffect(() => {
    if (isPlaying) setAutoplayBlocked(false);
  }, [isPlaying]);

  // Ref of the playback-error or autoplay banner: its height is published while it is mounted.
  const errorBannerRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    playbackErrorRef.current = node;
    const unpublish = publishErrorBannerHeight(node);
    return () => {
      unpublish();
      playbackErrorRef.current = null;
    };
  }, []);
  // Ref of the fixed chrome (the queue-only bar or the player): its measurements are published
  // while it is mounted.
  const chromeRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const unpublishOffset = publishToastBottomOffset(node);
    const unpublishHeight = publishPlayerHeight(node, playbackErrorRef);
    return () => {
      unpublishOffset();
      unpublishHeight();
    };
  }, []);

  const trackId = track?.id;

  // The autoplay hint, the buffering flag, the repeat-one wrap detector, the seek flag, the
  // completion mark and the recovered-source mark all describe one track. `slateTrackIdRef` is
  // the track they describe: when it is not the track shown, they start over.
  const slateTrackIdRef = useRef(trackId);
  useEffect(() => {
    if (slateTrackIdRef.current === trackId) return;
    slateTrackIdRef.current = trackId;
    setAutoplayBlocked(false);
    setIsBuffering(false);
    prevCurrentTimeRef.current = 0;
    userSeekRef.current = false;
    playCompletedForPlayIdRef.current = null;
    setRecoveredFromMediaError(false);
  }, [trackId]);

  useEffect(() => {
    if (isNowPlayingOpen && canSeePlaybackSource) {
      void refreshOfflineTrackStatus();
    }
  }, [isNowPlayingOpen, canSeePlaybackSource, refreshOfflineTrackStatus]);

  useAudioPlayerTrackSource({
    audioRef,
    audioFile,
    trackId,
    audioSrcOverride,
    audioSrcRef,
    loadedTrackIdRef,
    pendingAudioSrcRef,
    suppressStaleDurationRef,
    setAudioSrc,
    setPlaybackError,
    setIsPlaying,
    setCurrentTime,
    setDuration,
  });

  useAudioPlayerOfflineSourceSwap({
    audioRef,
    isOnline,
    trackId,
    audioSrc,
    loadedTrackIdRef,
    keepPlayingRef,
    userSeekRef,
    setAudioSrc,
    setPlaybackError,
  });

  useEffect(() => {
    if (
      audioRef.current &&
      track &&
      isPlaybackSourceReady(
        track.id,
        audioSrc,
        loadedTrackIdRef.current,
        pendingAudioSrcRef.current,
      ) &&
      playbackToken !== previousPlaybackTokenRef.current
    ) {
      loadedTrackIdRef.current = track.id;
      previousPlaybackTokenRef.current = playbackToken;
      // A restored track is offered paused: the hold is spent by this load either way.
      const holdPaused = holdPausedRef?.current ?? false;
      if (holdPausedRef) holdPausedRef.current = false;
      // Video sound already heard when this track's source became ready (a new token revokes the
      // claim first): the token is spent, and the audio is not written or played (I-1).
      if (externalClaimRef.current) {
        previousTrackIdRef.current = track.id;
        if (wantsAutoPlayRef) wantsAutoPlayRef.current = false;
        isManualPlayRef.current = false;
        return;
      }
      // Room speaker playback is handled by the room effect below. The personal
      // autoplay path would toast, paint the red line, and open the guide dialog
      // for the same blocked play().
      const shouldAutoPlay =
        !roomSpeaker && (wantsAutoPlayRef?.current || (!isManualPlayRef.current && !holdPaused));
      if (wantsAutoPlayRef) {
        wantsAutoPlayRef.current = false;
      }
      // Only clear the "playing" flag when NOT auto-advancing. Keeping it set
      // through gapless transitions keeps navigator.mediaSession in "playing",
      // so background audio isn't dropped on lock screens.
      if (!shouldAutoPlay) {
        setIsPlaying(false);
      }
      setCurrentTime(0);
      if (track.id !== previousTrackIdRef.current || suppressStaleDurationRef.current) {
        previousTrackIdRef.current = track.id;
        suppressStaleDurationRef.current = false;
        setDuration(0);
      } else if (
        audioRef.current.duration &&
        isFinite(audioRef.current.duration) &&
        audioRef.current.duration > 0
      ) {
        setDuration(audioRef.current.duration);
      }
      audioRef.current.volume = isMuted ? 0 : volume;
      if (shouldAutoPlay) {
        keepPlayingRef.current = true;
        userSeekRef.current = true;
        audioRef.current.currentTime = 0;
        let playPromise: Promise<void> | undefined;
        try {
          playPromise = audioRef.current.play() ?? undefined;
        } catch (error) {
          playPromise = Promise.reject(error);
        }
        if (playPromise !== undefined) {
          playPromise
            .then(() => {
              if (audioRef.current?.error) {
                setIsPlaying(false);
                keepPlayingRef.current = false;
                return;
              }
              setIsPlaying(true);
              keepPlayingRef.current = true;
              if (track && playStartedForTrackRef.current !== track.id) {
                playStartedForTrackRef.current = track.id;
                playCompletedForPlayIdRef.current = null;
                playIdRef.current = generatePlayId();
                emitPlayEvent("play_started", track.id, playIdRef.current);
              }
            })
            .catch((error: unknown) => {
              setIsPlaying(false);
              keepPlayingRef.current = false;
              // A failed source reports its own message. An aborted play() from a
              // newer load must not replace that with the autoplay line.
              if (audioRef.current?.error || isPlayInterrupted(error)) return;
              setAutoplayBlocked(true);
              recordAutoplayFailure();
            });
        }
      }
      isManualPlayRef.current = false;
    }
  }, [
    track,
    audioSrc,
    playbackToken,
    volume,
    isMuted,
    wantsAutoPlayRef,
    holdPausedRef,
    emitPlayEvent,
    roomSpeaker,
    externalClaimRef,
  ]);

  useEffect(() => {
    const claim = externalClaimRef.current;
    if (claim) {
      // Video sound: volume and mute act on what is heard; the audio's volume is left alone.
      claim.claim.handle.setVolume(volume, isMuted);
    } else if (audioRef.current) {
      audioRef.current.volume = isMuted ? 0 : volume;
    }
    writeStoredVolume(volume);
  }, [volume, isMuted, externalClaimRef]);

  const togglePlayPause = useCallback(async () => {
    if (externalClaimRef.current) {
      isManualPlayRef.current = true;
      setAutoplayBlocked(false);
      heardControls.toggle();
      return;
    }
    if (!audioRef.current) return;

    const wasPlaying = !audioRef.current.paused;
    isManualPlayRef.current = true;
    setAutoplayBlocked(false);

    if (roomSpeaker && roomTransportRef?.current) {
      requestRoomTransport(wasPlaying ? "pause" : "play");
      return;
    }

    try {
      if (wasPlaying) {
        keepPlayingRef.current = false;
        audioRef.current.pause();
      } else {
        if (holdPausedRef) holdPausedRef.current = false;
        keepPlayingRef.current = true;
        await audioRef.current.play();
        if (track && playStartedForTrackRef.current !== track.id) {
          playStartedForTrackRef.current = track.id;
          playCompletedForPlayIdRef.current = null;
          playIdRef.current = generatePlayId();
          emitPlayEvent("play_started", track.id, playIdRef.current);
        }
      }
    } catch (_error) {
      setIsPlaying(!audioRef.current.paused);
      keepPlayingRef.current = !audioRef.current.paused;
      setPlaybackError("Unable to play this track. Try again or check your connection.");
      toast({
        title: "Playback failed",
        description: "Could not start playback. Please try again.",
        variant: "destructive",
      });
    }
  }, [
    track,
    emitPlayEvent,
    requestRoomTransport,
    roomSpeaker,
    roomTransportRef,
    externalClaimRef,
    heardControls,
    holdPausedRef,
  ]);

  useAudioPlayerRoomSpeakerPlayback({
    audioRef,
    roomSpeaker,
    roomPlayback,
    track,
    audioSrc,
    loadedTrackIdRef,
    pendingAudioSrcRef,
    roomPlayKeyRef,
    keepPlayingRef,
    userSeekRef,
    playStartedForTrackRef,
    playCompletedForPlayIdRef,
    playIdRef,
    onRoomAutoplayOutcomeRef,
    setIsPlaying,
    setPlaybackError,
    setAutoplayBlocked,
    emitPlayEvent,
  });

  // A standalone watch is not in the queue: no Previous or Next (AD-8).
  const transportHasNext = isStandalone ? false : hasNext;
  const transportHasPrevious = isStandalone ? false : hasPrevious;
  const displayTrack = useMemo(
    () => (standaloneTrack ? standaloneDisplayTrack(standaloneTrack) : track),
    [standaloneTrack, track],
  );

  useEffect(() => {
    if (!isVisible) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const action = getPlayerKeyboardAction(event);
      if (!action) return;

      event.preventDefault();

      switch (action) {
        case "toggle-play-pause":
          void togglePlayPause();
          break;
        case "next":
          if (transportHasNext) onNext();
          break;
        case "previous":
          if (transportHasPrevious) onPrevious();
          break;
        case "volume-up":
          setIsMuted(false);
          setVolume((current) => adjustVolumeStep(current, "up"));
          break;
        case "volume-down":
          setIsMuted(false);
          setVolume((current) => adjustVolumeStep(current, "down"));
          break;
        case "mute-toggle":
          setIsMuted((current) => {
            if (current) {
              setVolume(preMuteVolumeRef.current);
              return false;
            }
            preMuteVolumeRef.current = volume;
            return true;
          });
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    transportHasNext,
    transportHasPrevious,
    isVisible,
    onNext,
    onPrevious,
    togglePlayPause,
    volume,
  ]);

  useAudioPlayerMediaSession({
    audioRef,
    track: displayTrack,
    isVisible,
    isPlaying,
    hasNext: transportHasNext,
    hasPrevious: transportHasPrevious,
    roomSpeaker,
    roomTransportRef,
    requestRoomTransport,
    onNext,
    onPrevious,
    keepPlayingRef,
    playStartedForTrackRef,
    playCompletedForPlayIdRef,
    playIdRef,
    userSeekRef,
    setIsPlaying,
    setPlaybackError,
    emitPlayEvent,
    heard: heardControls,
    heardSource: heard.source,
  });

  const { sleepTimerEndAt, sleepTimerLabel, startSleepTimer, clearSleepTimer } =
    useAudioPlayerSleepTimer({
      audioRef,
      roomSpeaker,
      roomTransportRef,
      requestRoomTransport,
      keepPlayingRef,
      setIsPlaying,
      pauseHeard: heardControls.pause,
    });

  const handleVolumeChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextVolume = Number.parseFloat(event.target.value);
    if (Number.isNaN(nextVolume)) return;
    setIsMuted(false);
    setVolume(nextVolume);
  };

  const toggleMute = () => {
    setIsMuted((current) => {
      if (current) {
        setVolume(preMuteVolumeRef.current);
        return false;
      }
      preMuteVolumeRef.current = volume;
      return true;
    });
  };

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.loop = loopMode === "one";
    }
  }, [loopMode]);

  // What the media events do, for the listeners bound in `setAudioNode`.
  useEffect(() => {
    const updateTime = (audio: HTMLAudioElement) => {
      // Video sound: the audio's events change nothing while a video is heard (I-1).
      if (externalClaimRef.current) return;
      // Don't update time while seeking to avoid conflicts
      if (!audio.seeking) {
        setCurrentTime(audio.currentTime);
        updateMediaSessionPositionState(audio);
      }
      runRoomSpeakerProgressHeartbeat({ roomSpeaker, audio, speakerProgressRef, trackId });
      const audioTime = audio.currentTime;
      if (loopMode === "one" && trackId) {
        if (userSeekRef.current) {
          prevCurrentTimeRef.current = audioTime;
          userSeekRef.current = false;
        } else {
          const prevTime = prevCurrentTimeRef.current;
          const trackDuration = audio.duration;
          if (trackDuration > 0 && isFinite(trackDuration)) {
            const head = Math.min(1, trackDuration * 0.3);
            const delta = prevTime - audioTime;
            const minJump = Math.min(0.5, head);
            if (audioTime < head && delta > minJump) {
              playIdRef.current = generatePlayId();
              playCompletedForPlayIdRef.current = null;
              playStartedForTrackRef.current = trackId;
              emitPlayEvent("play_started", trackId, playIdRef.current);
            }
          }
          prevCurrentTimeRef.current = audioTime;
        }
      }
      const playCompletionKey = playIdRef.current ?? (trackId ? `track:${trackId}` : null);
      if (
        trackId &&
        playCompletionKey &&
        playCompletedForPlayIdRef.current !== playCompletionKey &&
        audio.duration > 0 &&
        audioTime / audio.duration >= 0.5
      ) {
        playCompletedForPlayIdRef.current = playCompletionKey;
        emitPlayEvent("play_completed", trackId, playIdRef.current);
      }
    };
    const handlePlay = () => {
      // Video sound: the audio's events change nothing while a video is heard (I-1).
      if (externalClaimRef.current) return;
      setIsPlaying(true);
      keepPlayingRef.current = true;
    };
    const handlePause = () => {
      // Video sound: the audio's events change nothing while a video is heard (I-1).
      if (externalClaimRef.current) return;
      // Spec fires pause before ended at natural completion. Ignore that pause
      // while we intend to auto-advance so Media Session stays "playing".
      // User pause clears keepPlayingRef first (see togglePlayPause).
      if (keepPlayingRef.current) return;
      setIsPlaying(false);
    };
    const handleWaiting = (audio: HTMLAudioElement) => {
      if (externalClaimRef.current) return;
      if (!audio.paused || keepPlayingRef.current) setIsBuffering(true);
    };
    // Runs on every event that means playback is no longer waiting for data.
    const clearBuffering = () => {
      if (externalClaimRef.current) return;
      setIsBuffering(false);
    };
    const handleSeeking = () => {
      // Browser manages seeking state automatically via audio.seeking property
      // This listener is kept for potential future use (e.g., showing loading indicator)
    };
    const handleSeeked = () => {
      // Video sound: the audio's events change nothing while a video is heard (I-1).
      if (externalClaimRef.current) return;
      const audioElement = audioRef.current;
      if (!audioElement) return;
      // Sync time after seeking completes - this is the authoritative event
      setCurrentTime(audioElement.currentTime);
      updateMediaSessionPositionState(audioElement);
    };
    const handleLoadedMetadata = () => {
      if (audioRef.current) {
        const newDuration = audioRef.current.duration;
        if (!isNaN(newDuration) && isFinite(newDuration) && newDuration > 0) {
          // Recorded on video sound too, so the seek bar has the track's length after hand-back;
          // the chrome keeps showing the heard length meanwhile and the lock screen is the video's.
          setDuration(newDuration);
          if (externalClaimRef.current) return;
          updateMediaSessionPositionState(audioRef.current);
        }
      }
    };
    const handleEnded = () => {
      // Video sound: the audio's events change nothing while a video is heard (I-1).
      if (externalClaimRef.current) return;
      if (loopMode === "one") {
        // Single-track loop: the `loop` attribute restarts it automatically.
        return;
      }
      // The one completion path, shared with the video's end on video sound (AD-5).
      completeTrack();
    };
    const handleError = () => {
      // Video sound: the audio's events change nothing while a video is heard (I-1).
      if (externalClaimRef.current) return;
      const audioElement = audioRef.current;
      if (!audioElement?.error) return;

      const errorCode = audioElement.error.code;
      console.error(`Audio load error: ${audioElement.error.message} (code: ${errorCode})`);

      // MEDIA_ERR_NETWORK (2) and MEDIA_ERR_SRC_NOT_SUPPORTED (4) often mean a
      // stale/failed remote URL (expired presign, flaky mobile). Re-resolve a
      // fresh URL, then fall back to the offline blob before giving up.
      // Numeric codes (jsdom does not expose MediaError constants).
      if ((errorCode === 2 || errorCode === 4) && trackId) {
        const savedTime = audioElement.currentTime;
        const shouldResume = keepPlayingRef.current || !audioElement.paused;
        const previousSrc = audioElement.src;

        // Speaker grant is `/resources/rooms/audio/:id`. Personal
        // `/resources/audio/:id` 403s for catalog tracks the host does not
        // own (same reason queue auto-cache is skipped in speaker mode).
        void recoverPlaybackSourceAfterMediaError({
          trackId,
          roomSpeaker,
          audioSrcOverride,
          audioRef,
          loadedTrackIdRef,
          pendingAudioSrcRef,
          userSeekRef,
          previousSrc,
          savedTime,
          shouldResume,
          setAudioSrc,
          setPlaybackError,
        }).then((result) => {
          if (result === "recovered") {
            setRecoveredFromMediaError(true);
          } else if (result === "failed") {
            stopFailedPlayback(getMediaErrorMessage(errorCode));
          }
        });
        return;
      }

      stopFailedPlayback(getMediaErrorMessage(errorCode));
    };

    mediaHandlersRef.current = {
      timeupdate: [updateTime],
      loadedmetadata: [handleLoadedMetadata],
      play: [handlePlay],
      pause: [handlePause, clearBuffering],
      seeking: [handleSeeking],
      seeked: [handleSeeked],
      ended: [handleEnded, clearBuffering],
      error: [handleError, clearBuffering],
      waiting: [handleWaiting],
      playing: [clearBuffering],
      canplay: [clearBuffering],
      emptied: [clearBuffering],
    };
    return () => {
      mediaHandlersRef.current = null;
    };
  }, [
    loopMode,
    trackId,
    emitPlayEvent,
    roomSpeaker,
    audioSrcOverride,
    stopFailedPlayback,
    completeTrack,
    externalClaimRef,
  ]);

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    seekToTime(parseFloat(e.target.value));
  };

  const seekToTime = (newTime: number) => {
    // Video sound: the seek bars act on what is heard; the audio is not written (I-1).
    if (heardControls.seekTo(newTime)) return;
    if (!audioRef.current) return;

    const audio = audioRef.current;

    if (isNaN(newTime) || newTime < 0) return;

    // readyState >= 1 (HAVE_METADATA) means seeking won't raise an exception
    // Browser will handle loading the range if needed
    const readyStateCheck = audio.readyState >= 1;
    const durationCheck = duration > 0 && !isNaN(duration) && isFinite(duration);
    const canSeek = readyStateCheck || durationCheck;

    if (!canSeek) return;

    const clampedTime = duration > 0 ? Math.min(Math.max(0, newTime), duration) : newTime;

    try {
      // Optimistic update for smooth UI - seeked event will correct if needed
      audio.currentTime = clampedTime;
      userSeekRef.current = true;
      setCurrentTime(clampedTime);
      updateMediaSessionPositionState(audio);
    } catch (error) {
      console.error("Seek failed:", error);
    }
  };

  const handleSeekStart = () => {
    // Browser manages seeking state automatically
    // This handler is kept for potential future use (e.g., disabling other controls during seek)
  };

  const handleSeekEnd = () => {
    // Browser manages seeking state via audio.seeking property
    // The seeked event will fire when seeking completes
  };

  // Always mounted so the element's user-gesture lock can be unlocked on the
  // first interaction, before any track is loaded. Every branch below renders it
  // as the first child, outside the chrome, so hiding or showing the player keeps
  // the same element (and its loaded track and position) instead of remounting it.
  const audioElement = (
    <audio ref={setAudioNode} src={audioSrc} loop={loopMode === "one"} preload="auto" />
  );

  if (!isVisible) {
    return audioElement;
  }

  if (!displayTrack) {
    return (
      <>
        {audioElement}
        <QueueOnlyPlayerBar
          chromeRef={chromeRef}
          onClose={onClose}
          onStartPlayback={onStartQueuePlayback}
          hasQueuedPlayback={hasQueuedPlayback}
        />
      </>
    );
  }

  const onVideoSound = heard.source === "video";
  const isAudioLoading = onVideoSound ? false : !audioSrc && !playbackError && !autoplayBlocked;
  const playbackSource = canSeePlaybackSource
    ? getPlaybackSource({
        audioSrc,
        isPinnedDownload: isDownloaded && isPinned,
        recoveredFromMediaError,
      })
    : null;
  const catalogDuration = displayTrack.duration ?? 0;
  const audioSeekDuration = isDurationKnown(duration)
    ? duration
    : (playbackError || autoplayBlocked) && isDurationKnown(catalogDuration)
      ? catalogDuration
      : duration;
  // The seek bar shows the length and position of whichever is heard (MV-17).
  const seekDuration = onVideoSound
    ? isDurationKnown(heard.duration)
      ? heard.duration
      : isStandalone
        ? 0
        : audioSeekDuration
    : audioSeekDuration;
  const chromeProps: PlayerChromeProps = {
    track: displayTrack,
    isPlaying,
    isAudioLoading,
    isBuffering: (onVideoSound ? heard.buffering : isBuffering) && isPlaying,
    autoplayBlocked,
    currentTime: onVideoSound ? heard.position : currentTime,
    duration: seekDuration,
    loopMode,
    isShuffleEnabled,
    isDownloading,
    sleepTimerEndAt,
    sleepTimerLabel,
    hasNext: transportHasNext,
    hasPrevious: transportHasPrevious,
    isMuted,
    volume,
    onPrevious,
    onNext,
    onTogglePlayPause: togglePlayPause,
    onToggleLoop,
    onToggleShuffle,
    // Closing the bar of a standalone watch ends that watch; the queue stays as it was (AD-8).
    onClose: isStandalone ? revokeExternalMaster : onClose,
    onDownload: handleDownload,
    onSeek: handleSeek,
    onSeekTo: seekToTime,
    onSeekStart: handleSeekStart,
    onSeekEnd: handleSeekEnd,
    onVolumeChange: handleVolumeChange,
    onToggleMute: toggleMute,
    onStartSleepTimer: startSleepTimer,
    onClearSleepTimer: clearSleepTimer,
    playbackSource,
  };

  return (
    <>
      {audioElement}
      <div
        ref={chromeRef}
        data-testid="player-chrome"
        className="pointer-events-none fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 z-50 px-[10px] pb-[10px] md:pointer-events-auto md:bottom-0 md:border-t md:border-border md:bg-background/95 md:p-0 md:pb-[env(safe-area-inset-bottom)] md:shadow-lg md:backdrop-blur-sm"
      >
        {playbackError ? (
          <div
            ref={errorBannerRef}
            data-testid="player-playback-error"
            className="pointer-events-auto mb-2 rounded-2xl border border-border bg-background px-4 py-3 text-sm text-destructive shadow-lg md:mb-0 md:rounded-none md:border-0 md:bg-transparent md:shadow-none"
          >
            <p className="container">{playbackError}</p>
          </div>
        ) : (
          // Always mounted so screen readers announce the line when it appears.
          <div role="status" data-testid="player-autoplay-status">
            {autoplayBlocked ? (
              <div
                ref={errorBannerRef}
                data-testid="player-autoplay-hint"
                className="pointer-events-auto mb-2 rounded-2xl border border-border bg-background px-4 py-3 text-sm text-muted-foreground shadow-lg md:mb-0 md:rounded-none md:border-0 md:bg-transparent md:shadow-none"
              >
                <p className="container">Tap play to start.</p>
              </div>
            ) : null}
          </div>
        )}
        {/* Keep the sheet-sized cover decoded while the player is mounted. The
          now-playing sheet unmounts on close; without this warm image the 320px
          URL is fetched again on every reopen (mini bar uses a smaller size). */}
        {displayTrack.coverImage?.objectKey ? (
          <img
            data-testid="player-warm-cover"
            src={coverImageUrl(displayTrack.coverImage.objectKey, nowPlayingCoverPixelSize)}
            alt=""
            aria-hidden
            loading="eager"
            decoding="async"
            className="pointer-events-none absolute h-0 w-0 opacity-0"
          />
        ) : null}
        {/* The slot (not the swipeable card) rises on mount, so a skip never replays the rise. */}
        <div className="mini-player-rise pointer-events-auto md:hidden">
          <PlayerMiniBar
            {...chromeProps}
            onOpenNowPlaying={() => setIsNowPlayingOpen(true)}
            openButtonRef={miniOpenButtonRef}
          />
        </div>
        <PlayerNowPlayingSheet
          {...chromeProps}
          open={isNowPlayingOpen}
          onOpenChange={setIsNowPlayingOpen}
          returnFocusRef={miniOpenButtonRef}
        />
        <div className="container mx-auto hidden px-4 py-3 md:block">
          <PlayerDesktopBar {...chromeProps} />
        </div>
        {/* The video view: rendered by the chrome so its controls are the player's own (AD-3). */}
        <TrackVideoView {...chromeProps} />
      </div>
    </>
  );
}
