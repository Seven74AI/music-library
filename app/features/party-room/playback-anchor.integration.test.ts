/**
 * Accuracy of the room playback anchor end to end (ADR-047): real route
 * handlers, real timers. A simulated speaker reports through
 * POST /position; a second participant follows through the SSE stream and a
 * ServerClock fed by heartbeat round trips, the way the provider does.
 */
import { parseString } from "set-cookie-parser";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { loader as eventsLoader } from "#app/routes/api+/rooms+/$roomCode.events.tsx";
import { action as heartbeatAction } from "#app/routes/api+/rooms+/$roomCode.heartbeat.tsx";
import { action as joinAction } from "#app/routes/api+/rooms+/$roomCode.join.tsx";
import { action as positionAction } from "#app/routes/api+/rooms+/$roomCode.position.tsx";
import { action as queueAction } from "#app/routes/api+/rooms+/$roomCode.queue.tsx";
import { action as createRoomAction } from "#app/routes/api+/rooms+/index.tsx";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { parseRoomPlaybackAnchor, roomPlaybackPositionMs, ServerClock } from "./playback-anchor.ts";
import { resetRoomPlaybackAnchors } from "./playback-anchor.server.ts";
import { resetPartyRoomRateLimits } from "./rate-limit.server.ts";
import { resetRoomSseConnections } from "./sse.server.ts";
import { type RoomPlaybackAnchor } from "./types.ts";

const PLAY_GAP_LIMIT_MS = 300;
const CONVERGENCE_LIMIT_MS = 1_000;
const SAMPLE_EVERY_MS = 25;
/** Speaker progress heartbeat; production uses 2.5 s, shorter here to keep the test quick. */
const SPEAKER_HEARTBEAT_MS = 1_000;
const FOLLOWER_HEARTBEAT_MS = 500;

async function cleanup() {
  await prisma.roomPlayEvent.deleteMany();
  await prisma.roomQueueItem.deleteMany();
  await prisma.roomParticipant.deleteMany();
  await prisma.room.deleteMany();
  await prisma.trackAudioFile.deleteMany();
  await prisma.track.deleteMany();
  await prisma.artist.deleteMany();
  await prisma.user.deleteMany();
  resetRoomSseConnections();
  resetRoomPlaybackAnchors();
  resetPartyRoomRateLimits();
}

