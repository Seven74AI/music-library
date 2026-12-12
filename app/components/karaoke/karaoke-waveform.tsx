import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "#app/components/ui/button.tsx";
import { clampWordMove, clampWordTime } from "#app/features/track-video/karaoke-edit.ts";

// The timing clamps live with the other pure edit ops; re-exported for existing callers.
export { clampWordMove, clampWordTime };

export type FlatWord = {
  l: number;
  w: number;
  word: string;
  start: number;
  end: number;
};

export type WordEdge = "start" | "end" | "move";

const EDGE_PX = 8;
const TOLERANCE_PX = 3;
const HEIGHT = 120;
/** Canvas layout (y, px): time ruler on top, word blocks about half the height, peaks behind. */
const RULER_H = 16;
const BLOCK_TOP = 30;
const BLOCK_H = 56;
/** Smallest spacing between ruler labels. */
const RULER_MIN_PX = 56;
const RULER_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
/** Ctrl/⌘+wheel steps zoom at most once per this many ms. */
const WHEEL_STEP_MS = 150;
/** Gap kept between the playhead and the right edge before following scrolls. */
const FOLLOW_EDGE_PX = 24;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Canvas colours from the theme tokens in tailwind.css; fallbacks when a token is unset (jsdom). */
const TIMELINE_COLORS = {
  peak: ["--timeline-peak", "rgba(128,128,128,0.35)"],
  wordA: ["--timeline-word-a", "rgb(59,130,246)"],
  wordB: ["--timeline-word-b", "rgb(236,72,153)"],
  foreground: ["--foreground", "rgba(255,255,255,0.8)"],
  playhead: ["--timeline-playhead", "#f59e0b"],
  // Ruler ticks and labels.
  mutedForeground: ["--muted-foreground", "rgba(128,128,128,0.9)"],
  // Selected word: the indigo fill used for selection everywhere in the editor.
  primary: ["--primary", "#4f46e5"],
  primaryForeground: ["--primary-foreground", "#fff"],
  // Playing word (not selected): brand tint with brand ink text and an underline.
  brandTint: ["--brand-tint", "#eef0ff"],
  brandInk: ["--brand-ink", "#3730a3"],
} as const;

export type TimelineColors = Record<keyof typeof TIMELINE_COLORS, string>;

function readTimelineColors(el: Element): TimelineColors {
  const style = getComputedStyle(el);
  const out = {} as TimelineColors;
  for (const [key, [token, fallback]] of Object.entries(TIMELINE_COLORS)) {
    out[key as keyof typeof TIMELINE_COLORS] = style.getPropertyValue(token).trim() || fallback;
  }
  return out;
}

/** How one word block is drawn: fill (and its opacity), label colour inside it, optional underline. */
export type WordBlockStyle = {
  fill: string;
  alpha: number;
  label: string;
  underline: string | null;
};

/**
 * The look of a word block. Selected wins over playing: solid `primary` with a
 * `primary-foreground` label. Playing (not selected): opaque `brand-tint`, a
 * `brand-ink` label and a `brand-ink` underline, so it differs from the
 * selected look without colour. Others: a translucent tint of the alternating
 * per-line word colour with the page text colour.
 */
export function wordBlockStyle(
  line: number,
  isSelected: boolean,
  isPlaying: boolean,
  colors: TimelineColors,
): WordBlockStyle {
  if (isSelected) {
    return { fill: colors.primary, alpha: 1, label: colors.primaryForeground, underline: null };
  }
  if (isPlaying) {
    return { fill: colors.brandTint, alpha: 1, label: colors.brandInk, underline: colors.brandInk };
  }
  return {
    fill: line % 2 === 0 ? colors.wordA : colors.wordB,
    alpha: 0.35,
    label: colors.foreground,
    underline: null,
  };
}

