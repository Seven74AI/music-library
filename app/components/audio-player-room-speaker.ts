import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import {
  outcomeFromPlayCall,
  roomStateAfterAutoplay,
  type RoomAutoplayOutcome,
} from "#app/components/audio-player-room-playback.ts";
import {
  reportRoomPlaybackPosition,
  sendHostHeartbeat,
} from "#app/features/party-room/api.client.ts";
import { type RoomTransportAction } from "#app/features/party-room/types.ts";
import { speakerProgressHeartbeatDue } from "#app/features/party-room/speaker-progress-heartbeat.ts";
import { generatePlayId } from "./audio-player-format";
import { isPlaybackSourceReady, type PendingPlaybackSource } from "./audio-player-offline-source";

export function useAudioPlayerRequestRoomTransport(
  roomTransportRef?: MutableRefObject<
    | ((action: Extract<RoomTransportAction, { action: "play" } | { action: "pause" }>) => void)
    | null
  >,
) {
  return useCallback(
    (action: "play" | "pause") => {
      roomTransportRef?.current?.({ action });
    },
    [roomTransportRef],
  );
}

type SpeakerProgressSample = { time: number | null; sentAt: number };

type RoomSpeakerTarget = { roomId: string; code: string } | null | undefined;

/**
 * Speaker playback anchor (ADR-047): tell the room where this device is in
 * the song. Fire-and-forget; only while this device is the room speaker.
 */
export function reportRoomSpeakerPosition(
  roomSpeaker: RoomSpeakerTarget,
  audio: HTMLAudioElement,
  trackId: string | null | undefined,
) {
  if (!roomSpeaker?.code || !trackId) return;
  const positionMs = audio.currentTime * 1000;
  const playbackRate = audio.playbackRate;
  if (!Number.isFinite(positionMs) || positionMs < 0) return;
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) return;
  reportRoomPlaybackPosition(roomSpeaker.code, {
    trackId,
    positionMs: Math.round(positionMs),
    playbackRate,
    isPlaying: !audio.paused,
  });
}

/**
 * Report on play (incl. track start), pause, seek and rate change. No timer of its own.
 *
 * Returns the function that binds the reports to an `<audio>` and returns their unbind. The
 * player calls it for each element it mounts: the element remounts when the layout switches.
 */
export function useAudioPlayerRoomSpeakerPositionReports({
  roomSpeaker,
  trackId,
}: {
  roomSpeaker: RoomSpeakerTarget;
  trackId: string | null | undefined;
}) {
  // The report for the speaker and track of the last commit; null when there is nothing to report.
  const reportRef = useRef<((audio: HTMLAudioElement) => void) | null>(null);
  useEffect(() => {
    if (!roomSpeaker?.code || !trackId) return;
    reportRef.current = (audio) => reportRoomSpeakerPosition(roomSpeaker, audio, trackId);
    return () => {
      reportRef.current = null;
    };
  }, [roomSpeaker, trackId]);

  return useCallback((audio: HTMLAudioElement) => {
    const report = () => reportRef.current?.(audio);
    const events = ["playing", "pause", "seeked", "ratechange"] as const;
    for (const name of events) audio.addEventListener(name, report);
    return () => {
      for (const name of events) audio.removeEventListener(name, report);
    };
  }, []);
}

export function runRoomSpeakerProgressHeartbeat(options: {
  roomSpeaker: RoomSpeakerTarget;
  audio: HTMLAudioElement;
  speakerProgressRef: MutableRefObject<SpeakerProgressSample>;
  /** When set, the progress heartbeat also refreshes the playback anchor. */
  trackId?: string | null;
}) {
  const { roomSpeaker, audio, speakerProgressRef, trackId } = options;
  const sample = speakerProgressRef.current;
  const decision = speakerProgressHeartbeatDue({
    active: Boolean(roomSpeaker?.code),
    paused: audio.paused,
    seeking: audio.seeking,
    currentTime: audio.currentTime,
    previousTime: sample.time,
    lastSentAtMs: sample.sentAt,
    nowMs: Date.now(),
  });
  sample.time = decision.previousTime;
  if (decision.due && roomSpeaker?.code) {
    sample.sentAt = Date.now();
    void sendHostHeartbeat(roomSpeaker.code).catch(() => {});
    reportRoomSpeakerPosition(roomSpeaker, audio, trackId);
  }
}

/**
 * A play/pause command from the room. Every command is a new object, so the player applies a
 * command again even when it repeats the state of the one before.
 */
export type RoomPlaybackCommand = { readonly playing: boolean };