async function createUserCookie(name: string) {
  const user = await prisma.user.create({
    data: { ...createUser(), name, roles: { connect: { name: "user" } } },
  });
  const session = await prisma.session.create({
    data: { userId: user.id, expirationDate: getSessionExpirationDate() },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return { userId: user.id, cookie: `${parsed.name}=${parsed.value}` };
}

async function makeTrackWithAudio(title: string) {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const service = await prisma.service.upsert({
    where: { name: "local" },
    update: {},
    create: { name: "local", displayName: "Local Upload", baseUrl: "", isActive: true },
  });
  const track = await prisma.track.create({
    data: {
      title,
      externalId: `ext-${suffix}`,
      service: { connect: { id: service.id } },
      artist: { create: { name: `Artist ${suffix}`, normalizedName: `artist ${suffix}` } },
    },
  });
  await prisma.trackAudioFile.create({
    data: {
      trackId: track.id,
      serviceId: track.serviceId,
      objectKey: `audio/tracks/local/${track.id}.mp3`,
      format: "mp3",
    },
  });
  return track;
}

function post(
  action: (args: { request: Request; params: { roomCode?: string } }) => Promise<Response>,
  code: string,
  path: string,
  cookie: string,
  body?: unknown,
) {
  return action({
    request: new Request(`http://localhost/api/rooms/${code}/${path}`, {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    params: { roomCode: code },
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The speaker device's playhead, on the local monotonic clock. */
class SimulatedSpeaker {
  trackId = "";
  private basePositionMs = 0;
  private baseAtMs = performance.now();
  playing = false;

  positionMs(now = performance.now()) {
    return this.playing ? this.basePositionMs + (now - this.baseAtMs) : this.basePositionMs;
  }

  set(state: { trackId?: string; positionMs?: number; playing?: boolean }) {
    const now = performance.now();
    this.basePositionMs = state.positionMs ?? this.positionMs(now);
    this.baseAtMs = now;
    if (state.trackId !== undefined) this.trackId = state.trackId;
    if (state.playing !== undefined) this.playing = state.playing;
  }
}

/** Follower device: SSE + ServerClock, mirroring the provider's rules. */
class Follower {
  readonly clock = new ServerClock();
  private currentQueueItemId: string | null = null;
  private currentHostId: string | null = null;
  private anchor: { anchor: RoomPlaybackAnchor; hostId: string | null } | null = null;
  private readonly abort = new AbortController();
  private heartbeat: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly code: string,
    private readonly cookie: string,
  ) {}

  async start() {
    const response = (await eventsLoader({
      request: new Request(`http://localhost/api/rooms/${this.code}/events`, {
        headers: { cookie: this.cookie },
        signal: this.abort.signal,
      }),
      params: { roomCode: this.code },
    })) as Response;
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    void (async () => {
      for (;;) {
        const chunk = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (chunk.done) return;
        const receivedAt = this.clock.now();
        for (const line of decoder.decode(chunk.value).split("\n")) {
          if (line.startsWith("data: "))
            this.onEvent(JSON.parse(line.slice(6)) as Record<string, unknown>, receivedAt);
        }
      }
    })();
    const beat = async () => {
      const sentAt = this.clock.now();
      const res = await post(heartbeatAction as never, this.code, "heartbeat", this.cookie);
      const body = (await res.json()) as { serverTimeMs?: number };
      if (typeof body.serverTimeMs === "number") {
        this.clock.addRoundTrip(sentAt, this.clock.now(), body.serverTimeMs);
      }
    };
    await beat();
    this.heartbeat = setInterval(() => void beat(), FOLLOWER_HEARTBEAT_MS);
  }

  private onEvent(payload: Record<string, unknown>, receivedAt: number) {
    if (payload.type === "room_snapshot") {
      const queue = payload.queue as Array<{ id: string }>;
      this.currentQueueItemId = queue[payload.currentIndex as number]?.id ?? null;
      this.currentHostId = payload.currentHostParticipantId as string | null;
      return;
    }
    if (payload.type !== "position") return;
    const anchor = parseRoomPlaybackAnchor(payload.anchor);
    if (!anchor) return;
    if (typeof payload.serverTimeMs === "number")
      this.clock.addOneWay(payload.serverTimeMs, receivedAt);
    this.anchor = { anchor, hostId: this.currentHostId };
  }

  positionMs(): number | null {
    const live = this.anchor;
    if (
      !live ||
      live.anchor.queueItemId !== this.currentQueueItemId ||
      live.hostId !== this.currentHostId
    ) {
      return null;
    }
    const serverNow = this.clock.serverNowMs() ?? live.anchor.serverTimeMs;
    return roomPlaybackPositionMs(live.anchor, serverNow);
  }

  stop() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.abort.abort();
  }
}

/** Sample |follower − speaker| for `durationMs`; returns the gaps (null while no anchor). */
async function sampleGaps(speaker: SimulatedSpeaker, follower: Follower, durationMs: number) {
  const startedAt = performance.now();
  const samples: Array<{ atMs: number; gapMs: number | null }> = [];
  while (performance.now() - startedAt < durationMs) {
    const followed = follower.positionMs();
    const truth = speaker.positionMs();
    samples.push({
      atMs: performance.now() - startedAt,
      gapMs: followed === null ? null : Math.abs(followed - truth),
    });
    await sleep(SAMPLE_EVERY_MS);
  }
  return samples;
}

/** Time until the follower is within the play limit and stays there. */
function convergenceMs(samples: Array<{ atMs: number; gapMs: number | null }>): number {
  let convergedAt = Number.POSITIVE_INFINITY;
  for (let i = samples.length - 1; i >= 0; i--) {
    const gap = samples[i]!.gapMs;
    if (gap === null || gap > PLAY_GAP_LIMIT_MS) break;
    convergedAt = samples[i]!.atMs;
  }
  return convergedAt;
}

describe("room playback anchor accuracy", () => {
  let follower: Follower | null = null;
  let speakerTimer: ReturnType<typeof setInterval> | undefined;

  beforeEach(cleanup);
  afterEach(() => {
    follower?.stop();
    if (speakerTimer) clearInterval(speakerTimer);
  });

  test("a second device stays within 300 ms during play and converges within 1 s of seek, pause and skip", async () => {
    const host = await createUserCookie("Host");
    const guest = await createUserCookie("Guest");
    const created = await post(createRoomAction as never, "", "", host.cookie, {
      displayName: "Host",
    });
    const { code } = (await created.json()) as { code: string };
    const joined = await post(joinAction as never, code, "join", guest.cookie, {
      displayName: "Guest",
    });
    expect(joined.status).toBe(200);
    const [one, two] = await Promise.all([makeTrackWithAudio("One"), makeTrackWithAudio("Two")]);
    for (const track of [one!, two!]) {
      const res = await post(queueAction as never, code, "queue", host.cookie, {
        intent: "add_track",
        trackId: track.id,
      });
      expect(res.status).toBe(200);
    }

    follower = new Follower(code, guest.cookie);
    await follower.start();

    const speaker = new SimulatedSpeaker();
    const report = async () => {
      const res = await post(positionAction as never, code, "position", host.cookie, {
        trackId: speaker.trackId,
        positionMs: speaker.positionMs(),
        playbackRate: 1,
        isPlaying: speaker.playing,
      });
      return res.status;
    };
    // Progress heartbeat: only while the playhead moves.
    speakerTimer = setInterval(() => {
      if (speaker.playing) void report();
    }, SPEAKER_HEARTBEAT_MS);

    // Play from 0:00.
    speaker.set({ trackId: one!.id, positionMs: 0, playing: true });
    expect(await report()).toBe(200);
    const play = await sampleGaps(speaker, follower, 2_500);
    const playGaps = play.map((s) => s.gapMs);
    expect(playGaps.every((gap) => gap !== null)).toBe(true);
    const maxPlayGap = Math.max(...(playGaps as number[]));

    // Seek to 1:00.
    speaker.set({ positionMs: 60_000 });
    void report();
    const seek = await sampleGaps(speaker, follower, 1_500);
    const seekConvergence = convergenceMs(seek);

    // Pause.
    speaker.set({ playing: false });
    void report();
    const pause = await sampleGaps(speaker, follower, 1_500);
    const pauseConvergence = convergenceMs(pause);

    // Skip to the next song; the speaker starts it at 0:00.
    const skipped = await post(queueAction as never, code, "queue", host.cookie, {
      intent: "skip",
    });
    expect(skipped.status).toBe(200);
    speaker.set({ trackId: two!.id, positionMs: 0, playing: true });
    void report();
    const skip = await sampleGaps(speaker, follower, 1_500);
    const skipConvergence = convergenceMs(skip);

    console.info(
      `[playback-anchor accuracy] max play gap ${maxPlayGap.toFixed(1)} ms; ` +
        `convergence after seek ${seekConvergence.toFixed(0)} ms, ` +
        `pause ${pauseConvergence.toFixed(0)} ms, skip ${skipConvergence.toFixed(0)} ms; ` +
        `clock offset ${follower.clock.offsetMs()?.toFixed(1)} ms`,
    );

    expect(maxPlayGap).toBeLessThanOrEqual(PLAY_GAP_LIMIT_MS);
    expect(seekConvergence).toBeLessThanOrEqual(CONVERGENCE_LIMIT_MS);
    expect(pauseConvergence).toBeLessThanOrEqual(CONVERGENCE_LIMIT_MS);
    expect(skipConvergence).toBeLessThanOrEqual(CONVERGENCE_LIMIT_MS);
  }, 30_000);
});
