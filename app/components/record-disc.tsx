import { usePageVisible } from "#app/hooks/use-page-visible";
import { cn } from "#app/utils/misc.tsx";
import { useEffect, useState } from "react";

type RecordDiscProps = {
  /** Audio is playing. The disc is out and spins while true; it slides back when false. */
  playing: boolean;
  /** Slid out from behind the cover (from the stage). */
  out: boolean;
  className?: string;
};

/** Out while playing, but tucked in for the first frame so a disc that mounts mid-playback slides. */
function useRecordOut(playing: boolean) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return playing && mounted;
}

type RecordStageProps = Omit<React.HTMLAttributes<HTMLDivElement>, "children"> & {
  playing: boolean;
  /** The cover; it sits above the disc. */
  children: React.ReactNode;
};

/**
 * A cover with its record disc. The stage carries `data-record-out` with the disc, so callers make
 * room for the peek only while the disc is out (e.g. `data-[record-out=true]:…` classes): a tucked
 * disc reserves no space and the cover stays where it would be without one.
 */
export function RecordStage({ playing, className, children, ...props }: RecordStageProps) {
  const out = useRecordOut(playing);
  return (
    <div {...props} data-record-out={out ? "true" : "false"} className={cn("relative", className)}>
      <RecordDisc playing={playing} out={out} />
      {children}
    </div>
  );
}

/**
 * Vinyl disc behind a player cover (full player and desktop bar; DESIGN.md > Record disc,
 * EXPERIENCE.md > Motion > Record peek). Size it like the cover: while playing it slides out to
 * the right by 35% of its own width over 450 ms and spins 360° per 2.6 s. Pausing stops the spin
 * where it is and slides the disc back behind the cover; the page being hidden stops the spin
 * too. Reduced motion (CSS) moves it without a transition and never spins it.
 */
function RecordDisc({ playing, out, className }: RecordDiscProps) {
  const pageVisible = usePageVisible();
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
