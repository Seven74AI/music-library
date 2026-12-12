import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { rerunOn } from "#app/utils/rerun-on.ts";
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
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const [zoom, setZoom] = useState<TimelineZoom>(10);
  const [viewWidth, setViewWidth] = useState(0);
  const pps = pxPerSecond(zoom, viewWidth, duration);
  const contentWidth = duration > 0 ? duration * pps : 0;

  drawRef.current = () => {
    const canvas = canvasRef.current;
    const scroller = scrollRef.current;
    if (!canvas || !scroller) return;
    const width = scroller.clientWidth;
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

    // Peaks
    // A single placeholder peak means "no waveform data": draw no bars.
    if (peaks.length > 1) {
      ctx.fillStyle = colors.peak;
      const barW = full / peaks.length;
      const mid = (HEIGHT - 32) / 2;
      const from = Math.max(0, Math.floor(scrollLeft / barW));
      const to = Math.min(peaks.length, Math.ceil(viewEnd / barW));
      for (let i = from; i < to; i++) {
        const h = Math.max(1, peaks[i]! * (HEIGHT - 40));
        ctx.fillRect(i * barW, mid - h / 2, Math.max(1, barW - 0.5), h);
      }
    }

    // Word blocks
    const top = HEIGHT - 28;
    ctx.font = "11px sans-serif";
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
      ctx.save();
      ctx.globalAlpha = look.alpha;
      ctx.fillStyle = look.fill;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(x0, top, bw, 24, 4);
      else ctx.rect(x0, top, bw, 24);
      ctx.fill();
      ctx.restore();
      if (look.underline) {
        // 2 px line under the block: the playing look without relying on colour.
        ctx.fillStyle = look.underline;
        ctx.fillRect(x0, top + 25, bw, 2);
      }
      // Inside the block: the look's label colour; in the gap: the word colour.
      const label = (fill: string, cx0: number, cx1: number) => {
        if (cx1 <= cx0) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx0, top, cx1 - cx0, 24);
        ctx.clip();
        ctx.fillStyle = fill;
        ctx.fillText(word.word, x0 + 3, top + 16);
        ctx.restore();
      };
      label(look.label, x0, x0 + bw);
      label(color, x0 + bw, labelEnd);
    });

    // Playhead
    const px = timeToX(currentTime, full, duration);
    ctx.fillStyle = colors.playhead;
    ctx.fillRect(px - 1, 0, 2, HEIGHT);
  };

  useEffect(() => {
    // `drawRef` holds the latest draw; these are what it paints.
    rerunOn(peaks, duration, currentTime, words, selected, playingWord, zoom, viewWidth);
    drawRef.current();
  }, [peaks, duration, currentTime, words, selected, playingWord, zoom, viewWidth]);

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

  // Zoom change: keep the playhead in view by centring it in the new window.
  const lastZoomRef = useRef(zoom);
  useLayoutEffect(() => {
    if (lastZoomRef.current === zoom) return;
    lastZoomRef.current = zoom;
    if (pps > 0) scrollTo(Math.max(0, currentTime * pps - viewWidth / 2));
    // Only a zoom change gets past the guard above; the other values are read as they are then.
  }, [zoom, pps, currentTime, viewWidth, scrollTo]);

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

  return (
    <div className="space-y-1">
      <div role="group" aria-label="Timeline zoom" className="flex items-center gap-1">
        <span className="text-muted-foreground mr-1 text-xs">Zoom</span>
        {ZOOMS.map(({ zoom: z, label }) => (
          <Button
            key={label}
            type="button"
            size="sm"
            variant={zoom === z ? "secondary" : "outline"}
            className="h-7 px-2 text-xs"
            aria-pressed={zoom === z}
            onClick={() => setZoom(z)}
          >
            {label}
          </Button>
        ))}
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
              className="sticky left-0 block touch-none"
              style={{ height: HEIGHT }}
              onPointerDown={(e) => {
                if (!(duration > 0) || !(contentWidth > 0)) return;
                const x = pointerX(e);
                const hit = hitTestWord(x, contentWidth, duration, words);
                if (!hit.word) {
                  dragRef.current = null;
                  onSeek(round3(xToTime(x, contentWidth, duration)));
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
                const d = dragRef.current;
                dragRef.current = null;
                e.currentTarget.releasePointerCapture?.(e.pointerId);
                if (d && !d.moved) {
                  onSelect(d.word.l, d.word.w);
                  onSeek(round3(xToTime(pointerX(e), contentWidth, duration)));
                }
              }}
              onPointerCancel={() => {
                dragRef.current = null;
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
