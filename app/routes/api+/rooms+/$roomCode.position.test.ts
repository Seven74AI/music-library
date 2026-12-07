import { parseString } from "set-cookie-parser";
import { beforeEach, describe, expect, test } from "vitest";
import { joinRoom, createRoom } from "#app/features/party-room/party-room.server.ts";
import { resetRoomPlaybackAnchors } from "#app/features/party-room/playback-anchor.server.ts";
import { addTrackToQueue, skipNext } from "#app/features/party-room/queue.server.ts";
import { resetPartyRoomRateLimits } from "#app/features/party-room/rate-limit.server.ts";
import { resetRoomSseConnections } from "#app/features/party-room/sse.server.ts";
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

function postPosition(code: string, cookie: string, body: unknown) {
  return positionAction({
    request: new Request(`http://localhost/api/rooms/${code}/position`, {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    params: { roomCode: code },
  });
}

/** Open the room SSE stream and return the events sent on connect. */
async function initialEvents(code: string, cookie: string) {
  const abort = new AbortController();
  const response = (await eventsLoader({
    request: new Request(`http://localhost/api/rooms/${code}/events`, {
      headers: { cookie },
      signal: abort.signal,
    }),
    params: { roomCode: code },
  })) as Response;
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const events: Array<Record<string, unknown>> = [];
  for (;;) {
    const next = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 100)),
    ]);
    if (!next || next.done) break;
    const text = decoder.decode(next.value);
    for (const line of text.split("\n")) {
      if (line.startsWith("data: "))
        events.push(JSON.parse(line.slice(6)) as Record<string, unknown>);
    }
  }
  abort.abort();
  return events;
}

describe("POST /api/rooms/:code/position", () => {
  beforeEach(cleanup);

  test("speaker report is server-stamped, leaves roomVersion alone, and late joiners get it after the snapshot", async () => {
    const host = await createUserCookie("Host");
    const guest = await createUserCookie("Guest");
    const room = await createRoom({ userId: host.userId, displayName: "Host" });
    await joinRoom({
      code: room.code,
      actor: { type: "user", userId: guest.userId, displayName: "Guest" },
    });
    const hostActor = { type: "user" as const, userId: host.userId };
    const [one, two] = await Promise.all([makeTrackWithAudio("One"), makeTrackWithAudio("Two")]);
    await addTrackToQueue({ roomId: room.id, actor: hostActor, trackId: one!.id });
    await addTrackToQueue({ roomId: room.id, actor: hostActor, trackId: two!.id });
    const versionBefore = (await prisma.room.findUniqueOrThrow({ where: { id: room.id } }))
      .roomVersion;

    const before = Date.now();
    const ok = await postPosition(room.code, host.cookie, {
      trackId: one!.id,
      positionMs: 30_000,
      playbackRate: 1,
      isPlaying: true,
    });
    expect(ok.status).toBe(200);
    const { anchor } = (await ok.json()) as { anchor: Record<string, unknown> };
    expect(anchor).toMatchObject({
      trackId: one!.id,
      positionMs: 30_000,
      playbackRate: 1,
      isPlaying: true,
    });
    expect(Object.keys(anchor).sort()).toEqual(
      ["isPlaying", "playbackRate", "positionMs", "queueItemId", "serverTimeMs", "trackId"].sort(),
    );
    expect(anchor.serverTimeMs as number).toBeGreaterThanOrEqual(before);
    expect((await prisma.room.findUniqueOrThrow({ where: { id: room.id } })).roomVersion).toBe(
      versionBefore,
    );

    // Listener: 403. Wrong track: 409. Bad body: 400.
    const listener = await postPosition(room.code, guest.cookie, {
      trackId: one!.id,
      positionMs: 0,
      playbackRate: 1,
      isPlaying: true,
    });
    expect(listener.status).toBe(403);
    const stale = await postPosition(room.code, host.cookie, {
      trackId: two!.id,
      positionMs: 0,
      playbackRate: 1,
      isPlaying: true,
    });
    expect(stale.status).toBe(409);
    const bad = await postPosition(room.code, host.cookie, {
      trackId: one!.id,
      positionMs: 0,
      playbackRate: 0,
      isPlaying: true,
    });
    expect(bad.status).toBe(400);

    // Late joiner: connected, room_snapshot, then the stored position.
    const events = await initialEvents(room.code, guest.cookie);
    expect(events.map((e) => e.type)).toEqual(["connected", "room_snapshot", "position"]);
    expect(events[2]!.anchor).toEqual(anchor);
    // The replay carries a fresh send stamp for the client's clock sample.
    expect(events[2]!.serverTimeMs as number).toBeGreaterThanOrEqual(anchor.serverTimeMs as number);

    // The heartbeat carries the server clock for the follower's offset estimate.
    const beat = await heartbeatAction({
      request: new Request(`http://localhost/api/rooms/${room.code}/heartbeat`, {
        method: "POST",
        headers: { cookie: guest.cookie },
      }),
      params: { roomCode: room.code },
    } as never);
    const beatBody = (await beat.json()) as { ok: boolean; serverTimeMs: number };
    expect(beatBody.ok).toBe(true);
    expect(typeof beatBody.serverTimeMs).toBe("number");

    // After a skip the old anchor is not replayed.
    await skipNext({ roomId: room.id, actor: hostActor });
    const afterSkip = await initialEvents(room.code, guest.cookie);
    expect(afterSkip.map((e) => e.type)).toEqual(["connected", "room_snapshot"]);
  });

  test("a speaker that floods reports is rate limited", async () => {
    const host = await createUserCookie("Host");
    const room = await createRoom({ userId: host.userId, displayName: "Host" });
    const track = await makeTrackWithAudio("One");
    await addTrackToQueue({
      roomId: room.id,
      actor: { type: "user", userId: host.userId },
      trackId: track.id,
    });
    const body = { trackId: track.id, positionMs: 0, playbackRate: 1, isPlaying: true };

    let response = await postPosition(room.code, host.cookie, body);
    for (let i = 0; i < 200 && response.status === 200; i++) {
      response = await postPosition(room.code, host.cookie, body);
    }
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBeTruthy();
  });
});
