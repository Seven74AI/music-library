import { remember } from "@epic-web/remember";
import { prisma } from "#app/utils/db.server.ts";
import { ROOM_STATUS } from "./constants.ts";
import { PartyRoomError, requireParticipant, type ParticipantActor } from "./party-room.server.ts";
import { currentQueueItemId, MAX_ROOM_PLAYBACK_RATE } from "./playback-anchor.ts";
import { positionReportRateLimit } from "./rate-limit.server.ts";
import { publishRoomEvent } from "./sse.server.ts";
import { type RoomPlaybackAnchor } from "./types.ts";

/**
 * Room playback anchor store (ADR-047). Process memory only: never written to
 * the DB, never bumps `roomVersion`, lost on restart. Single-machine fan-out,
 * like the SSE connection map.
 */

type StoredAnchor = RoomPlaybackAnchor & {
  /** Seat that reported it. Not sent to clients; a speaker change clears the anchor. */
  speakerParticipantId: string;
};

const anchors = remember("party-room-playback-anchors", () => new Map<string, StoredAnchor>());

/**
 * Last speaker / current item / status each room's snapshots showed, and an
 * epoch bumped whenever that changes. A report that started under an older
 * epoch is dropped, so it cannot restore an anchor reconcile just cleared.
 */
type RoomPointer = { key: string; epoch: number };
const pointers = remember("party-room-playback-pointers", () => new Map<string, RoomPointer>());

function pointerEpoch(roomId: string): number {
  return pointers.get(roomId)?.epoch ?? 0;
}

/** `key` null: the room is gone or ended (its entry is freed; it never reopens). */
function movePointer(roomId: string, key: string | null): void {
  const prev = pointers.get(roomId);
  if (key === null) {
    pointers.delete(roomId);
    return;
  }
  if (prev?.key === key) return;
  pointers.set(roomId, { key, epoch: (prev?.epoch ?? 0) + 1 });
}

/** Delete the stored anchor and tell clients to drop theirs. */
function dropAnchor(roomId: string): void {
  if (!anchors.delete(roomId)) return;
  publishRoomEvent(roomId, { type: "position", anchor: null, serverNowMs: Date.now() });
}

function toPublic({ speakerParticipantId: _speaker, ...anchor }: StoredAnchor): RoomPlaybackAnchor {
  return anchor;
}

export type RoomPlaybackReport = {
  trackId: string;
  positionMs: number;
  playbackRate: number;
  isPlaying: boolean;
};

function parseReport(body: Record<string, unknown>): RoomPlaybackReport {
  const { trackId, positionMs, playbackRate, isPlaying } = body;
  if (typeof trackId !== "string" || trackId.length === 0) {
    throw new PartyRoomError("invalid_body", "trackId is required", 400);
  }
  if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) {
    throw new PartyRoomError("invalid_body", "positionMs must be a non-negative number", 400);
  }
  if (
    typeof playbackRate !== "number" ||
    !Number.isFinite(playbackRate) ||
    playbackRate <= 0 ||
    playbackRate > MAX_ROOM_PLAYBACK_RATE
  ) {
    throw new PartyRoomError("invalid_body", "playbackRate is out of range", 400);
  }
  if (typeof isPlaying !== "boolean") {
    throw new PartyRoomError("invalid_body", "isPlaying must be a boolean", 400);
  }
  return { trackId, positionMs, playbackRate, isPlaying };
}

/**
 * The speaker reports where it is. Only the current Host seat may report.
 * The server stamps its own clock and the room's current queue item, keeps the
 * latest anchor and fans out a `position` SSE event.
 */
