import { describe, expect, it, vi } from "vitest";
import {
  buildRoomJoinPath,
  buildRoomJoinUrl,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  parseRoomCodeInput,
} from "./codes.ts";
import { ROOM_CODE_CHARSET, ROOM_CODE_LENGTH } from "./constants.ts";
import { canBecomeHost, canReclaimHost, isCurrentHost, splitRoomQueue } from "./index.ts";
import { type RoomParticipantDto, type RoomQueueItemDto, type RoomSnapshot } from "./types.ts";

function item(position: number, id = `item-${position}`): RoomQueueItemDto {
  return {
    id,
    position,
    trackId: `track-${position}`,
    track: {
      id: `track-${position}`,
      title: `Track ${position}`,
      artistName: "Artist",
      duration: 180,
      coverObjectKey: null,
      hasAudio: true,
      karaoke: { hasReady: false, versionId: null },
    },
    addedByParticipantId: "p1",
    addedByDisplayName: "Host",
    createdAt: new Date().toISOString(),
  };
}

function participant(id: string, overrides: Partial<RoomParticipantDto> = {}): RoomParticipantDto {
  return {
    id,
    displayName: id,
    role: "listener",
    userId: null,
    isGuest: true,
    lastHeartbeatAt: null,
    isOriginalHost: false,
    ...overrides,
  };
}

function baseRoom(overrides: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    id: "room-1",
    code: "AB3K9Q",
    status: "open",
    defaultJoinRole: "listener",
    roomVersion: 1,
    createdAt: new Date().toISOString(),
    endedAt: null,
    originalHostParticipantId: "host-1",
    reclaimParticipantId: "host-1",
    currentHostParticipantId: "host-1",
    hostLastHeartbeatAt: new Date().toISOString(),
    hostTakeoverAvailable: false,
    me: {
      id: "host-1",
      displayName: "Kody",
      role: "host",
      userId: "user-1",
      isGuest: false,
      lastHeartbeatAt: new Date().toISOString(),
      isOriginalHost: true,
    },
    participants: [],
    queue: [],
    playback: { isPlaying: false, currentIndex: 0, currentTrackId: null },
    joinUrl: "http://localhost:3000/rooms/AB3K9Q",
    qrDataUrl: null,
    ...overrides,
  };
}

describe("room code helpers", () => {
  it("normalizes and validates 6-char OTP charset codes", () => {
    expect(normalizeRoomCode(" ab3k9q ")).toBe("AB3K9Q");
    expect(isValidRoomCode("AB3K9Q")).toBe(true);
    expect(isValidRoomCode("AB3K9")).toBe(false);
    expect(isValidRoomCode("AB3K9QZ")).toBe(false);
    expect(isValidRoomCode("AB0K9Q")).toBe(false); // 0 not in charset
    expect(isValidRoomCode("ABOK9Q")).toBe(false); // O not in charset
    expect(isValidRoomCode("ABIK9Q")).toBe(false); // I not in charset
    expect(isValidRoomCode("ab3k9q")).toBe(false); // lowercase
    expect(isValidRoomCode(null)).toBe(false);
    expect(isValidRoomCode(undefined)).toBe(false);
  });

  it("generates codes from the charset at a fixed length", () => {
    const code = generateRoomCode();
    expect(code).toHaveLength(ROOM_CODE_LENGTH);
    for (const char of code) {
      expect(ROOM_CODE_CHARSET).toContain(char);
    }
  });

  it("generates deterministically from a stubbed RNG", () => {
    const spy = vi.spyOn(crypto, "getRandomValues");
    let i = 0;
    const sequence = [0, 0.5, 0.999, 0.25, 0.75, 0.1];
    const code = generateRoomCode(6, () => sequence[i++]!);
    const expected = sequence
      .map((value) => ROOM_CODE_CHARSET[Math.floor(value * ROOM_CODE_CHARSET.length)])
      .join("");
    expect(code).toBe(expected);
    expect(isValidRoomCode(code)).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("draws each character with crypto.getRandomValues", () => {
    const index = 3;
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      const view = array as Uint32Array;
      view[0] = index;
      return array;
    });

    const code = generateRoomCode();
    expect(spy).toHaveBeenCalledTimes(ROOM_CODE_LENGTH);
    expect(code).toBe(ROOM_CODE_CHARSET[index]!.repeat(ROOM_CODE_LENGTH));
    spy.mockRestore();
  });

  it("parses bare codes and join URLs", () => {
    expect(parseRoomCodeInput("ab3k9q")).toBe("AB3K9Q");
    expect(parseRoomCodeInput("https://example.com/rooms/AB3K9Q")).toBe("AB3K9Q");
    expect(parseRoomCodeInput("https://example.com/rooms/AB3K9Q?x=1")).toBe("AB3K9Q");
    expect(parseRoomCodeInput("!!!!!!")).toBeNull();
    expect(parseRoomCodeInput("SHORT")).toBeNull();
    expect(parseRoomCodeInput("000000")).toBeNull();
  });

  it("builds join paths and URLs", () => {
    expect(buildRoomJoinPath("ab3k9q")).toBe("/rooms/AB3K9Q");
    expect(buildRoomJoinUrl("http://localhost:3000/", "AB3K9Q")).toBe(
      "http://localhost:3000/rooms/AB3K9Q",
    );
  });
});

