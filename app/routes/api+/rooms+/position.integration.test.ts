import { parseString } from "set-cookie-parser";
import { beforeEach, describe, expect, test } from "vitest";
import { createRoom, joinRoom } from "#app/features/party-room/party-room.server.ts";
import {
  createServerClockEstimator,
  roomPlaybackPositionMs,
} from "#app/features/party-room/playback-anchor.ts";
import { resetRoomPlaybackAnchors } from "#app/features/party-room/playback-anchor.server.ts";
import { addTrackToQueue, setTransport } from "#app/features/party-room/queue.server.ts";
import { resetPartyRoomRateLimits } from "#app/features/party-room/rate-limit.server.ts";
import { resetRoomSseConnections } from "#app/features/party-room/sse.server.ts";
import { type RoomPlaybackAnchor } from "#app/features/party-room/types.ts";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { loader as eventsLoader } from "./$roomCode.events.tsx";
import { action as heartbeatAction } from "./$roomCode.heartbeat.tsx";
import { action as positionAction } from "./$roomCode.position.tsx";

async function cleanup() {
  await prisma.roomPlayEvent.deleteMany();
  await prisma.roomQueueItem.deleteMany();
  await prisma.roomParticipant.deleteMany();
  await prisma.room.deleteMany();
  await prisma.trackAudioFile.deleteMany();
  await prisma.track.deleteMany();
  await prisma.artist.deleteMany();
  await prisma.user.deleteMany();
  resetRoomSseConnections();
  resetRoomPlaybackAnchors();
  resetPartyRoomRateLimits();
}

