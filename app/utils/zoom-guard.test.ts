/**
 * @vitest-environment jsdom
 */
import { expect, test } from "vitest";
import { installZoomGuard } from "./zoom-guard.ts";

function dispatch(type: string) {
  const event = new Event(type, { cancelable: true });
  document.dispatchEvent(event);
  return event.defaultPrevented;
}

test("the zoom guard cancels iOS pinch gestures only while installed", () => {
  const uninstall = installZoomGuard();
  expect(dispatch("gesturestart")).toBe(true);
  expect(dispatch("gesturechange")).toBe(true);
  expect(dispatch("gestureend")).toBe(true);

  uninstall();
  expect(dispatch("gesturestart")).toBe(false);
});
