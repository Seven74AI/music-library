import { useEffect, useState } from "react";
import {
  KARAOKE_LEAD_IN_SECONDS,
  type KaraokeLeadIn,
  type KaraokeView,
} from "#app/features/track-video/karaoke-active.ts";
import { type KaraokeLines } from "#app/features/track-video/karaoke-lines.ts";
import { cn } from "#app/utils/misc.tsx";

/**
 * Identity of what the lyrics show: same key, same DOM. Callers re-render the
 * view only when this changes, so a per-frame clock costs no DOM work.
 */
export function karaokeViewKey(view: KaraokeView, leadIn: KaraokeLeadIn | null): string {
  return `${view.currentLineIndex}|${view.activeWordIndex}|${view.sungWordCount}|${view.visible
    .map((l) => l.index)
    .join(",")}|${leadIn?.secondsLeft ?? 0}`;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(prefersReducedMotion());
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

const SIZE_CLASSES = {
  overlay: { current: "text-4xl md:text-6xl", upcoming: "text-2xl opacity-60 md:text-4xl" },
  panel: { current: "text-2xl md:text-3xl", upcoming: "text-lg opacity-60 md:text-xl" },
} as const;

/**
 * Word-highlighted karaoke lines plus the lead-in dots. One view for the host
 * overlay and the guest lyrics panel; the caller owns the clock and passes the
 * selected `view` / `leadIn` for the current time.
 */
export function KaraokeLyricsView({
  lines,
  view,
  leadIn,
  reducedMotion,
  maxLines,
  size,
}: {
  lines: KaraokeLines;
  view: KaraokeView | null;
  leadIn: KaraokeLeadIn | null;
  reducedMotion: boolean;
  /**
   * Cap on visible lines (the selection gives up to three). Capped views skip
   * empty instrumental spacers, so the cap counts lines with words.
   */
  maxLines?: number;
  size: "overlay" | "panel";
}) {
  const visible = view
    ? maxLines === undefined
      ? view.visible
      : view.visible
          .filter((entry) => entry.state === "current" || (lines[entry.index]?.length ?? 0) > 0)
          .slice(0, maxLines)
    : [];
  const sizes = SIZE_CLASSES[size];
  return (
    <>
      {leadIn ? <LeadInDots leadIn={leadIn} reducedMotion={reducedMotion} /> : null}
      {visible.map((entry) => {
        const line = lines[entry.index] ?? [];
        const isCurrent = entry.state === "current";
        return (
          <p
            key={entry.index}
            data-testid="karaoke-line"
            data-line-state={entry.state}
            className={cn(
              "min-h-[1.5em] font-semibold text-white transition-opacity duration-300 motion-reduce:transition-none",
              isCurrent ? sizes.current : sizes.upcoming,
            )}
          >
            {line.map((word, i) => {
              const state = !isCurrent
                ? "upcoming"
                : i === view?.activeWordIndex
                  ? "active"
                  : i < (view?.sungWordCount ?? 0)
                    ? "sung"
                    : "upcoming";
              return (
                <span
                  // Index key is safe: words come from a fixed snapshot and never reorder.
                  // eslint-disable-next-line react/no-array-index-key
                  key={i}
                  data-word-state={state}
                  className={cn(
                    "mr-[0.25em] inline-block transition-colors duration-100 motion-reduce:transition-none",
                    state === "active" && "text-karaoke-highlight",
                    state === "sung" && "text-white",
                    state === "upcoming" && isCurrent && "text-white/60",
                  )}
                >
                  {word.word}
                </span>
              );
            })}
          </p>
        );
      })}
    </>
  );
}

/**
 * "Get ready" countdown above the next line: one dot per second left, the
 * last one going out as the first word starts. Reduced motion: all three dots,
 * static.
 */
export function LeadInDots({
  leadIn,
  reducedMotion,
}: {
  leadIn: KaraokeLeadIn;
  reducedMotion: boolean;
}) {
  return (
    <div
      data-testid="karaoke-lead-in"
      data-reduced-motion={reducedMotion ? "true" : undefined}
      aria-hidden="true"
      className="flex justify-center gap-3"
    >
      {Array.from({ length: KARAOKE_LEAD_IN_SECONDS }, (_, i) => {
        const lit = reducedMotion || i < leadIn.secondsLeft;
        return (
          <span
            // Fixed-length decorative dots.
            // eslint-disable-next-line react/no-array-index-key
            key={i}
            data-dot-lit={lit ? "true" : "false"}
            className={cn(
              "size-4 rounded-full bg-karaoke-highlight",
              !reducedMotion && "transition-opacity duration-200",
              lit ? "opacity-100" : "opacity-20",
            )}
          />
        );
      })}
    </div>
  );
}
