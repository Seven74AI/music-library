import { parseString } from "set-cookie-parser";
import { expect, test } from "vitest";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { loader } from "./track-audio-status.tsx";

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

async function createTrack({
  jobStatus,
  withAudio = false,
}: {
  jobStatus: string | null;
  withAudio?: boolean;
}) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const service = await prisma.service.upsert({
    where: { name: "local" },
    update: {},
    create: { name: "local", displayName: "Local Upload", baseUrl: "" },
  });
  const track = await prisma.track.create({
    data: {
      title: "A",
      externalId: `audio-status-${suffix}`,
      service: { connect: { id: service.id } },
      artist: { create: { name: `A-${suffix}`, normalizedName: `a-${suffix}` } },
    },
  });
  if (jobStatus) {
    await prisma.archiveJob.create({ data: { trackId: track.id, status: jobStatus } });
  }
  if (withAudio) {
    await prisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: service.id,
        objectKey: `audio/tracks/local/${track.id}.mp3`,
        mimeType: "audio/mpeg",
      },
    });
  }
  return track;
}

function call(cookie: string | null, trackId: string | null) {
  const url = new URL("http://localhost/resources/track-audio-status");
  if (trackId !== null) url.searchParams.set("trackId", trackId);
  return loader({
    request: new Request(url, { headers: cookie ? { cookie } : {} }),
    params: {},
    context: {},
  } as never) as Promise<Response>;
}

test("audio status says processing only while a job is owed and no file exists, only to a signed-in listener, never cached", async () => {
  const pending = await createTrack({ jobStatus: "pending" });
  const processing = await createTrack({ jobStatus: "processing" });
  const failed = await createTrack({ jobStatus: "failed" });
  const noJob = await createTrack({ jobStatus: null });
  const landed = await createTrack({ jobStatus: "processing", withAudio: true });

  await expect(call(null, pending.id)).rejects.toSatisfy(
    (error: unknown) => error instanceof Response && (error.status === 302 || error.status === 401),
  );

  const cookie = await createCookie();
  const first = await call(cookie, pending.id);
  expect(first.status).toBe(200);
  expect(first.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await first.json()).toEqual({ audioProcessing: true });

  for (const [track, expected] of [
    [processing, true],
    [failed, false],
    [noJob, false],
    [landed, false],
  ] as const) {
    expect(await (await call(cookie, track.id)).json()).toEqual({ audioProcessing: expected });
  }

  const unknown = await call(cookie, "no-such-track");
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).toEqual({ audioProcessing: false });

  await expect(call(cookie, null)).rejects.toSatisfy(
    (error: unknown) => error instanceof Response && error.status === 400,
  );
});
