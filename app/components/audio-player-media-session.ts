import { useEffect, type MutableRefObject } from "react";
import { type FullTrack } from "#app/types/frontend/shared";
import { type RoomTransportAction } from "#app/features/party-room/types.ts";
import {
  buildMediaSessionMetadata,
  clearMediaSessionPositionState,
  clampMediaSessionSeekTime,
  isMediaSessionSupported,
  updateMediaSessionPositionState,
} from "#app/utils/media-session.client.ts";
import { toast } from "#app/components/ui/use-toast.ts";
import { rerunOn } from "#app/utils/rerun-on.ts";
import { generatePlayId } from "./audio-player-format";
import { type HeardSource } from "./audio-player-heard-source";

/**
 * The heard source as Media Session sees it (ADR-048, I-6). On video sound play, pause, seekto,
 * stop and the position state act on the claimed video; each call returns false on track sound,
 * where the handlers below act on the `<audio>` as before.
 */
export type MediaSessionHeardSource = {
  play: () => boolean;
  pause: () => boolean;
  seekTo: (seconds: number) => boolean;
  timing: () => { currentTime: number; duration: number; playbackRate: number } | null;
};

type UseAudioPlayerMediaSessionOptions = {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  track: FullTrack | null;
  isVisible: boolean;
  isPlaying: boolean;
  hasNext: boolean;
  hasPrevious: boolean;
  roomSpeaker: { roomId: string; code: string } | null;
  roomTransportRef?: MutableRefObject<
    | ((action: Extract<RoomTransportAction, { action: "play" } | { action: "pause" }>) => void)
    | null
  >;
  requestRoomTransport: (action: "play" | "pause") => void;
  onNext: () => void;
  onPrevious: () => void;
  keepPlayingRef: MutableRefObject<boolean>;
  playStartedForTrackRef: MutableRefObject<string | null>;
  playCompletedForPlayIdRef: MutableRefObject<string | null>;
  playIdRef: MutableRefObject<string | null>;
  userSeekRef: MutableRefObject<boolean>;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackError: (message: string | null) => void;
  emitPlayEvent: (
    type: "play_started" | "play_completed",
    id: string,
    playId?: string | null,
  ) => void;
  /** The external master's controls; absent means the `<audio>` is always heard. */
  heard?: MediaSessionHeardSource;
  /** Re-binds the handlers when the heard source changes. */
  heardSource?: HeardSource;
};

export function useAudioPlayerMediaSession({
  audioRef,
  track,
  isVisible,
  isPlaying,
  hasNext,
  hasPrevious,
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
  heard,
  heardSource = "track",
}: UseAudioPlayerMediaSessionOptions) {
  useEffect(() => {
    // Re-binds the handlers when the heard source changes.
    rerunOn(heardSource);
    if (!isMediaSessionSupported() || !track || !isVisible) return;

    navigator.mediaSession.metadata = new MediaMetadata(buildMediaSessionMetadata(track));

    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";

    navigator.mediaSession.setActionHandler("play", () => {
      if (roomSpeaker && roomTransportRef?.current) {
        requestRoomTransport("play");
        return;
      }
      if (heard?.play()) return;
      if (audioRef.current?.paused) {
        keepPlayingRef.current = true;
        const playPromise = audioRef.current.play();
        if (playPromise !== undefined) {
          void playPromise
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
            .catch(() => {
              if (!audioRef.current) return;
              setIsPlaying(!audioRef.current.paused);
              keepPlayingRef.current = !audioRef.current.paused;
              setPlaybackError("Unable to play this track. Try again or check your connection.");
              toast({
                title: "Playback failed",
                description: "Could not start playback. Please try again.",
                variant: "destructive",
              });
            });
        }
      }
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      if (roomSpeaker && roomTransportRef?.current) {
        requestRoomTransport("pause");
        return;
      }
      if (heard?.pause()) return;
      if (audioRef.current && !audioRef.current.paused) {
        keepPlayingRef.current = false;
        audioRef.current.pause();
      }
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      if (hasPrevious) onPrevious();
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      if (hasNext) onNext();
    });
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (details.seekTime != null && heard?.seekTo(details.seekTime)) return;
      const audio = audioRef.current;
      if (!audio || details.seekTime == null) return;

      const trackDuration = audio.duration;
      if (!trackDuration || !isFinite(trackDuration) || trackDuration <= 0) {
        return;
      }

      audio.currentTime = clampMediaSessionSeekTime(details.seekTime, trackDuration);
      userSeekRef.current = true;
      updateMediaSessionPositionState(audio);
    });
    navigator.mediaSession.setActionHandler("stop", () => {
      if (roomSpeaker && roomTransportRef?.current) {
        requestRoomTransport("pause");
        clearMediaSessionPositionState();
        return;
      }
      if (heard?.pause()) {
        clearMediaSessionPositionState();
        return;
      }
      const audio = audioRef.current;
      keepPlayingRef.current = false;
      if (audio && !audio.paused) {
        audio.pause();
      }
      clearMediaSessionPositionState();
    });

    const heardTiming = heard?.timing();
    const audio = audioRef.current;
    if (heardTiming) {
      updateMediaSessionPositionState(heardTiming);
    } else if (audio) {
      updateMediaSessionPositionState(audio);
    }

    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
      navigator.mediaSession.setActionHandler("seekto", null);
      navigator.mediaSession.setActionHandler("stop", null);
      clearMediaSessionPositionState();
    };
  }, [
    hasNext,
    hasPrevious,
    isPlaying,
    isVisible,
    onNext,
    onPrevious,
    requestRoomTransport,
    roomSpeaker,
    roomTransportRef,
    track,
    emitPlayEvent,
    heard,
    heardSource,
    audioRef,
    keepPlayingRef,
    playStartedForTrackRef,
    playCompletedForPlayIdRef,
    playIdRef,
    userSeekRef,
    setIsPlaying,
    setPlaybackError,
  ]);
}