type UseAudioPlayerRoomSpeakerPlaybackOptions = {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  roomSpeaker: { roomId: string; code: string } | null;
  /** The room's last command; null before the first one and outside a room. */
  roomPlayback: RoomPlaybackCommand | null;
  track: { id: string } | null | undefined;
  audioSrc: string | undefined;
  loadedTrackIdRef: MutableRefObject<string | null>;
  pendingAudioSrcRef: MutableRefObject<PendingPlaybackSource | null>;
  roomPlayKeyRef: MutableRefObject<string | null>;
  keepPlayingRef: MutableRefObject<boolean>;
  userSeekRef: MutableRefObject<boolean>;
  playStartedForTrackRef: MutableRefObject<string | null>;
  playCompletedForPlayIdRef: MutableRefObject<string | null>;
  playIdRef: MutableRefObject<string | null>;
  onRoomAutoplayOutcomeRef: MutableRefObject<((outcome: RoomAutoplayOutcome) => void) | undefined>;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackError: (message: string | null) => void;
  /** A refused room autoplay shows the neutral "Tap play to start." line, not an error. */
  setAutoplayBlocked: (blocked: boolean) => void;
  emitPlayEvent: (
    type: "play_started" | "play_completed",
    id: string,
    playId?: string | null,
  ) => void;
};

export function useAudioPlayerRoomSpeakerPlayback({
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
}: UseAudioPlayerRoomSpeakerPlaybackOptions) {
  // Room speaker: honor server play/pause. Wait until the committed audioSrc
  // is this track — play() on the song that just ended spends the gesture
  // token and the next URL stays silent. A blocked play() leaves the room
  // paused with one explanation and does not report playback.
  useEffect(() => {
    if (!roomSpeaker) {
      roomPlayKeyRef.current = null;
    }
    if (!roomSpeaker || roomPlayback === null || !audioRef.current) return;
    const roomPlaying = roomPlayback.playing;
    const audio = audioRef.current;
    if (!roomPlaying) {
      keepPlayingRef.current = false;
      audio.pause();
      setIsPlaying(false);
      return;
    }
    if (
      !isPlaybackSourceReady(
        track?.id,
        audioSrc,
        loadedTrackIdRef.current,
        pendingAudioSrcRef.current,
      )
    ) {
      return;
    }

    const playKey = `${track?.id ?? ""}:${audioSrc ?? ""}`;
    const elementPlaying = !audio.paused;
    // Queue adds recreate `track` / `roomSpeaker` while this source is already
    // playing. Seeking to 0 would restart the song for the whole room.
    if (roomPlayKeyRef.current === playKey && elementPlaying === roomPlaying) {
      if (roomPlaying) return;
      keepPlayingRef.current = false;
      setIsPlaying(false);
      return;
    }

    const isNewSource = roomPlayKeyRef.current !== playKey;
    roomPlayKeyRef.current = playKey;
    let cancelled = false;
    keepPlayingRef.current = true;
    if (isNewSource) {
      try {
        userSeekRef.current = true;
        audio.currentTime = 0;
      } catch {
        // The element may not be seekable until metadata arrives.
      }
    }
    let playResult: Promise<void> | void;
    try {
      playResult = audio.play();
    } catch {
      playResult = Promise.reject(new Error("play threw"));
    }
    void outcomeFromPlayCall(playResult).then((outcome) => {
      if (cancelled) return;
      const next = roomStateAfterAutoplay(outcome);
      if (!next.isPlaying) {
        setIsPlaying(false);
        keepPlayingRef.current = false;
        if (next.explanation) setAutoplayBlocked(true);
        onRoomAutoplayOutcomeRef.current?.(outcome);
        return;
      }
      setPlaybackError(null);
      setIsPlaying(true);
      keepPlayingRef.current = true;
      if (next.reportPlaying && track && playStartedForTrackRef.current !== track.id) {
        playStartedForTrackRef.current = track.id;
        playCompletedForPlayIdRef.current = null;
        playIdRef.current = generatePlayId();
        emitPlayEvent("play_started", track.id, playIdRef.current);
      }
      onRoomAutoplayOutcomeRef.current?.(outcome);
    });
    return () => {
      cancelled = true;
    };
  }, [
    roomSpeaker,
    roomPlayback,
    track,
    audioSrc,
    emitPlayEvent,
    audioRef,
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
  ]);
}

export function useRoomAutoplayOutcomeRef(
  onRoomAutoplayOutcome?: (outcome: RoomAutoplayOutcome) => void,
) {
  const onRoomAutoplayOutcomeRef = useRef(onRoomAutoplayOutcome);
  onRoomAutoplayOutcomeRef.current = onRoomAutoplayOutcome;
  return onRoomAutoplayOutcomeRef;
}
