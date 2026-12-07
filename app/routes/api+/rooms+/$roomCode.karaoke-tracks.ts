/**
 * Participant-gated list of singable tracks for the karaoke room song picker.
 * Only seats that may add tracks (Host, DJ) can list; adding still goes through
 * the `add_track` queue intent.
 */

import { canAddTracks } from "#app/features/party-room/capabilities.ts";
import { listSingableTracks } from "#app/features/party-room/karaoke-tracks.server.ts";
import {
  resolveRoomParticipantByCode,
  touchParticipant,
} from "#app/features/party-room/participant-seat.server.ts";
import { roomSearchRateLimit } from "#app/features/party-room/rate-limit.server.ts";
import { partyRoomErrorResponse } from "#app/features/party-room/request.server.ts";
import { prisma } from "#app/utils/db.server.ts";

export async function loader({
  request,
  params,
}: {
  request: Request;
  params: { roomCode?: string };
}) {
  const code = params.roomCode?.toUpperCase();
  if (!code) {
    return Response.json({ error: "Room code required", code: "invalid_code" }, { status: 400 });
  }

  let participant;
  try {
    participant = await resolveRoomParticipantByCode(request, code);
  } catch (error) {
    return partyRoomErrorResponse(error);
  }
  if (!participant || participant.roomStatus !== "open") {
    return Response.json(
      { error: "Valid room participant seat required", code: "unauthorized" },
      { status: 401 },
    );
  }

  if (!canAddTracks(participant.role)) {
    return Response.json(
      { error: "Only the Host or a DJ can add tracks", code: "forbidden" },
      { status: 403 },
    );
  }

  const room = await prisma.room.findUnique({
    where: { id: participant.roomId },
    select: { kind: true },
  });
  if (room?.kind !== "karaoke") {
    return Response.json(
      { error: "This is not a karaoke room", code: "not_karaoke_room" },
      { status: 400 },
    );
  }

  const budget = roomSearchRateLimit.consume(participant.id);
  if (!budget.allowed) {
    return Response.json(
      { error: "rate_limited", code: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(budget.retryAfterSeconds) } },
    );
  }

  await touchParticipant(participant.id);

  return Response.json({ tracks: await listSingableTracks() });
}
