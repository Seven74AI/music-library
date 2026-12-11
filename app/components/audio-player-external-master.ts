import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { type FullTrack } from "#app/types/frontend/shared";
import { updateMediaSessionPositionState } from "#app/utils/media-session.client.ts";
import {
  handBackOutcome,
  knownDuration,
  type ClaimExternalMaster,
  type ExternalMasterClaim,
  type ExternalMasterSession,
  type HeardSource,
  type HeardSourceEvent,
  type StandaloneTrack,
} from "./audio-player-heard-source";
import { generatePlayId } from "./audio-player-format";

/**
 * The external master inside the player (arch AD-4 to AD-8, ADR-048).
 *
 * While a claim is active the player's heard source is the claimed handle: transport, volume,
 * Media Session, sleep timer and repeat-one act on it, and position, duration, playing and
 * buffering are read from it. The `<audio>` is paused first and then left alone: nothing here, or
 * in the player while `claimRef.current` is set, writes `audio.currentTime`, calls `audio.play()`
 * or writes `audio.volume` (I-1). End of track goes through the player's one completion path
 * (`completeTrack`), whichever source is heard (AD-5).
 */

type PlayEventEmitter = (
  type: "play_started" | "play_completed",
  id: string,
  playId?: string | null,
) => void;

type ActiveClaim = {
  claim: ExternalMasterClaim;
  /** The listener wants the heard source playing (cleared by a pause, set by a play). */
  intent: boolean;
  /** Standalone only: its own play pass, so the queue track's pass is left as it was. */
  playId: string | null;
  completedKey: string | null;
};

export type HeardState = {
  source: HeardSource;
  standaloneTrack: StandaloneTrack | null;
  position: number;
  duration: number;
  buffering: boolean;
};

const TRACK_SOUND: HeardState = {
  source: "track",
  standaloneTrack: null,
  position: 0,
  duration: Number.NaN,
  buffering: false,
};

/** A natural end fires `pause` just before `ended`; that pause is not the listener's. */
const END_TOLERANCE_SECONDS = 0.05;

type UseAudioPlayerExternalMasterOptions = {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  track: FullTrack | null;
  loopMode: "off" | "all" | "one";
  hasNext: boolean;
  onNext: () => void;
  volume: number;
  isMuted: boolean;
  /** The audio's own duration state (seconds, 0 until known). */
  audioDuration: number;
  playbackToken: number;
  roomSpeaker: { roomId: string; code: string } | null;
  roomPlayEventTargetRef?: MutableRefObject<{ roomId: string; code: string } | null>;
  wantsAutoPlayRef?: MutableRefObject<boolean>;
  keepPlayingRef: MutableRefObject<boolean>;
  playStartedForTrackRef: MutableRefObject<string | null>;
  playCompletedForPlayIdRef: MutableRefObject<string | null>;
  playIdRef: MutableRefObject<string | null>;
  userSeekRef: MutableRefObject<boolean>;
  setIsPlaying: (playing: boolean) => void;
  setCurrentTime: (seconds: number) => void;
  emitPlayEvent: PlayEventEmitter;
  onHeardSourceChange?: (source: HeardSource, standalone: boolean) => void;
  /** Provider bridge: filled with `claim` (the context's `claimExternalMaster` calls it). */
  claimExternalMasterRef?: MutableRefObject<ClaimExternalMaster | null>;
  /** Provider bridge: filled with `revoke` (close player, becoming a room speaker). */
  revokeExternalMasterRef?: MutableRefObject<(() => void) | null>;
};

