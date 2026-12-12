import { expect, test } from "vitest";
import {
  validateKaraokeLines,
  type KaraokeLines,
} from "#app/features/track-video/karaoke-lines.ts";
import {
  clampWordMove,
  clampWordTime,
  followScroll,
  formatRulerTime,
  hitTestLine,
  hitTestWord,
  lineSpans,
  lineZoomScroll,
  pxPerSecond,
  revealScroll,
  rulerStep,
  stepZoom,
  timeToX,
  touchHoldsBlock,
  wordBlockStyle,
  xToTime,
  type FlatWord,
  type TimelineColors,
} from "./karaoke-waveform.tsx";

const words: FlatWord[] = [
  { l: 0, w: 0, word: "a", start: 10, end: 20 },
  { l: 0, w: 1, word: "b", start: 30, end: 40 },
];

test("timeToX / xToTime round-trip and handle zero duration", () => {
  expect(timeToX(25, 1000, 100)).toBe(250);
  expect(xToTime(250, 1000, 100)).toBe(25);
  expect(xToTime(timeToX(12.34, 800, 60), 800, 60)).toBeCloseTo(12.34);
  expect(timeToX(5, 1000, 0)).toBe(0);
  expect(xToTime(5, 1000, 0)).toBe(0);
  expect(xToTime(5, 0, 10)).toBe(0);
});

test("hitTestWord finds start edge, end edge, middle, and nothing", () => {
  // width 1000, duration 100 → 10px per second; word a spans x 100..200
  expect(hitTestWord(102, 1000, 100, words)).toMatchObject({
    word: words[0],
    edge: "start",
  });
  expect(hitTestWord(198, 1000, 100, words)).toMatchObject({
    word: words[0],
    edge: "end",
  });
  expect(hitTestWord(150, 1000, 100, words)).toMatchObject({
    word: words[0],
    edge: "move",
  });
  expect(hitTestWord(250, 1000, 100, words)).toEqual({
    word: null,
    edge: null,
  });
  expect(hitTestWord(5, 1000, 100, [])).toEqual({ word: null, edge: null });
});

test("pxPerSecond: fixed windows, whole-song fit, never below fit, unknown duration", () => {
  // 149 s song on a 990 px track
  expect(pxPerSecond("song", 990, 149)).toBeCloseTo(990 / 149);
  expect(pxPerSecond(10, 990, 149)).toBe(99);
  expect(149 * pxPerSecond(10, 990, 149)).toBeCloseTo(149 * 99);
  expect(pxPerSecond(30, 990, 149)).toBe(33);
  // A 6 s song fits the width at any zoom: no scroll.
  expect(pxPerSecond(10, 990, 6)).toBe(165);
  expect(6 * pxPerSecond(30, 990, 6)).toBe(990);
  expect(pxPerSecond(10, 990, 0)).toBe(0);
  expect(pxPerSecond("song", 0, 149)).toBe(0);
});

test("followScroll leaves a visible playhead alone and re-anchors it ~10 % from the left", () => {
  expect(followScroll(500, 0, 1000)).toBeNull();
  expect(followScroll(976, 0, 1000)).toBeNull();
  // Within 24 px of the right edge, or past it.
  expect(followScroll(990, 0, 1000)).toBe(890);
  expect(followScroll(5000, 2000, 1000)).toBe(4900);
  // Left of the view (e.g. after a seek back).
  expect(followScroll(1500, 3000, 1000)).toBe(1400);
  expect(followScroll(40, 3000, 1000)).toBe(0);
});

test("revealScroll centres an off-screen word and leaves a visible one alone", () => {
  expect(revealScroll(100, 140, 0, 1000)).toBeNull();
  expect(revealScroll(3000, 3040, 0, 1000)).toBe(2520);
  // Partly visible counts as off-screen.
  expect(revealScroll(980, 1020, 0, 1000)).toBe(500);
  expect(revealScroll(100, 140, 2000, 1000)).toBe(0);
});

