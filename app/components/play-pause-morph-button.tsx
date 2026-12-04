import { Icon } from "#app/components/ui/icon";
import { cn } from "#app/utils/misc.tsx";
import { useEffect, useRef, useState } from "react";

type PlayPauseMorphButtonProps = {
  isPlaying: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
};

/**
 * 64 px indigo play/pause button for the full player (DESIGN.md > play-button, EXPERIENCE.md >
 * Motion > Play/pause morph). When the playing state flips, the new icon scales 0.5 -> 1 with a
 * slight overshoot (280 ms) and one indigo ring pulses outward (scale 1 -> 1.8, 600 ms). Nothing
 * animates on first render, and reduced motion swaps the icon instantly with no ring (CSS).
 */
export function PlayPauseMorphButton({
  isPlaying,
  disabled,
  onClick,
  className,
}: PlayPauseMorphButtonProps) {
  const previous = useRef(isPlaying);
  const [flips, setFlips] = useState(0);

  useEffect(() => {
    if (previous.current === isPlaying) return;
    previous.current = isPlaying;
    setFlips((count) => count + 1);
  }, [isPlaying]);

  return (
    <span className="relative inline-flex size-16 shrink-0 items-center justify-center">
      {flips > 0 ? (
        <span
          // A new key restarts the one-shot ring on every flip.
          key={flips}
          aria-hidden="true"
          data-testid="play-ring"
          className="play-ring pointer-events-none absolute inset-0 rounded-full bg-primary"
        />
      ) : null}
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={isPlaying ? "Pause" : "Play"}
        className={cn(
          "relative inline-flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
          className,
        )}
      >
        <Icon
          // Keyed by state so the icon remounts (and animates) on a flip.
          key={isPlaying ? "pause" : "play"}
          name={isPlaying ? "pause" : "play"}
          className={cn("size-7", flips > 0 && "play-icon-morph", !isPlaying && "ml-1")}
        />
      </button>
    </span>
  );
}