describe("splitRoomQueue", () => {
  it("keeps history above pointer and upcoming after", () => {
    const room = baseRoom({
      queue: [item(0), item(1), item(2), item(3)],
      playback: { isPlaying: true, currentIndex: 1, currentTrackId: "track-1" },
    });
    const { history, upcoming, nowPlaying } = splitRoomQueue(room);
    expect(history.map((i) => i.position)).toEqual([0]);
    expect(nowPlaying?.position).toBe(1);
    expect(upcoming.map((i) => i.position)).toEqual([2, 3]);
  });

  it("treats non-finite currentIndex as safe empty split", () => {
    const room = baseRoom({
      queue: [item(0), item(1), item(2)],
      playback: { isPlaying: false, currentIndex: Number.NaN, currentTrackId: null },
    });
    expect(splitRoomQueue(room)).toEqual({
      history: [],
      upcoming: room.queue,
      nowPlaying: null,
    });
  });

  it("tolerates missing queue or playback without throwing", () => {
    expect(
      splitRoomQueue({
        queue: undefined as unknown as [],
        playback: undefined as unknown as {
          isPlaying: false;
          currentIndex: -1;
          currentTrackId: null;
        },
      }),
    ).toEqual({ history: [], upcoming: [], nowPlaying: null });
  });
});

describe("host failover helpers", () => {
  it("detects current host", () => {
    expect(isCurrentHost(baseRoom())).toBe(true);
    expect(
      isCurrentHost(
        baseRoom({
          me: {
            id: "dj-1",
            displayName: "DJ",
            role: "dj",
            userId: "u2",
            isGuest: false,
            lastHeartbeatAt: null,
            isOriginalHost: false,
          },
        }),
      ),
    ).toBe(false);
  });

  it("offers reclaim to the seated pass holder who is not the current host, including during playback", () => {
    const holder = participant("host-1", {
      displayName: "Kody",
      role: "dj",
      userId: "user-1",
      isGuest: false,
      isOriginalHost: true,
    });
    expect(canReclaimHost(baseRoom())).toBe(false);
    expect(
      canReclaimHost(
        baseRoom({
          reclaimParticipantId: "host-1",
          currentHostParticipantId: "dj-1",
          participants: [
            holder,
            participant("dj-1", { role: "host", userId: "u2", isGuest: false }),
          ],
          playback: { isPlaying: true, currentIndex: 0, currentTrackId: "track-0" },
          me: holder,
        }),
      ),
    ).toBe(true);
  });

  it("does not offer reclaim from the original-host flag, a missing seat, or the current host", () => {
    const creator = participant("host-1", {
      displayName: "Kody",
      role: "dj",
      userId: "user-1",
      isGuest: false,
      isOriginalHost: true,
    });
    expect(
      canReclaimHost(
        baseRoom({
          reclaimParticipantId: "guest-1",
          currentHostParticipantId: "dj-1",
          participants: [creator, participant("guest-1", { role: "host" })],
          playback: { isPlaying: true, currentIndex: 0, currentTrackId: "track-0" },
          me: creator,
        }),
      ),
    ).toBe(false);
    expect(
      canReclaimHost(
        baseRoom({
          reclaimParticipantId: "host-1",
          currentHostParticipantId: "dj-1",
          participants: [],
          me: creator,
        }),
      ),
    ).toBe(false);
    expect(
      canReclaimHost(
        baseRoom({
          reclaimParticipantId: "host-1",
          currentHostParticipantId: "host-1",
          participants: [
            participant("host-1", {
              role: "host",
              userId: "user-1",
              isGuest: false,
              isOriginalHost: true,
            }),
          ],
          me: participant("host-1", {
            role: "host",
            userId: "user-1",
            isGuest: false,
            isOriginalHost: true,
          }),
        }),
      ),
    ).toBe(false);
  });

  it("offers reclaim to a guest seat that holds the pass during playback", () => {
    const guest = participant("guest-1", { displayName: "Walkup", role: "dj" });
    expect(
      canReclaimHost(
        baseRoom({
          reclaimParticipantId: "guest-1",
          currentHostParticipantId: "host-2",
          participants: [guest, participant("host-2", { role: "host" })],
          playback: { isPlaying: true, currentIndex: 1, currentTrackId: "track-1" },
          me: guest,
        }),
      ),
    ).toBe(true);
  });

  it("allows become-host when server flags takeover", () => {
    expect(canBecomeHost(baseRoom())).toBe(false);
    expect(
      canBecomeHost(
        baseRoom({
          hostTakeoverAvailable: true,
          currentHostParticipantId: "host-1",
          me: {
            id: "dj-1",
            displayName: "DJ",
            role: "dj",
            userId: "u2",
            isGuest: false,
            lastHeartbeatAt: null,
            isOriginalHost: false,
          },
        }),
      ),
    ).toBe(true);
  });
});
