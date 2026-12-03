import { expect, test } from "vitest";
import {
  LOGO_BAR_HEIGHTS,
  getFullBleedBars,
  getLogoBars,
  getSmallFaviconBars,
} from "./logo-geometry.ts";

test("small favicons draw five whole-pixel bars, 2 px wide with 1 px gaps, inside the tile", () => {
  for (const size of [16, 24] as const) {
    const bars = getSmallFaviconBars(size);
    expect(bars).toHaveLength(5);
    bars.forEach((bar, index) => {
      expect(bar.width).toBe(2);
      if (index > 0) expect(bar.x - (bars[index - 1]!.x + 2)).toBe(1);
      expect(Number.isInteger(bar.x) && Number.isInteger(bar.y)).toBe(true);
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.x + bar.width).toBeLessThanOrEqual(size);
      expect(bar.y + bar.height).toBeLessThanOrEqual(size);
    });
    // The two shortest outer bars (21% and 14%) are the ones dropped.
    expect(bars[0]!.height).toBeGreaterThan(Math.round(0.25 * size) - 1);
    expect(Math.min(...bars.map((bar) => bar.height))).toBe(Math.round(0.25 * size));
  }
});

test("seven bars keep the specified proportions, centred vertically and horizontally", () => {
  const size = 200;
  const bars = getLogoBars({ size });
  expect(bars.map((bar) => bar.height / size)).toEqual([...LOGO_BAR_HEIGHTS]);
  bars.forEach((bar) => expect(bar.y + bar.height / 2).toBeCloseTo(size / 2));
  expect(bars[0]!.x).toBeCloseTo(size - (bars.at(-1)!.x + bars.at(-1)!.width));
});

test("maskable icon bars stay inside the safe-zone circle, so no mask shape cuts a bar", () => {
  for (const canvas of [180, 192, 512]) {
    const radius = canvas * 0.4;
    const centre = canvas / 2;
    for (const bar of getFullBleedBars(canvas)) {
      for (const x of [bar.x, bar.x + bar.width]) {
        for (const y of [bar.y, bar.y + bar.height]) {
          expect(Math.hypot(x - centre, y - centre)).toBeLessThanOrEqual(radius);
        }
      }
    }
  }
});
