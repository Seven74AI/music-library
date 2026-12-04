/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { PlayerSeekSlider } from "./player-seek-slider";

function renderSlider(props: Partial<React.ComponentProps<typeof PlayerSeekSlider>> = {}) {
  const onSeekTo = vi.fn();
  const view = render(
    <PlayerSeekSlider currentTime={64} duration={168} onSeekTo={onSeekTo} {...props} />,
  );
  const slider = screen.getByRole("slider", { name: "Seek" });
  const track = screen.getByTestId("player-seek-fill").parentElement!;
  track.getBoundingClientRect = () =>
    ({ left: 10, width: 200, right: 210, top: 0, bottom: 6, height: 6, x: 10, y: 0 }) as DOMRect;
  return { slider, onSeekTo, rerender: view.rerender };
}

test("slider seeks by keys, tap and drag and exposes value text and time under the bar", async () => {
  const user = userEvent.setup();
  const { slider, onSeekTo, rerender } = renderSlider();

  expect(slider).toHaveAttribute("aria-valuetext", "1:04 of 2:48");
  expect(screen.getByTestId("player-seek-elapsed")).toHaveTextContent("1:04");
  expect(screen.getByTestId("player-seek-total")).toHaveTextContent("2:48");

  slider.focus();
  await user.keyboard("{ArrowRight}{ArrowLeft}{PageUp}{PageDown}");
  expect(onSeekTo.mock.calls.map(([seconds]) => seconds)).toEqual([69, 59, 94, 34]);

  // Keys clamp at both ends.
  onSeekTo.mockClear();
  rerender(<PlayerSeekSlider currentTime={166} duration={168} onSeekTo={onSeekTo} />);
  await user.keyboard("{ArrowRight}");
  rerender(<PlayerSeekSlider currentTime={2} duration={168} onSeekTo={onSeekTo} />);
  await user.keyboard("{PageDown}");
  await user.keyboard("{End}");
  expect(onSeekTo.mock.calls.map(([seconds]) => seconds)).toEqual([168, 0, 168]);

  // Tap the middle of the track: 110 is half way along the 10..210 track.
  onSeekTo.mockClear();
  fireEvent.pointerDown(slider, { clientX: 110, pointerId: 1, isPrimary: true });
  fireEvent.pointerUp(slider, { clientX: 110, pointerId: 1, isPrimary: true });
  expect(onSeekTo).toHaveBeenLastCalledWith(84);

  // Drag: nothing is committed until release, then the release position is used (clamped).
  onSeekTo.mockClear();
  fireEvent.pointerDown(slider, { clientX: 60, pointerId: 2, isPrimary: true });
  fireEvent.pointerMove(slider, { clientX: 160, pointerId: 2, isPrimary: true });
  expect(onSeekTo).not.toHaveBeenCalled();
  expect(slider).toHaveAttribute("aria-valuetext", "2:06 of 2:48");
  fireEvent.pointerUp(slider, { clientX: 400, pointerId: 2, isPrimary: true });
  expect(onSeekTo).toHaveBeenCalledWith(168);

  // A cancelled drag (for example the system back gesture) seeks nowhere.
  onSeekTo.mockClear();
  fireEvent.pointerDown(slider, { clientX: 60, pointerId: 3, isPrimary: true });
  fireEvent.pointerCancel(slider, { pointerId: 3, isPrimary: true });
  expect(onSeekTo).not.toHaveBeenCalled();
});

test("slider ignores input while the duration is unknown", async () => {
  const user = userEvent.setup();
  const { slider, onSeekTo } = renderSlider({ duration: Number.NaN });

  expect(slider).toHaveAttribute("aria-disabled", "true");
  slider.focus();
  await user.keyboard("{ArrowRight}");
  fireEvent.pointerDown(slider, { clientX: 110, pointerId: 1, isPrimary: true });
  fireEvent.pointerUp(slider, { clientX: 110, pointerId: 1, isPrimary: true });
  expect(onSeekTo).not.toHaveBeenCalled();
});

/** WCAG relative luminance contrast of two hex colours. */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

test("fill and thumb stay at least 3:1 against the track in both themes", () => {
  // The real tokens: first declaration is the light theme, second the dark theme.
  const css = readFileSync(resolve(__dirname, "../styles/tailwind.css"), "utf8");
  const tokens = (name: string) =>
    [...css.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`, "g"))].map((m) => m[1]!);
  const [lightPrimary, darkPrimary] = tokens("primary");
  const [lightTrack, darkTrack] = tokens("progress-track");
  expect(contrast(lightPrimary!, lightTrack!)).toBeGreaterThanOrEqual(3);
  expect(contrast(darkPrimary!, darkTrack!)).toBeGreaterThanOrEqual(3);
});
