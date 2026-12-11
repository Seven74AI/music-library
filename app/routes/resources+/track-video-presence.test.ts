import { parseString } from "set-cookie-parser";
import { expect, test } from "vitest";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { loader } from "./track-video-presence.tsx";

async function createCookie() {
  const user = await prisma.user.create({ select: { id: true }, data: createUser() });
  const session = await prisma.session.create({
    select: { id: true },
    data: { expirationDate: getSessionExpirationDate(), userId: user.id },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return new URLSearchParams({ [parsed.name]: parsed.value }).toString();
}

async function createTrack(withVideo: boolean) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const service = await prisma.service.upsert({
    where: { name: "local" },
    update: {},
    create: { name: "local", displayName: "Local Upload", baseUrl: "" },
  });
  const track = await prisma.track.create({
    data: {
      title: "V",
      externalId: `presence-${suffix}`,
      service: { connect: { id: service.id } },
      artist: { create: { name: `A-${suffix}`, normalizedName: `a-${suffix}` } },
    },
  });
  if (withVideo) {
    await prisma.trackVideoFile.create({
      data: {
        trackId: track.id,
        serviceId: service.id,
        objectKey: `video/tracks/local/${track.id}.mp4`,
        mimeType: "video/mp4",
      },
    });
  }
  return track;
}

function call(cookie: string | null, trackId: string | null) {
  const url = new URL("http://localhost/resources/track-video-presence");
  if (trackId !== null) url.searchParams.set("trackId", trackId);
  return loader({
    request: new Request(url, { headers: cookie ? { cookie } : {} }),
    params: {},
    context: {},
  } as never) as Promise<Response>;
}

test("presence answers whether a track has a video, only to a signed-in listener, never cached", async () => {
  const withVideo = await createTrack(true);
  const withoutVideo = await createTrack(false);

  await expect(call(null, withVideo.id)).rejects.toSatisfy(
    (error: unknown) => error instanceof Response && (error.status === 302 || error.status === 401),
  );

  const cookie = await createCookie();
  const yes = await call(cookie, withVideo.id);
  expect(yes.status).toBe(200);
  expect(yes.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await yes.json()).toEqual({ hasVideo: true });

  const no = await call(cookie, withoutVideo.id);
  expect(await no.json()).toEqual({ hasVideo: false });

  const unknown = await call(cookie, "no-such-track");
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).toEqual({ hasVideo: false });

  await expect(call(cookie, null)).rejects.toSatisfy(
    (error: unknown) => error instanceof Response && error.status === 400,
  );
});
