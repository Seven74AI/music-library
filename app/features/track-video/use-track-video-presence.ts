import { useEffect, useState } from "react";
import { fetchPlaybackBatch } from "#app/features/queue/queue-hydration.ts";
import { type FullTrack } from "#app/types/frontend/shared.ts";

/** Track id → has a music video (or the pending lookup). Per page load. */
const presenceCache = new Map<string, boolean | Promise<boolean>>();

function lookUpPresence(trackId: string): Promise<boolean> {
  const cached = presenceCache.get(trackId);
  if (typeof cached === "boolean") return Promise.resolve(cached);
  if (cached) return cached;
  const pending = fetchPlaybackBatch([trackId])
    .then((tracks) => Boolean(tracks.find((t) => t.id === trackId)?.videoFile))
    .catch(() => false)
    .then((present) => {
      presenceCache.set(trackId, present);
      return present;
    });
  presenceCache.set(trackId, pending);
  return pending;
}

const invalidationListeners = new Set<(trackId: string) => void>();

/**
 * Forget the looked-up presence of one track (after its video was attached or
 * removed); mounted hooks for that track look it up again.
 */
export function invalidateTrackVideoPresence(trackId: string) {
  presenceCache.delete(trackId);
  for (const listener of invalidationListeners) listener(trackId);
}

/** Test seam: forget looked-up presence. */
export function clearTrackVideoPresenceCache() {
  presenceCache.clear();
}

/**
 * Whether a track has a music video. Uses `track.videoFile` when the producer
 * selected it; otherwise (`undefined`: many list loaders do not select it)
 * looks it up once per track id through the playback batch. A failed lookup
 * counts as no video.
 */
export function useTrackVideoPresence(
  track: Pick<FullTrack, "id" | "videoFile"> | null | undefined,
): boolean {
  const trackId = track?.id ?? null;
  const known = track?.videoFile === undefined ? undefined : Boolean(track.videoFile);
  const [lookedUp, setLookedUp] = useState<{ trackId: string; present: boolean } | null>(() => {
    if (!trackId || known !== undefined) return null;
    const cached = presenceCache.get(trackId);
    return typeof cached === "boolean" ? { trackId, present: cached } : null;
  });

  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    if (!trackId) return;
    const listener = (changed: string) => {
      if (changed === trackId) setEpoch((n) => n + 1);
    };
    invalidationListeners.add(listener);
    return () => {
      invalidationListeners.delete(listener);
    };
  }, [trackId]);

  useEffect(() => {
    if (!trackId || known !== undefined) return;
    let cancelled = false;
    void lookUpPresence(trackId).then((present) => {
      if (!cancelled) setLookedUp({ trackId, present });
    });
    return () => {
      cancelled = true;
    };
  }, [trackId, known, epoch]);

  if (known !== undefined) return known;
  return lookedUp?.trackId === trackId ? lookedUp.present : false;
}