test("hit-testing at zoom uses content coordinates (scrollLeft + pointer)", () => {
  // 149 s at 10 s zoom on 990 px → 99 px/s; content width 14751 px.
  const pps = pxPerSecond(10, 990, 149);
  const contentWidth = 149 * pps;
  const late: FlatWord[] = [
    { l: 30, w: 0, word: "late", start: 120, end: 120.2 },
    { l: 30, w: 1, word: "word", start: 120.3, end: 120.7 },
  ];
  const scrollLeft = 11_800;
  const at = (clientX: number) => clientX + scrollLeft;
  // "late" spans content x 11880..11899.8: a 0.2 s word is ~20 px, both edges grabbable.
  expect(hitTestWord(at(81), contentWidth, 149, late)).toMatchObject({
    word: late[0],
    edge: "start",
  });
  expect(hitTestWord(at(99), contentWidth, 149, late)).toMatchObject({
    word: late[0],
    edge: "end",
  });
  expect(hitTestWord(at(130), contentWidth, 149, late)).toMatchObject({
    word: late[1],
    edge: "move",
  });
  expect(hitTestWord(at(400), contentWidth, 149, late)).toEqual({ word: null, edge: null });
});

test("clampWordTime keeps start non-decreasing and end ≥ start", () => {
  const word = { start: 10, end: 20 };
  const prev = { start: 5 };
  const next = { start: 30 };
  expect(clampWordTime("start", -3, word, null, next)).toBe(0);
  expect(clampWordTime("start", 2, word, prev, next)).toBe(5);
  expect(clampWordTime("start", 25, word, prev, next)).toBe(20);
  expect(clampWordTime("end", 5, word, prev, next)).toBe(10);
  expect(clampWordTime("end", 35, word, prev, next)).toBe(30);
  expect(clampWordTime("end", 25.12345, word, prev, null)).toBe(25.123);
});

test("clampWordMove: lower bound (prev start) wins over upper bound", () => {
  // prev=0.9, dragged 1.0-2.0 (len 1), next.start=1.5 → hi=0.5 < lo=0.9
  const r = clampWordMove(0.5, 1, { start: 0.9 }, { start: 1.5 });
  expect(r.start).toBe(0.9);
  expect(r.end).toBe(1.9);
  expect(clampWordMove(-5, 1, null, { start: 10 })).toEqual({
    start: 0,
    end: 1,
  });
  expect(clampWordMove(50, 1, { start: 2 }, { start: 10 })).toEqual({
    start: 9,
    end: 10,
  });
  expect(clampWordMove(50, 1, null, null)).toEqual({ start: 50, end: 51 });
});

test("move drag always yields lines that satisfy validateKaraokeLines", () => {
  const base: KaraokeLines = [
    [
      { word: "a", start: 0.9, end: 1.0 },
      { word: "b", start: 1.0, end: 2.0 },
    ],
    [{ word: "c", start: 1.5, end: 2.5 }],
  ];
  expect(validateKaraokeLines(base).success).toBe(true);
  const flat = base.flatMap((line, l) => line.map((x, w) => ({ ...x, l, w })));
  flat.forEach((cur, i) => {
    for (let delta = -5; delta <= 5; delta += 0.07) {
      const moved = clampWordMove(
        cur.start + delta,
        cur.end - cur.start,
        flat[i - 1] ?? null,
        flat[i + 1] ?? null,
      );
      const lines = base.map((line, l) =>
        line.map((x, w) => (l === cur.l && w === cur.w ? { ...x, ...moved } : x)),
      );
      expect(validateKaraokeLines(lines).success, `i=${i} delta=${delta}`).toBe(true);
    }
  });
});

test("word blocks: selected is solid primary, playing is brand tint with an underline, others a tint", () => {
  const colors: TimelineColors = {
    peak: "peak",
    wordA: "a",
    wordB: "b",
    foreground: "fg",
    playhead: "ph",
    mutedForeground: "muted",
    primary: "primary",
    primaryForeground: "primary-fg",
    brandTint: "tint",
    brandInk: "ink",
  };
  const selected = wordBlockStyle(0, true, false, colors);
  expect(selected).toEqual({ fill: "primary", alpha: 1, label: "primary-fg", underline: null });
  // Selected wins over playing.
  expect(wordBlockStyle(0, true, true, colors)).toEqual(selected);
  expect(wordBlockStyle(1, false, true, colors)).toEqual({
    fill: "tint",
    alpha: 1,
    label: "ink",
    underline: "ink",
  });
  // Unselected, not playing: the alternating per-line tint, never solid.
  expect(wordBlockStyle(0, false, false, colors)).toMatchObject({ fill: "a", underline: null });
  expect(wordBlockStyle(1, false, false, colors)).toMatchObject({ fill: "b", underline: null });
  expect(wordBlockStyle(1, false, false, colors).alpha).toBeLessThan(1);
});