async function createUserCookie(name: string) {
  const user = await prisma.user.create({
    data: { ...createUser(), name, roles: { connect: { name: "user" } } },
  });
  const session = await prisma.session.create({
    data: { userId: user.id, expirationDate: getSessionExpirationDate() },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return { userId: user.id, cookie: `${parsed.name}=${parsed.value}` };
}

async function makeTrackWithAudio(title: string) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const service = await prisma.service.upsert({
    where: { name: "local" },
    update: {},
    create: { name: "local", displayName: "Local Upload", baseUrl: "", isActive: true },
  });
  const track = await prisma.track.create({
    data: {
      title,
      externalId: `ext-${suffix}`,
      service: { connect: { id: service.id } },
      artist: { create: { name: `Artist ${suffix}`, normalizedName: `artist ${suffix}` } },
    },
  });
  await prisma.trackAudioFile.create({
    data: {
      trackId: track.id,
      serviceId: track.serviceId,
      objectKey: `audio/tracks/local/${track.id}.mp3`,
      format: "mp3",
    },
  });
  return track;
}

/** Reads `data:` frames from a room SSE response, one parsed event at a time. */
function sseReader(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  return {
    async next(): Promise<Record<string, unknown>> {
      for (;;) {
        const frameEnd = buffer.indexOf("\n\n");
        if (frameEnd >= 0) {
          const frame = buffer.slice(0, frameEnd);
          buffer = buffer.slice(frameEnd + 2);
          if (frame.startsWith("data: ")) {
            return JSON.parse(frame.slice("data: ".length)) as Record<string, unknown>;
          }
          continue;
        }
        const chunk = await reader.read();
        if (chunk.done) throw new Error("SSE stream closed");
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    },
    async nextOfType(type: string) {
      for (;;) {
        const event = await this.next();
        if (event.type === type) return event;
      }
    },
    cancel: () => reader.cancel(),
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("room playback anchor: speaker to guest", () => {
  beforeEach(cleanup);

  test("a guest with a skewed clock follows play, seek and pause; a late joiner gets the anchor", async () => {
    const host = await createUserCookie("Host");
    const guest = await createUserCookie("Guest");
    const room = await createRoom({ userId: host.userId, displayName: "Host" });
    await joinRoom({
      code: room.code,
      actor: { type: "user", userId: guest.userId, displayName: "Guest" },
    });
    const hostActor = { type: "user" as const, userId: host.userId };
    const track = await makeTrackWithAudio("Song");
    await addTrackToQueue({ roomId: room.id, actor: hostActor, trackId: track.id });
    await setTransport({ roomId: room.id, actor: hostActor, isPlaying: true });
    const roomVersion = (await prisma.room.findUniqueOrThrow({ where: { id: room.id } }))
      .roomVersion;

    const url = (path: string) => `http://localhost/api/rooms/${room.code}/${path}`;
    const params = { roomCode: room.code };

    // Speaker: a real playhead advancing on the host's own clock.
    let speaker = { basePosMs: 30_000, baseAt: Date.now(), playing: true };
    const speakerPositionMs = () =>
      speaker.playing ? speaker.basePosMs + (Date.now() - speaker.baseAt) : speaker.basePosMs;
    const report = async () => {
      const response = await positionAction({
        request: new Request(url("position"), {
          method: "POST",
          headers: { cookie: host.cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            trackId: track.id,
            positionMs: speakerPositionMs(),
            playbackRate: 1,
            isPlaying: speaker.playing,
          }),
        }),
        params,
      });
      expect(response.status).toBe(200);
    };

    // Guest: its clock is 7s behind; it learns the server clock from heartbeats + SSE.
    const GUEST_SKEW_MS = -7_000;
    const guestNow = () => Date.now() + GUEST_SKEW_MS;
    const clock = createServerClockEstimator();
    for (let i = 0; i < 3; i++) {
      const sentAt = guestNow();
      const response = await heartbeatAction({
        request: new Request(url("heartbeat"), {
          method: "POST",
          headers: { cookie: guest.cookie },
        }),
        params,
      });
      const beat = (await response.json()) as { serverTimeMs: number };
      clock.addRoundTrip(sentAt, beat.serverTimeMs, guestNow());
    }

    const guestStream = sseReader(
      (await eventsLoader({
        request: new Request(url("events"), { headers: { cookie: guest.cookie } }),
        params,
      })) as Response,
    );
    await guestStream.nextOfType("room_snapshot");
    // No report yet: the connect replay says there is no anchor.
    expect((await guestStream.nextOfType("position")).anchor).toBeNull();

    let anchor: RoomPlaybackAnchor | null = null;
    const receivePosition = async () => {
      const event = await guestStream.nextOfType("position");
      clock.addOneWay(event.serverNowMs as number, guestNow());
      anchor = event.anchor as RoomPlaybackAnchor;
    };
    const guestEstimateMs = () => roomPlaybackPositionMs(anchor!, clock.serverNow(guestNow()));

    // Playing: within 300 ms of the speaker, and still after time passes.
    await report();
    await receivePosition();
    expect(Math.abs(guestEstimateMs() - speakerPositionMs())).toBeLessThan(300);
    await wait(400);
    expect(Math.abs(guestEstimateMs() - speakerPositionMs())).toBeLessThan(300);

    // Seek: the guest catches up within 1 s.
    const seekAt = Date.now();
    speaker = { basePosMs: 120_000, baseAt: Date.now(), playing: true };
    await report();
    await receivePosition();
    expect(Date.now() - seekAt).toBeLessThan(1000);
    expect(Math.abs(guestEstimateMs() - speakerPositionMs())).toBeLessThan(300);

    // Pause: the guest holds the paused position within 1 s.
    const pauseAt = Date.now();
    speaker = { basePosMs: speakerPositionMs(), baseAt: Date.now(), playing: false };
    await report();
    await receivePosition();
    expect(Date.now() - pauseAt).toBeLessThan(1000);
    await wait(200);
    expect(guestEstimateMs()).toBe(speaker.basePosMs);

    // Nothing durable changed.
    expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).roomVersion).toBe(
      roomVersion,
    );

    // Late joiner: connected, room_snapshot, then the stored position.
    const lateStream = sseReader(
      (await eventsLoader({
        request: new Request(url("events"), { headers: { cookie: guest.cookie } }),
        params,
      })) as Response,
    );
    expect((await lateStream.next()).type).toBe("connected");
    expect((await lateStream.next()).type).toBe("room_snapshot");
    const replay = await lateStream.next();
    expect(replay.type).toBe("position");
    expect(replay.anchor).toEqual(anchor);
    expect(typeof replay.serverNowMs).toBe("number");

    await guestStream.cancel();
    await lateStream.cancel();
  });
});
