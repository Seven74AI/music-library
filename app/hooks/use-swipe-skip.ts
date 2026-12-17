import { useCallback, useEffect, useRef, useState } from "react";

/** Release past this share of the card width skips. */
export const SWIPE_SKIP_RATIO = 0.3;
/** A release faster than this (px/ms) skips, once the drag has covered MIN_FLICK_DISTANCE. */
export const SWIPE_FLICK_VELOCITY = 0.5;
const MIN_FLICK_DISTANCE = 24;
/** Movement under this is a tap, not a drag. */
const TAP_SLOP = 8;
/** Drag distance is damped when the swipe has nowhere to go (no next / previous track). */
const RUBBER_BAND = 0.3;
/** EXPERIENCE.md > Motion: exit plus enter add up to 320 ms. */
const EXIT_MS = 150;
const ENTER_MS = 154;
/** Time for the entering card to be painted off-screen before it transitions in. */
const ENTER_SETUP_MS = 16;
const SNAP_MS = 200;

export type SwipeSkipPhase =
  | "idle"
  | "dragging"
  | "snapping"
  | "exiting"
  | "enter-setup"
  | "entering";

export interface UseSwipeSkipOptions {
  hasNext: boolean;
  hasPrevious: boolean;
  onNext: () => void;
  onPrevious: () => void;
}

type DragState = {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastT: number;
  velocity: number;
  width: number;
  axis: "undecided" | "horizontal" | "vertical";
};

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Pointer-driven swipe-to-skip for the mobile mini player (EXPERIENCE.md > Swipe to skip).
 *
 * The card follows the finger horizontally. A release past 30% of the card width, or a fast
 * flick, skips next (left) or previous (right): the card exits in the swipe direction, the
 * skip fires once, and the next track enters from the other side. Anything else snaps back.
 * Vertical drags are left to the page (the card sets `touch-action: pan-y`).
 *
 * Elements marked `data-swipe-ignore` (the play, Show lyrics, queue and close buttons) never start a drag
 * and never count as a tap on the card.
 */
