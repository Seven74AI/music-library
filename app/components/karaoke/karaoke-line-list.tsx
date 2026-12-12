import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "#app/components/ui/button.tsx";
import {
  addFirstWord,
  addWordTimed,
  deleteWord,
  editWordText,
  joinWithNextLine,
  mergeWithNext,
  moveWordToLine,
  nudgeWordClamped,
  removeLine,
  setWordTime,
  shiftLine,
  shiftToEnd,
  splitLine,
} from "#app/features/track-video/karaoke-edit.ts";
import {
  KARAOKE_MAX_WORDS_PER_LINE,
  type KaraokeLines,
} from "#app/features/track-video/karaoke-lines.ts";
import { formatTime, parseTime } from "./karaoke-format.ts";

const NUDGE = 0.05;
/** A line starting more than this many seconds after the previous sung line ends gets a wider gap. */
const LINE_GAP_SECONDS = 2;

/**
 * For each line: does it start more than `LINE_GAP_SECONDS` after the end of the
 * nearest previous non-empty line? Empty lines never do.
 */
function gapsBefore(lines: KaraokeLines): boolean[] {
  let prevEnd: number | null = null;
  return lines.map((line) => {
    if (line.length === 0) return false;
    const gap = prevEnd !== null && line[0]!.start - prevEnd > LINE_GAP_SECONDS;
    prevEnd = line[line.length - 1]!.end;
    return gap;
  });
}

/**
 * Karaoke lines and words carry no id: each is addressed by its place (`{ l, w }` in the
 * selection, focus, undo and the saved lines). Pairs every item with that place, so rows are
 * keyed by it. A key made from a word's text or times would remount its row on every edit, and
 * the selected-word editor's inputs live inside the row.
 */
export function withPlace<T>(items: readonly T[]): Array<{ item: T; place: number }> {
  return items.map((item, place) => ({ item, place }));
}

/** Height for every selected-word editor control: roomy on phones and touch, compact on desktop. */
const CONTROL_H = "h-11 sm:h-8 pointer-coarse:h-11";
const INPUT = `border-input bg-background rounded border px-2 text-sm ${CONTROL_H}`;
/** Word chips: compact on desktop, a 44 px target on phones and touch screens. */
const CHIP_H = "inline-flex min-h-11 items-center sm:min-h-0 pointer-coarse:min-h-11";

/** Where the one selected-word editor shows. */
export type EditorPlacement = "inline" | "beside" | "sheet";

/** The phone word sheet's actions (the editor owns tap mode and the playhead). */
export type WordSheetProps = {
  /** Hide the sheet while another sheet (Re-time, Versions, Shortcuts, video) is open. */
  hidden?: boolean;
  tapMode: boolean;
  onToggleTapMode: () => void;
  /** Set start to the playhead; in tap mode also select the next word (S). */
  onSetStart: () => void;
  /** Set end to the playhead (E). */
  onSetEnd: () => void;
  /** Close the sheet: deselect the word. */
  onClose: () => void;
};

type SheetGroup = "Timing" | "Word" | "Line";
const SHEET_GROUPS: SheetGroup[] = ["Timing", "Word", "Line"];