export function useAudioPlayerExternalMaster(options: UseAudioPlayerExternalMasterOptions) {
  const {
    track,
    playbackToken,
    roomSpeaker,
    claimExternalMasterRef,
    revokeExternalMasterRef,
    keepPlayingRef,
    playStartedForTrackRef,
    playCompletedForPlayIdRef,
    playIdRef,
    userSeekRef,
    setIsPlaying,
    setCurrentTime,
  } = options;
  // Handlers are stable and read the latest render's values from here.
  const latest = useRef(options);
  latest.current = options;

  const claimRef = useRef<ActiveClaim | null>(null);
  const [heard, setHeard] = useState<HeardState>(TRACK_SOUND);

  const syncTiming = useCallback((entry: ActiveClaim) => {
    const { handle } = entry.claim;
    const position = handle.position;
    const duration = handle.duration;
    setHeard((state) =>
      state.position === position && Object.is(state.duration, duration)
        ? state
        : { ...state, position, duration },
    );
    updateMediaSessionPositionState({ currentTime: position, duration, playbackRate: 1 });
  }, []);

  const setBuffering = useCallback((buffering: boolean) => {
    setHeard((state) => (state.buffering === buffering ? state : { ...state, buffering }));
  }, []);

  const toTrackSound = useCallback(() => {
    setHeard(TRACK_SOUND);
    latest.current.onHeardSourceChange?.("track", false);
  }, []);

  // ── Play passes (AD-5): a switch never starts one; a standalone watch has its own.
  const startPlayPass = useCallback(
    (entry: ActiveClaim | null, trackId: string) => {
      const emit = latest.current.emitPlayEvent;
      if (entry?.claim.kind === "standalone") {
        entry.playId = generatePlayId();
        entry.completedKey = null;
        emit("play_started", trackId, entry.playId);
        return;
      }
      playStartedForTrackRef.current = trackId;
      playCompletedForPlayIdRef.current = null;
      playIdRef.current = generatePlayId();
      emit("play_started", trackId, playIdRef.current);
    },
    [playCompletedForPlayIdRef, playIdRef, playStartedForTrackRef],
  );

  const passTrackId = useCallback((entry: ActiveClaim | null): string | null => {
    if (entry?.claim.kind === "standalone") return entry.claim.track.id;
    return latest.current.track?.id ?? null;
  }, []);

  const startPassIfNeeded = useCallback(
    (entry: ActiveClaim) => {
      const trackId = passTrackId(entry);
      if (!trackId) return;
      if (entry.claim.kind === "standalone") {
        if (entry.playId === null) startPlayPass(entry, trackId);
      } else if (playStartedForTrackRef.current !== trackId) {
        startPlayPass(entry, trackId);
      }
    },
    [passTrackId, playStartedForTrackRef, startPlayPass],
  );

  /** `play_completed` once per pass (keyed by play id, as the audio path does). */
  const recordCompletion = useCallback(
    (entry: ActiveClaim | null) => {
      const trackId = passTrackId(entry);
      if (!trackId) return;
      const emit = latest.current.emitPlayEvent;
      if (entry?.claim.kind === "standalone") {
        const key = entry.playId ?? `track:${trackId}`;
        if (entry.completedKey === key) return;
        entry.completedKey = key;
        emit("play_completed", trackId, entry.playId);
        return;
      }
      const key = playIdRef.current ?? `track:${trackId}`;
      if (playCompletedForPlayIdRef.current === key) return;
      playCompletedForPlayIdRef.current = key;
      emit("play_completed", trackId, playIdRef.current);
    },
    [passTrackId, playCompletedForPlayIdRef, playIdRef],
  );

  // ── Driving the handle.
  const playHandle = useCallback(
    (entry: ActiveClaim) => {
      entry.intent = true;
      let played: Promise<void>;
      try {
        played = Promise.resolve(entry.claim.handle.play());
      } catch (error) {
        played = Promise.reject(error);
      }
      void played
        .then(() => {
          if (claimRef.current !== entry) return;
          setIsPlaying(true);
          startPassIfNeeded(entry);
        })
        .catch(() => {
          // Refused (no gesture, locked phone): the heard source stays paused (MV-17).
          if (claimRef.current !== entry) return;
          entry.intent = false;
          setIsPlaying(false);
        });
    },
    [setIsPlaying, startPassIfNeeded],
  );

  const pauseHandle = useCallback(
    (entry: ActiveClaim) => {
      entry.intent = false;
      try {
        entry.claim.handle.pause();
      } catch {
        // Nothing to pause.
      }
      setBuffering(false);
      setIsPlaying(false);
    },
    [setBuffering, setIsPlaying],
  );

  /** Silence the handle: paused and muted, before anything else is heard (I-4). */
  const silence = useCallback((entry: ActiveClaim) => {
    const { handle } = entry.claim;
    try {
      handle.pause();
    } catch {
      // Nothing to pause.
    }
    handle.setVolume(latest.current.volume, true);
  }, []);

  const restoreAudioVolume = useCallback(() => {
    const { audioRef, volume, isMuted } = latest.current;
    if (audioRef.current) audioRef.current.volume = isMuted ? 0 : volume;
  }, []);

  /** The player takes the claim back itself (AD-6, AD-7, AD-8). */
  const endClaim = useCallback(
    (entry: ActiveClaim) => {
      if (claimRef.current !== entry) return;
      claimRef.current = null;
      silence(entry);
      toTrackSound();
      restoreAudioVolume();
      if (entry.claim.kind === "standalone") {
        // The queue's track was left paused where it was.
        keepPlayingRef.current = false;
        setIsPlaying(false);
      }
      entry.claim.onRevoked?.();
    },
    [keepPlayingRef, restoreAudioVolume, setIsPlaying, silence, toTrackSound],
  );

  const revoke = useCallback(() => {
    const entry = claimRef.current;
    if (entry) endClaim(entry);
  }, [endClaim]);

  /**
   * The single completion path (AD-5): audio `ended` on track sound, `notify("ended")` on video
   * sound, a hand-back at or past the track's end. Records `play_completed` if this pass has none,
   * then advances once or stops at the end of the queue. A standalone watch never advances.
   */
  const completeTrack = useCallback(() => {
    const entry = claimRef.current;
    recordCompletion(entry);
    if (entry?.claim.kind === "standalone") {
      endClaim(entry);
      return;
    }
    const { hasNext, onNext } = latest.current;
    if (hasNext) {
      // Auto-advance: keep "playing" (and Media Session) continuous through the transition.
      keepPlayingRef.current = true;
      onNext();
    } else {
      // End of queue: actually stop. A video that ended is not playing: a later hand-back must not
      // resume the audio (I-4).
      if (entry) entry.intent = false;
      setIsPlaying(false);
      keepPlayingRef.current = false;
    }
  }, [endClaim, keepPlayingRef, recordCompletion, setIsPlaying]);

  const restartHeard = useCallback(
    (entry: ActiveClaim) => {
      const trackId = passTrackId(entry);
      entry.claim.handle.seek(0);
      setHeard((state) => ({ ...state, position: 0 }));
      if (trackId) startPlayPass(entry, trackId);
      playHandle(entry);
    },
    [passTrackId, playHandle, startPlayPass],
  );

  const notify = useCallback(
    (entry: ActiveClaim, event: HeardSourceEvent) => {
      const { handle } = entry.claim;
      switch (event) {
        case "playing":
          entry.intent = true;
          setBuffering(false);
          setIsPlaying(true);
          startPassIfNeeded(entry);
          syncTiming(entry);
          return;
        case "pause": {
          const duration = handle.duration;
          const atEnd =
            Number.isFinite(duration) && handle.position >= duration - END_TOLERANCE_SECONDS;
          if (entry.intent && atEnd) return;
          entry.intent = false;
          setBuffering(false);
          setIsPlaying(false);
          return;
        }
        case "waiting":
          if (entry.intent || !handle.paused) setBuffering(true);
          return;
        case "seeked":
        case "durationchange":
          syncTiming(entry);
          return;
        case "timeupdate": {
          syncTiming(entry);
          // The 50% rule reads the heard position over the heard duration (AD-5).
          const duration = handle.duration;
          if (Number.isFinite(duration) && duration > 0 && handle.position / duration >= 0.5) {
            recordCompletion(entry);
          }
          return;
        }
        case "ended":
          if (latest.current.loopMode === "one") {
            restartHeard(entry);
            return;
          }
          completeTrack();
          return;
      }
    },
    [
      completeTrack,
      recordCompletion,
      restartHeard,
      setBuffering,
      setIsPlaying,
      startPassIfNeeded,
      syncTiming,
    ],
  );

  /** Hand back to track sound (AD-6, I-4): silence, then one audio seek, then resume if heard. */
  const release = useCallback(
    (entry: ActiveClaim, resumeAtSeconds: number) => {
      if (claimRef.current !== entry) return;
      const wasPlaying = entry.intent;
      silence(entry);
      claimRef.current = null;
      toTrackSound();
      restoreAudioVolume();
      if (entry.claim.kind === "standalone") {
        keepPlayingRef.current = false;
        setIsPlaying(false);
        return;
      }
      const { audioRef, audioDuration, loopMode } = latest.current;
      const audio = audioRef.current;
      const duration = knownDuration(
        audio?.duration,
        audioDuration,
        latest.current.track?.duration,
      );
      const position = Math.max(0, Number.isFinite(resumeAtSeconds) ? resumeAtSeconds : 0);
      let target = position;
      let restartedTrackId: string | null = null;
      if (handBackOutcome(position, duration) === "ended") {
        if (loopMode !== "one") {
          completeTrack();
          return;
        }
        // Repeat one: the pass that ended is completed (AD-5), and the track starts again from 0,
        // as the audio's loop does. The new pass starts only once the audio actually plays: clear
        // the started marker so a later Play (or the play below) emits `play_started`.
        recordCompletion(null);
        target = 0;
        restartedTrackId = passTrackId(null);
        playStartedForTrackRef.current = null;
      }
      if (audio) {
        try {
          audio.currentTime = target;
        } catch {
          // Not seekable yet: the source loads at its start.
        }
        userSeekRef.current = true;
        setCurrentTime(target);
        updateMediaSessionPositionState(audio);
      }
      if (!wasPlaying || !audio) {
        keepPlayingRef.current = false;
        setIsPlaying(false);
        return;
      }
      keepPlayingRef.current = true;
      let played: Promise<void>;
      try {
        played = Promise.resolve(audio.play());
      } catch (error) {
        played = Promise.reject(error);
      }
      void played
        .then(() => {
          setIsPlaying(true);
          keepPlayingRef.current = true;
          if (restartedTrackId && playStartedForTrackRef.current !== restartedTrackId) {
            startPlayPass(null, restartedTrackId);
          }
        })
        .catch(() => {
          setIsPlaying(false);
          keepPlayingRef.current = false;
        });
    },
    [
      completeTrack,
      keepPlayingRef,
      passTrackId,
      playStartedForTrackRef,
      recordCompletion,
      restoreAudioVolume,
      setCurrentTime,
      setIsPlaying,
      silence,
      startPlayPass,
      toTrackSound,
      userSeekRef,
    ],
  );

  /**
   * Accept a video as the heard source, synchronously inside the listener's tap (I-4, AD-7):
   * pause the audio, unmute the handle, then play it only if the audio was playing (a standalone
   * watch always plays). Refused in a room and for a track that is not the current one.
   */
  const claim = useCallback<ClaimExternalMaster>(
    (next) => {
      const current = latest.current;
      if (current.roomSpeaker || current.roomPlayEventTargetRef?.current) return null;
      if (next.kind === "current" && next.trackId !== current.track?.id) return null;
      const previous = claimRef.current;
      if (previous) endClaim(previous);

      const audio = current.audioRef.current;
      const audioWasPlaying = Boolean(audio && !audio.paused);
      if (audio && !audio.paused) audio.pause();
      keepPlayingRef.current = false;
      if (next.kind === "standalone" && current.wantsAutoPlayRef) {
        current.wantsAutoPlayRef.current = false;
      }

      const entry: ActiveClaim = { claim: next, intent: false, playId: null, completedKey: null };
      claimRef.current = entry;
      next.handle.setVolume(current.volume, current.isMuted);
      const standaloneTrack = next.kind === "standalone" ? next.track : null;
      setHeard({
        source: "video",
        standaloneTrack,
        position: next.handle.position,
        duration: next.handle.duration,
        buffering: false,
      });
      current.onHeardSourceChange?.("video", standaloneTrack !== null);
      if (next.kind === "standalone" || audioWasPlaying) playHandle(entry);
      else setIsPlaying(false);

      const session: ExternalMasterSession = {
        notify: (event) => {
          if (claimRef.current === entry) notify(entry, event);
        },
        release: (resumeAtSeconds) => release(entry, resumeAtSeconds),
      };
      return session;
    },
    [endClaim, keepPlayingRef, notify, playHandle, release, setIsPlaying],
  );

  // ── Revocation (AD-6, AD-7, AD-8): track change, any new playback, room speaker, unmount.
  const trackId = track?.id ?? null;
  useLayoutEffect(() => {
    const entry = claimRef.current;
    if (entry?.claim.kind === "current" && entry.claim.trackId !== trackId) endClaim(entry);
  }, [trackId, endClaim]);

  const tokenRef = useRef(playbackToken);
  useLayoutEffect(() => {
    if (tokenRef.current === playbackToken) return;
    tokenRef.current = playbackToken;
    revoke();
  }, [playbackToken, revoke]);

  useLayoutEffect(() => {
    if (roomSpeaker) revoke();
  }, [roomSpeaker, revoke]);

  useEffect(() => () => revoke(), [revoke]);

  useEffect(() => {
    if (claimExternalMasterRef) claimExternalMasterRef.current = claim;
    if (revokeExternalMasterRef) revokeExternalMasterRef.current = revoke;
    return () => {
      if (claimExternalMasterRef) claimExternalMasterRef.current = null;
      if (revokeExternalMasterRef) revokeExternalMasterRef.current = null;
    };
  }, [claim, revoke, claimExternalMasterRef, revokeExternalMasterRef]);

  // ── Transport on the heard source. Each returns false on track sound (the caller handles it).
  const controls = useMemo(
    () => ({
      isActive: () => claimRef.current !== null,
      play: () => {
        const entry = claimRef.current;
        if (!entry) return false;
        if (entry.claim.handle.paused) playHandle(entry);
        return true;
      },
      pause: () => {
        const entry = claimRef.current;
        if (!entry) return false;
        pauseHandle(entry);
        return true;
      },
      toggle: () => {
        const entry = claimRef.current;
        if (!entry) return false;
        if (entry.claim.handle.paused) playHandle(entry);
        else pauseHandle(entry);
        return true;
      },
      seekTo: (seconds: number) => {
        const entry = claimRef.current;
        if (!entry) return false;
        if (Number.isNaN(seconds) || seconds < 0) return true;
        const duration = entry.claim.handle.duration;
        const target =
          Number.isFinite(duration) && duration > 0 ? Math.min(seconds, duration) : seconds;
        entry.claim.handle.seek(target);
        setHeard((state) => ({ ...state, position: target }));
        updateMediaSessionPositionState({
          currentTime: target,
          duration: entry.claim.handle.duration,
          playbackRate: 1,
        });
        return true;
      },
      timing: () => {
        const entry = claimRef.current;
        if (!entry) return null;
        return {
          currentTime: entry.claim.handle.position,
          duration: entry.claim.handle.duration,
          playbackRate: 1,
        };
      },
    }),
    [pauseHandle, playHandle],
  );

  return { claimRef, heard, controls, completeTrack, revoke };
}

export type ExternalMasterControls = ReturnType<typeof useAudioPlayerExternalMaster>["controls"];
