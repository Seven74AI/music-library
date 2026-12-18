import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";

const AUDIO_PROCESSING_POLL_MS = 15_000;

/** Track ids that already triggered their one revalidation in this page session. */
const settledTrackIds = new Set<string>();

/**
 * Archiving badge refresh (gh-879). While some shown tracks have no audio file yet, ask the
 * audio-status resource about each of them every poll interval (and once when the page becomes
 * visible again), the same guard structure as the track page's gh-804 poll. When a track is no
 * longer processing, revalidate the route loader once (unless `revalidateLoader` is false) and
 * invalidate the `["user-tracks"]` queries so My Library does not keep a stale snapshot. Home's
 * "Recently added" row and the My Library list both mount it; My Library passes
 * `revalidateLoader: false` because its rows come from the `["user-tracks"]` query, which the
 * invalidation refetches while it is mounted. Each track triggers at most one
 * revalidation per page session: a failed job or a track with no job answers "not processing"
 * without ever getting a file, and must not cause a revalidate loop. Settled ids live at module
 * scope so a remount (another Home visit) does not poll or revalidate them again; only a full
 * page load clears them. A failed poll changes nothing; the next tick retries. A check is
 * skipped while the page is hidden or a check or revalidation is in flight.
 */
export function useRevalidateWhenArchived(
  pendingTrackIds: string[],
  { revalidateLoader = true }: { revalidateLoader?: boolean } = {},
) {
  const revalidator = useRevalidator();
  const queryClient = useQueryClient();
  const latest = useRef({ revalidator, queryClient, revalidateLoader });
  useEffect(() => {
    latest.current = { revalidator, queryClient, revalidateLoader };
  });

  // Bumped when ids settle, only to re-render so the poll key is recomputed.
  const [, setSettledVersion] = useState(0);
  const pollKey = [...new Set(pendingTrackIds)]
    .filter((id) => !settledTrackIds.has(id))
    .sort()
    .join("\n");

  useEffect(() => {
    if (!pollKey) return;
    const trackIds = pollKey.split("\n");
    const controller = new AbortController();
    let checking = false;

    async function isDoneProcessing(trackId: string) {
      try {
        const response = await fetch(
          `/resources/track-audio-status?trackId=${encodeURIComponent(trackId)}`,
          { signal: controller.signal, headers: { Accept: "application/json" } },
        );
        if (!response.ok) return false;
        const body = (await response.json()) as { audioProcessing?: unknown };
        return body.audioProcessing === false;
      } catch {
        // Network or parse failure: keep the badge; the next tick retries.
        return false;
      }
    }

    async function check() {
      if (checking || controller.signal.aborted) return;
      if (document.visibilityState !== "visible") return;
      if (latest.current.revalidator.state !== "idle") return;
      checking = true;
      try {
        const answers = await Promise.all(trackIds.map(isDoneProcessing));
        const done = trackIds.filter((_, index) => answers[index]);
        if (done.length === 0 || controller.signal.aborted) return;
        for (const id of done) settledTrackIds.add(id);
        setSettledVersion((version) => version + 1);
        if (latest.current.revalidateLoader) void latest.current.revalidator.revalidate();
        void latest.current.queryClient.invalidateQueries({ queryKey: ["user-tracks"] });
      } finally {
        checking = false;
      }
    }

    const interval = window.setInterval(() => void check(), AUDIO_PROCESSING_POLL_MS);
    function onVisibilityChange() {
      if (document.visibilityState === "visible") void check();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pollKey]);
}
