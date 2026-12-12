import { cn } from "#app/utils/misc.tsx";
import { useRef, useState } from "react";
import { formatPlayerTime, isDurationKnown } from "./audio-player-format";

/** Arrow keys seek this far (seconds); Page Up/Down seek PAGE_STEP. */
export const SEEK_STEP = 5;
export const SEEK_PAGE_STEP = 30;

type PlayerSeekSliderProps = {
  currentTime: number;
  duration: number;
  /** Commit a seek to this position (seconds). */
  onSeekTo: (seconds: number) => void;
  className?: string;
  /** Leave out the elapsed/total row (for callers that show their own time readout). */
  hideTimes?: boolean;
  /** Accessible name of the slider (default "Seek"). */
  label?: string;
};

/**
 * Thick, seekable progress bar for the full player (DESIGN.md > Progress bar). A `slider` with
 * value text "1:04 of 2:48". Drag the thumb (the position is committed on release, so audio is not
 * re-seeked on every pixel), tap a point on the track, or use the keys: arrows ±5 s, Page Up/Down
 * ±30 s, Home/End. The visual track is 6 px on mobile (4 px on desktop) inside a 44 px hit area;
 * the 18 px thumb is always shown on mobile and appears on hover, focus or drag on desktop.
 */
export function PlayerSeekSlider({
  currentTime,
  duration,
  onSeekTo,
  className,
  hideTimes = false,
  label = "Seek",
}: PlayerSeekSliderProps) {
  const known = isDurationKnown(duration);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragTime, setDragTime] = useState<number | null>(null);
  const draggingPointer = useRef<number | null>(null);

  const shown = dragTime ?? (Number.isFinite(currentTime) ? currentTime : 0);
  const clamped = known ? Math.min(Math.max(0, shown), duration) : 0;
  const percent = known ? (clamped / duration) * 100 : 0;

  const timeAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.min(Math.max(0, (clientX - rect.left) / rect.width), 1);
    return ratio * duration;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!known || !event.isPrimary || event.button > 0) return;
    draggingPointer.current = event.pointerId;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragTime(timeAt(event.clientX));
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingPointer.current !== event.pointerId) return;
    setDragTime(timeAt(event.clientX));
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingPointer.current !== event.pointerId) return;
    draggingPointer.current = null;
    setDragTime(null);
    onSeekTo(timeAt(event.clientX));
  };

  const onPointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingPointer.current !== event.pointerId) return;
    draggingPointer.current = null;
    setDragTime(null);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!known) return;
    const delta =
      event.key === "ArrowRight" || event.key === "ArrowUp"
        ? SEEK_STEP
        : event.key === "ArrowLeft" || event.key === "ArrowDown"
          ? -SEEK_STEP
          : event.key === "PageUp"
            ? SEEK_PAGE_STEP
            : event.key === "PageDown"
              ? -SEEK_PAGE_STEP
              : null;
    let target: number;
    if (delta != null) target = clamped + delta;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = duration;
    else return;
    event.preventDefault();
    onSeekTo(Math.min(Math.max(0, target), duration));
  };

  const dragging = dragTime != null;

  return (
    <div className={cn("w-full", className)}>
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={known ? Math.floor(duration) : 0}
        aria-valuenow={Math.floor(clamped)}
        aria-valuetext={
          known
            ? `${formatPlayerTime(clamped)} of ${formatPlayerTime(duration)}`
            : formatPlayerTime(clamped)
        }
        aria-disabled={known ? undefined : true}
        data-testid="player-seek-slider"
        data-dragging={dragging ? "true" : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
        className="group relative flex h-11 w-full cursor-pointer touch-none items-center rounded-md px-[9px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* The 9px side padding keeps the 18px thumb inside the hit area at both ends. */}
        <div
          ref={trackRef}
          className="relative h-1.5 w-full rounded-full bg-[var(--progress-track)] md:h-1"
        >
          <div
            data-testid="player-seek-fill"
            className="absolute inset-y-0 left-0 rounded-full bg-primary"
            style={{ width: `${percent}%` }}
          />
          <div
            data-testid="player-seek-thumb"
            aria-hidden="true"
            className={cn(
              "absolute top-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-md ring-2 ring-background",
              "md:opacity-0 md:group-hover:opacity-100 md:group-focus-visible:opacity-100",
              dragging && "md:opacity-100",
            )}
            style={{ left: `${percent}%` }}
          />
        </div>
      </div>
      {hideTimes ? null : (
        <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
          <span data-testid="player-seek-elapsed">{formatPlayerTime(clamped)}</span>
          <span data-testid="player-seek-total">
            {known ? formatPlayerTime(duration) : "--:--"}
          </span>
        </div>
      )}
    </div>
  );
}
