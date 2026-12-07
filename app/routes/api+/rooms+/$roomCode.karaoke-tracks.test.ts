import { parseString } from "set-cookie-parser";
import { beforeEach, describe, expect, test } from "vitest";
import {
  createGuestToken,
  hashGuestToken,
  serializeGuestTokenCookie,
} from "#app/features/party-room/guest-token.server.ts";
import { createRoom } from "#app/features/party-room/party-room.server.ts";
import {
  resetPartyRoomRateLimits,
  roomSearchRateLimit,
} from "#app/features/party-room/rate-limit.server.ts";
import { loader } from "#app/routes/api+/rooms+/$roomCode.karaoke-tracks.ts";
import { prisma } from "#app/utils/db.server.ts";
import { createKaraokeTrack, createUserWithCookie } from "#tests/karaoke-fixtures.ts";

async function seatGuest(roomId: string, role: "listener" | "dj") {
  const rawToken = createGuestToken();
  await prisma.roomParticipant.create({
    data: { roomId, displayName: `Guest ${role}`, role, guestTokenHash: hashGuestToken(rawToken) },
  });
  const parsed = parseString(await serializeGuestTokenCookie(rawToken))!;
  return `${parsed.name}=${parsed.value}`;
}

function list(code: string, cookie: string | null) {
  return loader({
    request: new Request(`http://localhost/api/rooms/${code}/karaoke-tracks`, {
      headers: cookie ? { cookie } : {},
    }),
    params: { roomCode: code },
  });
}

describe("GET /api/rooms/:code/karaoke-tracks", () => {
  beforeEach(() => resetPartyRoomRateLimits());

  test("Host and DJ of a karaoke room list singable tracks; listeners and strangers cannot", async () => {
    const { user, cookie: hostCookie } = await createUserWithCookie();
    const room = await createRoom({ userId: user.id, displayName: "Host", kind: "karaoke" });
    const ready = await createKaraokeTrack("Picker ready", { version: { status: "ready" } });
    const draft = await createKaraokeTrack("Picker draft", { version: { status: "draft" } });

    const hostRes = await list(room.code, hostCookie);
    expect(hostRes.status).toBe(200);
    const { tracks } = (await hostRes.json()) as { tracks: Array<{ id: string; title: string }> };
    const ids = tracks.map((t) => t.id);
    expect(ids).toContain(ready.id);
    expect(ids).not.toContain(draft.id);
    expect(tracks.find((t) => t.id === ready.id)).toMatchObject({ title: "Picker ready" });

    const djRes = await list(room.code, await seatGuest(room.id, "dj"));
    expect(djRes.status).toBe(200);

    const listenerRes = await list(room.code, await seatGuest(room.id, "listener"));
    expect(listenerRes.status).toBe(403);
    expect(await listenerRes.json()).toMatchObject({ code: "forbidden" });

    const strangerRes = await list(room.code, null);
    expect(strangerRes.status).toBe(401);
  });

  test("a party room that is not a karaoke room answers not_karaoke_room", async () => {
    const { user, cookie } = await createUserWithCookie();
    const room = await createRoom({ userId: user.id, displayName: "Host", kind: "party" });
    const res = await list(room.code, cookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "not_karaoke_room" });
  });

  test("shares the room search budget per participant", async () => {
    const { user, cookie } = await createUserWithCookie();
    const room = await createRoom({ userId: user.id, displayName: "Host", kind: "karaoke" });
    const host = await prisma.roomParticipant.findFirstOrThrow({
      where: { roomId: room.id, userId: user.id },
    });
    while (roomSearchRateLimit.consume(host.id).allowed) {
      // drain the budget
    }
    const res = await list(room.code, cookie);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(await res.json()).toMatchObject({ code: "rate_limited" });
  });
});
