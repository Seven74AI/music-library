/**
 * @vitest-environment jsdom
 */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  reportRoomPlaybackPosition,
  sendHostHeartbeat,
} from "#app/features/party-room/api.client.ts";
import {
  runRoomSpeakerProgressHeartbeat,
  useAudioPlayerRoomSpeakerPositionReports,
} from "./audio-player-room-speaker";

vi.mock("#app/features/party-room/api.client.ts", () => ({
  reportRoomPlaybackPosition: vi.fn(),
  sendHostHeartbeat: vi.fn(() => Promise.resolve(null)),
}));

function fakeAudio(state: { currentTime: number; paused: boolean; playbackRate?: number }) {
  const audio = document.createElement("audio");
  Object.defineProperty(audio, "currentTime", { get: () => state.currentTime, configurable: true });
  Object.defineProperty(audio, "paused", { get: () => state.paused, configurable: true });
  Object.defineProperty(audio, "playbackRate", {
    get: () => state.playbackRate ?? 1,
    configurable: true,
  });
  Object.defineProperty(audio, "seeking", { get: () => false, configurable: true });
  return audio;
}

const speaker = { roomId: "room-1", code: "AB3K9Q" };

describe("room speaker playback anchor reports", () => {
  beforeEach(() => {
    vi.mocked(reportRoomPlaybackPosition).mockClear();
    vi.mocked(sendHostHeartbeat).mockClear();
  });

  test("the speaker reports on play, pause, seek, rate change and its progress heartbeat only", () => {
    const state = { currentTime: 12.3456, paused: false, playbackRate: 1 };
    const audio = fakeAudio(state);

    const { result, rerender, unmount } = renderHook(
      (props: { roomSpeaker: typeof speaker | null }) =>
        useAudioPlayerRoomSpeakerPositionReports({
          roomSpeaker: props.roomSpeaker,
          trackId: "track-1",
        }),
      { initialProps: { roomSpeaker: speaker as typeof speaker | null } },
    );
    // The player binds the reports to the `<audio>` it mounts.
    const unbind = result.current(audio);

    audio.dispatchEvent(new Event("playing"));
    expect(reportRoomPlaybackPosition).toHaveBeenLastCalledWith("AB3K9Q", {
      trackId: "track-1",
      positionMs: 12_346,
      playbackRate: 1,
      isPlaying: true,
    });

    state.paused = true;
    audio.dispatchEvent(new Event("pause"));
    expect(vi.mocked(reportRoomPlaybackPosition).mock.lastCall?.[1].isPlaying).toBe(false);

    state.currentTime = 60;
    audio.dispatchEvent(new Event("seeked"));
    expect(vi.mocked(reportRoomPlaybackPosition).mock.lastCall?.[1].positionMs).toBe(60_000);

    state.playbackRate = 1.25;
    audio.dispatchEvent(new Event("ratechange"));
    expect(vi.mocked(reportRoomPlaybackPosition).mock.lastCall?.[1].playbackRate).toBe(1.25);
    expect(reportRoomPlaybackPosition).toHaveBeenCalledTimes(4);

    // Plain progress (timeupdate) does not report by itself: no extra timer.
    audio.dispatchEvent(new Event("timeupdate"));
    expect(reportRoomPlaybackPosition).toHaveBeenCalledTimes(4);

    // Not the speaker: nothing is reported.
    rerender({ roomSpeaker: null });
    audio.dispatchEvent(new Event("playing"));
    expect(reportRoomPlaybackPosition).toHaveBeenCalledTimes(4);
    unbind();
    unmount();

    // The existing progress heartbeat carries a report when it fires.
    state.paused = false;
    state.currentTime = 10;
    const speakerProgressRef = { current: { time: 9, sentAt: 0 } };
    runRoomSpeakerProgressHeartbeat({
      roomSpeaker: speaker,
      audio,
      speakerProgressRef,
      trackId: "track-1",
    });
    expect(sendHostHeartbeat).toHaveBeenCalledTimes(1);
    expect(reportRoomPlaybackPosition).toHaveBeenCalledTimes(5);
    expect(vi.mocked(reportRoomPlaybackPosition).mock.lastCall?.[1]).toMatchObject({
      positionMs: 10_000,
      isPlaying: true,
    });

    // Heartbeat not due yet (just sent): no heartbeat, no report.
    state.currentTime = 11;
    runRoomSpeakerProgressHeartbeat({
      roomSpeaker: speaker,
      audio,
      speakerProgressRef,
      trackId: "track-1",
    });
    expect(sendHostHeartbeat).toHaveBeenCalledTimes(1);
    expect(reportRoomPlaybackPosition).toHaveBeenCalledTimes(5);
  });
});
