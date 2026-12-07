import { findOpenRoomByCode } from "#app/features/party-room/party-room.server.ts";
import {
  parsePlaybackPositionReport,
  reportPlaybackPosition,
} from "#app/features/party-room/playback-anchor.server.ts";
import {
  partyRoomErrorResponse,
  readJsonBody,
  resolveActor,
} from "#app/features/party-room/request.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/$roomCode.position.ts";

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

/** Speaker playback-position report (ADR-047). Memory only; never bumps roomVersion. */
export async function action({
  request,
  params,
}: {
  request: Request;
  params: { roomCode?: string };
}) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const code = params.roomCode?.toUpperCase();
    if (!code) {
      return Response.json({ error: "Room code required" }, { status: 400 });
    }
    const now = Date.now();
    const room = await findOpenRoomByCode(code);
    const actor = await resolveActor(request);
    const report = parsePlaybackPositionReport(await readJsonBody(request));
    const anchor = await reportPlaybackPosition({ roomId: room.id, actor, report, now });
    return Response.json({ anchor });
  } catch (error) {
    return partyRoomErrorResponse(error);
  }
}
