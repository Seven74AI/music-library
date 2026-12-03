import {
  KARAOKE_MAX_WORDS_PER_LINE,
  type KaraokeLines,
  type KaraokeWord,
} from "./karaoke-lines.ts";

/** Pure, immutable edit operations over the karaoke `lines` structure. */

type TimeField = "start" | "end";

const round = (n: number) => Math.round(n * 1000) / 1000;

function cloneLines(lines: KaraokeLines): KaraokeLines {
  return lines.map((line) => line.map((w) => ({ ...w })));
}

function wordAt(lines: KaraokeLines, l: number, w: number) {
  return lines[l]?.[w];
}

function updateWord(
  lines: KaraokeLines,
  l: number,
  w: number,
  patch: Partial<KaraokeWord>,
): KaraokeLines {
  if (!wordAt(lines, l, w)) return lines;
  const out = cloneLines(lines);
  out[l]![w] = { ...out[l]![w]!, ...patch };
  return out;
}

export function editWordText(lines: KaraokeLines, l: number, w: number, text: string) {
  return updateWord(lines, l, w, { word: text });
}

export function setWordTime(
  lines: KaraokeLines,
  l: number,
  w: number,
  field: TimeField,
  value: number,
) {
  return updateWord(lines, l, w, { [field]: Math.max(0, round(value)) });
}

/** Position of a word in reading order: line index and word index. */
export type WordSlot = { l: number; w: number };

/** Every word slot in reading order (across lines; empty lines contribute none). */
export function wordSlots(lines: KaraokeLines): WordSlot[] {
  return lines.flatMap((line, l) => line.map((_, w) => ({ l, w })));
}

/** The words just before and after (l, w) in reading order, across line boundaries. */
export function flatNeighbours(
  lines: KaraokeLines,
  l: number,
  w: number,
): { prev: KaraokeWord | null; next: KaraokeWord | null } {
  const before = flatSlotBefore(lines, l, w);
  const prev = before ? lines[before.l]![before.w]! : null;
  let next: KaraokeWord | null = null;
  for (let i = l; i < lines.length && !next; i++) {
    next = lines[i]![i === l ? w + 1 : 0] ?? null;
  }
  return { prev, next };
}

/**
 * Clamp a dragged time so starts stay non-decreasing: start within
 * [prevStart, min(end, nextStart)], end within [start, nextStart].
 */
export function clampWordTime(
  field: TimeField,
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
  return round(v);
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
  const start = round(Math.max(lo, Math.min(hi, t)));
  return { start, end: round(start + len) };
}

/**
 * Set a word's start to `t` (the playhead) keeping lines valid:
 * - never before the previous word's start;
 * - the end is kept unless the new start passes it, then the word moves keeping its length;
 * - later words that start before `t` are pushed to start at `t`, keeping their length;
 * - the previous word's end is trimmed to `t` if it overlapped.
 */
export function setWordStartAt(lines: KaraokeLines, l: number, w: number, t: number) {
  const word = wordAt(lines, l, w);
  if (!word) return lines;
  const { prev } = flatNeighbours(lines, l, w);
  const start = round(Math.max(0, t, prev?.start ?? 0));
  const out = cloneLines(lines);
  const shift = (x: KaraokeWord) => {
    x.end = round(start + (x.end - x.start));
    x.start = start;
  };
  const self = out[l]![w]!;
  let changed = start !== self.start;
  if (start > self.end) shift(self);
  else self.start = start;
  // Push later words that would now start before this one.
  let pushing = true;
  for (let i = l; i < out.length && pushing; i++) {
    const line = out[i]!;
    for (let j = i === l ? w + 1 : 0; j < line.length; j++) {
      if (line[j]!.start >= start) {
        pushing = false;
        break;
      }
      shift(line[j]!);
      changed = true;
    }
  }
  // Trim the previous word's end so it no longer overlaps this start.
  const before = flatSlotBefore(out, l, w);
  if (before) {
    const p = out[before.l]![before.w]!;
    if (p.end > start) {
      p.end = start;
      changed = true;
    }
  }
  return changed ? out : lines;
}

/** Set a word's end to `t`, clamped like an end-edge drag: [start, next start]. */
export function setWordEndAt(lines: KaraokeLines, l: number, w: number, t: number) {
  const word = wordAt(lines, l, w);
  if (!word) return lines;
  const { next } = flatNeighbours(lines, l, w);
  const end = clampWordTime("end", t, word, null, next);
  return end === word.end ? lines : updateWord(lines, l, w, { end });
}

/** Move a word's start or end by `delta` seconds, clamped like a drag. */
export function nudgeWordClamped(
  lines: KaraokeLines,
  l: number,
  w: number,
  field: TimeField,
  delta: number,
) {
  const word = wordAt(lines, l, w);
  if (!word) return lines;
  const { prev, next } = flatNeighbours(lines, l, w);
  const v = clampWordTime(field, word[field] + delta, word, field === "start" ? prev : null, next);
  return v === word[field] ? lines : updateWord(lines, l, w, { [field]: v });
}

function flatSlotBefore(lines: KaraokeLines, l: number, w: number): WordSlot | null {
  for (let i = l; i >= 0; i--) {
    const line = lines[i];
    if (!line) continue;
    const j = i === l ? w - 1 : line.length - 1;
    if (j >= 0) return { l: i, w: j };
  }
  return null;
}

/** Longest span (seconds) a new word takes when it fills a gap. */
const NEW_WORD_MAX = 1;

/** Drop line l when an edit left it without words (an edit never creates empty lines). */
function dropIfEmpty(out: KaraokeLines, l: number): boolean {
  if (out[l]?.length !== 0) return false;
  out.splice(l, 1);
  return true;
}