test("timeline layout helpers: ruler steps and labels, line spans and hits, zoom steps, line centring", () => {
  // ruler step keeps labels at least ~56 px apart for each zoom
  expect(rulerStep(99)).toBe(1); // 10 s on 990 px
  expect(rulerStep(33)).toBe(2); // 30 s on 990 px
  expect(rulerStep(990 / 149)).toBe(10); // a 149 s song fitted to 990 px
  expect(rulerStep(0.05)).toBe(600); // never coarser than 10 min
  expect(rulerStep(0)).toBe(0); // unknown: no ruler
  expect(rulerStep(Number.NaN)).toBe(0);
  // ruler labels are m:ss
  expect(formatRulerTime(0)).toBe("0:00");
  expect(formatRulerTime(65)).toBe("1:05");
  expect(formatRulerTime(600)).toBe("10:00");
  // lineSpans: one span per non-empty line, first start to last end, keeping the line index
  // Line 1 is empty, so no word carries l = 1.
  const flat: FlatWord[] = [
    { l: 0, w: 0, word: "hello", start: 1, end: 1.5 },
    { l: 0, w: 1, word: "big", start: 1.6, end: 2 },
    { l: 2, w: 0, word: "bye", start: 3, end: 3.5 },
  ];
  expect(lineSpans(flat)).toEqual([
    { l: 0, start: 1, end: 2, text: "hello big" },
    { l: 2, start: 3, end: 3.5, text: "bye" },
  ]);
  expect(lineSpans([])).toEqual([]);
  // hitTestLine finds the line block under x, and nothing in a gap
  const spans = lineSpans([
    { l: 0, w: 0, word: "a", start: 10, end: 20 },
    { l: 1, w: 0, word: "b", start: 40, end: 50 },
  ]);
  // width 1000, duration 100 → 10 px per second
  expect(hitTestLine(150, 1000, 100, spans)?.l).toBe(0);
  expect(hitTestLine(450, 1000, 100, spans)?.l).toBe(1);
  // Touching lines: a click just inside the second block picks the second line.
  const touching = lineSpans([
    { l: 0, w: 0, word: "a", start: 10, end: 20 },
    { l: 1, w: 0, word: "b", start: 20, end: 30 },
  ]);
  expect(hitTestLine(201, 1000, 100, touching)?.l).toBe(1);
  expect(hitTestLine(199, 1000, 100, touching)?.l).toBe(0);
  expect(hitTestLine(300, 1000, 100, spans)).toBeNull();
  expect(hitTestLine(150, 1000, 100, [])).toBeNull();
  // stepZoom: in goes Song → 30 s → 10 s, out goes back, and it stops at the ends
  expect(stepZoom("song", 1)).toBe(30);
  expect(stepZoom(30, 1)).toBe(10);
  expect(stepZoom(10, 1)).toBe(10);
  expect(stepZoom(10, -1)).toBe(30);
  expect(stepZoom(30, -1)).toBe("song");
  expect(stepZoom("song", -1)).toBe("song");
  // lineZoomScroll centres the line, keeps a long line's start visible, never below 0
  // 100 px/s, 1000 px view: line 50..52 s → centre at x 5100.
  expect(lineZoomScroll(50, 52, 100, 1000)).toBe(4600);
  // A 14 s line is wider than the view: its start sits at the left edge.
  expect(lineZoomScroll(50, 64, 100, 1000)).toBe(5000);
  expect(lineZoomScroll(1, 2, 100, 1000)).toBe(0);
});

test("touchHoldsBlock: only a touch on a word block at 10 s / 30 s zoom holds the page for a drag", () => {
  // 1000 px for 100 s: word a spans x 100..200, b x 300..400.
  expect(touchHoldsBlock(10, 150, 1000, 100, words)).toBe(true);
  expect(touchHoldsBlock(30, 101, 1000, 100, words)).toBe(true); // start edge
  expect(touchHoldsBlock(10, 250, 1000, 100, words)).toBe(false); // empty space pans
  expect(touchHoldsBlock("song", 150, 1000, 100, words)).toBe(false); // line blocks are tap-only
  expect(touchHoldsBlock(10, 150, 1000, 0, words)).toBe(false); // no duration: no dragging yet
  expect(touchHoldsBlock(10, 150, 0, 100, words)).toBe(false);
});