export type TimelineStatus = "loading-audio" | "loading-peaks" | "unavailable";
const STATUS_TEXT: Record<TimelineStatus, string> = {
  "loading-audio": "Loading audio… Dragging words on the timeline works once it has loaded.",
  "loading-peaks": "Loading waveform…",
  unavailable: "Timeline unavailable: the audio could not be loaded.",
};

/** Visible window: the whole song, or a fixed number of seconds. */
export type TimelineZoom = "song" | 30 | 10;
const ZOOMS: { zoom: TimelineZoom; label: string }[] = [
  { zoom: "song", label: "Song" },
  { zoom: 30, label: "30 s" },
  { zoom: 10, label: "10 s" },
];

/**
 * Pixels per second for a zoom level. Never below "fit the whole song in the
 * view", so a song shorter than the window never scrolls. 0 when unknown.
 */
export function pxPerSecond(zoom: TimelineZoom, viewWidth: number, duration: number): number {
  if (!(viewWidth > 0) || !(duration > 0)) return 0;
  const fit = viewWidth / duration;
  return zoom === "song" ? fit : Math.max(fit, viewWidth / zoom);
}

/** One zoom step: dir 1 zooms in (Song → 30 s → 10 s), -1 zooms out; stops at the ends. */
export function stepZoom(zoom: TimelineZoom, dir: 1 | -1): TimelineZoom {
  const i = ZOOMS.findIndex((z) => z.zoom === zoom);
  const next = Math.min(ZOOMS.length - 1, Math.max(0, i + dir));
  return ZOOMS[next]!.zoom;
}

/** Seconds between ruler labels: the first step whose labels sit ≥ RULER_MIN_PX apart. 0 = no ruler. */
export function rulerStep(pps: number): number {
  if (!(pps > 0)) return 0;
  return RULER_STEPS.find((step) => step * pps >= RULER_MIN_PX) ?? RULER_STEPS.at(-1)!;
}

