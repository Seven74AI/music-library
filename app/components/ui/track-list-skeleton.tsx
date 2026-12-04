import { useEffect, useState } from "react";
import { Icon } from "./icon";
import { Skeleton } from "./skeleton";

const SKELETON_KEYS = ["s0", "s1", "s2", "s3", "s4", "s5"] as const;

/** Loading beyond this shows a spinner (EXPERIENCE.md > State Patterns > Loading list or grid). */
export const SLOW_LOADING_MS = 10_000;

function useSlowLoading(thresholdMs: number) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), thresholdMs);
    return () => clearTimeout(timer);
  }, [thresholdMs]);
  return slow;
}

function SlowLoadingSpinner() {
  return (
    <div className="flex items-center justify-center gap-2 py-2 text-sm text-muted-foreground">
      <Icon name="update" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
      <span>Still loading…</span>
    </div>
  );
}

/** Rows shaped like the track list: a cover, two text lines and a duration. */
export function TrackListSkeleton() {
  const slow = useSlowLoading(SLOW_LOADING_MS);
  return (
    <div className="space-y-1" role="status" aria-label="Loading tracks">
      {SKELETON_KEYS.map((key) => (
        <div key={key} className="flex min-h-14 items-center gap-3 px-1 py-2 sm:gap-4 sm:px-4">
          <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3 max-w-[250px]" />
            <Skeleton className="h-3 w-1/2 max-w-[200px]" />
          </div>
          <Skeleton className="hidden h-4 w-10 md:block" />
        </div>
      ))}
      {slow ? <SlowLoadingSpinner /> : null}
    </div>
  );
}
