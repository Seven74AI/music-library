import {
  findOpenRoomByCode,
  getRoomSnapshot,
  isRoomEventStreamAuthorized,
  requireParticipant,
} from "#app/features/party-room/party-room.server.ts";
import {
  anchorRoomStateFromSnapshot,
  getLiveRoomPlaybackAnchor,
  positionEvent,
} from "#app/features/party-room/playback-anchor.server.ts";
import { partyRoomErrorResponse, resolveActor } from "#app/features/party-room/request.server.ts";
import {
  encodeSseComment,
  encodeSseData,
  subscribeRoomEvents,
} from "#app/features/party-room/sse.server.ts";

export async function loader({
  request,
  params,
}: {
  request: Request;
  params: { roomCode?: string };
}) {
  try {
    const code = params.roomCode?.toUpperCase();
    if (!code) {
      return Response.json({ error: "Room code required" }, { status: 400 });
    }
    const room = await findOpenRoomByCode(code);
    const actor = await resolveActor(request);
    await requireParticipant(room.id, actor);

    const snapshot = await getRoomSnapshot(room.id);
    // Late joiners get the speaker's position right after the snapshot (ADR-047).
    const anchor = snapshot
      ? getLiveRoomPlaybackAnchor(room.id, anchorRoomStateFromSnapshot(snapshot))
      : null;

    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: (() => void) | undefined;
    const cleanup = () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = undefined;
      unsubscribe?.();
      unsubscribe = undefined;
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encodeSseData({ type: "connected", roomId: room.id }));
        if (snapshot) {
          controller.enqueue(encodeSseData({ type: "room_snapshot", ...snapshot }));
        }
        if (anchor) {
          controller.enqueue(encodeSseData(positionEvent(anchor)));
        }

        unsubscribe = subscribeRoomEvents(room.id, controller);

        heartbeat = setInterval(() => {
          void (async () => {
            try {
              const stillAuthorized = await isRoomEventStreamAuthorized(room.id, actor);
              if (!stillAuthorized) {
                cleanup();
                try {
                  controller.close();
                } catch {
                  // already closed
                }
                return;
              }
              controller.enqueue(encodeSseComment("heartbeat"));
            } catch {
              cleanup();
              try {
                controller.close();
              } catch {
                // already closed
              }
            }
          })();
        }, 15_000);

        request.signal.addEventListener("abort", () => {
          cleanup();
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return partyRoomErrorResponse(error);
  }
}
