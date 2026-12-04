import { cn } from "#app/utils/misc.tsx";

/**
 * One-shot indigo ring that pulses outward from a play button when autoplay is blocked
 * (EXPERIENCE.md > State Patterns > Autoplay blocked). It reuses the play/pause morph ring,
 * so it runs once on mount and is hidden with `prefers-reduced-motion: reduce` (CSS).
 */
export function PlayButtonPulse({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="play-pulse"
      className={cn(
        "play-ring pointer-events-none absolute inset-0 rounded-full bg-primary",
        className,
      )}
    />
  );
}

/**
 * Small ring spinner shown in place of the play icon while playback waits for data
 * (EXPERIENCE.md > State Patterns > Buffering). Decorative: the button keeps its label and
 * the wrapper sets `aria-busy`. With reduced motion it stays as a static ring (CSS).
 */
export function PlayButtonSpinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="play-spinner"
      className={cn(
        "play-spinner inline-block size-5 rounded-full border-2 border-current",
        className,
      )}
    />
  );
}

/** Wraps a play button so the one-shot pulse can sit behind it. */
export function PlayButtonSlot({
  pulse,
  className,
  children,
}: {
  pulse: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {pulse ? <PlayButtonPulse /> : null}
      {children}
    </span>
  );
}
