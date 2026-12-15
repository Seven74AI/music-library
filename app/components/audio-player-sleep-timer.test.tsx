/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { toast } from "#app/components/ui/use-toast.ts";
import { useAudioPlayerSleepTimer } from "./audio-player-sleep-timer";

vi.mock("#app/components/ui/use-toast.ts", () => ({ toast: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(toast).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

test("a 1-minute timer stops audio playback when the minute passes; invalid minutes never start one", () => {
  const audio = document.createElement("audio");
  const pause = vi.spyOn(audio, "pause").mockImplementation(() => {});
  const options = {
    audioRef: { current: audio },
    roomSpeaker: null,
    requestRoomTransport: vi.fn(),
    keepPlayingRef: { current: true },
    setIsPlaying: vi.fn(),
  };
  const { result } = renderHook(() => useAudioPlayerSleepTimer(options));

  act(() => result.current.startSleepTimer(0));
  act(() => result.current.startSleepTimer(2.5));
  act(() => result.current.startSleepTimer(721));
  expect(result.current.sleepTimerEndAt).toBeNull();
  expect(toast).not.toHaveBeenCalled();

  act(() => result.current.startSleepTimer(1));
  expect(result.current.sleepTimerEndAt).not.toBeNull();
  expect(result.current.sleepTimerLabel).toBe("1:00");
  expect(toast).toHaveBeenLastCalledWith(
    expect.objectContaining({ description: expect.stringMatching(/\b1 minute\b/) }),
  );

  act(() => vi.advanceTimersByTime(30_000));
  expect(pause).not.toHaveBeenCalled();
  expect(result.current.sleepTimerLabel).toBe("0:30");

  act(() => vi.advanceTimersByTime(30_000));
  expect(pause).toHaveBeenCalledTimes(1);
  expect(options.setIsPlaying).toHaveBeenCalledWith(false);
  expect(options.keepPlayingRef.current).toBe(false);
  expect(options.requestRoomTransport).not.toHaveBeenCalled();
  expect(result.current.sleepTimerEndAt).toBeNull();
  expect(result.current.sleepTimerLabel).toBeNull();
  expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Sleep timer ended" }));
});
