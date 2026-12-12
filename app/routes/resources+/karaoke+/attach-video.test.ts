import { parseString } from "set-cookie-parser";
import { describe, expect, test } from "vitest";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";
import { action as attachVideo } from "./attach-video.tsx";
import { action as saveEdit } from "./save-edit.tsx";

async function createCookie() {
  const user = await prisma.user.create({
    select: { id: true, name: true, username: true },
    data: createUser(),
  });
  const session = await prisma.session.create({
    select: { id: true },
    data: { expirationDate: getSessionExpirationDate(), userId: user.id },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return { cookie: new URLSearchParams({ [parsed.name]: parsed.value }).toString(), user };
}

function post(
  fn: (args: never) => Promise<unknown>,
  cookie: string | null,
  fields: Record<string, string>,
) {
  return fn({
    request: new Request("http://localhost/resources/karaoke/x", {
      method: "POST",
      headers: cookie ? { cookie } : {},
      body: new URLSearchParams(fields),
    }),
    params: {},
    context: {},
  } as never);
}

async function unwrap(result: unknown) {
  const r = result as { data?: any; init?: { status?: number } } | Response;
  if (r instanceof Response) return { status: r.status, body: (await r.json()) as any };
  return { status: r.init?.status ?? 200, body: r.data as any };
}

const LINES = [[{ word: "salut", start: 0, end: 1 }], []];

async function seedVersion(trackId: string, overrides: Record<string, unknown> = {}) {
  return prisma.trackKaraokeVersion.create({
    data: {
      trackId,
      language: "fr",
      source: "paste",
      lyricsText: "salut",
      lines: JSON.stringify(LINES),
      status: "ready",
      ...overrides,
    },
  });
}

async function makeVideo(trackId: string, fileName: string | null = "clip.mp4") {
  const service = await prisma.service.findUniqueOrThrow({ where: { name: "local" } });
  return prisma.trackVideoFile.create({
    data: { trackId, serviceId: service.id, objectKey: `video/${trackId}.mp4`, fileName },
  });
}

const versionCount = (trackId: string) => prisma.trackKaraokeVersion.count({ where: { trackId } });

describe("attach-video", () => {
  test("requires authentication", async () => {
    await expect(
      post(attachVideo as never, null, { versionId: "x", videoFileId: "y" }),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof Response && (e.status === 302 || e.status === 401),
    );
  });

  test("creates a new draft copy with the video and leaves the source untouched", async () => {
    const { cookie, user } = await createCookie();
    const track = await createTrack("T");
    const source = await seedVersion(track.id);
    const video = await makeVideo(track.id);
    const before = await prisma.trackKaraokeVersion.findUnique({ where: { id: source.id } });

    const res = await unwrap(
      await post(attachVideo, cookie, { versionId: source.id, videoFileId: video.id }),
    );
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.versionId).not.toBe(source.id);

    const created = await prisma.trackKaraokeVersion.findUniqueOrThrow({
      where: { id: res.body.versionId },
    });
    expect(created).toMatchObject({
      trackId: track.id,
      language: "fr",
      source: "paste",
      lyricsText: "salut",
      videoFileId: video.id,
      status: "draft",
      createdBy: user.id,
    });
    expect(JSON.parse(created.lines)).toEqual(LINES);
    expect(await prisma.trackKaraokeVersion.findUnique({ where: { id: source.id } })).toEqual(
      before,
    );
  });

  test("refuses bad input, a missing version, a foreign video and a running job, creating nothing", async () => {
    const { cookie } = await createCookie();
    const track = await createTrack("T");
    const other = await createTrack("Other");
    const source = await seedVersion(track.id);
    const video = await makeVideo(track.id);
    const foreign = await makeVideo(other.id);

    const bad = await unwrap(await post(attachVideo, cookie, { versionId: source.id }));
    expect(bad.status).toBe(400);
    expect(bad.body.errors?.videoFileId).toBeDefined();

    const missing = await unwrap(
      await post(attachVideo, cookie, { versionId: "nope", videoFileId: video.id }),
    );
    expect(missing.status).toBe(404);

    for (const videoFileId of ["does-not-exist", foreign.id]) {
      const res = await unwrap(
        await post(attachVideo, cookie, { versionId: source.id, videoFileId }),
      );
      expect(res.status).toBe(400);
    }

    const generating = await seedVersion(track.id, { status: "draft", lines: "[]" });
    await prisma.karaokeGenerationJob.create({
      data: { versionId: generating.id, status: "pending" },
    });
    const running = await unwrap(
      await post(attachVideo, cookie, { versionId: generating.id, videoFileId: video.id }),
    );
    expect(running.status).toBe(409);

    expect(await versionCount(track.id)).toBe(2);
    // No lock taken by refused requests.
    expect(await prisma.editLock.count({ where: { entityId: track.id } })).toBe(0);
  });

  test("a finished generation job does not block it", async () => {
    const { cookie } = await createCookie();
    const track = await createTrack("T");
    const video = await makeVideo(track.id);
    for (const status of ["completed", "failed"]) {
      const source = await seedVersion(track.id, { status: "draft" });
      await prisma.karaokeGenerationJob.create({ data: { versionId: source.id, status } });
      const res = await unwrap(
        await post(attachVideo, cookie, { versionId: source.id, videoFileId: video.id }),
      );
      expect(res.status).toBe(200);
    }
  });

  test("takes the track's edit lock: someone else's lock refuses with 409", async () => {
    const a = await createCookie();
    const b = await createCookie();
    const track = await createTrack("T");
    const source = await seedVersion(track.id);
    const video = await makeVideo(track.id);

    // A takes the lock by saving.
    const saved = await unwrap(
      await post(saveEdit, a.cookie, {
        versionId: source.id,
        text: "salut",
        lines: JSON.stringify(LINES),
      }),
    );
    expect(saved.status).toBe(200);
    const count = await versionCount(track.id);

    const blocked = await unwrap(
      await post(attachVideo, b.cookie, { versionId: source.id, videoFileId: video.id }),
    );
    expect(blocked.status).toBe(409);
    // The refusal names the holder.
    expect(blocked.body.error).toBe(`${a.user.name || a.user.username} is editing this karaoke`);
    expect(await versionCount(track.id)).toBe(count);

    // The holder may still attach.
    const ok = await unwrap(
      await post(attachVideo, a.cookie, { versionId: source.id, videoFileId: video.id }),
    );
    expect(ok.status).toBe(200);
  });
});
