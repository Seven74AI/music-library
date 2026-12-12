import { describe, expect, test } from "vitest";
import {
  addFirstWord,
  addWordTimed,
  deleteWord,
  editWordText,
  joinWithNextLine,
  linesToText,
  mergeWithNext,
  moveWordToLine,
  nudgeWordClamped,
  removeLine,
  setWordEndAt,
  setWordStartAt,
  setWordTime,
  shiftLine,
  shiftToEnd,
  splitLine,
} from "./karaoke-edit.ts";
import {
  KARAOKE_MAX_WORDS_PER_LINE,
  validateKaraokeLines,
  type KaraokeLines,
} from "./karaoke-lines.ts";

const base = (): KaraokeLines => [
  [
    { word: "hello", start: 1, end: 1.5 },
    { word: "big", start: 1.6, end: 2 },
    { word: "world", start: 2, end: 2.5 },
  ],
  [{ word: "bye", start: 3, end: 3.5 }],
];

describe("karaoke-edit", () => {
  test("editWordText changes only the text", () => {
    const out = editWordText(base(), 0, 1, "small");
    expect(out[0]![1]).toEqual({ word: "small", start: 1.6, end: 2 });
  });

  test("setWordTime sets an exact value", () => {
    expect(setWordTime(base(), 1, 0, "end", 4.25)[1]![0]!.end).toBe(4.25);
  });

  test("addWordTimed fills the gap next to the word, or splits its span when there is none", () => {
    const w = (word: string, start: number, end: number) => ({ word, start, end });
    const valid = (lines: KaraokeLines) => expect(validateKaraokeLines(lines).success).toBe(true);
    // After, gap of 0.5 s: the whole gap; text is trimmed; the new slot is returned.
    let r = addWordTimed([[w("a", 1, 1.5), w("b", 2, 2.5)]], 0, 0, "after", "  x ");
    expect(r.lines[0]).toEqual([w("a", 1, 1.5), w("x", 1.5, 2), w("b", 2, 2.5)]);
    expect(r.at).toEqual({ l: 0, w: 1 });
    valid(r.lines);
    // After, long gap (across a line break) or no next word: 1 s from the end.
    r = addWordTimed([[w("a", 1, 1.5)], [w("b", 9, 9.5)]], 0, 0, "after", "x");
    expect(r.lines[0]![1]).toEqual(w("x", 1.5, 2.5));
    expect(addWordTimed(base(), 1, 0, "after", "x").lines[1]![1]).toEqual(w("x", 3.5, 4.5));
    // Before, gap: the last 1 s of it, never before the previous word's end.
    r = addWordTimed([[w("p", 1, 1.5)], [w("r", 4, 4.5)]], 1, 0, "before", "x");
    expect(r.lines[1]).toEqual([w("x", 3, 4), w("r", 4, 4.5)]);
    expect(r.at).toEqual({ l: 1, w: 0 });
    r = addWordTimed([[w("p", 1, 1.5), w("r", 2, 2.5)]], 0, 1, "before", "x");
    expect(r.lines[0]![1]).toEqual(w("x", 1.5, 2));
    valid(r.lines);
    // No gap after: the selected word's span is split at its middle.
    r = addWordTimed([[w("a", 1, 2), w("b", 2, 3)]], 0, 0, "after", "x");
    expect(r.lines[0]).toEqual([w("a", 1, 1.5), w("x", 1.5, 2), w("b", 2, 3)]);
    valid(r.lines);
    // Overlapping next word: the middle is clamped to its start.
    r = addWordTimed([[w("a", 1, 3), w("b", 1.2, 3)]], 0, 0, "after", "x");
    expect(r.lines[0]!.slice(0, 2)).toEqual([w("a", 1, 1.2), w("x", 1.2, 3)]);
    valid(r.lines);
    // No gap before: the new word takes the first half.
    r = addWordTimed([[w("a", 1, 2), w("b", 2, 3)]], 0, 1, "before", "x");
    expect(r.lines[0]).toEqual([w("a", 1, 2), w("x", 2, 2.5), w("b", 2.5, 3)]);
    valid(r.lines);
    // Zero-length word: both zero-length, still valid.
    r = addWordTimed([[w("a", 1, 1), w("b", 1, 2)]], 0, 0, "after", "x");
    expect(r.lines[0]!.slice(0, 2)).toEqual([w("a", 1, 1), w("x", 1, 1)]);
    valid(r.lines);
    // Blank text is a no-op.
    const input = base();
    expect(addWordTimed(input, 0, 0, "after", "  ").lines).toBe(input);
  });

  test("addWordTimed is a no-op on a line at the word cap", () => {
    const full: KaraokeLines = [
      Array.from({ length: KARAOKE_MAX_WORDS_PER_LINE }, (_, i) => ({
        word: `w${i}`,
        start: i,
        end: i + 1,
      })),
    ];
    for (const where of ["before", "after"] as const) {
      const r = addWordTimed(full, 0, 5, where, "x");
      expect(r.lines).toBe(full);
      expect(r.at).toEqual({ l: 0, w: 5 });
    }
  });

  test("addFirstWord starts a song with no words at the playhead", () => {
    expect(addFirstWord([], " hi ", 12.3)).toEqual([[{ word: "hi", start: 12.3, end: 13.3 }]]);
    expect(addFirstWord([[]], "hi", -2)).toEqual([[{ word: "hi", start: 0, end: 1 }], []]);
    expect(addFirstWord([], " ", 1)).toEqual([]);
    const input = base();
    expect(addFirstWord(input, "hi", 0)).toBe(input);
  });

  test("deleteWord removes the word and drops a line it empties", () => {
    const out = deleteWord(base(), 0, 1);
    expect(out[0]!.map((w) => w.word)).toEqual(["hello", "world"]);
    expect(deleteWord(base(), 1, 0)).toEqual([base()[0]]);
  });

  test("mergeWithNext concatenates text, spans start..end", () => {
    const out = mergeWithNext(base(), 0, 0);
    expect(out[0]).toEqual([
      { word: "hellobig", start: 1, end: 2 },
      { word: "world", start: 2, end: 2.5 },
    ]);
  });

  test("mergeWithNext on the last word of a line is a no-op", () => {
    expect(mergeWithNext(base(), 0, 2)).toEqual(base());
  });

  test("moveWordToLine carries the words up to the line edge and drops an emptied line", () => {
    const w = (word: string, start: number) => ({ word, start, end: start + 0.5 });
    const words = (lines: KaraokeLines) => lines.map((line) => line.map((x) => x.word));
    const four = [[w("a", 1)], [w("b", 2), w("c", 3), w("d", 4)]];
    let r = moveWordToLine(four, 1, 1, "prev");
    expect(words(r.lines)).toEqual([["a", "b", "c"], ["d"]]);
    expect(r.at).toEqual({ l: 0, w: 2 });
    expect(validateKaraokeLines(r.lines).success).toBe(true);
    r = moveWordToLine([[w("a", 1), w("b", 2), w("c", 3)], [w("d", 4)]], 0, 1, "next");
    expect(words(r.lines)).toEqual([["a"], ["b", "c", "d"]]);
    expect(r.at).toEqual({ l: 1, w: 0 });
    // The source line empties: it is dropped.
    r = moveWordToLine([[w("a", 1)], [w("b", 2)]], 1, 0, "prev");
    expect(words(r.lines)).toEqual([["a", "b"]]);
    expect(r.at).toEqual({ l: 0, w: 1 });
    // Into an adjacent empty line.
    r = moveWordToLine([[w("a", 1)], [], [w("b", 2)]], 0, 0, "next");
    expect(words(r.lines)).toEqual([["a"], ["b"]]);
    expect(r.at).toEqual({ l: 0, w: 0 });
    // No line in that direction: unchanged.
    const input = base();
    expect(moveWordToLine(input, 0, 1, "prev").lines).toBe(input);
    expect(moveWordToLine(input, 1, 0, "next").lines).toBe(input);
  });

  test("joinWithNextLine needs words on both lines; removeLine only removes empty ones", () => {
    const joined = joinWithNextLine(base(), 0);
    expect(joined).toEqual([[...base()[0]!, ...base()[1]!]]);
    expect(validateKaraokeLines(joined).success).toBe(true);
    const input = base();
    expect(joinWithNextLine(input, 1)).toBe(input); // last line
    const gap: KaraokeLines = [base()[0]!, [], base()[1]!];
    expect(joinWithNextLine(gap, 0)).toBe(gap);
    expect(joinWithNextLine(gap, 1)).toBe(gap);
    expect(removeLine(gap, 1)).toEqual(base());
    expect(removeLine(base(), 0)).toEqual(base());
  });

  test("splitLine breaks a line before the word", () => {
    const out = splitLine(base(), 0, 1);
    expect(out[0]!.map((w) => w.word)).toEqual(["hello"]);
    expect(out[1]!.map((w) => w.word)).toEqual(["big", "world"]);
    expect(out).toHaveLength(3);
  });

  test("operations do not mutate their input", () => {
    const input = base();
    nudgeWordClamped(input, 0, 0, "start", 0.2);
    deleteWord(input, 0, 0);
    deleteWord(input, 1, 0);
    addWordTimed(input, 0, 1, "before", "x");
    addWordTimed(input, 0, 1, "after", "x");
    moveWordToLine(input, 0, 1, "next");
    moveWordToLine(input, 1, 0, "prev");
    joinWithNextLine(input, 0);
    shiftLine(input, 0, 0.05);
    shiftToEnd(input, 0, 1, -0.05);
    expect(input).toEqual(base());
  });

  test("linesToText joins words with spaces and lines with newlines", () => {
    expect(linesToText(base())).toBe("hello big world\nbye");
    expect(linesToText([[], [{ word: "a", start: 0, end: 1 }]])).toBe("\na");
  });

  test("set start/end to the playhead keeps lines valid across words and lines", () => {
    const valid = (lines: KaraokeLines) => expect(validateKaraokeLines(lines).success).toBe(true);
    // Later than its own end: the word moves keeping its length.
    let out = setWordStartAt(base(), 1, 0, 4);
    expect(out[1]![0]).toEqual({ word: "bye", start: 4, end: 4.5 });
    // Before the previous word's start (across the line break): clamped to it.
    out = setWordStartAt(base(), 1, 0, 1.5);
    expect(out[1]![0]!.start).toBe(2);
    valid(out);
    // Overlapping the previous end trims it; the word's own end is kept.
    out = setWordStartAt(base(), 0, 1, 1.4);
    expect(out[0]![0]).toEqual({ word: "hello", start: 1, end: 1.4 });
    expect(out[0]![1]).toEqual({ word: "big", start: 1.4, end: 2 });
    valid(out);
    // Past later words: each is pushed to the new start, keeping its length.
    out = setWordStartAt(base(), 0, 0, 3.2);
    expect(out[0]![0]).toEqual({ word: "hello", start: 3.2, end: 3.7 });
    expect(out[0]![1]).toEqual({ word: "big", start: 3.2, end: 3.6 });
    expect(out[0]![2]).toEqual({ word: "world", start: 3.2, end: 3.7 });
    expect(out[1]![0]).toEqual({ word: "bye", start: 3.2, end: 3.7 });
    valid(out);

    // End: never before start, never past the next start (across lines).
    expect(setWordEndAt(base(), 0, 0, 0.5)[0]![0]!.end).toBe(1);
    expect(setWordEndAt(base(), 0, 2, 9)[0]![2]!.end).toBe(3);
    expect(setWordEndAt(base(), 1, 0, 9)[1]![0]!.end).toBe(9);
  });

  test("nudgeWordClamped moves by the delta but never across a neighbour", () => {
    expect(nudgeWordClamped(base(), 0, 0, "start", 0.05)[0]![0]!.start).toBe(1.05);
    expect(nudgeWordClamped(base(), 0, 0, "end", -0.05)[0]![0]!.end).toBe(1.45);
    expect(nudgeWordClamped(base(), 0, 0, "start", 0.0504)[0]![0]!.start).toBe(1.05); // rounded to ms
    expect(nudgeWordClamped(base(), 0, 0, "start", -5)[0]![0]!.start).toBe(0); // never below 0
    // "big" starts at 1.6, previous start 1: an early nudge to 0.6 stops at 1.
    expect(nudgeWordClamped(base(), 0, 1, "start", -1)[0]![1]!.start).toBe(1);
    // "world" ends 2.5, next line starts 3: end stops at 3.
    expect(nudgeWordClamped(base(), 0, 2, "end", 1)[0]![2]!.end).toBe(3);
    // Start never passes its own end; an unchanged result is the same lines.
    const input = base();
    expect(nudgeWordClamped(input, 0, 1, "start", 1)[0]![1]!.start).toBe(2);
    expect(nudgeWordClamped(input, 0, 1, "end", 0.05)).toBe(input); // "world" starts at 2
    expect(validateKaraokeLines(nudgeWordClamped(input, 1, 0, "start", -5)).success).toBe(true);
  });

  test("shiftLine moves a whole line keeping lengths, clamped between its neighbours", () => {
    const w = (word: string, start: number, end: number) => ({ word, start, end });
    const valid = (lines: KaraokeLines) => expect(validateKaraokeLines(lines).success).toBe(true);
    const song = (): KaraokeLines => [
      [w("a", 1, 1.5)],
      [],
      [w("b", 2, 2.4), w("c", 2.5, 3)],
      [w("d", 4, 4.5)],
    ];
    // With room: every word of the line moves; other lines (and the empty one) are untouched.
    let out = shiftLine(song(), 2, 0.05);
    expect(out[2]).toEqual([w("b", 2.05, 2.45), w("c", 2.55, 3.05)]);
    expect(out[0]).toEqual(song()[0]);
    expect(out[1]).toEqual([]);
    expect(out[3]).toEqual(song()[3]);
    out = shiftLine(song(), 2, -0.05);
    expect(out[2]).toEqual([w("b", 1.95, 2.35), w("c", 2.45, 2.95)]);
    // Previous start (across the empty line) 0.02 s before: reduced to −0.02.
    const tightBefore: KaraokeLines = [[w("a", 1.98, 2.5)], [], [w("b", 2, 2.4), w("c", 2.5, 3)]];
    out = shiftLine(tightBefore, 2, -0.05);
    expect(out[2]![0]).toEqual(w("b", 1.98, 2.38));
    valid(out);
    // Next line starts 0.03 s after the line's last start: reduced to +0.03; ends may overlap.
    const tightAfter: KaraokeLines = [[w("b", 2, 2.4), w("c", 2.5, 3)], [w("d", 2.53, 3.5)]];
    out = shiftLine(tightAfter, 0, 0.05);
    expect(out[0]).toEqual([w("b", 2.03, 2.43), w("c", 2.53, 3.03)]);
    valid(out);
    // Blocked: same reference (also for an empty line, a missing line, and the song start).
    const blocked: KaraokeLines = [[w("a", 2, 2)], [w("b", 2, 2.4)]];
    expect(shiftLine(blocked, 1, -0.05)).toBe(blocked);
    const input = song();
    expect(shiftLine(input, 1, 0.05)).toBe(input);
    expect(shiftLine(input, 9, 0.05)).toBe(input);
    const early: KaraokeLines = [[w("a", 0.03, 0.5)]];
    expect(shiftLine(early, 0, -0.05)[0]![0]).toEqual(w("a", 0, 0.47));
    const atZero: KaraokeLines = [[w("a", 0, 0.5)]];
    expect(shiftLine(atZero, 0, -0.05)).toBe(atZero);
  });

  test("shiftToEnd moves a word and every later word, clamped at the previous start and 0", () => {
    const w = (word: string, start: number, end: number) => ({ word, start, end });
    const valid = (lines: KaraokeLines) => expect(validateKaraokeLines(lines).success).toBe(true);
    // From a middle word: it and every later word (later lines too) move; earlier words don't.
    let out = shiftToEnd(base(), 0, 1, 0.05);
    expect(out[0]).toEqual([w("hello", 1, 1.5), w("big", 1.65, 2.05), w("world", 2.05, 2.55)]);
    expect(out[1]).toEqual([w("bye", 3.05, 3.55)]);
    // Earlier: clamped at the previous unmoved word's start ("hello" at 1).
    out = shiftToEnd(base(), 0, 1, -1);
    expect(out[0]![1]).toEqual(w("big", 1, 1.4));
    expect(out[1]![0]).toEqual(w("bye", 2.4, 2.9));
    valid(out);
    // From the first word: the whole song moves; earlier is clamped at 0, then a no-op.
    out = shiftToEnd(base(), 0, 0, 0.05);
    expect(out.flat().map((x) => x.start)).toEqual([1.05, 1.65, 2.05, 3.05]);
    const early: KaraokeLines = [[w("a", 0.03, 0.5)], [], [w("b", 1, 1.2)]];
    out = shiftToEnd(early, 0, 0, -0.05);
    expect(out.flat()).toEqual([w("a", 0, 0.47), w("b", 0.97, 1.17)]);
    expect(out[1]).toEqual([]);
    valid(out);
    expect(shiftToEnd(out, 0, 0, -0.05)).toBe(out);
    // The last word moves alone, unbounded above.
    out = shiftToEnd(base(), 1, 0, 100);
    expect(out[1]![0]).toEqual(w("bye", 103, 103.5));
    expect(out[0]).toEqual(base()[0]);
    // Sub-millisecond times never round across the previous start.
    const subMs: KaraokeLines = [[w("a", 1.0003, 1.01)], [w("b", 1.0209, 1.5)]];
    for (const r of [shiftToEnd(subMs, 1, 0, -0.05), shiftLine(subMs, 1, -0.05)]) {
      valid(r);
      expect(r[1]![0]!.start).toBeGreaterThanOrEqual(1.0003);
    }
    // Missing slot: same reference.
    const input = base();
    expect(shiftToEnd(input, 0, 9, 0.05)).toBe(input);
    expect(shiftToEnd(input, 5, 0, 0.05)).toBe(input);
  });
});
