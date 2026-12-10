import { beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { POSITION_REPORT_RATE_PER_MIN } from "./constants.ts";
import { becomeHost, createRoom, endRoom, joinRoom, PartyRoomError } from "./party-room.server.ts";
import {
  getRoomPlaybackAnchor,
  reportRoomPlaybackPosition,
  resetRoomPlaybackAnchors,
} from "./playback-anchor.server.ts";
import { addTrackToQueue, setTransport, skipNext } from "./queue.server.ts";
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

/** Room with a host, a listener and two queued tracks; pointer on the first. */
async function setupRoom() {
  const hostUser = await makeUser("Host");
  const guestUser = await makeUser("Guest");
  const room = await createRoom({ userId: hostUser.id, displayName: "Host" });
  await joinRoom({
    code: room.code,
    actor: { type: "user", userId: guestUser.id, displayName: "Guest" },
  });
  const host = { type: "user" as const, userId: hostUser.id };
  const guest = { type: "user" as const, userId: guestUser.id };
  const first = await makeTrackWithAudio("First");
  const second = await makeTrackWithAudio("Second");
  await addTrackToQueue({ roomId: room.id, actor: host, trackId: first.id });
  await addTrackToQueue({ roomId: room.id, actor: host, trackId: second.id });
  return { room, host, guest, first, second };
}

function captureRoomEvents(roomId: string) {
  const events: Array<Record<string, unknown>> = [];
  const decoder = new TextDecoder();
  subscribeRoomEvents(roomId, {
    enqueue(chunk: Uint8Array) {
      const text = decoder.decode(chunk).replace(/^data: /, "");
      events.push(JSON.parse(text) as Record<string, unknown>);
    },
  } as unknown as ReadableStreamDefaultController<Uint8Array>);
  return events;
}

async function expectPartyRoomError(promise: Promise<unknown>, status: number) {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(PartyRoomError);
  expect((error as PartyRoomError).status).toBe(status);
}

const roomVersionOf = async (roomId: string) =>
  (await prisma.room.findUniqueOrThrow({ where: { id: roomId } })).roomVersion;

describe("room playback anchor store", () => {
  beforeEach(cleanup);

  test("only the speaker reports the current track; the anchor follows item and speaker changes", async () => {
    const { room, host, guest, first, second } = await setupRoom();
    const events = captureRoomEvents(room.id);
    const report = { trackId: first.id, positionMs: 12_000, playbackRate: 1, isPlaying: true };

    // Not the speaker.
    await expectPartyRoomError(
      reportRoomPlaybackPosition({ roomId: room.id, actor: guest, body: report }),
      403,
    );
    // Stale track (not the current item).
    await expectPartyRoomError(
      reportRoomPlaybackPosition({
        roomId: room.id,
        actor: host,
        body: { ...report, trackId: second.id },
      }),
      409,
    );
    // Bad bodies.
    for (const bad of [
      { ...report, positionMs: -1 },
      { ...report, positionMs: Number.NaN },
      { ...report, playbackRate: 0 },
      { ...report, playbackRate: 17 },
      { ...report, isPlaying: "true" },
      { positionMs: 1, playbackRate: 1, isPlaying: true },
    ]) {
      await expectPartyRoomError(
        reportRoomPlaybackPosition({ roomId: room.id, actor: host, body: bad }),
        400,
      );
    }
    expect(getRoomPlaybackAnchor(room.id)).toBeNull();
    expect(events.filter((e) => e.type === "position")).toHaveLength(0);

    const versionBefore = await roomVersionOf(room.id);
    const now = Date.now();
    const anchor = await reportRoomPlaybackPosition({
      roomId: room.id,
      actor: host,
      body: report,
      now,
    });
    const firstItem = await prisma.roomQueueItem.findFirstOrThrow({
      where: { roomId: room.id, position: 0 },
    });
    expect(anchor).toEqual({
      queueItemId: firstItem.id,
      trackId: first.id,
      positionMs: 12_000,
      playbackRate: 1,
      isPlaying: true,
      serverTimeMs: now,
    });
    expect(getRoomPlaybackAnchor(room.id)).toEqual(anchor);
    expect(events.filter((e) => e.type === "position")).toEqual([
      { type: "position", anchor, serverNowMs: now },
    ]);
    // Ephemeral: no roomVersion bump, and the speaker seat is not leaked.
    expect(await roomVersionOf(room.id)).toBe(versionBefore);
    expect(anchor).not.toHaveProperty("speakerParticipantId");

    // Pausing the room keeps the same item, so the anchor stays.
    await setTransport({ roomId: room.id, actor: host, isPlaying: false });
    expect(getRoomPlaybackAnchor(room.id)).toEqual(anchor);

    // Skip changes the current item: the anchor is cleared.
    await skipNext({ roomId: room.id, actor: host });
    expect(getRoomPlaybackAnchor(room.id)).toBeNull();

    // A report for the new item is accepted; a takeover clears it.
    await reportRoomPlaybackPosition({
      roomId: room.id,
      actor: host,
      body: { ...report, trackId: second.id, positionMs: 0 },
    });
    expect(getRoomPlaybackAnchor(room.id)?.trackId).toBe(second.id);
    await becomeHost({ roomId: room.id, actor: guest, now: new Date(Date.now() + 60_000) });
    expect(getRoomPlaybackAnchor(room.id)).toBeNull();
    // The old speaker can no longer report.
    await expectPartyRoomError(
      reportRoomPlaybackPosition({
        roomId: room.id,
        actor: host,
        body: { ...report, trackId: second.id },
      }),
      403,
    );

    // The new speaker reports; ending the room clears it.
    await reportRoomPlaybackPosition({
      roomId: room.id,
      actor: guest,
      body: { ...report, trackId: second.id },
    });
    expect(getRoomPlaybackAnchor(room.id)).not.toBeNull();
    await endRoom({ roomId: room.id, actor: guest });
    expect(getRoomPlaybackAnchor(room.id)).toBeNull();
  });

  test("an in-flight report cannot restore an anchor cleared by skip or takeover", async () => {
    const { room, host, guest, first, second } = await setupRoom();
    const events = captureRoomEvents(room.id);
    const report = { trackId: first.id, positionMs: 12_000, playbackRate: 1, isPlaying: true };

    // A live anchor, then a report that is mid-flight when another request
    // lands: the report has read the current row, the other request then
    // reconciles, and only then would the report write.
    async function reportRacing(body: typeof report, other: () => Promise<unknown>) {
      const findFirst = prisma.roomQueueItem.findFirst.bind(prisma.roomQueueItem);
      const spy = vi.spyOn(prisma.roomQueueItem, "findFirst").mockImplementationOnce((async (
        args: Parameters<typeof findFirst>[0],
      ) => {
        const row = await findFirst(args);
        spy.mockRestore();
        await other();
        return row;
      }) as unknown as typeof prisma.roomQueueItem.findFirst);
      try {
        return await reportRoomPlaybackPosition({ roomId: room.id, actor: host, body });
      } finally {
        spy.mockRestore();
      }
    }

    await reportRoomPlaybackPosition({ roomId: room.id, actor: host, body: report });
    events.length = 0;
    await expectPartyRoomError(
      reportRacing(report, () => skipNext({ roomId: room.id, actor: host })),
      409,
    );
    expect(getRoomPlaybackAnchor(room.id)).toBeNull();
    // The clear went out and no stale position followed it.
    const positions = events.filter((e) => e.type === "position");
    expect(positions).toEqual([
      { type: "position", anchor: null, serverNowMs: expect.any(Number) },
    ]);

    // Same for a takeover, which keeps the current item.
    const onSecond = { ...report, trackId: second.id };
    await reportRoomPlaybackPosition({ roomId: room.id, actor: host, body: onSecond });
    events.length = 0;
    await expectPartyRoomError(
      reportRacing(onSecond, () =>
        becomeHost({ roomId: room.id, actor: guest, now: new Date(Date.now() + 60_000) }),
      ),
      403,
    );
    expect(getRoomPlaybackAnchor(room.id)).toBeNull();
    expect(events.filter((e) => e.type === "position")).toEqual([
      { type: "position", anchor: null, serverNowMs: expect.any(Number) },
    ]);
  });

  test("a burst of reports past the per-minute budget is rate limited", async () => {
    const { room, host, first } = await setupRoom();
    const body = { trackId: first.id, positionMs: 0, playbackRate: 1, isPlaying: true };
    const now = Date.now();
    for (let i = 0; i < POSITION_REPORT_RATE_PER_MIN; i++) {
      await reportRoomPlaybackPosition({ roomId: room.id, actor: host, body, now });
    }
    await expectPartyRoomError(
      reportRoomPlaybackPosition({ roomId: room.id, actor: host, body, now }),
      429,
    );
    // The next window accepts reports again.
    await reportRoomPlaybackPosition({ roomId: room.id, actor: host, body, now: now + 61_000 });
  });
});
