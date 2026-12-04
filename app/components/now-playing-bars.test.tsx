/**
 * @vitest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { NowPlayingBars } from "./now-playing-bars";

test("renders three decorative bars; the chip variant wraps them on white", () => {
  const { container, rerender } = render(<NowPlayingBars playing />);
  const bars = screen.getByTestId("now-playing-bars");
  expect(bars.getAttribute("aria-hidden")).toBe("true");
  expect(bars.querySelectorAll(".now-playing-bar")).toHaveLength(3);
  expect(bars.getAttribute("data-playing")).toBe("true");
  expect(container.querySelector(".bg-white")).toBeNull();

  rerender(<NowPlayingBars playing={false} chip className="absolute" />);
  expect(screen.getByTestId("now-playing-bars").getAttribute("data-playing")).toBe("false");
  const chip = container.querySelector(".bg-white");
  expect(chip?.className).toContain("absolute");
  expect(chip?.getAttribute("aria-hidden")).toBe("true");
});
