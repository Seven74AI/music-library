import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseString } from "set-cookie-parser";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { isTranscodeCompliant, probeVideo } from "#app/features/track-video/transcode.server.ts";
import { KARAOKE_LOCK_TYPE } from "#app/features/karaoke-generation/versions.server.ts";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { acquireLock } from "#app/utils/locks.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { action } from "./upload-video.tsx";

// The real-media tests synthesize video with ffmpeg and probe it with ffprobe,
// and the "reject non-video / HLS" tests rely on ffprobe to identify (and
// reject) the uploaded bytes. Those binaries exist in the app image and on dev
// machines, but not on the CI vitest runner's bare job — so those tests are
// gated on the binaries' availability. The auth/size/404 tests reject before
// the ingest path and run on fake byte buffers, so they always run.
function hasFfmpeg(): boolean {
  for (const bin of ["ffmpeg", "ffprobe"]) {
    try {
      if (spawnSync(bin, ["-version"], { stdio: "ignore" }).status !== 0) return false;
    } catch {
      return false;
    }
  }
  return true;
}

let dir: string;
let compliantMp4!: Buffer;
let webm!: Buffer;

function ffmpegMake(name: string, codecArgs: string[]) {
  const out = join(dir, name);
  const args = [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc=duration=1:size=160x120:rate=10",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1",
    ...codecArgs,
    out,
  ];
  // spawnSync().status is null when the child is killed by a signal (e.g.
  // OOM under CI load) or fails to spawn. Retry once, then fail explicitly.
  let lastFailure = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = spawnSync("ffmpeg", args, { stdio: "ignore" });
    if (r.error) {
      lastFailure = `spawn error: ${r.error.message}`;
    } else if (r.status === null) {
      lastFailure = `killed by signal ${r.signal ?? "unknown"}`;
    } else if (r.status !== 0) {
      lastFailure = `exited with status ${r.status}`;
    } else {
      return readFileSync(out);
    }
  }
  throw new Error(`ffmpeg synthesis of ${name} failed: ${lastFailure}`);
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "upload-video-test-"));
  if (!hasFfmpeg()) return;
  compliantMp4 = ffmpegMake("ok.mp4", [
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
  ]);
  webm = ffmpegMake("src.webm", ["-c:v", "libvpx", "-c:a", "libvorbis"]);
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  delete process.env.VIDEO_UPLOAD_MAX_BYTES;
});

