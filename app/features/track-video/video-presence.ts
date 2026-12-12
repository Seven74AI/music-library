/**
 * Music video presence for one track, fetched on demand (arch AD-1, CONTEXT decision 61):
 * `GET /resources/track-video-presence?trackId=…`. Memoized per track for the session, with one
 * shared request in flight per track. A failed request is not memoized (the next mount asks
 * again). Offline there is no request and the answer is "no video".
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";

const memo = new Map<string, boolean>();
const inFlight = new Map<string, Promise<boolean>>();
const listeners = new Set<() => void>();

/** Read access to the memo. Each change publishes a new one, which is what subscribers see. */
function memoReader() {
  return { get: (trackId: string) => memo.get(trackId) };
}
let publishedAnswers = memoReader();

function notify() {
  publishedAnswers = memoReader();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getAnswers() {
  return publishedAnswers;
}

function requestPresence(trackId: string): Promise<boolean> {
  const known = memo.get(trackId);
  if (known !== undefined) return Promise.resolve(known);
  const pending = inFlight.get(trackId);
  if (pending) return pending;
  const request = fetch(`/resources/track-video-presence?trackId=${encodeURIComponent(trackId)}`, {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`presence ${response.status}`);
      const body = (await response.json()) as { hasVideo?: unknown };
      const hasVideo = body?.hasVideo === true;
      memo.set(trackId, hasVideo);
      return hasVideo;
    })
    .finally(() => {
      inFlight.delete(trackId);
    });
  inFlight.set(trackId, request);
  return request;
}

/** Forget what is known about this track; mounted hooks ask again. Story 3 calls it. */
export function invalidateTrackVideoPresence(trackId: string): void {
  memo.delete(trackId);
  notify();
}

/**
 * One live re-read after the watched video failed to load (MV-21). It does not forget the current
 * answer first, so Watch entries do not flicker. On an answer it is memoized and mounted hooks
 * update; offline or on a failed request it resolves `null` (unknown: never treated as removed).
 */
export async function recheckTrackVideoPresence(trackId: string): Promise<boolean | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  try {
    const response = await fetch(
      `/resources/track-video-presence?trackId=${encodeURIComponent(trackId)}`,
      { credentials: "same-origin", headers: { Accept: "application/json" } },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { hasVideo?: unknown };
    if (typeof body?.hasVideo !== "boolean") return null;
    memo.set(trackId, body.hasVideo);
    notify();
    return body.hasVideo;
  } catch {
    return null;
  }
}

// Track detail reads `hasVideo` from its loader; this signal tells it a removal was just
// noticed so it can hide its Video section until fresh loader data arrives (MV-21).
const removals = new Map<string, number>();

/** A watcher found this track's video removed. */
export function markTrackVideoRemoved(trackId: string): void {
  removals.set(trackId, (removals.get(trackId) ?? 0) + 1);
  notify();
}

/** A counter that changes each time this track's video is found removed (0: never). */
export function useTrackVideoRemovedSignal(trackId: string | null): number {
  const read = () => (trackId ? (removals.get(trackId) ?? 0) : 0);
  return useSyncExternalStore(subscribe, read, () => 0);
}

type Settled = { trackId: string; hasVideo: boolean };

export function useTrackVideoPresence(trackId: string | null): {
  /** False while unknown, offline, or after a failed request. */
  hasVideo: boolean;
  /** An answer exists for this track (true offline, where the answer is "no"). */
  known: boolean;
  /** One live re-read (MV-21). */
  recheck: () => Promise<boolean>;
} {
  const online = useOnlineStatus();
  const answers = useSyncExternalStore(subscribe, getAnswers, getAnswers);
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    if (!trackId || !online) return;
    // A forgotten answer is asked for again.
    if (answers.get(trackId) !== undefined) return;
    let cancelled = false;
    requestPresence(trackId).then(
      (hasVideo) => {
        if (!cancelled) setSettled({ trackId, hasVideo });
      },
      () => {
        if (!cancelled) setSettled({ trackId, hasVideo: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [trackId, online, answers]);

  const recheck = useCallback(async () => {
    if (!trackId || !online) return false;
    memo.delete(trackId);
    try {
      return await requestPresence(trackId);
    } catch {
      return false;
    } finally {
      notify();
    }
  }, [trackId, online]);

  if (!trackId) return { hasVideo: false, known: false, recheck };
  if (!online) return { hasVideo: false, known: true, recheck };
  const memoized = answers.get(trackId);
  if (memoized !== undefined) return { hasVideo: memoized, known: true, recheck };
  if (settled?.trackId === trackId) return { hasVideo: settled.hasVideo, known: true, recheck };
  return { hasVideo: false, known: false, recheck };
}
