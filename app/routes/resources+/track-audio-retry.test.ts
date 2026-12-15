import { parseString } from "set-cookie-parser";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { action } from "./track-audio-retry.tsx";

const { mockScheduleQueueTick } = vi.hoisted(() => ({ mockScheduleQueueTick: vi.fn() }));
vi.mock("#app/features/audio-archive/worker.server.ts", () => ({
  scheduleQueueTick: mockScheduleQueueTick,
}));

let archiveEnabledBefore: string | undefined;
beforeEach(() => {
  mockScheduleQueueTick.mockClear();
  archiveEnabledBefore = process.env.AUDIO_ARCHIVE_ENABLED;
  process.env.AUDIO_ARCHIVE_ENABLED = "true";
});
afterEach(() => {
  if (archiveEnabledBefore === undefined) delete process.env.AUDIO_ARCHIVE_ENABLED;
  else process.env.AUDIO_ARCHIVE_ENABLED = archiveEnabledBefore;
});

async function createListener() {
  const user = await prisma.user.create({ select: { id: true }, data: createUser() });
  const session = await prisma.session.create({
    select: { id: true },
    data: { expirationDate: getSessionExpirationDate(), userId: user.id },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return {
    userId: user.id,
    cookie: new URLSearchParams({ [parsed.name]: parsed.value }).toString(),
  };
}

const TWO_HOURS_AGO = () => new Date(Date.now() - 2 * 60 * 60_000);

async function createTrack(
  jobStatus: string | null,
  {
    priority = false,
    // By default the worker's last attempt was moments ago: the download has just failed.
    lastAttemptAt = new Date(),
    listenerRetryAt = null,
    errorHistory = '[{"category":"VIDEO_UNAVAILABLE"}]',
  }: {
    priority?: boolean;
    lastAttemptAt?: Date | null;
    listenerRetryAt?: Date | null;
    errorHistory?: string;
  } = {},
) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const service = await prisma.service.upsert({
    where: { name: "local" },
    update: {},
    create: { name: "local", displayName: "Local Upload", baseUrl: "" },
  });
  const track = await prisma.track.create({
    data: {
      title: "A",
      externalId: `audio-retry-${suffix}`,
      service: { connect: { id: service.id } },
      artist: { create: { name: `A-${suffix}`, normalizedName: `a-${suffix}` } },
    },
  });
  if (jobStatus) {
    await prisma.archiveJob.create({
      data: {
        trackId: track.id,
        status: jobStatus,
        priority,
        retryCount: 5,
        lastAttemptAt,
        listenerRetryAt,
        nextAttemptAt: new Date(Date.now() + 60_000),
        errorHistory,
      },
    });
  }
  return track;
}

function call(cookie: string | null, trackId: string | null, method = "POST") {
  const body = new FormData();
  if (trackId !== null) body.set("trackId", trackId);
  return action({
    request: new Request("http://localhost/resources/track-audio-retry", {
      method,
      headers: cookie ? { cookie } : {},
      body: method === "GET" ? undefined : body,
    }),
    params: {},
    context: {},
  } as never) as Promise<Response>;
}

const job = (trackId: string) =>
  prisma.archiveJob.findUniqueOrThrow({
    where: { trackId },
    select: {
      status: true,
      retryCount: true,
      nextAttemptAt: true,
      errorHistory: true,
      priority: true,
      listenerRetryAt: true,
    },
  });

test("a listener retries a download that has just failed, once; the job is queued again without jumping the queue", async () => {
  const { userId, cookie } = await createListener();
  const failed = await createTrack("failed");
  const prioritised = await createTrack("failed", { priority: true, lastAttemptAt: null });
  await prisma.userTrack.createMany({
    data: [
      { userId, trackId: failed.id },
      { userId, trackId: prioritised.id },
    ],
  });

  const res = await call(cookie, failed.id);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "retried" });
  expect(await job(failed.id)).toEqual({
    status: "pending",
    retryCount: 0,
    nextAttemptAt: null,
    errorHistory: "[]",
    priority: false,
    listenerRetryAt: expect.any(Date),
  });
  expect(mockScheduleQueueTick).toHaveBeenCalledTimes(1);

  // A second click (or a second listener) after the reset finds nothing to retry.
  mockScheduleQueueTick.mockClear();
  expect((await call(cookie, failed.id)).status).toBe(409);
  expect(mockScheduleQueueTick).not.toHaveBeenCalled();

  // The retried download fails again: no second listener retry within the hour, then one after.
  await prisma.archiveJob.update({
    where: { trackId: failed.id },
    data: { status: "failed", lastAttemptAt: new Date(), errorHistory: '[{"category":"NETWORK"}]' },
  });
  expect((await call(cookie, failed.id)).status).toBe(409);
  expect(await job(failed.id)).toMatchObject({ status: "failed" });
  await prisma.archiveJob.update({
    where: { trackId: failed.id },
    data: { listenerRetryAt: TWO_HOURS_AGO() },
  });
  expect((await call(cookie, failed.id)).status).toBe(200);
  expect(mockScheduleQueueTick).toHaveBeenCalledTimes(1);

  // Priority is kept as it was, never raised or cleared.
  expect((await call(cookie, prioritised.id)).status).toBe(200);
  expect(await job(prioritised.id)).toMatchObject({ status: "pending", priority: true });
});

