import { type RoomPlaybackAnchor } from "./types.ts";

/**
 * Playback anchor math shared by server and clients (ADR-047).
 * The server is the only clock reference: anchors carry `serverTimeMs`, and
 * each client estimates `serverNow` from its own clock plus an offset.
 */

/** Highest playback rate a report may carry. */
export const MAX_ROOM_PLAYBACK_RATE = 16;

/**
 * Speaker position at `serverNowMs`. Playing: extrapolate by elapsed server
 * time × rate. Paused: the reported position. Never below 0.
 */
export function roomPlaybackPositionMs(
  anchor: Pick<RoomPlaybackAnchor, "positionMs" | "playbackRate" | "isPlaying" | "serverTimeMs">,
  serverNowMs: number,
): number {
  if (!anchor.isPlaying) return Math.max(0, anchor.positionMs);
  const elapsed = serverNowMs - anchor.serverTimeMs;
  return Math.max(0, anchor.positionMs + elapsed * anchor.playbackRate);
}

/** Id of the queue row at the room pointer, or null when nothing is current. */
export function currentQueueItemId(room: {
  queue: ReadonlyArray<{ id: string; position: number }>;
  currentIndex: number;
}): string | null {
  return room.queue.find((item) => item.position === room.currentIndex)?.id ?? null;
}

/** Parse an untrusted SSE payload into an anchor, or null when it is not one. */
export function parseRoomPlaybackAnchor(raw: unknown): RoomPlaybackAnchor | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (
    typeof a.queueItemId !== "string" ||
    typeof a.trackId !== "string" ||
    typeof a.positionMs !== "number" ||
    !Number.isFinite(a.positionMs) ||
    typeof a.playbackRate !== "number" ||
    !Number.isFinite(a.playbackRate) ||
    typeof a.isPlaying !== "boolean" ||
    typeof a.serverTimeMs !== "number" ||
    !Number.isFinite(a.serverTimeMs)
  ) {
    return null;
  }
  return {
    queueItemId: a.queueItemId,
    trackId: a.trackId,
    positionMs: a.positionMs,
    playbackRate: a.playbackRate,
    isPlaying: a.isPlaying,
    serverTimeMs: a.serverTimeMs,
  };
}

const CLOCK_SAMPLE_WINDOW = 16;

export type ServerClockEstimator = {
  /**
   * A request/response pair: sent at `clientSendMs`, answered with the
   * server's `serverMs`, received at `clientRecvMs` (all client times from
   * the same local clock).
   */
  addRoundTrip: (clientSendMs: number, serverMs: number, clientRecvMs: number) => void;
  /**
   * A one-way message (SSE) stamped `serverMs`, received at `clientRecvMs`.
   * Only a lower bound: `offset ≥ serverMs − clientRecvMs`.
   */
  addOneWay: (serverMs: number, clientRecvMs: number) => void;
  /** Estimated `serverClock − clientClock` in ms, or null before any sample. */
  offsetMs: () => number | null;
  /** Estimated server time for a client time. Falls back to the client clock. */
  serverNow: (clientNowMs: number) => number;
};

/**
 * Server-clock offset from the minimum-RTT round trip in the last 16 samples
 * (NTP-style midpoint), raised to at least the largest recent one-way lower
 * bound. Without round trips, the lower bound alone is used.
 */
export function createServerClockEstimator(): ServerClockEstimator {
  const roundTrips: Array<{ offset: number; rtt: number }> = [];
  const lowerBounds: number[] = [];

  const push = <T>(list: T[], value: T) => {
    list.push(value);
    if (list.length > CLOCK_SAMPLE_WINDOW) list.shift();
  };

  const offsetMs = (): number | null => {
    let best: { offset: number; rtt: number } | null = null;
    for (const sample of roundTrips) {
      if (!best || sample.rtt < best.rtt) best = sample;
    }
    const lower = lowerBounds.length > 0 ? Math.max(...lowerBounds) : null;
    if (best && lower !== null) return Math.max(best.offset, lower);
    if (best) return best.offset;
    return lower;
  };

  return {
    addRoundTrip(clientSendMs, serverMs, clientRecvMs) {
      if (![clientSendMs, serverMs, clientRecvMs].every(Number.isFinite)) return;
      const rtt = clientRecvMs - clientSendMs;
      if (rtt < 0) return;
      push(roundTrips, { offset: serverMs - (clientSendMs + clientRecvMs) / 2, rtt });
    },
    addOneWay(serverMs, clientRecvMs) {
      if (!Number.isFinite(serverMs) || !Number.isFinite(clientRecvMs)) return;
      push(lowerBounds, serverMs - clientRecvMs);
    },
    offsetMs,
    serverNow(clientNowMs) {
      return clientNowMs + (offsetMs() ?? 0);
    },
  };
}
