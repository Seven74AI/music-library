import { usePageVisible } from "#app/hooks/use-page-visible";
import { cn } from "#app/utils/misc.tsx";
import { useEffect, useState } from "react";

type RecordDiscProps = {
  /** Audio is playing. The disc is out and spins while true; it slides back when false. */
  playing: boolean;
  className?: string;
};

/**
 * Vinyl disc behind a player cover (full player and desktop bar; DESIGN.md > Record disc,
 * EXPERIENCE.md > Motion > Record peek). Size it like the cover: while playing it slides out to
 * the right by 35% of its own width over 450 ms and spins 360° per 2.6 s. Pausing stops the spin
 * where it is and slides the disc back behind the cover; the page being hidden stops the spin
 * too. Reduced motion (CSS) moves it without a transition and never spins it.
 */
export function RecordDisc({ playing, className }: RecordDiscProps) {
  const pageVisible = usePageVisible();
  // Start tucked in for one frame so a disc that mounts during playback still slides out.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const out = playing && mounted;
  return (
    <div
      aria-hidden="true"
      data-testid="record-disc"
      data-out={out ? "true" : "false"}
      data-spinning={playing && pageVisible ? "true" : "false"}
      className={cn(
        "record-disc absolute inset-0 overflow-hidden rounded-full will-change-transform",
        className,
      )}
    >
      <div className="record-disc-spin size-full">
        <svg viewBox="0 0 100 100" className="size-full" focusable="false">
          <circle cx="50" cy="50" r="50" fill="#111111" />
          {[46, 42, 38, 34, 30, 26].map((r) => (
            <circle key={r} cx="50" cy="50" r={r} fill="none" stroke="#2A2A2A" strokeWidth="1" />
          ))}
          {/* A sheen makes the rotation readable on a round, uniform disc. */}
          <path
            d="M50 4 A46 46 0 0 1 96 50 L72 50 A22 22 0 0 0 50 28 Z"
            fill="#ffffff"
            opacity="0.06"
          />
          <circle cx="50" cy="50" r="16" style={{ fill: "var(--primary)" }} />
          <circle cx="50" cy="42" r="2.2" fill="#ffffff" opacity="0.7" />
          <circle cx="50" cy="50" r="2" fill="#111111" />
        </svg>
      </div>
    </div>
  );
}
