import { beforeEach, expect, test, vi } from "vitest";

const sendPlaybackPosition = vi.fn(() => Promise.resolve(null));
const sendHostHeartbeat = vi.fn(() => Promise.resolve(null));
vi.mock("#app/features/party-room/api.client.ts", () => ({
  sendPlaybackPosition,
  sendHostHeartbeat,
}));

const { reportRoomSpeakerPosition, runRoomSpeakerProgressHeartbeat } =
  await import("./audio-player-room-speaker.ts");

const speaker = { roomId: "room-1", code: "AB3K9Q" };

function fakeAudio(state: Partial<HTMLAudioElement>): HTMLAudioElement {
  return {
    currentTime: 0,
    paused: false,
    seeking: false,
    readyState: 4,
    playbackRate: 1,
    ...state,
  } as HTMLAudioElement;
}

beforeEach(() => {
  sendPlaybackPosition.mockClear();
  sendHostHeartbeat.mockClear();
});

test("the speaker reports its position; buffering, seeking and pause freeze followers", () => {
  reportRoomSpeakerPosition({
    roomSpeaker: speaker,
    audio: fakeAudio({ currentTime: 12.3456, playbackRate: 1.25 }),
    trackId: "t1",
  });
  expect(sendPlaybackPosition).toHaveBeenLastCalledWith("AB3K9Q", {
    trackId: "t1",
    positionMs: 12_346,
    playbackRate: 1.25,
    isPlaying: true,
  });

  for (const state of [{ paused: true }, { seeking: true }, { readyState: 2 }]) {
    reportRoomSpeakerPosition({ roomSpeaker: speaker, audio: fakeAudio(state), trackId: "t1" });
    expect(sendPlaybackPosition).toHaveBeenLastCalledWith(
      "AB3K9Q",
      expect.objectContaining({ isPlaying: false }),
    );
  }

  // Not the speaker, or no track: nothing is sent.
  reportRoomSpeakerPosition({ roomSpeaker: null, audio: fakeAudio({}), trackId: "t1" });
  reportRoomSpeakerPosition({ roomSpeaker: speaker, audio: fakeAudio({}), trackId: null });
  expect(sendPlaybackPosition).toHaveBeenCalledTimes(4);
});

test("the progress heartbeat refreshes the anchor when it is due, without a timer of its own", () => {
  const progress = { current: { time: null as number | null, sentAt: 0 } };
  const run = (currentTime: number) =>
    runRoomSpeakerProgressHeartbeat({
      roomSpeaker: speaker,
      audio: fakeAudio({ currentTime }),
      speakerProgressRef: progress,
      trackId: "t1",
    });
  run(1);
  expect(sendPlaybackPosition).not.toHaveBeenCalled();
  run(2);
  expect(sendHostHeartbeat).toHaveBeenCalledTimes(1);
  expect(sendPlaybackPosition).toHaveBeenCalledWith(
    "AB3K9Q",
    expect.objectContaining({ trackId: "t1", positionMs: 2_000, isPlaying: true }),
  );
});
