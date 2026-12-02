import { useEffect, useRef, useState } from "react";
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
  splitLine,
} from "#app/features/track-video/karaoke-edit.ts";
import { type KaraokeLines } from "#app/features/track-video/karaoke-lines.ts";

const NUDGE = 0.05;

export function formatTime(t: number): string {
  const total = Math.max(0, t);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

/** Number input that commits on blur / Enter and re-syncs from props. */
function TimeInput({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);
  const commit = () => {
    const n = Number.parseFloat(text);
    if (Number.isFinite(n)) {
      if (n !== value) onCommit(n);
    } else {
      setText(String(value));
    }
  };
  return (
    <input
      aria-label={label}
      type="number"
      step="0.01"
      min="0"
      className="border-input bg-background w-20 rounded border px-1 py-0.5 text-sm"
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

function IconButton({
  label,
  onClick,
  disabled,
  tabIndex,
  children,
  "aria-expanded": expanded,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tabIndex?: number;
  "aria-expanded"?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-6 px-1.5 text-xs"
      aria-label={label}
      title={label}
      disabled={disabled}
      tabIndex={tabIndex}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {children}
    </Button>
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
        className="border-input bg-background w-32 rounded border px-1 py-0.5 text-sm"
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
        className="h-6 px-2 text-xs"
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
          className="h-6 px-2 text-xs"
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
}: {
  lines: KaraokeLines;
  selected: { l: number; w: number } | null;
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
}) {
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

  function renderEditor(l: number, w: number) {
    const line = lines[l]!;
    const word = line[w]!;
    const id = `${l + 1}.${w + 1}`;
    return (
      <div
        data-testid="selected-word-editor"
        className="bg-muted/40 mt-2 flex flex-wrap items-center gap-2 rounded p-2"
      >
        <input
          aria-label={`Word ${id}`}
          className="border-input bg-background w-32 rounded border px-1 py-0.5 text-sm font-medium"
          value={word.word}
          disabled={disabled}
          onChange={(e) => onEdit(editWordText(lines, l, w, e.target.value), `text:${l}:${w}`)}
        />
        <div className="flex items-center gap-1">
          <IconButton
            label={`Start earlier ${id}`}
            disabled={disabled}
            onClick={() => onEdit(nudgeWordClamped(lines, l, w, "start", -NUDGE))}
          >
            ◂
          </IconButton>
          <TimeInput
            label={`Start ${id}`}
            value={word.start}
            onCommit={(v) => onEdit(setWordTime(lines, l, w, "start", v))}
          />
          <IconButton
            label={`Start later ${id}`}
            disabled={disabled}
            onClick={() => onEdit(nudgeWordClamped(lines, l, w, "start", NUDGE))}
          >
            ▸
          </IconButton>
        </div>
        <div className="flex items-center gap-1">
          <IconButton
            label={`End earlier ${id}`}
            disabled={disabled}
            onClick={() => onEdit(nudgeWordClamped(lines, l, w, "end", -NUDGE))}
          >
            ◂
          </IconButton>
          <TimeInput
            label={`End ${id}`}
            value={word.end}
            onCommit={(v) => onEdit(setWordTime(lines, l, w, "end", v))}
          />
          <IconButton
            label={`End later ${id}`}
            disabled={disabled}
            onClick={() => onEdit(nudgeWordClamped(lines, l, w, "end", NUDGE))}
          >
            ▸
          </IconButton>
        </div>
        <div className="flex flex-wrap gap-1">
          <IconButton
            label={`Add word before ${id}`}
            disabled={disabled}
            aria-expanded={adding === "before"}
            onClick={() => setAdding(adding === "before" ? null : "before")}
          >
            +←
          </IconButton>
          <IconButton
            label={`Add word after ${id}`}
            disabled={disabled}
            aria-expanded={adding === "after"}
            onClick={() => setAdding(adding === "after" ? null : "after")}
          >
            +→
          </IconButton>
          <IconButton
            label={`Merge with next ${id}`}
            disabled={disabled || w === line.length - 1}
            onClick={() => onEdit(mergeWithNext(lines, l, w))}
          >
            Merge
          </IconButton>
          <IconButton
            label={`Delete word ${id}`}
            disabled={disabled}
            onClick={() => onEdit(deleteWord(lines, l, w))}
          >
            Del
          </IconButton>
          <IconButton
            label={`Break line here ${id}`}
            disabled={disabled || w === 0}
            onClick={() => onEdit(splitLine(lines, l, w))}
          >
            ⏎
          </IconButton>
          <IconButton
            label={`Move to previous line ${id}`}
            disabled={disabled || l === 0}
            onClick={() => {
              const r = moveWordToLine(lines, l, w, "prev");
              onEdit(r.lines, undefined, r.at);
            }}
          >
            ↑
          </IconButton>
          <IconButton
            label={`Move to next line ${id}`}
            disabled={disabled || l === lines.length - 1}
            onClick={() => {
              const r = moveWordToLine(lines, l, w, "next");
              onEdit(r.lines, undefined, r.at);
            }}
          >
            ↓
          </IconButton>
        </div>
        {adding ? (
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

  return (
    <div ref={listRef} className="space-y-1">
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
      {lines.map((line, l) => {
        const n = l + 1;
        const lineSelected = sel?.l === l;
        return (
          <div key={l} data-testid="karaoke-line" className="rounded border px-2 py-1">
            <div className="flex items-start gap-2">
              <div className="flex w-28 shrink-0 items-center gap-1 pt-0.5 text-xs">
                <span className="font-medium">Line {n}</span>
                <IconButton
                  label={`Join line ${n} with next`}
                  disabled={disabled || line.length === 0 || !lines[l + 1]?.length}
                  // Only the selected line's Join is a tab stop, so tab order doesn't grow with the song.
                  tabIndex={lineSelected ? 0 : -1}
                  onClick={() => onEdit(joinWithNextLine(lines, l))}
                >
                  Join
                </IconButton>
                {line.length === 0 ? (
                  <IconButton
                    label={`Remove line ${n}`}
                    disabled={disabled}
                    onClick={() => onEdit(removeLine(lines, l))}
                  >
                    ×
                  </IconButton>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1">
                {line.map((word, w) => {
                  const isSel = sel?.l === l && sel.w === w;
                  return (
                    <span key={w} className="inline-flex flex-col items-center">
                      <button
                        type="button"
                        data-testid="word-chip"
                        data-word-chip=""
                        tabIndex={tabStop?.l === l && tabStop.w === w ? 0 : -1}
                        aria-pressed={isSel}
                        aria-label={`Select word ${n}.${w + 1}: ${word.word}`}
                        disabled={disabled}
                        className={
                          isSel
                            ? "bg-primary text-primary-foreground rounded px-1.5 py-0.5 text-sm"
                            : "bg-muted hover:bg-muted/70 rounded px-1.5 py-0.5 text-sm"
                        }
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
            </div>
            {lineSelected ? renderEditor(sel!.l, sel!.w) : null}
          </div>
        );
      })}
    </div>
  );
}