export async function reportRoomPlaybackPosition({
  roomId,
  actor,
  body,
  now = Date.now(),
}: {
  roomId: string;
  actor: ParticipantActor;
  body: Record<string, unknown>;
  now?: number;
}): Promise<RoomPlaybackAnchor> {
  const epoch = pointerEpoch(roomId);
  const participant = await requireParticipant(roomId, actor);
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    select: { status: true, currentIndex: true, currentHostParticipantId: true },
  });
  if (!room) throw new PartyRoomError("not_found", "Room not found", 404);
  if (room.status !== ROOM_STATUS.open) {
    throw new PartyRoomError("room_ended", "Room has ended", 410);
  }
  if (room.currentHostParticipantId !== participant.id) {
    throw new PartyRoomError("forbidden", "Only the speaker can report playback", 403);
  }

  const budget = positionReportRateLimit.consume(participant.id, now);
  if (!budget.allowed) {
    throw new PartyRoomError(
      "rate_limited",
      "Too many playback reports",
      429,
      budget.retryAfterSeconds,
    );
  }

  const report = parseReport(body);

  const current = await prisma.roomQueueItem.findFirst({
    where: { roomId, position: room.currentIndex },
    select: { id: true, trackId: true },
  });
  if (!current || current.trackId !== report.trackId) {
    throw new PartyRoomError("conflict", "Reported track is not the current room track", 409);
  }

  // Skip, jump, Become / Reclaim host may have landed while this report
  // awaited. Re-check the speaker and the current row, then write with no
  // await in between, so a late report cannot restore a cleared anchor.
  const latest = await prisma.room.findUnique({
    where: { id: roomId },
    select: {
      status: true,
      currentIndex: true,
      currentHostParticipantId: true,
      queueItems: { where: { id: current.id }, select: { position: true } },
    },
  });
  if (
    !latest ||
    latest.status !== ROOM_STATUS.open ||
    latest.currentHostParticipantId !== participant.id
  ) {
    throw new PartyRoomError("forbidden", "Only the speaker can report playback", 403);
  }
  if (latest.queueItems[0]?.position !== latest.currentIndex || pointerEpoch(roomId) !== epoch) {
    throw new PartyRoomError("conflict", "The room moved on during this report", 409);
  }

  const stored: StoredAnchor = {
    queueItemId: current.id,
    trackId: current.trackId,
    positionMs: report.positionMs,
    playbackRate: report.playbackRate,
    isPlaying: report.isPlaying,
    serverTimeMs: now,
    speakerParticipantId: participant.id,
  };
  anchors.set(roomId, stored);
  const anchor = toPublic(stored);
  publishRoomEvent(roomId, { type: "position", anchor, serverNowMs: now });
  return anchor;
}

export function getRoomPlaybackAnchor(roomId: string): RoomPlaybackAnchor | null {
  const stored = anchors.get(roomId);
  return stored ? toPublic(stored) : null;
}

export function clearRoomPlaybackAnchor(roomId: string): void {
  movePointer(roomId, null);
  dropAnchor(roomId);
}

/**
 * Drop the anchor when the room snapshot no longer matches it: room gone or
 * ended, speaker changed, or the current queue item changed (skip, jump,
 * remove-current). Called wherever a snapshot is emitted. A drop publishes
 * `{ type: "position", anchor: null }`. Returns what is left.
 */
export function reconcileRoomPlaybackAnchor(
  roomId: string,
  snapshot: {
    status: string;
    currentHostParticipantId: string | null;
    currentIndex: number;
    queue: ReadonlyArray<{ id: string; position: number }>;
  } | null,
): RoomPlaybackAnchor | null {
  const itemId = snapshot ? currentQueueItemId(snapshot) : null;
  movePointer(
    roomId,
    snapshot && snapshot.status === ROOM_STATUS.open
      ? `${snapshot.currentHostParticipantId ?? ""}|${itemId ?? ""}`
      : null,
  );
  const stored = anchors.get(roomId);
  if (!stored) return null;
  const stillValid =
    snapshot !== null &&
    snapshot.status === ROOM_STATUS.open &&
    snapshot.currentHostParticipantId === stored.speakerParticipantId &&
    itemId === stored.queueItemId;
  if (!stillValid) {
    dropAnchor(roomId);
    return null;
  }
  return toPublic(stored);
}

/** Test helper — drop every stored anchor. */
export function resetRoomPlaybackAnchors(): void {
  anchors.clear();
  pointers.clear();
}