export function useSwipeSkip({ hasNext, hasPrevious, onNext, onPrevious }: UseSwipeSkipOptions) {
  const [offsetX, setOffsetX] = useState(0);
  const [phase, setPhase] = useState<SwipeSkipPhase>("idle");
  const dragRef = useRef<DragState | null>(null);
  const phaseRef = useRef<SwipeSkipPhase>("idle");
  phaseRef.current = phase;
  const suppressClickRef = useRef(false);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const optionsRef = useRef({ hasNext, hasPrevious, onNext, onPrevious });
  optionsRef.current = { hasNext, hasPrevious, onNext, onPrevious };

  const later = useCallback((fn: () => void, ms: number) => {
    timersRef.current.push(setTimeout(fn, ms));
  }, []);

  useEffect(() => {
    const timers = timersRef;
    return () => {
      for (const timer of timers.current) clearTimeout(timer);
      timers.current = [];
    };
  }, []);

  const finishSkip = useCallback(
    (direction: "next" | "previous", width: number) => {
      const skip = direction === "next" ? optionsRef.current.onNext : optionsRef.current.onPrevious;
      if (prefersReducedMotion()) {
        // Instant content swap; the gesture itself still worked.
        skip();
        setOffsetX(0);
        setPhase("idle");
        return;
      }
      const exitSign = direction === "next" ? -1 : 1;
      setPhase("exiting");
      setOffsetX(exitSign * width);
      later(() => {
        skip();
        // Park the card off-screen on the opposite side, then slide it in.
        setPhase("enter-setup");
        setOffsetX(-exitSign * width);
        later(() => {
          setPhase("entering");
          setOffsetX(0);
          later(() => setPhase("idle"), ENTER_MS);
        }, ENTER_SETUP_MS);
      }, EXIT_MS);
    },
    [later],
  );

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.button > 0) return;
    // Mid skip animation the card is busy; a stale drag (no pointerup ever arrived) is replaced.
    if (phaseRef.current === "exiting" || phaseRef.current === "enter-setup") return;
    if (phaseRef.current === "entering") return;
    // Events from portaled children (sheets) bubble through React; only handle our own DOM.
    if (!event.currentTarget.contains(event.target as Node)) return;
    if ((event.target as Element).closest("[data-swipe-ignore]")) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastT: event.timeStamp,
      velocity: 0,
      width: rect.width || 1,
      axis: "undecided",
    };
  }, []);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (drag.axis === "undecided") {
      if (Math.abs(dx) < TAP_SLOP && Math.abs(dy) < TAP_SLOP) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        // Mostly vertical: the page scrolls, the card stays put.
        drag.axis = "vertical";
        return;
      }
      drag.axis = "horizontal";
      setPhase("dragging");
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Capture is best-effort (e.g. the pointer already ended).
      }
    }
    if (drag.axis !== "horizontal") return;

    const dt = event.timeStamp - drag.lastT;
    if (dt > 0) {
      // Smooth the instantaneous velocity so one noisy sample does not decide a flick.
      drag.velocity = 0.6 * ((event.clientX - drag.lastX) / dt) + 0.4 * drag.velocity;
    }
    drag.lastX = event.clientX;
    drag.lastT = event.timeStamp;

    const { hasNext: canNext, hasPrevious: canPrevious } = optionsRef.current;
    const allowed = dx < 0 ? canNext : canPrevious;
    setOffsetX(allowed ? dx : dx * RUBBER_BAND);
  }, []);

  const release = useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      if (drag.axis === "undecided") return;

      // The browser still fires a click after a drag ends on the same element; a drag past the
      // tap slop (horizontal or vertical) is not a tap.
      suppressClickRef.current = true;
      later(() => {
        suppressClickRef.current = false;
      }, 0);
      if (drag.axis !== "horizontal") return;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Already released.
      }

      const dx = event.clientX - drag.startX;
      const { hasNext: canNext, hasPrevious: canPrevious } = optionsRef.current;
      const direction = dx < 0 ? "next" : "previous";
      const allowed = direction === "next" ? canNext : canPrevious;
      const pastThreshold = Math.abs(dx) >= drag.width * SWIPE_SKIP_RATIO;
      const flick =
        Math.abs(dx) >= MIN_FLICK_DISTANCE &&
        Math.abs(drag.velocity) >= SWIPE_FLICK_VELOCITY &&
        Math.sign(drag.velocity) === Math.sign(dx);

      if (!cancelled && allowed && (pastThreshold || flick)) {
        finishSkip(direction, drag.width);
        return;
      }
      // Below threshold, nothing to skip to, or the system took the gesture: snap back.
      if (prefersReducedMotion()) {
        setOffsetX(0);
        setPhase("idle");
        return;
      }
      setPhase("snapping");
      setOffsetX(0);
      later(() => setPhase("idle"), SNAP_MS);
    },
    [finishSkip, later],
  );

  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => release(event, false),
    [release],
  );
  const onPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLElement>) => release(event, true),
    [release],
  );

  /** Swallows the click that follows a drag so a swipe never also opens the full player. */
  const onClickCapture = useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.stopPropagation();
      event.preventDefault();
    }
  }, []);

  const transition =
    phase === "exiting"
      ? `transform ${EXIT_MS}ms ease-in, opacity ${EXIT_MS}ms ease-in`
      : phase === "entering"
        ? `transform ${ENTER_MS}ms ease-out, opacity ${ENTER_MS}ms ease-out`
        : phase === "snapping"
          ? `transform ${SNAP_MS}ms ease-out`
          : "none";

  return {
    phase,
    cardProps: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture },
    style: {
      transform: offsetX === 0 && phase === "idle" ? undefined : `translateX(${offsetX}px)`,
      opacity: phase === "exiting" || phase === "enter-setup" ? 0 : 1,
      transition,
    } satisfies React.CSSProperties,
  };
}