/**
 * Insert a word with `text` before/after (l, w), timed into the gap next to it:
 * - after: from the word's end, up to 1 s, never past the next word's start;
 * - before: the last (up to) 1 s before the word's start, never before the previous word;
 * - no gap: the new word and (l, w) split (l, w)'s span at its middle.
 * Returns the new lines and the new word's slot. Blank text, a missing word, or a full line (the per-line word cap) is a no-op.
 */
export function addWordTimed(
  lines: KaraokeLines,
  l: number,
  w: number,
  where: "before" | "after",
  text: string,
): { lines: KaraokeLines; at: WordSlot } {
  const word = text.trim();
  const ref = wordAt(lines, l, w);
  if (!ref || !word) return { lines, at: { l, w } };
  if (lines[l]!.length >= KARAOKE_MAX_WORDS_PER_LINE) return { lines, at: { l, w } };
  const { prev, next } = flatNeighbours(lines, l, w);
  const nextStart = next?.start ?? Infinity;
  const out = cloneLines(lines);
  const self = out[l]![w]!;
  if (where === "after") {
    const lo = ref.end;
    let added: KaraokeWord;
    if (nextStart > lo) {
      added = { word, start: round(lo), end: round(Math.min(nextStart, lo + NEW_WORD_MAX)) };
    } else {
      const mid = round(Math.min((ref.start + ref.end) / 2, nextStart));
      added = { word, start: mid, end: ref.end };
      self.end = mid;
    }
    out[l]!.splice(w + 1, 0, added);
    return { lines: out, at: { l, w: w + 1 } };
  }
  const lo = Math.max(prev?.end ?? 0, prev?.start ?? 0);
  const hi = ref.start;
  let added: KaraokeWord;
  if (hi > lo) {
    added = { word, start: round(Math.max(lo, hi - NEW_WORD_MAX)), end: hi };
  } else {
    const mid = round(Math.min((ref.start + ref.end) / 2, nextStart));
    added = { word, start: ref.start, end: mid };
    self.start = mid;
  }
  out[l]!.splice(w, 0, added);
  return { lines: out, at: { l, w } };
}

/** Prepend a one-word line at `t` (the playhead) when the song has no words yet. */
export function addFirstWord(lines: KaraokeLines, text: string, t: number): KaraokeLines {
  const word = text.trim();
  if (!word || lines.some((line) => line.length > 0)) return lines;
  const start = round(Math.max(0, t));
  return [[{ word, start, end: round(start + NEW_WORD_MAX) }], ...cloneLines(lines)];
}

/** Delete a word; a line it leaves empty is dropped. */
export function deleteWord(lines: KaraokeLines, l: number, w: number): KaraokeLines {
  if (!wordAt(lines, l, w)) return lines;
  const out = cloneLines(lines);
  out[l]!.splice(w, 1);
  dropIfEmpty(out, l);
  return out;
}

/** Merge word w with the next word of the same line (no-op on the last word). */
export function mergeWithNext(lines: KaraokeLines, l: number, w: number): KaraokeLines {
  const a = wordAt(lines, l, w);
  const b = wordAt(lines, l, w + 1);
  if (!a || !b) return lines;
  const out = cloneLines(lines);
  out[l]!.splice(w, 2, { word: a.word + b.word, start: a.start, end: b.end });
  return out;
}

/**
 * Move word w to the adjacent line, carrying the words between it and the line
 * edge, so reading order never changes: to the previous line, words 0..w go to
 * its end; to the next line, words w.. go to its start. A source line left
 * empty is dropped. Returns the new lines and the moved word's slot.
 */
export function moveWordToLine(
  lines: KaraokeLines,
  l: number,
  w: number,
  dir: "prev" | "next",
): { lines: KaraokeLines; at: WordSlot } {
  const target = dir === "prev" ? l - 1 : l + 1;
  if (!wordAt(lines, l, w) || !lines[target]) return { lines, at: { l, w } };
  const out = cloneLines(lines);
  if (dir === "prev") {
    const at = { l: target, w: out[target]!.length + w };
    out[target]!.push(...out[l]!.splice(0, w + 1));
    dropIfEmpty(out, l);
    return { lines: out, at };
  }
  out[target]!.unshift(...out[l]!.splice(w));
  return { lines: out, at: { l: dropIfEmpty(out, l) ? l : target, w: 0 } };
}

/** Append line l+1's words to line l (both must have words). */
export function joinWithNextLine(lines: KaraokeLines, l: number): KaraokeLines {
  if (!lines[l]?.length || !lines[l + 1]?.length) return lines;
  const out = cloneLines(lines);
  out[l]!.push(...out[l + 1]!);
  out.splice(l + 1, 1);
  return out;
}

/** Only empty lines can be removed (never drops words). */
export function removeLine(lines: KaraokeLines, l: number): KaraokeLines {
  if (!lines[l] || lines[l]!.length > 0) return lines;
  const out = cloneLines(lines);
  out.splice(l, 1);
  return out;
}

/** Line break before word w: words w.. move to a new following line. */
export function splitLine(lines: KaraokeLines, l: number, w: number): KaraokeLines {
  if (!lines[l] || w <= 0 || w >= lines[l]!.length) return lines;
  const out = cloneLines(lines);
  const tail = out[l]!.splice(w);
  out.splice(l + 1, 0, tail);
  return out;
}

export function linesToText(lines: KaraokeLines): string {
  return lines.map((line) => line.map((w) => w.word).join(" ")).join("\n");
}
