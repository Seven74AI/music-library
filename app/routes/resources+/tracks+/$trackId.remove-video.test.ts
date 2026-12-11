import { parseString } from "set-cookie-parser";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";

const mocks = vi.hoisted(() => ({ cleanup: vi.fn() }));
vi.mock("#app/features/track-video/video-cleanup.server.ts", () => ({
  deleteUnreferencedVideoObjectKeys: mocks.cleanup,
}));

import { action } from "./$trackId.remove-video.tsx";

beforeEach(() => {
  mocks.cleanup.mockReset();
  mocks.cleanup.mockResolvedValue(undefined);
});

async function createCookie({ curator }: { curator: boolean }) {
  const user = await prisma.user.create({
    select: { id: true },
    data: { ...createUser(), ...(curator ? { roles: { connect: { name: "curator" } } } : {}) },
  });
  const session = await prisma.session.create({
    select: { id: true },
    data: { expirationDate: getSessionExpirationDate(), userId: user.id },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return new URLSearchParams({ [parsed.name]: parsed.value }).toString();
}

function call(cookie: string, trackId: string) {
  return action({
    request: new Request(`http://localhost/resources/tracks/${trackId}/remove-video`, {
      method: "POST",
      headers: { cookie },
    }),
    params: { trackId },
    context: {},
  } as never).catch((e: unknown) => e);
}

async function unwrap(result: unknown) {
  const r = result as { data?: any; init?: { status?: number } } | Response;
  if (r instanceof Response) return { status: r.status, body: (await r.json()) as any };
  return { status: r.init?.status ?? 200, body: r.data as any };
}

async function trackWithVideo() {
  const track = await createTrack("T");
  const service = await prisma.service.findUniqueOrThrow({ where: { name: "local" } });
  const video = await prisma.trackVideoFile.create({
    data: {
      trackId: track.id,
      serviceId: service.id,
      objectKey: `video/tracks/local/${track.id}.mp4`,
    },
  });
  return { track, video };
}

describe("remove-video", () => {
  test("a non-curator is refused with 403 and the video stays", async () => {
    const cookie = await createCookie({ curator: false });
    const { track } = await trackWithVideo();
    expect((await unwrap(await call(cookie, track.id))).status).toBe(403);
    expect(await prisma.trackVideoFile.count({ where: { trackId: track.id } })).toBe(1);
    expect(mocks.cleanup).not.toHaveBeenCalled();
  });

  test("a curator removes the row, then cleans up the stored object by its key", async () => {
    const cookie = await createCookie({ curator: true });
    const { track, video } = await trackWithVideo();
    const { status, body } = await unwrap(await call(cookie, track.id));
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
    expect(await prisma.trackVideoFile.count({ where: { trackId: track.id } })).toBe(0);
    expect(mocks.cleanup).toHaveBeenCalledWith([video.objectKey]);

    mocks.cleanup.mockClear();
    const again = await unwrap(await call(cookie, track.id));
    expect(again.status).toBe(404);
    expect(again.body).toMatchObject({ success: false });
    expect(mocks.cleanup).not.toHaveBeenCalled();
  });
});
