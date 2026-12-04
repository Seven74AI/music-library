import { usePageVisible } from "#app/hooks/use-page-visible";
import { cn } from "#app/utils/misc.tsx";
import { useEffect, useState } from "react";

type RecordDiscProps = {
  /** Audio is playing. The disc slides out on the first play and spins while this stays true. */
  playing: boolean;
  className?: string;
};

/**
 * Vinyl disc behind the full-player cover (DESIGN.md > Record disc, EXPERIENCE.md > Motion >
 * Record peek). Size it like the cover: it slides out to the right by 35% of its own width over
 * 450 ms when playback starts, then spins 360° per 2.6 s. Pausing stops the spin where it is and
 * keeps the disc out; the page being hidden stops it too. The component unmounts with the sheet,
 * so closing resets it. Reduced motion (CSS) shows it already out, without spin.
 */
export function RecordDisc({ playing, className }: RecordDiscProps) {
  const pageVisible = usePageVisible();
  const [out, setOut] = useState(playing);
  useEffect(() => {
    if (playing) setOut(true);
  }, [playing]);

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
