import { remember } from "@epic-web/remember";
import { prisma } from "#app/utils/db.server.ts";
import { ROOM_STATUS } from "./constants.ts";
import { PartyRoomError, requireParticipant, type ParticipantActor } from "./party-room.server.ts";
import { MAX_ROOM_PLAYBACK_RATE } from "./playback-anchor.ts";
import { playbackPositionRateLimit } from "./rate-limit.server.ts";
import { publishRoomEvent } from "./sse.server.ts";
import { type RoomPlaybackAnchor } from "./types.ts";

/**
 * Latest speaker playback anchor per room (ADR-047). Process memory only:
 * no DB write, no `roomVersion` bump, gone on restart, single machine.
 */
type StoredAnchor = { anchor: RoomPlaybackAnchor; speakerParticipantId: string };

const anchors = remember("party-room-playback-anchors", () => new Map<string, StoredAnchor>());

export type PlaybackPositionReport = {
  trackId: string;
  positionMs: number;
  playbackRate: number;
  isPlaying: boolean;
};

/** Validate an untrusted report body; throws 400 `invalid_body`. */
export function parsePlaybackPositionReport(body: Record<string, unknown>): PlaybackPositionReport {
  const { trackId, positionMs, playbackRate, isPlaying } = body;
  if (typeof trackId !== "string" || trackId.length === 0) {
    throw new PartyRoomError("invalid_body", "trackId required", 400);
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
    throw new PartyRoomError("invalid_body", "playbackRate out of range", 400);
  }
  if (typeof isPlaying !== "boolean") {
    throw new PartyRoomError("invalid_body", "isPlaying must be a boolean", 400);
  }
  return { trackId, positionMs, playbackRate, isPlaying };
}

/**
 * Store and fan out the speaker's position. Only the current Host (the
 * speaker device) may report, and only for the track at `currentIndex`.
 */
export async function reportPlaybackPosition({
  roomId,
  actor,
  report,
  now = Date.now(),
}: {
  roomId: string;
  actor: ParticipantActor;
  report: PlaybackPositionReport;
  now?: number;
}): Promise<RoomPlaybackAnchor> {
  const room = await prisma.room.findUnique({
    where: { id: roomId },
    select: { status: true, currentIndex: true, currentHostParticipantId: true },
  });
  if (!room) throw new PartyRoomError("not_found", "Room not found", 404);
  if (room.status !== ROOM_STATUS.open) {
    throw new PartyRoomError("room_ended", "Room has ended", 410);
  }
  const participant = await requireParticipant(roomId, actor);
  if (participant.id !== room.currentHostParticipantId) {
    throw new PartyRoomError("forbidden", "Only the speaker may report playback position", 403);
  }

  const budget = playbackPositionRateLimit.consume(participant.id, now);
  if (!budget.allowed) {
    throw new PartyRoomError(
      "rate_limited",
      "Too many position reports",
      429,
      budget.retryAfterSeconds,
    );
  }

  const current = await prisma.roomQueueItem.findFirst({
    where: { roomId },
    orderBy: { position: "asc" },
    skip: room.currentIndex,
    select: { id: true, trackId: true },
  });
  if (!current || current.trackId !== report.trackId) {
    throw new PartyRoomError("conflict", "Reported track is not the current song", 409);
  }

  const anchor: RoomPlaybackAnchor = {
    trackId: current.trackId,
    queueItemId: current.id,
    positionMs: Math.round(report.positionMs),
    playbackRate: report.playbackRate,
    isPlaying: report.isPlaying,
    serverTimeMs: now,
  };
  // An older report that was still in flight must not overwrite a newer one
  // (e.g. a playing heartbeat landing after the pause report).
  const stored = anchors.get(roomId);
  if (stored && stored.anchor.serverTimeMs > now) return stored.anchor;
  anchors.set(roomId, { anchor, speakerParticipantId: participant.id });
  publishRoomEvent(roomId, positionEvent(anchor));
  return anchor;
}

/**
 * SSE envelope. `serverTimeMs` is the send time, so a replayed anchor (whose
 * own stamp may be seconds old) still gives clients a fresh clock sample.
 */
export function positionEvent(anchor: RoomPlaybackAnchor) {
  return { type: "position" as const, anchor, serverTimeMs: Date.now() };
}

type AnchorRoomState = {
  currentQueueItemId: string | null;
  currentHostParticipantId: string | null;
};

/** The stored anchor if it still describes the current item and speaker; drops a stale one. */
export function getLiveRoomPlaybackAnchor(
  roomId: string,
  state: AnchorRoomState,
): RoomPlaybackAnchor | null {
  const stored = anchors.get(roomId);
  if (!stored) return null;
  if (
    !state.currentQueueItemId ||
    stored.anchor.queueItemId !== state.currentQueueItemId ||
    stored.speakerParticipantId !== state.currentHostParticipantId
  ) {
    anchors.delete(roomId);
    return null;
  }
  return stored.anchor;
}

/** Room state an anchor depends on, from a server room snapshot. */
export function anchorRoomStateFromSnapshot(snapshot: {
  status: string;
  currentIndex: number;
  currentHostParticipantId: string | null;
  queue: Array<{ id: string }>;
}): AnchorRoomState {
  return {
    currentQueueItemId:
      snapshot.status === ROOM_STATUS.open
        ? (snapshot.queue[snapshot.currentIndex]?.id ?? null)
        : null,
    currentHostParticipantId: snapshot.currentHostParticipantId,
  };
}

/**
 * Called by the snapshot emitters: clears the anchor after a track change,
 * skip, jump, removal of the current row, room end or speaker change.
 */
export function reconcileRoomPlaybackAnchor(
  roomId: string,
  snapshot: Parameters<typeof anchorRoomStateFromSnapshot>[0],
): void {
  getLiveRoomPlaybackAnchor(roomId, anchorRoomStateFromSnapshot(snapshot));
}

export function clearRoomPlaybackAnchor(roomId: string): void {
  anchors.delete(roomId);
}

/** Test helper — drop every stored anchor. */
export function resetRoomPlaybackAnchors(): void {
  anchors.clear();
}
