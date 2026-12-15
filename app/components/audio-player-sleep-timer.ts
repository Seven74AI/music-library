import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { type RoomTransportAction } from "#app/features/party-room/types.ts";
import { toast } from "#app/components/ui/use-toast.ts";
import {
  createSleepTimerEndAt,
  formatSleepTimerMinutes,
  formatSleepTimerRemaining,
  isSleepTimerExpired,
  isValidSleepTimerMinutes,
} from "#app/utils/sleep-timer.ts";

type UseAudioPlayerSleepTimerOptions = {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  roomSpeaker: { roomId: string; code: string } | null;
  roomTransportRef?: MutableRefObject<
    | ((action: Extract<RoomTransportAction, { action: "play" } | { action: "pause" }>) => void)
    | null
  >;
  requestRoomTransport: (action: "play" | "pause") => void;
  keepPlayingRef: MutableRefObject<boolean>;
  setIsPlaying: (playing: boolean) => void;
  /** Pauses the heard video on video sound (ADR-048); returns false on track sound. */
  pauseHeard?: () => boolean;
};

export function useAudioPlayerSleepTimer({
  audioRef,
  roomSpeaker,
  roomTransportRef,
  requestRoomTransport,
  keepPlayingRef,
  setIsPlaying,
  pauseHeard,
}: UseAudioPlayerSleepTimerOptions) {
  // Read at expiry so the countdown is not restarted when the heard source changes.
  const pauseHeardRef = useRef(pauseHeard);
  pauseHeardRef.current = pauseHeard;
  const [sleepTimerEndAt, setSleepTimerEndAt] = useState<number | null>(null);
  const [sleepTimerLabel, setSleepTimerLabel] = useState<string | null>(null);

  useEffect(() => {
    if (sleepTimerEndAt === null) {
      setSleepTimerLabel(null);
      return undefined;
    }

    const updateLabel = () => {
      if (isSleepTimerExpired(sleepTimerEndAt)) {
        setSleepTimerEndAt(null);
        setSleepTimerLabel(null);
        keepPlayingRef.current = false;
        if (roomSpeaker && roomTransportRef?.current) {
          requestRoomTransport("pause");
        } else if (pauseHeardRef.current?.()) {
          // Video sound: the heard video is paused; the audio is left alone.
        } else if (audioRef.current) {
          audioRef.current.pause();
        }
        setIsPlaying(false);
        toast({
          title: "Sleep timer ended",
          description: "Playback has been stopped.",
        });
        return;
      }

      setSleepTimerLabel(formatSleepTimerRemaining(sleepTimerEndAt));
    };

    updateLabel();
    const intervalId = window.setInterval(updateLabel, 1000);
    return () => window.clearInterval(intervalId);
  }, [
    audioRef,
    keepPlayingRef,
    requestRoomTransport,
    roomSpeaker,
    roomTransportRef,
    setIsPlaying,
    sleepTimerEndAt,
  ]);

  const startSleepTimer = useCallback((minutes: number) => {
    // The menu validates entries; anything else reaching here is ignored.
    if (!isValidSleepTimerMinutes(minutes)) return;
    setSleepTimerEndAt(createSleepTimerEndAt(minutes));
    toast({
      title: "Sleep timer set",
      description: `Playback will stop in ${formatSleepTimerMinutes(minutes)}.`,
    });
  }, []);

  const clearSleepTimer = useCallback(() => {
    setSleepTimerEndAt(null);
    setSleepTimerLabel(null);
  }, []);

  return {
    sleepTimerEndAt,
    sleepTimerLabel,
    startSleepTimer,
    clearSleepTimer,
  };
}
