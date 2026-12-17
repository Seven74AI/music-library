import { useCallback, useEffect, useRef } from "react";

/** A release this far down (px) closes the sheet. */
export const SHEET_SWIPE_CLOSE_DISTANCE = 96;
/** A release faster than this (px/ms) closes it, once the drag has covered MIN_FLICK_DISTANCE. */
const FLICK_VELOCITY = 0.5;
const MIN_FLICK_DISTANCE = 24;
/** Movement under this is still a tap on the handle. */
const TAP_SLOP = 8;
const SNAP_MS = 200;

type Drag = {
  pointerId: number;
  startX: number;
  startY: number;
  lastY: number;
  lastT: number;
  velocity: number;
};

/**
 * Swipe-down-to-close for the full player (EXPERIENCE.md > Interaction Primitives). The sheet
 * follows the finger by writing `--sheet-drag` on the sheet node (the CSS reads it, so the
 * closing animation starts from where the finger let go). A short release snaps back.
 *
 * Spread `gestureProps` on the handle and the cover. `consumeDrag()` is true once after a
 * drag, so the click that follows a drag ending on the handle does not count as a tap.
 *
 * Pointer capture starts on pointerdown, on the node that was hit (the handle button, its pill,
 * or the cover), not on the wrapper that owns the listeners. The handle is only 44px tall, so a
 * fast swipe's first move can leave it before any move reaches the wrapper; without capture the
 * drag never starts and the sheet stays open. Captured events still bubble through the wrapper,
 * and a tap's click still targets the hit node, so the Close button keeps its click (capturing
 * the wrapper would retarget that click to the wrapper).
 *
 * `onClose` may return `false` to refuse the close (the track editor asks first when there are
 * unsaved changes): the sheet then snaps back as after a short release.
 */
export function useSheetSwipeDown(
  sheetRef: React.RefObject<HTMLElement | null>,
  onClose: () => void | boolean,
) {
  const dragRef = useRef<Drag | null>(null);
  const didDragRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const snapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (snapTimer.current) clearTimeout(snapTimer.current);
    },
    [],
  );

  const setDrag = useCallback(
    (px: number | null, animate: boolean) => {
      const node = sheetRef.current;
      if (!node) return;
      node.style.transition = animate
        ? `transform ${SNAP_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`
        : "none";
      if (px == null) node.style.removeProperty("--sheet-drag");
      else node.style.setProperty("--sheet-drag", `${px}px`);
    },
    [sheetRef],
  );

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.button > 0) return;
    didDragRef.current = false;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastY: event.clientY,
      lastT: event.timeStamp,
      velocity: 0,
    };
    if (snapTimer.current) clearTimeout(snapTimer.current);
    const hit = event.target instanceof Element ? event.target : event.currentTarget;
    hit.setPointerCapture?.(event.pointerId);
  }, []);

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dy = Math.max(0, event.clientY - drag.startY);
      // Movement past the slop in any direction ends the tap: a press dragged up or sideways off
      // the captured handle must not close the sheet through its click. Only downward movement
      // drags the sheet.
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > TAP_SLOP)
        didDragRef.current = true;
      const dt = event.timeStamp - drag.lastT;
      if (dt > 0) drag.velocity = (event.clientY - drag.lastY) / dt;
      drag.lastY = event.clientY;
      drag.lastT = event.timeStamp;
      if (didDragRef.current) setDrag(dy, false);
    },
    [setDrag],
  );

  const finish = useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      const dy = Math.max(0, event.clientY - drag.startY);
      const flick = dy >= MIN_FLICK_DISTANCE && drag.velocity > FLICK_VELOCITY;
      if (!cancelled && didDragRef.current && (dy >= SHEET_SWIPE_CLOSE_DISTANCE || flick)) {
        // Keep --sheet-drag: the closing animation starts from here.
        if (onCloseRef.current() !== false) return;
      }
      // Snap back. The var is cleared once the transition has run.
      setDrag(0, true);
      snapTimer.current = setTimeout(() => setDrag(null, false), SNAP_MS);
    },
    [setDrag],
  );

  const gestureProps = {
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => finish(event, false),
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => finish(event, true),
  };

  const consumeDrag = useCallback(() => {
    const dragged = didDragRef.current;
    didDragRef.current = false;
    return dragged;
  }, []);

  return { gestureProps, consumeDrag };
}