test("retry is refused unless the track is in the caller's active library and its job failed; nothing changes and no tick is scheduled", async () => {
  await expect(call(null, "any")).rejects.toSatisfy(
    (error: unknown) => error instanceof Response && error.status === 302,
  );

  const { userId, cookie } = await createListener();
  const notInLibrary = await createTrack("failed");
  const inactive = await createTrack("failed");
  const softDeleted = await createTrack("failed");
  await prisma.userTrack.createMany({
    data: [
      { userId, trackId: inactive.id, isActive: false },
      { userId, trackId: softDeleted.id, deletedAt: new Date() },
    ],
  });
  for (const track of [notInLibrary, inactive, softDeleted]) {
    expect((await call(cookie, track.id)).status).toBe(403);
    expect(await job(track.id)).toMatchObject({ status: "failed", retryCount: 5 });
  }

  const owed = await Promise.all(
    (["pending", "processing", "completed"] as const).map((status) => createTrack(status)),
  );
  const noJob = await createTrack(null);
  await prisma.userTrack.createMany({
    data: [...owed, noJob].map((track) => ({ userId, trackId: track.id })),
  });
  for (const track of owed) {
    const before = await job(track.id);
    expect((await call(cookie, track.id)).status).toBe(409);
    expect(await job(track.id)).toEqual(before);
  }
  expect((await call(cookie, noJob.id)).status).toBe(409);

  expect((await call(cookie, null)).status).toBe(400);
  expect((await call(cookie, notInLibrary.id, "PUT")).status).toBe(405);
  expect(mockScheduleQueueTick).not.toHaveBeenCalled();
});

test("a failed download is not retried within an hour of a listener's retry, after an auth or cookie failure, or with downloads switched off", async () => {
  const { userId, cookie } = await createListener();
  const recent = await createTrack("failed", {
    lastAttemptAt: TWO_HOURS_AGO(),
    listenerRetryAt: new Date(Date.now() - 5 * 60_000),
  });
  const auth = await createTrack("failed", { errorHistory: '[{"category":"AUTH"}]' });
  const cookieExpired = await createTrack("failed", {
    errorHistory: '[{"category":"NETWORK"},{"category":"COOKIE_EXPIRED"}]',
  });
  const eligible = await createTrack("failed");
  await prisma.userTrack.createMany({
    data: [recent, auth, cookieExpired, eligible].map((track) => ({ userId, trackId: track.id })),
  });

  for (const track of [recent, auth, cookieExpired]) {
    const before = await job(track.id);
    expect((await call(cookie, track.id)).status).toBe(409);
    expect(await job(track.id)).toEqual(before);
  }

  process.env.AUDIO_ARCHIVE_ENABLED = "false";
  const before = await job(eligible.id);
  expect((await call(cookie, eligible.id)).status).toBe(409);
  expect(await job(eligible.id)).toEqual(before);
  expect(mockScheduleQueueTick).not.toHaveBeenCalled();

  // The same job is retried once downloads are back on.
  process.env.AUDIO_ARCHIVE_ENABLED = "true";
  expect((await call(cookie, eligible.id)).status).toBe(200);
  expect(mockScheduleQueueTick).toHaveBeenCalledTimes(1);
});
