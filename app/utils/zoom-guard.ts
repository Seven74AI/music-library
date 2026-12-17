/**
 * Viewport for every app shell (root document and offline shell). `maximum-scale=1` and
 * `user-scalable=no` stop pinch and double-tap zoom on Android Chrome and most browsers; zoom
 * breaks the fixed overlays (search overlay, now-playing bar, dialogs). See #843.
 */
export const APP_VIEWPORT_CONTENT =
  "width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,interactive-widget=resizes-content";

/** Safari's proprietary pinch events. */
const GESTURE_EVENTS = ["gesturestart", "gesturechange", "gestureend"] as const;

function cancel(event: Event) {
  event.preventDefault();
}

/**
 * iOS Safari ignores `user-scalable=no`; cancelling its gesture events is what stops pinch-zoom
 * there. Only multi-finger gestures fire these, so scrolling, taps and one-finger swipes (the
 * now-playing card's swipe-to-skip) are untouched. Returns a cleanup function.
 */
export function installZoomGuard(target: EventTarget = document) {
  for (const type of GESTURE_EVENTS) {
    target.addEventListener(type, cancel, { passive: false });
  }
  return () => {
    for (const type of GESTURE_EVENTS) {
      target.removeEventListener(type, cancel);
    }
  };
}
