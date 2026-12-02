import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "#app/components/ui/button.tsx";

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

/**
 * Clamp a dragged time so starts stay non-decreasing: start within
 * [prevStart, min(end, nextStart)], end within [start, nextStart].
 */
export function clampWordTime(
  field: "start" | "end",
  t: number,
  word: { start: number; end: number },
  prev: { start: number } | null,
  next: { start: number } | null,
): number {
  let v = Math.max(0, t);
  if (field === "start") {
    v = Math.max(v, prev?.start ?? 0);
    v = Math.min(v, word.end);
    if (next) v = Math.min(v, next.start);
  } else {
    v = Math.max(v, word.start);
    if (next) v = Math.min(v, Math.max(next.start, word.start));
  }
  return round3(v);
}

/**
 * Clamp a whole-word move. The lower bound (previous word's start, or 0) always
 * wins over the upper bound (so the word still fits before the next start).
 */
export function clampWordMove(
  t: number,
  len: number,
  prev: { start: number } | null,
  next: { start: number } | null,
): { start: number; end: number } {
  const lo = prev?.start ?? 0;
  const hi = next ? next.start - len : Infinity;
  const start = round3(Math.max(lo, Math.min(hi, t)));
  return { start, end: round3(start + len) };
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
  onSeek,
  onSelect,
  onWordTimeChange,
}: {
  peaks: number[];
  duration: number;
  currentTime: number;
  playing: boolean;
  words: FlatWord[];
  selected: { l: number; w: number } | null;
  onSeek: (t: number) => void;
  onSelect: (l: number, w: number) => void;
  onWordTimeChange: (l: number, w: number, field: "start" | "end", t: number) => void;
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
      ctx.fillStyle = "rgba(128,128,128,0.35)";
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
      const rgb = word.l % 2 === 0 ? "59,130,246" : "236,72,153";
      ctx.fillStyle = isSel ? `rgb(${rgb})` : `rgba(${rgb},0.4)`;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(x0, top, bw, 24, 4);
      else ctx.rect(x0, top, bw, 24);
      ctx.fill();
      // Inside the block: light text; in the gap: the block's colour on the background.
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
      label(isSel ? "#fff" : "rgba(255,255,255,0.8)", x0, x0 + bw);
      label(`rgb(${rgb})`, x0 + bw, labelEnd);
    });

    // Playhead
    const px = timeToX(currentTime, full, duration);
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(px - 1, 0, 2, HEIGHT);
  };

  useEffect(() => {
    drawRef.current();
  }, [peaks, duration, currentTime, words, selected, zoom, viewWidth]);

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

  const scrollTo = (left: number) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.scrollLeft = left;
    drawRef.current();
  };

  // Zoom change: keep the playhead in view by centring it in the new window.
  const lastZoomRef = useRef(zoom);
  useLayoutEffect(() => {
    if (lastZoomRef.current === zoom) return;
    lastZoomRef.current = zoom;
    if (pps > 0) scrollTo(Math.max(0, currentTime * pps - viewWidth / 2));
    // Only on zoom change; the other values are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  // Follow the playhead while playing; a paused editor scrolls freely.
  useEffect(() => {
    if (!playing || dragRef.current || !(pps > 0)) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const left = followScroll(currentTime * pps, scroller.scrollLeft, viewWidth);
    if (left !== null) scrollTo(left);
  }, [playing, currentTime, pps, viewWidth]);

  // Reveal a newly selected word (not on every drag frame or zoom step).
  const ready = pps > 0;
  useEffect(() => {
    if (!selected || !ready) return;
    const scroller = scrollRef.current;
    const word = words.find((k) => k.l === selected.l && k.w === selected.w);
    if (!scroller || !word) return;
    const left = revealScroll(
      word.start * pps,
      word.end * pps,
      scroller.scrollLeft,
      scroller.clientWidth,
    );
    if (left !== null) scrollTo(left);
    // Selection changes and first readiness only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.l, selected?.w, ready]);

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
      <div
        ref={scrollRef}
        className="w-full overflow-x-auto rounded border"
        data-testid="karaoke-waveform"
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
              if (!d.moved && Math.abs(x - d.startX) < 2) return;
              d.moved = true;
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
  );
}
