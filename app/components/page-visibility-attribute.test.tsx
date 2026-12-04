/**
 * @vitest-environment jsdom
 */
import { act, render } from "@testing-library/react";
import { expect, test } from "vitest";
import { PageVisibilityAttribute } from "./page-visibility-attribute";

function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

test("html carries data-page-hidden only while the page is hidden", () => {
  const { unmount } = render(<PageVisibilityAttribute />);
  const root = document.documentElement;
  expect(root.hasAttribute("data-page-hidden")).toBe(false);

  act(() => setVisibility("hidden"));
  expect(root.hasAttribute("data-page-hidden")).toBe(true);

  act(() => setVisibility("visible"));
  expect(root.hasAttribute("data-page-hidden")).toBe(false);

  act(() => setVisibility("hidden"));
  unmount();
  expect(root.hasAttribute("data-page-hidden")).toBe(false);
});
