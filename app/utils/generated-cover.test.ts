import { describe, expect, it } from "vitest";
import {
  COVER_PAIRS,
  COVER_SHAPES,
  generatedCoverDataUrl,
  generatedCoverFor,
  generatedCoverSvg,
  titleCoverKey,
  trackCoverKey,
} from "./generated-cover.ts";

const SAMPLE_TITLES = Array.from({ length: 400 }, (_, i) => `Title ${i}`);

describe("generatedCoverFor", () => {
  it("always yields the same pair and shape for the same input", () => {
    const key = trackCoverKey("Blue in Green", "Miles Davis");
    const first = generatedCoverFor(key);
    for (let i = 0; i < 20; i++) {
      expect(generatedCoverFor(trackCoverKey("Blue in Green", "Miles Davis"))).toEqual(first);
    }
    expect(generatedCoverDataUrl(key)).toBe(generatedCoverDataUrl(key));
  });

  it("returns a pair from the palette and a known shape", () => {
    for (const title of SAMPLE_TITLES) {
      const spec = generatedCoverFor(titleCoverKey(title));
      expect(COVER_PAIRS[spec.pairIndex]).toEqual({ bg: spec.bg, fg: spec.fg });
      expect(COVER_SHAPES).toContain(spec.shape);
    }
  });

  it("can produce all 8 pairs and all 5 shapes", () => {
    const pairs = new Set<number>();
    const shapes = new Set<string>();
    for (const title of SAMPLE_TITLES) {
      const spec = generatedCoverFor(titleCoverKey(title));
      pairs.add(spec.pairIndex);
      shapes.add(spec.shape);
    }
    expect(pairs.size).toBe(8);
    expect([...shapes].sort()).toEqual([...COVER_SHAPES].sort());
  });

  it("can combine every pair with every shape", () => {
    const combos = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      const spec = generatedCoverFor(titleCoverKey(`Album ${i}`));
      combos.add(`${spec.pairIndex}:${spec.shape}`);
    }
    expect(combos.size).toBe(40);
  });
});

describe("cover keys", () => {
  it("keys tracks on title plus artist", () => {
    expect(trackCoverKey("Intro", "A")).not.toBe(trackCoverKey("Intro", "B"));
    const specs = new Set(
      Array.from({ length: 60 }, (_, i) => {
        const spec = generatedCoverFor(trackCoverKey("Intro", `Artist ${i}`));
        return `${spec.pairIndex}:${spec.shape}`;
      }),
    );
    expect(specs.size).toBeGreaterThan(1);
  });

  it("keys albums and playlists on title only", () => {
    expect(titleCoverKey("Kind of Blue")).toBe(titleCoverKey("  kind of blue "));
    expect(titleCoverKey("Kind of Blue")).not.toBe(trackCoverKey("Kind of Blue", "Miles Davis"));
  });

  it("does not collide when title and artist split differently", () => {
    expect(trackCoverKey("a b", "c")).not.toBe(trackCoverKey("a", "b c"));
  });
});

describe("palette and svg", () => {
  it("never includes the indigo brand colours", () => {
    const brand = ["#4f46e5", "#818cf8", "#3730a3", "#c7d2fe", "#eef0ff", "#1e1b4b"];
    for (const { bg, fg } of COVER_PAIRS) {
      expect(brand).not.toContain(bg.toLowerCase());
      expect(brand).not.toContain(fg.toLowerCase());
    }
  });

  it("draws one shape in the pair's colours with no text", () => {
    for (const title of SAMPLE_TITLES.slice(0, 50)) {
      const spec = generatedCoverFor(titleCoverKey(title));
      const svg = generatedCoverSvg(spec);
      expect(svg).toContain(`fill='${spec.bg}'`);
      expect(svg).toContain(`fill='${spec.fg}'`);
      expect(svg).not.toContain("<text");
      expect(svg).not.toContain("<image");
    }
  });
});
