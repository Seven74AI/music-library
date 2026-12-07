import { type RoomPlaybackAnchor } from "./types.ts";

/** Highest playback rate a report may carry (browsers cap `playbackRate` around 16). */
export const MAX_ROOM_PLAYBACK_RATE = 16;

/**
 * Where the speaker is now, from its last anchor (ADR-047).
 * Playing: `positionMs + (serverNow − serverTimeMs) × playbackRate`.
 * Paused (or buffering): `positionMs`. Never negative; a server clock
 * estimate behind the stamp does not rewind.
 */
export function roomPlaybackPositionMs(anchor: RoomPlaybackAnchor, serverNowMs: number): number {
  if (!anchor.isPlaying) return Math.max(0, anchor.positionMs);
  const elapsed = Math.max(0, serverNowMs - anchor.serverTimeMs);
  return Math.max(0, anchor.positionMs + elapsed * anchor.playbackRate);
}

/** Parse an untrusted SSE/JSON value into an anchor, or null. */
export function parseRoomPlaybackAnchor(value: unknown): RoomPlaybackAnchor | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.trackId !== "string" || v.trackId.length === 0) return null;
  if (typeof v.queueItemId !== "string" || v.queueItemId.length === 0) return null;
  if (typeof v.positionMs !== "number" || !Number.isFinite(v.positionMs) || v.positionMs < 0) {
    return null;
  }
  if (
    typeof v.playbackRate !== "number" ||
    !Number.isFinite(v.playbackRate) ||
    v.playbackRate <= 0 ||
    v.playbackRate > MAX_ROOM_PLAYBACK_RATE
  ) {
    return null;
  }
  if (typeof v.isPlaying !== "boolean") return null;
  if (typeof v.serverTimeMs !== "number" || !Number.isFinite(v.serverTimeMs)) return null;
  return {
    trackId: v.trackId,
    queueItemId: v.queueItemId,
    positionMs: v.positionMs,
    playbackRate: v.playbackRate,
    isPlaying: v.isPlaying,
    serverTimeMs: v.serverTimeMs,
  };
}

/** Round-trip samples kept for the min-RTT offset estimate. */
const CLOCK_SAMPLE_WINDOW = 8;

type RoundTripSample = { offsetMs: number; rttMs: number };

/**
 * Estimate of the server clock from the local wall clock. `Date.now()` keeps
 * running while a phone sleeps (`performance.now()` can pause), and samples
 * refresh every heartbeat, so a clock adjustment ages out of the window.
 *
 * Round trips (heartbeat): `offset = serverTimeMs − (sentAt + receivedAt) / 2`;
 * the sample with the smallest RTT among the last 8 wins. Before any round
 * trip, one-way samples (`serverTimeMs − receivedAt`, e.g. from SSE) are the
 * fallback; the largest wins, since latency only makes them smaller.
 */
export class ServerClock {
  private readonly localNow: () => number;
  private roundTrips: RoundTripSample[] = [];
  private oneWay: number[] = [];

  constructor(localNow: () => number = Date.now) {
    this.localNow = localNow;
  }

  /** Current local time, for stamping `sentAt` / `receivedAt`. */
  now(): number {
    return this.localNow();
  }

  addRoundTrip(sentAtMs: number, receivedAtMs: number, serverTimeMs: number): void {
    const rttMs = receivedAtMs - sentAtMs;
    if (!Number.isFinite(rttMs) || rttMs < 0 || !Number.isFinite(serverTimeMs)) return;
    this.roundTrips.push({ offsetMs: serverTimeMs - (sentAtMs + receivedAtMs) / 2, rttMs });
    if (this.roundTrips.length > CLOCK_SAMPLE_WINDOW) this.roundTrips.shift();
  }

  addOneWay(serverTimeMs: number, receivedAtMs: number): void {
    if (!Number.isFinite(serverTimeMs) || !Number.isFinite(receivedAtMs)) return;
    this.oneWay.push(serverTimeMs - receivedAtMs);
    if (this.oneWay.length > CLOCK_SAMPLE_WINDOW) this.oneWay.shift();
  }

  /** `serverTime − localTime`, or null before any sample. */
  offsetMs(): number | null {
    if (this.roundTrips.length > 0) {
      let best = this.roundTrips[0]!;
      for (const sample of this.roundTrips) {
        if (sample.rttMs < best.rttMs) best = sample;
      }
      return best.offsetMs;
    }
    if (this.oneWay.length > 0) return Math.max(...this.oneWay);
    return null;
  }

  /** Estimated server epoch ms now, or null before any sample. */
  serverNowMs(): number | null {
    const offset = this.offsetMs();
    return offset === null ? null : this.localNow() + offset;
  }

  reset(): void {
    this.roundTrips = [];
    this.oneWay = [];
  }
}