async function createCookie({ curator = true }: { curator?: boolean } = {}) {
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

async function createTrack() {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const service = await prisma.service.upsert({
    where: { name: "local" },
    update: {},
    create: { name: "local", displayName: "Local Upload", baseUrl: "" },
  });
  return prisma.track.create({
    data: {
      title: "Video Track",
      externalId: `upv-${suffix}`,
      service: { connect: { id: service.id } },
      artist: { create: { name: `Artist-${suffix}`, normalizedName: `artist-${suffix}` } },
    },
  });
}

function call(cookie: string | null, form: FormData) {
  return action({
    request: new Request("http://localhost/api/upload-video", {
      method: "POST",
      headers: cookie ? { cookie } : {},
      body: form,
    }),
    params: {},
    context: {},
  } as never);
}

function formFor(trackId: string, bytes: Buffer, name: string, type: string) {
  const form = new FormData();
  form.append("trackId", trackId);
  form.append("videoFile", new File([new Uint8Array(bytes)], name, { type }));
  return form;
}

async function unwrap(result: unknown) {
  const r = result as { data?: unknown; init?: { status?: number } } | Response;
  if (r instanceof Response) return { status: r.status, body: await r.json() };
  return { status: r.init?.status ?? 200, body: r.data };
}

describe("upload-video action (pre-ingest)", () => {
  test("requires authentication", async () => {
    const track = await createTrack();
    await expect(
      call(null, formFor(track.id, Buffer.from("x"), "a.mp4", "video/mp4")),
    ).rejects.toSatisfy(
      (e: unknown) => e instanceof Response && (e.status === 302 || e.status === 401),
    );
  });

  test("refuses a non-curator with 403 before anything is stored", async () => {
    const cookie = await createCookie({ curator: false });
    const track = await createTrack();
    const res = await call(cookie, formFor(track.id, Buffer.from("x"), "a.mp4", "video/mp4")).catch(
      (e: unknown) => e,
    );
    expect(await unwrap(res)).toMatchObject({ status: 403 });
    expect(await prisma.trackVideoFile.count({ where: { trackId: track.id } })).toBe(0);
  });

  test("rejects a file above the size cap with 413 and stores nothing", async () => {
    process.env.VIDEO_UPLOAD_MAX_BYTES = "1000";
    const cookie = await createCookie();
    const track = await createTrack();
    const { status } = await unwrap(
      await call(cookie, formFor(track.id, Buffer.alloc(2000), "big.mp4", "video/mp4")),
    );
    expect(status).toBe(413);
    expect(await prisma.trackVideoFile.count({ where: { trackId: track.id } })).toBe(0);
  }, 60_000);

  test("returns 404 for an unknown track", async () => {
    const cookie = await createCookie();
    const { status } = await unwrap(
      await call(cookie, formFor("does-not-exist", Buffer.from("x"), "a.mp4", "video/mp4")),
    );
    expect(status).toBe(404);
  });
});

describe("upload-video from the karaoke editor (versionId)", () => {
  async function setup(job?: string) {
    const cookie = await createCookie();
    const track = await createTrack();
    const service = await prisma.service.findUniqueOrThrow({ where: { name: "local" } });
    const video = await prisma.trackVideoFile.create({
      data: { trackId: track.id, serviceId: service.id, objectKey: `video/old-${track.id}.mp4` },
    });
    const version = await prisma.trackKaraokeVersion.create({
      data: {
        trackId: track.id,
        language: "en",
        source: "paste",
        lyricsText: "hi",
        lines: "[]",
        status: "ready",
        videoFileId: video.id,
        ...(job ? { generationJob: { create: { status: job } } } : {}),
      },
    });
    return { cookie, track, video, version };
  }

  function formWithVersion(trackId: string, versionId: string) {
    const form = new FormData();
    form.append("trackId", trackId);
    form.append("versionId", versionId);
    form.append("videoFile", new File([new Uint8Array(Buffer.from("x"))], "a.mp4"));
    return form;
  }

  async function expectUntouched(trackId: string, videoId: string, objectKey: string) {
    const row = await prisma.trackVideoFile.findUniqueOrThrow({ where: { trackId } });
    expect(row).toMatchObject({ id: videoId, objectKey });
    expect(await prisma.trackKaraokeVersion.count({ where: { trackId } })).toBe(1);
  }

  test("someone else's edit lock refuses with 409 before the video is touched", async () => {
    const { cookie, track, video, version } = await setup();
    const other = await prisma.user.create({ select: { id: true }, data: createUser() });
    expect(await acquireLock(KARAOKE_LOCK_TYPE, track.id, other.id)).toBeTruthy();
    const { status, body } = await unwrap(
      await call(cookie, formWithVersion(track.id, version.id)),
    );
    expect(status).toBe(409);
    expect(body).toMatchObject({ success: false });
    await expectUntouched(track.id, video.id, video.objectKey);
  });

  test("a running generation job refuses with 409 before the video is touched", async () => {
    const { cookie, track, video, version } = await setup("running");
    const { status } = await unwrap(await call(cookie, formWithVersion(track.id, version.id)));
    expect(status).toBe(409);
    await expectUntouched(track.id, video.id, video.objectKey);
  });

  test("a version of another track or an unknown version is refused", async () => {
    const { cookie, track, video } = await setup();
    const other = await setup();
    const foreign = await unwrap(await call(cookie, formWithVersion(track.id, other.version.id)));
    expect(foreign.status).toBe(400);
    const missing = await unwrap(await call(cookie, formWithVersion(track.id, "nope")));
    expect(missing.status).toBe(404);
    await expectUntouched(track.id, video.id, video.objectKey);
  });
});

describe.skipIf(!hasFfmpeg())("upload-video action (real media)", () => {
  test("accepts a compliant MP4 without transcoding", async () => {
    const cookie = await createCookie();
    const track = await createTrack();
    const { status, body } = await unwrap(
      await call(cookie, formFor(track.id, compliantMp4, "clip.mp4", "video/mp4")),
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, transcoded: false });

    const row = await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } });
    expect(row).toMatchObject({ mimeType: "video/mp4", format: "mp4", fileName: "clip.mp4" });
    expect(row?.objectKey).toMatch(/^video\/tracks\/local\/.+\.mp4$/);
    expect(row?.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(row?.fileSize).toBe(compliantMp4.length);
  }, 60_000);

  test("transcodes a non-compliant source to H.264/AAC MP4", async () => {
    const cookie = await createCookie();
    const track = await createTrack();
    const { status, body } = await unwrap(
      await call(cookie, formFor(track.id, webm, "clip.webm", "video/webm")),
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, transcoded: true });

    const row = await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } });
    expect(row).toMatchObject({ mimeType: "video/mp4", format: "mp4" });
    expect(row?.objectKey.endsWith(".mp4")).toBe(true);
    expect(row?.fileSize).toBeGreaterThan(0);
  }, 90_000);

  test("rejects non-video content with 400", async () => {
    const cookie = await createCookie();
    const track = await createTrack();
    const { status } = await unwrap(
      await call(
        cookie,
        formFor(track.id, Buffer.from("not a video at all"), "x.mp4", "video/mp4"),
      ),
    );
    expect(status).toBe(400);
    expect(await prisma.trackVideoFile.count({ where: { trackId: track.id } })).toBe(0);
  }, 60_000);

  test("rejects an HLS playlist (SSRF guard) with 400", async () => {
    const cookie = await createCookie();
    const track = await createTrack();
    const playlist = Buffer.from(
      "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nhttp://127.0.0.1:9/seg.ts\n#EXT-X-ENDLIST\n",
    );
    const { status } = await unwrap(
      await call(cookie, formFor(track.id, playlist, "x.mp4", "video/mp4")),
    );
    expect(status).toBe(400);
    expect(await prisma.trackVideoFile.count({ where: { trackId: track.id } })).toBe(0);
  }, 60_000);

  test("transcodes an H.264/AAC .mov instead of passing it through", async () => {
    const mov = ffmpegMake("ok.mov", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
    const cookie = await createCookie();
    const track = await createTrack();
    const { status, body } = await unwrap(
      await call(cookie, formFor(track.id, mov, "clip.mov", "video/quicktime")),
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, transcoded: true });
  }, 90_000);

  test("transcodes 10-bit H.264", async () => {
    const tenBit = ffmpegMake("10bit.mp4", [
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p10le",
      "-c:a",
      "aac",
    ]);
    const cookie = await createCookie();
    const track = await createTrack();
    const { status, body } = await unwrap(
      await call(cookie, formFor(track.id, tenBit, "10bit.mp4", "video/mp4")),
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, transcoded: true });
  }, 90_000);

  test("re-upload of different content uses a new storage key", async () => {
    const cookie = await createCookie();
    const track = await createTrack();
    await call(cookie, formFor(track.id, compliantMp4, "a.mp4", "video/mp4"));
    const first = await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } });
    await call(cookie, formFor(track.id, webm, "b.webm", "video/webm"));
    const second = await prisma.trackVideoFile.findUnique({ where: { trackId: track.id } });
    expect(first?.objectKey).toBeTruthy();
    expect(second?.objectKey).not.toBe(first?.objectKey);
  }, 120_000);

  test("probe helper agrees the stored fixture is compliant", async () => {
    const out = join(dir, "ok.mp4");
    expect(isTranscodeCompliant(await probeVideo(out))).toBe(true);
  });
});
