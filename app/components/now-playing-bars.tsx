import { cn } from "#app/utils/misc.tsx";

type NowPlayingBarsProps = {
  /** Bars move while true and freeze in place while false (paused). */
  playing: boolean;
  /** Put the bars on a white chip, for use on top of a cover. */
  chip?: boolean;
  className?: string;
};

/**
 * Three indigo now-playing bars (EXPERIENCE.md > Motion). Decorative: the row announces
 * "Now playing" as text, so the bars are `aria-hidden`. Motion rules (page hidden, reduced
 * motion) live in `app/styles/tailwind.css`. The mini and full players reuse this component.
 */
export function NowPlayingBars({ playing, chip = false, className }: NowPlayingBarsProps) {
  const bars = (
    <span
      aria-hidden="true"
      data-testid="now-playing-bars"
      data-playing={playing ? "true" : "false"}
      className={cn("now-playing-bars", !chip && className)}
    >
      <span className="now-playing-bar" />
      <span className="now-playing-bar" />
      <span className="now-playing-bar" />
    </span>
  );

  if (!chip) return bars;

  return (
    <span
      aria-hidden="true"
      className={cn(
        // The chip is white in both themes, so the bars use the light-theme indigo (6.3:1 on white).
        "inline-flex items-center rounded-md bg-white px-1.5 py-1 shadow-sm [--primary:#4f46e5]",
        className,
      )}
    >
      {bars}
    </span>
  );
}