/** `mm:ss.cc` text input that commits on blur / Enter, reverts invalid text and re-syncs from props. */
function TimeInput({
  id,
  label,
  title,
  value,
  onCommit,
}: {
  id: string;
  label: string;
  title: string;
  value: number;
  onCommit: (n: number) => void;
}) {
  const [text, setText] = useState(formatTime(value));
  // A new time from props replaces the text being typed.
  const [syncedValue, setSyncedValue] = useState(value);
  if (!Object.is(syncedValue, value)) {
    setSyncedValue(value);
    setText(formatTime(value));
  }
  const commit = () => {
    // The displayed (rounded) text is not an edit: committing it would round the time.
    if (text === formatTime(value)) return;
    const n = parseTime(text);
    if (n !== null && Number.isFinite(n)) {
      if (n !== value) onCommit(n);
      else setText(formatTime(value));
    } else {
      setText(formatTime(value));
    }
  };
  return (
    <input
      id={id}
      aria-label={label}
      title={title}
      type="text"
      spellCheck={false}
      autoComplete="off"
      className={`${INPUT} w-24 font-mono tabular-nums`}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

/** Outline button with visible text; `label` stays the accessible name, `title` explains it. */
function EditorButton({
  label,
  title,
  onClick,
  disabled,
  tabIndex,
  className = CONTROL_H,
  children,
  "aria-expanded": expanded,
}: {
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  tabIndex?: number;
  className?: string;
  "aria-expanded"?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={`gap-1 px-2 text-xs ${className}`}
      aria-label={label}
      title={title}
      disabled={disabled}
      tabIndex={tabIndex}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** A decorative symbol in front of a button's text. */
function Icon({ children }: { children: string }) {
  return <span aria-hidden="true">{children}</span>;
}

/** A labelled group of the selected-word editor, with a small visible heading. */
function EditorGroup({
  name,
  heading = true,
  children,
}: {
  name: string;
  /** Show the small visible heading (the phone sheet names the group in its switch instead). */
  heading?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div role="group" aria-label={name} className="flex flex-col gap-1">
      {heading ? (
        <span className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          {name}
        </span>
      ) : null}
      {children}
    </div>
  );
}

/** Text field + Add/Cancel for a new word: Enter adds, Escape cancels; blank text can't be added. */
function NewWordForm({
  label,
  submitLabel,
  disabled,
  autoFocus,
  onAdd,
  onCancel,
}: {
  label: string;
  submitLabel: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onAdd: (text: string) => void;
  onCancel?: () => void;
}) {
  const [text, setText] = useState("");
  const blank = text.trim() === "";
  const add = () => {
    if (blank || disabled) return;
    onAdd(text);
    setText("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      <input
        aria-label={label}
        maxLength={100}
        autoFocus={autoFocus}
        className={`${INPUT} w-32`}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          } else if (e.key === "Escape" && onCancel) {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <Button
        type="button"
        size="sm"
        className={`px-3 text-xs ${CONTROL_H}`}
        disabled={disabled || blank}
        onClick={add}
      >
        {submitLabel}
      </Button>
      {onCancel ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={`px-3 text-xs ${CONTROL_H}`}
          onClick={onCancel}
        >
          Cancel
        </Button>
      ) : null}
    </div>
  );
}

export function KaraokeLineList({
  lines,
  selected,
  onSelect,
  onEdit,
  getPlayhead,
  disabled,
  problem,
  playingWord = null,
  playingLine = null,
  onPlayLine,
  placement = "inline",
  sheet,
}: {
  lines: KaraokeLines;
  selected: { l: number; w: number } | null;
  /** The word being sung at the playhead; its chip gets the playing look unless it is selected. */
  playingWord?: { l: number; w: number } | null;
  /** The line being sung at the playhead; its label column shows a marker. */
  playingLine?: number | null;
  /** Play line `l` once (the line label's Play line button). */
  onPlayLine?: (l: number) => void;
  onSelect: (l: number, w: number) => void;
  /**
   * Apply an edit. `coalesceKey` groups consecutive edits into one undo step
   * (typing into the Word input passes `text:l:w`); `select` selects that slot
   * afterwards (a new or moved word).
   */
  onEdit: (next: KaraokeLines, coalesceKey?: string, select?: { l: number; w: number }) => void;
  /** Current audio time, where a first word starts. */
  getPlayhead: () => number;
  disabled?: boolean;
  /** A validation problem to show inside line `l`'s row (word `w` when word-level). */
  problem?: { l: number; w?: number; message: string } | null;
  /**
   * Where the one selected-word editor shows: under the selected line
   * ("inline"), in a sticky column beside Lines on a wide window ("beside"), or
   * in a non-modal bottom sheet on a phone ("sheet").
   */
  placement?: EditorPlacement;
  /** The phone word sheet's actions; needed for the "sheet" placement. */
  sheet?: WordSheetProps;
}) {
  const editorBeside = placement === "beside";
  const inSheet = placement === "sheet";
  const sel = selected && lines[selected.l]?.[selected.w] ? selected : null;
  /** Which side of the selected word the new-word form adds to; closes when the selection moves. */
  const [adding, setAdding] = useState<"before" | "after" | null>(null);
  const selKey = sel ? `${sel.l}:${sel.w}` : "";
  const [addingFor, setAddingFor] = useState(selKey);
  if (addingFor !== selKey) {
    setAddingFor(selKey);
    setAdding(null);
  }
  const hasWords = lines.some((line) => line.length > 0);
  /** Where focus goes once the new-word form closes (it unmounts with the focused input). */
  const listRef = useRef<HTMLDivElement>(null);
  const focusAfterRef = useRef<string | null>(null);
  useEffect(() => {
    const target = focusAfterRef.current;
    if (!target) return;
    focusAfterRef.current = null;
    listRef.current?.querySelector<HTMLElement>(target)?.focus();
  });
  // Roving tabindex: the word list is one tab stop (the selected chip, else the
  // song's first chip); arrow keys move within it (editor shortcuts).
  const firstLine = lines.findIndex((line) => line.length > 0);
  const tabStop = sel ?? (firstLine >= 0 ? { l: firstLine, w: 0 } : null);

  const gaps = gapsBefore(lines);

  /** Phone sheet: which one group shows (one at a time keeps the sheet short). */
  const [group, setGroup] = useState<SheetGroup>("Timing");
  const showSheet = inSheet && sel !== null && !sheet?.hidden;
  /** The sheet's height, kept as bottom padding so the last lines can scroll above it. */
  const sheetRef = useRef<HTMLElement>(null);
  const [sheetH, setSheetH] = useState(0);
  useLayoutEffect(() => {
    const node = sheetRef.current;
    if (!showSheet || !node) {
      setSheetH(0);
      return;
    }
    const measure = () => setSheetH(node.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [showSheet]);

  function renderEditor(l: number, w: number) {
    const line = lines[l]!;
    const word = line[w]!;
    const id = `${l + 1}.${w + 1}`;
    /** In the phone sheet only the chosen group shows, without its heading. */
    const shows = (name: SheetGroup) => !inSheet || group === name;
    return (
      <div
        data-testid="selected-word-editor"
        className={
          inSheet
            ? "flex flex-col gap-2"
            : `bg-muted/40 flex flex-wrap items-start gap-x-6 gap-y-3 rounded p-2 ${editorBeside ? "" : "mt-2"}`
        }
      >
        {shows("Timing") ? (
          <EditorGroup name="Timing" heading={!inSheet}>
            {inSheet && sheet ? (
              <div className="flex flex-wrap gap-1">
                <EditorButton
                  label="Set start to playhead"
                  title="Set the start to the playhead (S)"
                  disabled={disabled}
                  onClick={sheet.onSetStart}
                >
                  Set start to playhead
                </EditorButton>
                <EditorButton
                  label="Set end to playhead"
                  title="Set the end to the playhead (E)"
                  disabled={disabled}
                  onClick={sheet.onSetEnd}
                >
                  Set end to playhead
                </EditorButton>
              </div>
            ) : null}
            {(["start", "end"] as const).map((field) => {
              const name = field === "start" ? "Start" : "End";
              const key = field === "start" ? "" : "Shift+";
              return (
                <div key={field} className="flex items-center gap-1">
                  <label className="w-10 text-xs" htmlFor={`${field}-time-${id}`}>
                    {name}
                  </label>
                  <EditorButton
                    label={`${name} earlier ${id}`}
                    title={`${name} 50 ms earlier (${key}[)`}
                    disabled={disabled}
                    onClick={() => onEdit(nudgeWordClamped(lines, l, w, field, -NUDGE))}
                  >
                    − 50 ms
                  </EditorButton>
                  <TimeInput
                    id={`${field}-time-${id}`}
                    label={`${name} ${id}`}
                    title={`${name} time, mm:ss.cc (${field === "start" ? "S" : "E"} sets it to the playhead)`}
                    value={word[field]}
                    onCommit={(v) => onEdit(setWordTime(lines, l, w, field, v))}
                  />
                  <EditorButton
                    label={`${name} later ${id}`}
                    title={`${name} 50 ms later (${key}])`}
                    disabled={disabled}
                    onClick={() => onEdit(nudgeWordClamped(lines, l, w, field, NUDGE))}
                  >
                    + 50 ms
                  </EditorButton>
                </div>
              );
            })}
          </EditorGroup>
        ) : null}
        {shows("Word") ? (
          <EditorGroup name="Word" heading={!inSheet}>
            <div className="flex items-center gap-1">
              <label className="w-10 text-xs" htmlFor={`word-text-${id}`}>
                Text
              </label>
              <input
                id={`word-text-${id}`}
                aria-label={`Word ${id}`}
                title="Word text (changes apply as you type)"
                className={`${INPUT} w-36 font-medium`}
                value={word.word}
                disabled={disabled}
                onChange={(e) =>
                  onEdit(editWordText(lines, l, w, e.target.value), `text:${l}:${w}`)
                }
              />
            </div>
            <div className="flex flex-wrap gap-1">
              <EditorButton
                label={`Add word before ${id}`}
                title={
                  line.length >= KARAOKE_MAX_WORDS_PER_LINE
                    ? `This line is full (${KARAOKE_MAX_WORDS_PER_LINE} words max)`
                    : "Add a word before this one"
                }
                disabled={disabled || line.length >= KARAOKE_MAX_WORDS_PER_LINE}
                aria-expanded={adding === "before"}
                onClick={() => setAdding(adding === "before" ? null : "before")}
              >
                + Before
              </EditorButton>
              <EditorButton
                label={`Add word after ${id}`}
                title={
                  line.length >= KARAOKE_MAX_WORDS_PER_LINE
                    ? `This line is full (${KARAOKE_MAX_WORDS_PER_LINE} words max)`
                    : "Add a word after this one"
                }
                disabled={disabled || line.length >= KARAOKE_MAX_WORDS_PER_LINE}
                aria-expanded={adding === "after"}
                onClick={() => setAdding(adding === "after" ? null : "after")}
              >
                + After
              </EditorButton>
              <EditorButton
                label={`Merge with next ${id}`}
                title="Join this word with the next word in the line"
                disabled={disabled || w === line.length - 1}
                onClick={() => onEdit(mergeWithNext(lines, l, w))}
              >
                Merge with next
              </EditorButton>
              <EditorButton
                label={`Delete word ${id}`}
                title="Delete this word (an emptied line is removed too)"
                disabled={disabled}
                onClick={() => onEdit(deleteWord(lines, l, w))}
              >
                Delete
              </EditorButton>
            </div>
          </EditorGroup>
        ) : null}
        {shows("Line") ? (
          <EditorGroup name="Line" heading={!inSheet}>
            <div className="flex flex-wrap gap-1">
              <EditorButton
                label={`Break line here ${id}`}
                title="Start a new line at this word"
                disabled={disabled || w === 0}
                onClick={() => onEdit(splitLine(lines, l, w))}
              >
                <Icon>⏎</Icon> Break line
              </EditorButton>
              <EditorButton
                label={`Move to previous line ${id}`}
                title="Move this word, and the words before it, to the end of the previous line"
                disabled={disabled || l === 0}
                onClick={() => {
                  const r = moveWordToLine(lines, l, w, "prev");
                  onEdit(r.lines, undefined, r.at);
                }}
              >
                <Icon>↑</Icon> To previous line
              </EditorButton>
              <EditorButton
                label={`Move to next line ${id}`}
                title="Move this word, and the words after it, to the start of the next line"
                disabled={disabled || l === lines.length - 1}
                onClick={() => {
                  const r = moveWordToLine(lines, l, w, "next");
                  onEdit(r.lines, undefined, r.at);
                }}
              >
                <Icon>↓</Icon> To next line
              </EditorButton>
            </div>
            {(
              [
                {
                  key: "line",
                  text: "Shift line",
                  name: "Shift line",
                  what: "every word of this line",
                  shift: (d: number) => shiftLine(lines, l, d),
                },
                {
                  key: "end",
                  text: "Shift from here to the end",
                  name: "Shift to end",
                  what: "this word and every later word",
                  shift: (d: number) => shiftToEnd(lines, l, w, d),
                },
              ] as const
            ).map((row) => (
              <div key={row.key} className="flex flex-wrap items-center gap-1">
                <span className="text-xs">{row.text}</span>
                <EditorButton
                  label={`${row.name} earlier ${id}`}
                  title={`Move ${row.what} 50 ms earlier`}
                  disabled={disabled}
                  onClick={() => onEdit(row.shift(-NUDGE), undefined, { l, w })}
                >
                  − 50 ms
                </EditorButton>
                <EditorButton
                  label={`${row.name} later ${id}`}
                  title={`Move ${row.what} 50 ms later`}
                  disabled={disabled}
                  onClick={() => onEdit(row.shift(NUDGE), undefined, { l, w })}
                >
                  + 50 ms
                </EditorButton>
              </div>
            ))}
          </EditorGroup>
        ) : null}
        {adding && shows("Word") ? (
          <NewWordForm
            key={adding}
            label="New word text"
            submitLabel="Add"
            disabled={disabled}
            autoFocus
            onAdd={(text) => {
              const r = addWordTimed(lines, l, w, adding, text);
              focusAfterRef.current = '[data-word-chip][aria-pressed="true"]';
              setAdding(null);
              onEdit(r.lines, undefined, r.at);
            }}
            onCancel={() => {
              const label = adding === "before" ? `Add word before ${id}` : `Add word after ${id}`;
              focusAfterRef.current = `button[aria-label="${label}"]`;
              setAdding(null);
            }}
          />
        ) : null}
      </div>
    );
  }

  const rows = (
    <div data-testid="karaoke-line-list" className="divide-y">
      {withPlace(lines).map(({ item: line, place: l }) => {
        const n = l + 1;
        const lineSelected = sel?.l === l;
        const gap = gaps[l]!;
        return (
          <div
            key={l}
            data-testid="karaoke-line"
            data-line-index={l}
            data-gap-before={gap ? "" : undefined}
            className={`group ${gap ? "pt-6 pb-1.5" : "py-1.5"}`}
          >
            <div className="flex items-start gap-2">
              {/* Narrow gutter: the line number (a Play line button) and the playing marker. */}
              <div className="flex w-16 shrink-0 items-center gap-1 text-xs">
                {line.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className={`gap-1 px-1.5 text-xs font-medium tabular-nums ${CONTROL_H}`}
                    aria-label={`Play line ${n}`}
                    title="Play this line (L; Shift+L loops)"
                    // Like Join: only the selected line's button is a tab stop.
                    tabIndex={lineSelected ? 0 : -1}
                    onClick={() => onPlayLine?.(l)}
                  >
                    <Icon>▶</Icon> {n}
                  </Button>
                ) : (
                  <span className="text-muted-foreground px-1.5 font-medium tabular-nums">
                    <span className="sr-only">Line </span>
                    {n}
                  </span>
                )}
                {playingLine === l ? (
                  <span data-testid="playing-line-marker">
                    <span aria-hidden="true" className="text-brand-ink">
                      ♪
                    </span>
                    <span className="sr-only">Playing</span>
                  </span>
                ) : null}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap gap-1 pt-1">
                {withPlace(line).map(({ item: word, place: w }) => {
                  const isSel = sel?.l === l && sel.w === w;
                  // Selected wins; playing differs from selected by its underline, not only colour.
                  const isPlaying = !isSel && playingWord?.l === l && playingWord.w === w;
                  return (
                    <span key={w} className="inline-flex flex-col items-center">
                      <button
                        type="button"
                        data-testid="word-chip"
                        data-word-chip=""
                        tabIndex={tabStop?.l === l && tabStop.w === w ? 0 : -1}
                        aria-pressed={isSel}
                        aria-label={`Select word ${n}.${w + 1}: ${word.word}`}
                        data-playing={isPlaying ? "" : undefined}
                        disabled={disabled}
                        className={`${CHIP_H} ${
                          isSel
                            ? "bg-primary text-primary-foreground rounded px-1.5 py-0.5 text-sm"
                            : isPlaying
                              ? "bg-brand-tint text-brand-ink rounded px-1.5 py-0.5 text-sm underline decoration-2 underline-offset-2"
                              : "bg-muted hover:bg-muted/70 rounded px-1.5 py-0.5 text-sm"
                        }`}
                        onClick={() => onSelect(l, w)}
                      >
                        {word.word || "·"}
                      </button>
                      {isSel ? (
                        <span className="text-muted-foreground text-[10px]">
                          {formatTime(word.start)}
                        </span>
                      ) : null}
                    </span>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <EditorButton
                  label={`Join line ${n} with next`}
                  title="Join this line with the next one"
                  // Shown on the selected line; elsewhere only on hover or keyboard focus within the row.
                  className={`${CONTROL_H} ${lineSelected ? "" : "invisible group-focus-within:visible group-hover:visible pointer-coarse:visible"}`}
                  disabled={disabled || line.length === 0 || !lines[l + 1]?.length}
                  // Only the selected line's Join is a tab stop, so tab order doesn't grow with the song.
                  tabIndex={lineSelected ? 0 : -1}
                  onClick={() => onEdit(joinWithNextLine(lines, l))}
                >
                  Join
                </EditorButton>
                {line.length === 0 ? (
                  <EditorButton
                    label={`Remove line ${n}`}
                    title="Remove this empty line"
                    disabled={disabled}
                    onClick={() => onEdit(removeLine(lines, l))}
                  >
                    Remove
                  </EditorButton>
                ) : null}
              </div>
            </div>
            {problem?.l === l ? (
              <p role="alert" className="text-destructive mt-1 text-sm">
                {problem.message}
              </p>
            ) : null}
            {lineSelected && placement === "inline" ? renderEditor(sel!.l, sel!.w) : null}
          </div>
        );
      })}
    </div>
  );

  /** Phone: the selected-word editor as a fixed, non-modal panel at the bottom of the screen. */
  function renderSheet(l: number, w: number) {
    const word = lines[l]![w]!;
    const id = `${l + 1}.${w + 1}`;
    return (
      // Non-modal on purpose (no backdrop, no focus trap, not a dialog): Play in the pinned
      // player and Tap here are pressed together, and the shortcut guards stay as they are.
      <section
        ref={sheetRef}
        data-testid="word-sheet"
        aria-label={`Edit word ${id}`}
        className="bg-background fixed inset-x-0 bottom-0 z-52 flex max-h-[60dvh] flex-col gap-2 overflow-y-auto rounded-t-2xl border-t px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,23,42,0.15)]"
      >
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate">
            <span className="font-semibold">{word.word || "·"}</span>{" "}
            <span className="text-muted-foreground text-xs tabular-nums">
              {id} · {formatTime(word.start)}
            </span>
          </p>
          {sheet ? (
            <>
              <Button
                type="button"
                size="sm"
                variant={sheet.tapMode ? "secondary" : "outline"}
                className={`px-2 text-xs ${CONTROL_H}`}
                aria-pressed={sheet.tapMode}
                title="Tap sets the start and selects the next word (T)"
                onClick={sheet.onToggleTapMode}
              >
                Tap mode
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className={`px-2 text-xs ${CONTROL_H}`}
                title="Close the word editor (deselects the word)"
                onClick={sheet.onClose}
              >
                Close
              </Button>
            </>
          ) : null}
        </div>
        {sheet?.tapMode ? (
          <div className="flex flex-col gap-1">
            <Button
              type="button"
              className="h-14 w-full text-base"
              title="Set the start to the playhead and select the next word (S)"
              disabled={disabled}
              onClick={sheet.onSetStart}
            >
              Tap
            </Button>
            <p className="text-muted-foreground text-xs">
              Press Play, then Tap as each word starts: it sets the start and selects the next word.
            </p>
          </div>
        ) : null}
        <div role="group" aria-label="Controls" className="grid grid-cols-3 gap-1">
          {SHEET_GROUPS.map((name) => (
            <Button
              key={name}
              type="button"
              size="sm"
              variant={group === name ? "secondary" : "outline"}
              className={`px-2 text-xs ${CONTROL_H}`}
              aria-pressed={group === name}
              onClick={() => setGroup(name)}
            >
              {name}
            </Button>
          ))}
        </div>
        {renderEditor(l, w)}
      </section>
    );
  }

  return (
    <div
      ref={listRef}
      className="space-y-1"
      // Room below the last line, so any line can scroll above the word sheet.
      style={showSheet && sheetH > 0 ? { paddingBottom: sheetH } : undefined}
    >
      {lines.length === 0 ? <p className="text-muted-foreground text-sm">No lines yet.</p> : null}
      {!hasWords ? (
        <NewWordForm
          label="First word text"
          submitLabel="Add first word"
          disabled={disabled}
          onAdd={(text) =>
            onEdit(addFirstWord(lines, text, getPlayhead()), undefined, { l: 0, w: 0 })
          }
        />
      ) : null}
      {editorBeside ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,70ch)_minmax(0,1fr)]">
          {rows}
          {/* One editor instance, sticky just below the pinned player. */}
          <div className="sticky top-[calc(var(--karaoke-player-h,0px)+0.5rem)] max-h-[calc(100vh-var(--karaoke-player-h,0px)-1rem)] self-start overflow-y-auto">
            {sel ? (
              renderEditor(sel.l, sel.w)
            ) : (
              <p className="text-muted-foreground text-sm">Select a word to edit it here.</p>
            )}
          </div>
        </div>
      ) : (
        rows
      )}
      {showSheet ? renderSheet(sel!.l, sel!.w) : null}
    </div>
  );
}
