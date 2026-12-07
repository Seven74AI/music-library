import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { becomeHost, createRoom, endRoom, joinRoom } from "./party-room.server.ts";
import {
  getLiveRoomPlaybackAnchor,
  parsePlaybackPositionReport,
  reportPlaybackPosition,
  resetRoomPlaybackAnchors,
} from "./playback-anchor.server.ts";
import { addTrackToQueue, skipNext, skipToIndex } from "./queue.server.ts";
import { resetPartyRoomRateLimits } from "./rate-limit.server.ts";
import { resetRoomSseConnections, subscribeRoomEvents } from "./sse.server.ts";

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

async function makeUser(name: string) {
  return prisma.user.create({
    data: { ...createUser(), name, roles: { connect: { name: "user" } } },
  });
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

/** Collect SSE payloads published to a room. */
function captureRoomEvents(roomId: string) {
  const events: Array<Record<string, unknown>> = [];
  const decoder = new TextDecoder();
  subscribeRoomEvents(roomId, {
    enqueue(chunk: Uint8Array) {
      const text = decoder.decode(chunk);
      for (const line of text.split("\n")) {
        if (line.startsWith("data: "))
          events.push(JSON.parse(line.slice(6)) as Record<string, unknown>);
      }
    },
  } as unknown as ReadableStreamDefaultController<Uint8Array>);
  return events;
}

async function expectPartyRoomError(promise: Promise<unknown>, status: number) {
  await expect(promise).rejects.toMatchObject({ status });
}

describe("room playback anchor store", () => {
  beforeEach(cleanup);

  test("speaker reports are stamped, fanned out, never touch the DB, and clear on skip/jump/host change/end", async () => {
    const hostUser = await makeUser("Host");
    const djUser = await makeUser("Dj");
    const room = await createRoom({
      userId: hostUser.id,
      displayName: "Host",
      defaultJoinRole: "dj",
    });
    const host = { type: "user" as const, userId: hostUser.id };
    const dj = { type: "user" as const, userId: djUser.id };
    await joinRoom({ code: room.code, actor: { ...dj, displayName: "Dj" } });
    const [first, second, third] = await Promise.all([
      makeTrackWithAudio("One"),
      makeTrackWithAudio("Two"),
      makeTrackWithAudio("Three"),
    ]);
    // Empty queue: nothing to anchor.
    await expectPartyRoomError(
      reportPlaybackPosition({
        roomId: room.id,
        actor: host,
        report: { trackId: first!.id, positionMs: 0, playbackRate: 1, isPlaying: true },
      }),
      409,
    );
    for (const track of [first!, second!, third!]) {
      await addTrackToQueue({ roomId: room.id, actor: host, trackId: track.id });
    }
    const events = captureRoomEvents(room.id);
    const before = await prisma.room.findUniqueOrThrow({ where: { id: room.id } });

    const anchor = await reportPlaybackPosition({
      roomId: room.id,
      actor: host,
      report: { trackId: first!.id, positionMs: 12_345.6, playbackRate: 1, isPlaying: true },
      now: 5_000,
    });
    const items = await prisma.roomQueueItem.findMany({
      where: { roomId: room.id },
      orderBy: { position: "asc" },
    });
    expect(anchor).toEqual({
      trackId: first!.id,
      queueItemId: items[0]!.id,
      positionMs: 12_346,
      playbackRate: 1,
      isPlaying: true,
      serverTimeMs: 5_000,
    });
    expect(events).toEqual([{ type: "position", anchor, serverTimeMs: expect.any(Number) }]);

    // An older report that finishes later (stamped before the stored one) is dropped.
    const late = await reportPlaybackPosition({
      roomId: room.id,
      actor: host,
      report: { trackId: first!.id, positionMs: 1, playbackRate: 1, isPlaying: false },
      now: 4_000,
    });
    expect(late).toEqual(anchor);
    expect(events).toHaveLength(1);
    const after = await prisma.room.findUniqueOrThrow({ where: { id: room.id } });
    expect(after.roomVersion).toBe(before.roomVersion);
    expect(after.updatedAt).toEqual(before.updatedAt);

    // Non-speaker and stale track are rejected without publishing.
    await expectPartyRoomError(
      reportPlaybackPosition({
        roomId: room.id,
        actor: dj,
        report: { trackId: first!.id, positionMs: 0, playbackRate: 1, isPlaying: true },
      }),
      403,
    );
    await expectPartyRoomError(
      reportPlaybackPosition({
        roomId: room.id,
        actor: host,
        report: { trackId: second!.id, positionMs: 0, playbackRate: 1, isPlaying: true },
      }),
      409,
    );
    expect(events).toHaveLength(1);

    // Skip clears the old song's anchor.
    await skipNext({ roomId: room.id, actor: host });
    const state = (queueItemId: string, hostId: string | null) => ({
      currentQueueItemId: queueItemId,
      currentHostParticipantId: hostId,
    });
    expect(
      getLiveRoomPlaybackAnchor(room.id, state(items[0]!.id, room.currentHostParticipantId)),
    ).toBeNull();

    // A jump clears it too.
    await reportPlaybackPosition({
      roomId: room.id,
      actor: host,
      report: { trackId: second!.id, positionMs: 1_000, playbackRate: 1, isPlaying: false },
    });
    await skipToIndex({ roomId: room.id, actor: host, index: 2 });
    expect(
      getLiveRoomPlaybackAnchor(room.id, state(items[1]!.id, room.currentHostParticipantId)),
    ).toBeNull();

    // A speaker change clears it even when the song stays.
    await reportPlaybackPosition({
      roomId: room.id,
      actor: host,
      report: { trackId: third!.id, positionMs: 2_000, playbackRate: 1, isPlaying: true },
    });
    expect(
      getLiveRoomPlaybackAnchor(room.id, state(items[2]!.id, room.currentHostParticipantId)),
    ).not.toBeNull();
    const takeover = await becomeHost({
      roomId: room.id,
      actor: dj,
      now: new Date(Date.now() + 120_000),
    });
    expect(
      getLiveRoomPlaybackAnchor(room.id, state(items[2]!.id, room.currentHostParticipantId)),
    ).toBeNull();
    // The old host is no longer the speaker.
    await expectPartyRoomError(
      reportPlaybackPosition({
        roomId: room.id,
        actor: host,
        report: { trackId: third!.id, positionMs: 0, playbackRate: 1, isPlaying: true },
      }),
      403,
    );

    // Ending the room clears it.
    await reportPlaybackPosition({
      roomId: room.id,
      actor: dj,
      report: { trackId: third!.id, positionMs: 0, playbackRate: 1, isPlaying: true },
    });
    await endRoom({ roomId: room.id, actor: dj });
    expect(
      getLiveRoomPlaybackAnchor(room.id, state(items[2]!.id, takeover!.currentHostParticipantId)),
    ).toBeNull();
    await expectPartyRoomError(
      reportPlaybackPosition({
        roomId: room.id,
        actor: dj,
        report: { trackId: third!.id, positionMs: 0, playbackRate: 1, isPlaying: true },
      }),
      410,
    );
  });

  test("rejects malformed reports", () => {
    for (const bad of [
      {},
      { trackId: "t", positionMs: -1, playbackRate: 1, isPlaying: true },
      { trackId: "t", positionMs: Number.NaN, playbackRate: 1, isPlaying: true },
      { trackId: "t", positionMs: "5", playbackRate: 1, isPlaying: true },
      { trackId: "t", positionMs: 5, playbackRate: 0, isPlaying: true },
      { trackId: "t", positionMs: 5, playbackRate: 16.5, isPlaying: true },
      { trackId: "t", positionMs: 5, playbackRate: 1 },
    ]) {
      expect(() => parsePlaybackPositionReport(bad)).toThrow(
        expect.objectContaining({ status: 400 }),
      );
    }
    expect(
      parsePlaybackPositionReport({
        trackId: "t",
        positionMs: 0,
        playbackRate: 16,
        isPlaying: false,
      }),
    ).toEqual({ trackId: "t", positionMs: 0, playbackRate: 16, isPlaying: false });
  });
});
