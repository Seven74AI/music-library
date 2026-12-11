import { parseString } from "set-cookie-parser";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";

const mocks = vi.hoisted(() => ({ fetchYoutubeVideo: vi.fn(), ingest: vi.fn() }));
vi.mock("#app/features/track-video/youtube-video.server.ts", () => ({
  fetchYoutubeVideo: mocks.fetchYoutubeVideo,
}));
vi.mock("#app/features/track-video/ingest-video.server.ts", async (orig) => ({
  ...(await orig<typeof import("#app/features/track-video/ingest-video.server.ts")>()),
  ingestTrackVideoFromPath: mocks.ingest,
}));

import { action } from "./$trackId.attach-video-youtube.tsx";

beforeEach(() => {
  mocks.fetchYoutubeVideo.mockReset();
  mocks.ingest.mockReset();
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

function call(cookie: string, trackId: string, url: string) {
  return action({
    request: new Request(`http://localhost/resources/tracks/${trackId}/attach-video-youtube`, {
      method: "POST",
      headers: { cookie },
      body: new URLSearchParams({ url }),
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

const GOOD_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

describe("track attach-video-youtube", () => {
  test("a non-curator is refused with 403 before any fetch", async () => {
    const cookie = await createCookie({ curator: false });
    const track = await createTrack("T");
    expect((await unwrap(await call(cookie, track.id, GOOD_URL))).status).toBe(403);
    expect(mocks.fetchYoutubeVideo).not.toHaveBeenCalled();
    expect(mocks.ingest).not.toHaveBeenCalled();
  });

  test("a curator attaches the track's video by URL from the route param", async () => {
    const cookie = await createCookie({ curator: true });
    const track = await createTrack("T");

    const unsafe = await unwrap(await call(cookie, track.id, "https://evil.com/watch?v=x"));
    expect(unsafe.status).toBe(400);
    expect((await unwrap(await call(cookie, "nope", GOOD_URL))).status).toBe(404);
    expect(mocks.fetchYoutubeVideo).not.toHaveBeenCalled();

    mocks.fetchYoutubeVideo.mockImplementation(
      async (_url: string, opts: { outputDir: string }) => ({
        ok: true,
        filePath: `${opts.outputDir}/v.mp4`,
      }),
    );
    mocks.ingest.mockResolvedValue({
      videoFile: { id: "vf1", trackId: track.id, format: "mp4", fileSize: 10 },
      transcoded: false,
    });
    const { status, body } = await unwrap(await call(cookie, track.id, GOOD_URL));
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, videoFile: { id: "vf1", trackId: track.id } });
    expect(mocks.fetchYoutubeVideo).toHaveBeenCalledWith(GOOD_URL, expect.anything());
    expect(mocks.ingest).toHaveBeenCalledWith(expect.objectContaining({ trackId: track.id }));
  });
});