/** Ruler label: `m:ss`. */
export function formatRulerTime(s: number): string {
  const total = Math.max(0, Math.round(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** A line as one timeline block (Song zoom): its index, time span and text. */
export type LineSpan = { l: number; start: number; end: number; text: string };

/** One span per non-empty line, from its first word's start to its last word's end. */
export function lineSpans(words: FlatWord[]): LineSpan[] {
  const spans: LineSpan[] = [];
  for (const word of words) {
    const last = spans.at(-1);
    if (last && last.l === word.l) {
      last.end = word.end;
      last.text += ` ${word.word}`;
    } else {
      spans.push({ l: word.l, start: word.start, end: word.end, text: word.word });
    }
  }
  return spans;
}

/** The line block under pixel x, or null (a gap between lines). */
export function hitTestLine(
  x: number,
  width: number,
  duration: number,
  spans: LineSpan[],
): LineSpan | null {
  // The nearest block within the tolerance, so touching lines resolve to the one under x.
  let best: { span: LineSpan; dist: number } | null = null;
  for (const span of spans) {
    const x0 = timeToX(span.start, width, duration);
    const x1 = Math.max(x0 + 2, timeToX(span.end, width, duration));
    const dist = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
    if (dist <= TOLERANCE_PX && (!best || dist < best.dist)) best = { span, dist };
  }
  return best?.span ?? null;
}

/**
 * scrollLeft that centres a line span [start, end] (seconds) in the view; a
 * line wider than the view is aligned to its start so the start stays visible.
 */
export function lineZoomScroll(start: number, end: number, pps: number, viewWidth: number): number {
  const centred = ((start + end) / 2) * pps - viewWidth / 2;
  return Math.max(0, Math.min(centred, start * pps));
}

/**
 * While playing: when the playhead (content x) is left of the view or within
 * FOLLOW_EDGE_PX of its right edge, return a scrollLeft that puts it ~10 % from
 * the left; otherwise null (leave the scroll alone).
 */
export function followScroll(playX: number, scrollLeft: number, viewWidth: number): number | null {
  if (playX >= scrollLeft && playX <= scrollLeft + viewWidth - FOLLOW_EDGE_PX) return null;
  return Math.max(0, playX - viewWidth * 0.1);
}

/** scrollLeft that centres content span [x0, x1], or null when it is fully visible. */
export function revealScroll(
  x0: number,
  x1: number,
  scrollLeft: number,
  viewWidth: number,
): number | null {
  if (x0 >= scrollLeft && x1 <= scrollLeft + viewWidth) return null;
  return Math.max(0, (x0 + x1) / 2 - viewWidth / 2);
}

export function timeToX(t: number, width: number, duration: number): number {
  if (!(duration > 0)) return 0;
  return (t / duration) * width;
}

export function xToTime(x: number, width: number, duration: number): number {
  if (!(width > 0) || !(duration > 0)) return 0;
  return (x / width) * duration;
}

/** Find the word under pixel x and which part of it (edge or middle) was hit. */
export function hitTestWord(
  x: number,
  width: number,
  duration: number,
  words: FlatWord[],
): { word: FlatWord; edge: WordEdge } | { word: null; edge: null } {
  let best: { word: FlatWord; edge: WordEdge; dist: number } | null = null;
  for (const word of words) {
    const x0 = timeToX(word.start, width, duration);
    const x1 = timeToX(word.end, width, duration);
    if (x < x0 - TOLERANCE_PX || x > x1 + TOLERANCE_PX) continue;
    const dStart = Math.abs(x - x0);
    const dEnd = Math.abs(x - x1);
    let edge: WordEdge = "move";
    let dist: number;
    if (dStart <= EDGE_PX && dStart <= dEnd) {
      edge = "start";
      dist = dStart;
    } else if (dEnd <= EDGE_PX) {
      edge = "end";
      dist = dEnd;
    } else {
      dist = Math.min(dStart, dEnd) + EDGE_PX;
    }
    if (!best || dist < best.dist) best = { word, edge, dist };
  }
  return best ? { word: best.word, edge: best.edge } : { word: null, edge: null };
}

/**
 * Should a touch that starts at content x hold the page still (so the finger
 * drags a word) rather than let the browser pan? Only on a word block at 10 s
 * or 30 s zoom, once the duration is known (dragging needs it). Song-zoom line
 * blocks are tap-only, so a touch there pans like empty space.
 */
export function touchHoldsBlock(
  zoom: TimelineZoom,
  x: number,
  width: number,
  duration: number,
  words: FlatWord[],
): boolean {
  if (zoom === "song" || !(duration > 0) || !(width > 0)) return false;
  return hitTestWord(x, width, duration, words).word !== null;
}

/** A finger that moves more than this (px) before lifting is not a tap. */
const TAP_SLOP_PX = 10;

/** Touch, zoom and size class shared with the editor's other controls: 44 px on phones and touch. */
const ZOOM_BUTTON = "h-11 px-2 text-xs sm:h-8 pointer-coarse:h-11";

type Drag = {
  word: FlatWord;
  edge: WordEdge;
  startX: number;
  origStart: number;
  origEnd: number;
  moved: boolean;
};

/**
 * Horizontally scrolling, zoomable timeline. The canvas is only as wide as the
 * view (sticky inside a spacer of full content width) and draws the visible
 * window; all hit-testing works in content coordinates (x from song start).
 */
export function KaraokeWaveform({
  peaks,
  duration,
  currentTime,
  playing,
  words,
  selected,
  playingWord = null,
  onSeek,
  onSelect,
  onWordTimeChange,
  onDragStart,
  status = null,
  controls = null,
}: {
  peaks: number[];
  duration: number;
  currentTime: number;
  playing: boolean;
  words: FlatWord[];
  selected: { l: number; w: number } | null;
  /** The word being sung at the playhead (the preview's active word), drawn with the playing look. */
  playingWord?: { l: number; w: number } | null;
  onSeek: (t: number) => void;
  onSelect: (l: number, w: number) => void;
  onWordTimeChange: (l: number, w: number, field: "start" | "end", t: number) => void;
  /** Called once per drag, when it first moves (before the first time change). */
  onDragStart?: () => void;
  /** Why the timeline is not fully usable yet (audio or waveform still loading, or audio failed). */
  status?: TimelineStatus | null;
  /** Rendered at the start of the zoom row (the editor's transport), so they share one row. */
  controls?: React.ReactNode;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  /**
   * A touch that seeks (empty space) or opens a line (Song zoom) waits for the
   * finger to lift: a pan in between cancels the pointer and drops it.
   */
  const tapRef = useRef<{ x: number; clientX: number; clientY: number } | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const [zoom, setZoom] = useState<TimelineZoom>(10);
  const [viewWidth, setViewWidth] = useState(0);
  const pps = pxPerSecond(zoom, viewWidth, duration);
  const contentWidth = duration > 0 ? duration * pps : 0;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const scroller = scrollRef.current;
    if (!canvas || !scroller) return;
    // The measured width: a resize paints again through `viewWidth`.
    const width = viewWidth;
    const scrollLeft = scroller.scrollLeft;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = HEIGHT * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${HEIGHT}px`;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return;
    const colors = readTimelineColors(canvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, HEIGHT);
    const full = duration * pxPerSecond(zoom, width, duration);
    if (!(duration > 0) || width <= 0 || !(full > 0)) return;
    // Draw in content coordinates shifted to the visible window.
    ctx.translate(-scrollLeft, 0);
    const viewEnd = scrollLeft + width;

    const drawPps = full / duration;

    // Time ruler (y 0..RULER_H): a tick and an m:ss label every `step` seconds.
    const step = rulerStep(drawPps);
    if (step > 0) {
      ctx.save();
      ctx.fillStyle = colors.mutedForeground;
      ctx.font = "10px sans-serif";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = 0.4;
      ctx.fillRect(scrollLeft, RULER_H - 1, width, 1);
      ctx.globalAlpha = 1;
      const first = Math.max(0, Math.floor(scrollLeft / drawPps / step) * step);
      for (let t = first; t <= duration && t * drawPps <= viewEnd; t += step) {
        const x = t * drawPps;
        ctx.fillRect(x, 0, 1, RULER_H);
        ctx.fillText(formatRulerTime(t), x + 3, RULER_H / 2);
      }
      ctx.restore();
    }

    // Peaks, dimmed, centred in the area below the ruler.
    // A single placeholder peak means "no waveform data": draw no bars.
    if (peaks.length > 1) {
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = colors.peak;
      const barW = full / peaks.length;
      const mid = RULER_H + (HEIGHT - RULER_H) / 2;
      const maxH = HEIGHT - RULER_H - 8;
      const from = Math.max(0, Math.floor(scrollLeft / barW));
      const to = Math.min(peaks.length, Math.ceil(viewEnd / barW));
      for (let i = from; i < to; i++) {
        const h = Math.max(1, peaks[i]! * maxH);
        ctx.fillRect(i * barW, mid - h / 2, Math.max(1, barW - 0.5), h);
      }
      ctx.restore();
    }

    // Blocks: one per word, or one per line at Song zoom.
    const top = BLOCK_TOP;
    ctx.font = "12px sans-serif";
    ctx.textBaseline = "middle";
    const drawBlock = (
      text: string,
      x0: number,
      bw: number,
      labelEnd: number,
      look: WordBlockStyle,
      gapColor: string,
    ) => {
      ctx.save();
      ctx.globalAlpha = look.alpha;
      ctx.fillStyle = look.fill;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(x0, top, bw, BLOCK_H, 4);
      else ctx.rect(x0, top, bw, BLOCK_H);
      ctx.fill();
      ctx.restore();
      if (look.underline) {
        // 2 px line under the block: the playing look without relying on colour.
        ctx.fillStyle = look.underline;
        ctx.fillRect(x0, top + BLOCK_H + 1, bw, 2);
      }
      // Inside the block: the look's label colour; in the gap: the word colour.
      const label = (fill: string, cx0: number, cx1: number) => {
        if (cx1 <= cx0) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx0, top, cx1 - cx0, BLOCK_H);
        ctx.clip();
        ctx.fillStyle = fill;
        ctx.fillText(text, x0 + 3, top + BLOCK_H / 2);
        ctx.restore();
      };
      label(look.label, x0, x0 + bw);
      label(gapColor, x0 + bw, labelEnd);
    };
    if (zoom === "song") {
      // Line blocks are click-only; each label is clipped to its block.
      for (const span of lineSpans(words)) {
        const x0 = timeToX(span.start, full, duration);
        const x1 = timeToX(span.end, full, duration);
        const bw = Math.max(2, x1 - x0 - 1);
        if (x0 + bw < scrollLeft || x0 > viewEnd) continue;
        const look = wordBlockStyle(
          span.l,
          selected?.l === span.l,
          playingWord?.l === span.l,
          colors,
        );
        drawBlock(span.text, x0, bw, x0 + bw, look, look.label);
      }
    } else {
      words.forEach((word, i) => {
        const x0 = timeToX(word.start, full, duration);
        const x1 = timeToX(word.end, full, duration);
        const bw = Math.max(2, x1 - x0 - 1);
        const next = words[i + 1];
        // The label may run on into the gap before the next word, so short words still read.
        const labelEnd = Math.max(x0 + bw, next ? timeToX(next.start, full, duration) - 1 : full);
        if (labelEnd < scrollLeft || x0 > viewEnd) return;
        const isSel = selected?.l === word.l && selected?.w === word.w;
        const isPlaying = playingWord?.l === word.l && playingWord?.w === word.w;
        const look = wordBlockStyle(word.l, isSel, isPlaying, colors);
        const color = word.l % 2 === 0 ? colors.wordA : colors.wordB;
        drawBlock(word.word, x0, bw, labelEnd, look, color);
      });
    }

    // Playhead
    const px = timeToX(currentTime, full, duration);
    ctx.fillStyle = colors.playhead;
    ctx.fillRect(px - 1, 0, 2, HEIGHT);
  }, [peaks, duration, currentTime, words, selected, playingWord, zoom, viewWidth]);
  // The latest draw, for the scroll and theme listeners.
  drawRef.current = draw;

  useEffect(() => {
    draw();
  }, [draw]);

  // A theme switch (class on <html>) repaints, even while paused.
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const mo = new MutationObserver(() => drawRef.current());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const measure = () => setViewWidth(scroller.clientWidth);
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(scroller);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const scrollTo = useCallback((left: number) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.scrollLeft = left;
    drawRef.current();
  }, []);

  // Zoom change: centre the clicked line (Song zoom line click), otherwise
  // keep the playhead in view by centring it in the new window.
  const lastZoomRef = useRef(zoom);
  const pendingCentreRef = useRef<LineSpan | null>(null);
  useLayoutEffect(() => {
    if (lastZoomRef.current === zoom) return;
    lastZoomRef.current = zoom;
    const line = pendingCentreRef.current;
    pendingCentreRef.current = null;
    if (!(pps > 0)) return;
    if (line) scrollTo(lineZoomScroll(line.start, line.end, pps, viewWidth));
    else scrollTo(Math.max(0, currentTime * pps - viewWidth / 2));
    // Only a zoom change gets past the guard above; the other values are read as they are then.
  }, [zoom, pps, currentTime, viewWidth, scrollTo]);

  // Ctrl/⌘+wheel over the timeline steps the zoom (a plain wheel scrolls as usual).
  // Native and non-passive so preventDefault stops the browser's page zoom;
  // stopPropagation keeps it from counting as hand-scrolling the Lines.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let last = -Infinity;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (now - last < WHEEL_STEP_MS) return;
      last = now;
      const dir = e.deltaY < 0 ? 1 : -1;
      setZoom((z) => stepZoom(z, dir));
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, []);

  // A touch on a word block (10 s / 30 s zoom) drags the word: native and
  // non-passive so preventDefault stops the browser's pan. Anywhere else the
  // canvas lets the browser pan (`touch-action: pan-x`, sideways only).
  const touchRef = useRef({ zoom, words, contentWidth, duration });
  touchRef.current = { zoom, words, contentWidth, duration };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!touch || e.touches.length > 1) return;
      const t = touchRef.current;
      const x =
        touch.clientX - canvas.getBoundingClientRect().left + (scrollRef.current?.scrollLeft ?? 0);
      if (touchHoldsBlock(t.zoom, x, t.contentWidth, t.duration, t.words)) e.preventDefault();
    };
    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    return () => canvas.removeEventListener("touchstart", onTouchStart);
  }, []);

  // Follow the playhead while playing; a paused editor scrolls freely.
  useEffect(() => {
    if (!playing || dragRef.current || !(pps > 0)) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const left = followScroll(currentTime * pps, scroller.scrollLeft, viewWidth);
    if (left !== null) scrollTo(left);
  }, [playing, currentTime, pps, viewWidth, scrollTo]);

  // Reveal a newly selected word (not on every drag frame or zoom step).
  const ready = pps > 0;
  const selectedLine = selected?.l;
  const selectedWord = selected?.w;
  // Read as they are when the selection changes; neither one runs the effect.
  const revealInputsRef = useRef({ words, pps });
  revealInputsRef.current = { words, pps };
  useEffect(() => {
    if (selectedLine === undefined || selectedWord === undefined || !ready) return;
    const scroller = scrollRef.current;
    const inputs = revealInputsRef.current;
    const word = inputs.words.find((k) => k.l === selectedLine && k.w === selectedWord);
    if (!scroller || !word) return;
    const left = revealScroll(
      word.start * inputs.pps,
      word.end * inputs.pps,
      scroller.scrollLeft,
      scroller.clientWidth,
    );
    if (left !== null) scrollTo(left);
    // Selection changes and first readiness only.
  }, [selectedLine, selectedWord, ready, scrollTo]);

  /** Pointer x in content coordinates (from the start of the song). */
  const pointerX = (e: React.PointerEvent) =>
    e.clientX -
    canvasRef.current!.getBoundingClientRect().left +
    (scrollRef.current?.scrollLeft ?? 0);

  const applyDrag = (d: Drag, x: number) => {
    const delta = xToTime(x - d.startX, contentWidth, duration);
    const i = words.findIndex((k) => k.l === d.word.l && k.w === d.word.w);
    const prev = words[i - 1] ?? null;
    const next = words[i + 1] ?? null;
    const orig = { start: d.origStart, end: d.origEnd };
    const emit = (f: "start" | "end", t: number) => onWordTimeChange(d.word.l, d.word.w, f, t);
    if (d.edge === "start") {
      emit("start", clampWordTime("start", d.origStart + delta, orig, prev, next));
    } else if (d.edge === "end") {
      emit("end", clampWordTime("end", d.origEnd + delta, orig, null, next));
    } else {
      const len = d.origEnd - d.origStart;
      const { start: newStart } = clampWordMove(d.origStart + delta, len, prev, next);
      // Write end first when moving right so end >= start holds at each step.
      if (newStart >= d.word.start) {
        emit("end", round3(newStart + len));
        emit("start", newStart);
      } else {
        emit("start", newStart);
        emit("end", round3(newStart + len));
      }
    }
  };

  /**
   * A click (or a touch tap, on lift) outside a word block: at Song zoom open
   * the line under x (seek to it, zoom to 10 s centred on it) or seek to the
   * gap; at 10 s / 30 s seek there.
   */
  const tapAt = (x: number) => {
    if (!(duration > 0) || !(contentWidth > 0)) return;
    if (zoom === "song") {
      const line = hitTestLine(x, contentWidth, duration, lineSpans(words));
      if (line) {
        pendingCentreRef.current = line;
        onSeek(line.start);
        setZoom(10);
        return;
      }
    }
    onSeek(round3(xToTime(x, contentWidth, duration)));
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {controls}
        <div role="group" aria-label="Timeline zoom" className="flex items-center gap-1">
          <span className="text-muted-foreground mr-1 text-xs">Zoom</span>
          {ZOOMS.map(({ zoom: z, label }) => (
            <Button
              key={label}
              type="button"
              size="sm"
              variant={zoom === z ? "secondary" : "outline"}
              className={ZOOM_BUTTON}
              aria-pressed={zoom === z}
              onClick={() => setZoom(z)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      {/* The status overlays the timeline box so it never adds height to the pinned player. */}
      <div className="relative">
        {status ? (
          <p
            role="status"
            data-testid="timeline-status"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-2"
          >
            <span className="bg-background/90 text-muted-foreground rounded px-2 py-1 text-center text-xs">
              {STATUS_TEXT[status]}
            </span>
          </p>
        ) : null}
        <div
          ref={scrollRef}
          className="w-full overflow-x-auto rounded border"
          data-testid="karaoke-waveform"
          aria-busy={status === "loading-audio" || status === "loading-peaks" ? true : undefined}
          // Not a tab stop: keyboard control of the timeline is out of scope.
          tabIndex={-1}
          onScroll={() => drawRef.current()}
        >
          <div style={{ width: Math.max(viewWidth, contentWidth) || "100%", height: HEIGHT }}>
            <canvas
              ref={canvasRef}
              data-peaks={peaks.length}
              aria-label="Waveform timeline"
              role="img"
              className="sticky left-0 block"
              // A finger pans the timeline sideways unless it starts on a word block, where
              // the native touchstart listener above holds it still. No vertical page pan, so a
              // touch on the pinned player never scrolls Lines.
              style={{ height: HEIGHT, touchAction: "pan-x" }}
              onPointerDown={(e) => {
                tapRef.current = null;
                if (!(duration > 0) || !(contentWidth > 0)) return;
                const x = pointerX(e);
                // Touch: seeking or opening a line waits for pointerup, so a pan never seeks.
                const deferTap = () => {
                  dragRef.current = null;
                  if (e.pointerType !== "touch") return false;
                  tapRef.current = { x, clientX: e.clientX, clientY: e.clientY };
                  return true;
                };
                if (zoom === "song") {
                  if (!deferTap()) tapAt(x);
                  return;
                }
                const hit = hitTestWord(x, contentWidth, duration, words);
                if (!hit.word) {
                  if (!deferTap()) tapAt(x);
                  return;
                }
                dragRef.current = {
                  word: hit.word,
                  edge: hit.edge,
                  startX: x,
                  origStart: hit.word.start,
                  origEnd: hit.word.end,
                  moved: false,
                };
                e.currentTarget.setPointerCapture?.(e.pointerId);
              }}
              onPointerMove={(e) => {
                const tap = tapRef.current;
                if (
                  tap &&
                  Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > TAP_SLOP_PX
                ) {
                  tapRef.current = null;
                }
                const d = dragRef.current;
                if (!d) return;
                const x = pointerX(e);
                if (!d.moved) {
                  if (Math.abs(x - d.startX) < 2) return;
                  d.moved = true;
                  onDragStart?.();
                }
                applyDrag(d, x);
              }}
              onPointerUp={(e) => {
                const tap = tapRef.current;
                tapRef.current = null;
                if (tap) tapAt(tap.x);
                const d = dragRef.current;
                dragRef.current = null;
                e.currentTarget.releasePointerCapture?.(e.pointerId);
                if (d && !d.moved) {
                  onSelect(d.word.l, d.word.w);
                  onSeek(round3(xToTime(pointerX(e), contentWidth, duration)));
                }
              }}
              onPointerCancel={() => {
                // The browser took the touch for a pan: no seek, no drag.
                dragRef.current = null;
                tapRef.current = null;
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
