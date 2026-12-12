import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useBlocker, useNavigate } from "react-router";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#app/components/ui/alert-dialog.tsx";
import { AudioPlayerContext } from "#app/components/audio-player-context.tsx";
import { PlayerSeekSlider } from "#app/components/player-seek-slider.tsx";
import { Badge } from "#app/components/ui/badge.tsx";
import { BottomSheet } from "#app/components/ui/bottom-sheet.tsx";
import { Button, buttonVariants } from "#app/components/ui/button.tsx";
import { Icon } from "#app/components/ui/icon";
import { Input } from "#app/components/ui/input.tsx";
import { Label } from "#app/components/ui/label.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "#app/components/ui/sheet.tsx";
import { Textarea } from "#app/components/ui/textarea.tsx";
import { resolveTrackPlaybackSource } from "#app/features/offline-storage/resolve-playback-url.client.ts";
import { computePeaks } from "#app/features/track-video/audio-peaks.client.ts";
import { selectKaraokeView } from "#app/features/track-video/karaoke-active.ts";
import {
  linesToText,
  nudgeWordClamped,
  setWordEndAt,
  setWordStartAt,
  setWordTime,
  wordSlots,
} from "#app/features/track-video/karaoke-edit.ts";
import {
  validateKaraokeLines,
  type KaraokeLines,
} from "#app/features/track-video/karaoke-lines.ts";
import { errorMessage, postBody, postForm } from "./karaoke-api.ts";
import {
  formatElapsed,
  formatTime,
  formatVersionDate,
  languageName,
  sourceName,
  statusLabel,
} from "./karaoke-format.ts";
import { KaraokeLineList, withPlace } from "./karaoke-line-list.tsx";
import { KaraokeWaveform, type FlatWord, type TimelineStatus } from "./karaoke-waveform.tsx";

export type KaraokeEditorVersion = {
  id: string;
  status: string;
  language: string;
  source: string;
  lyricsText: string;
  lines: KaraokeLines;
  /** Generation job status; null for versions without a job (manual edits). */
  jobStatus: string | null;
  /** The version's video (`fileName` null for a YouTube attach); null when it has none. */
  video: { fileName: string | null } | null;
  /** When the generation job started (ISO); null or absent without a job. */
  jobStartedAt?: string | null;
};

export type KaraokeVersionSummary = {
  id: string;
  status: string;
  createdAt: string;
  language: string;
  source: string;
  /** Who saved it, as a label: "You", the author's display name, or "Unknown". */
  author: string;
};

const VIDEO_DRIFT_SECONDS = 0.3;
/** Most undo steps kept; older ones are dropped. */
const HISTORY_CAP = 200;
const NUDGE = 0.05;
/** Back 2 s jumps this far (seconds). */
const BACK_STEP = 2;
/** The preview always reserves this many rows (current line plus the next two). */
const PREVIEW_ROWS = 3;
/** Every editor control outside Lines: 44 px on phones and touch screens, compact on desktop. */
const TOUCH_H = "h-11 sm:h-8 pointer-coarse:h-11";
/** The same for `size="sm"` buttons, which stay 36 px on desktop. */
const TOUCH_H_SM = "h-11 sm:h-9 pointer-coarse:h-11";
/** Confirm-dialog buttons: 40 px on desktop, 44 px on phones and touch screens. */
const DIALOG_H = "h-11 sm:h-10 pointer-coarse:h-11";
/** Square icon buttons (Play / Pause) at the same sizes. */
const TOUCH_SQUARE = "h-11 w-11 sm:h-9 sm:w-9 pointer-coarse:h-11 pointer-coarse:w-11";
/** Playback speeds offered in the transport. */
const SPEEDS = [0.5, 0.75, 1] as const;

/** Every editor shortcut, as listed in the Keyboard shortcuts sheet. */
const SHORTCUTS: { keys: string; effect: string }[] = [
  { keys: "Space", effect: "Play / pause" },
  {
    keys: "← / →",
    effect:
      "Select the previous / next word (across lines) and seek to its start. With nothing selected: the first word ending after the playhead.",
  },
  {
    keys: "↑ / ↓",
    effect:
      "Select the first word of the previous / next line (skipping empty lines) and seek to its start.",
  },
  { keys: "L", effect: "Play the selected word's line once, then pause" },
  { keys: "Shift+L", effect: "Loop the selected word's line until you pause" },
  {
    keys: "S",
    effect:
      "Set the selected word's start to the playhead. In tap mode, also select the next word (no seek).",
  },
  { keys: "E", effect: "Set the selected word's end to the playhead" },
  { keys: "[ / ]", effect: "Move the selected word's start 50 ms earlier / later" },
  { keys: "Shift+[ / Shift+]", effect: "Move the selected word's end 50 ms earlier / later" },
  { keys: "T", effect: "Turn tap mode on / off" },
  { keys: "Ctrl+Z (⌘Z)", effect: "Undo" },
  { keys: "Ctrl+Shift+Z (⌘⇧Z) or Ctrl+Y", effect: "Redo" },
  { keys: "Ctrl+S (⌘S)", effect: "Save (also while typing in a word or time field)" },
  { keys: "?", effect: "Show this list" },
];

/** Shortcuts never run while focus is in one of these (typing, media controls, dialogs). */
const NO_SHORTCUT_TARGETS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), audio, video, [role="dialog"], [role="alertdialog"]';
/** The progress bar keeps its own keys: only Space and Ctrl/⌘+S run while it has focus. */
const SLIDER_TARGET = '[role="slider"]';

type Selection = { l: number; w: number };

/** Gap kept between the pinned player's bottom edge and a line that Lines follows to. */
const FOLLOW_GAP_PX = 8;

/**
 * Lines follow: a line is in view when it sits fully between the pinned
 * player's bottom edge (`viewTop`) and the bottom of the window (`viewBottom`),
 * all in viewport pixels. Returns the window scroll delta that puts the line's
 * top just below the player, or null when it is already in view.
 */
export function linesFollowScroll(
  lineTop: number,
  lineBottom: number,
  viewTop: number,
  viewBottom: number,
): number | null {
  if (lineTop >= viewTop && lineBottom <= viewBottom) return null;
  return lineTop - (viewTop + FOLLOW_GAP_PX);
}

/** Keys that scroll the page by hand (outside text fields), pausing Lines follow. */
const HAND_SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End"]);

/** Id of the lock status; lock-affected buttons point at it with `aria-describedby`. */
const LOCK_MESSAGE_ID = "karaoke-lock-message";
/** From this width the selected-word editor sits beside Lines instead of under its line. */
const EDITOR_BESIDE_QUERY = "(min-width: 1280px)";
/** Below this width the editor uses the phone layout (compact player, word sheet, bottom sheets). */
const PHONE_QUERY = "(max-width: 767px)";
/** The phone word sheet; Lines follow and the selected chip stay above it. */
const WORD_SHEET_SELECTOR = '[data-testid="word-sheet"]';
/** Gap kept between a revealed chip and the pinned player or the word sheet. */
const REVEAL_GAP_PX = 8;

/**
 * Phone: the window scroll delta that centres a chip (viewport top/bottom)
 * between the pinned player's bottom (`viewTop`) and the word sheet's top
 * (`viewBottom`), or null when it already sits fully between them.
 */
export function revealChipScroll(
  chipTop: number,
  chipBottom: number,
  viewTop: number,
  viewBottom: number,
): number | null {
  if (chipTop >= viewTop + REVEAL_GAP_PX && chipBottom <= viewBottom - REVEAL_GAP_PX) return null;
  return (chipTop + chipBottom) / 2 - (viewTop + viewBottom) / 2;
}

/** Viewport top of the phone word sheet, or null when it is not open. */
function wordSheetTop(): number | null {
  const sheet = document.querySelector(WORD_SHEET_SELECTOR);
  return sheet ? sheet.getBoundingClientRect().top : null;
}

/**
 * One header sheet (Re-time, Versions, Keyboard shortcuts, video): a right
 * side sheet on desktop, the app's modal bottom sheet on a phone. Either way
 * its content is a region named `label`.
 */
function EditorSheet({
  phone,
  open,
  onOpenChange,
  title,
  description,
  label = title,
  className = "space-y-3",
  children,
}: {
  phone: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  label?: string;
  className?: string;
  children: React.ReactNode;
}) {
  if (phone) {
    return (
      <BottomSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        header={title}
        description={description}
        data-testid="editor-bottom-sheet"
      >
        <section aria-label={label} className={`px-2 ${className}`}>
          <p className="text-muted-foreground text-sm">{description}</p>
          {children}
        </section>
      </BottomSheet>
    );
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="overflow-y-auto">
        <section aria-label={label} className={className}>
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>
          {children}
        </section>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Editor place carried across the remount that follows a successful Save (the
 * route keys the editor by version id + job status). Written only from client
 * event handlers and consumed once by the editor of the saved version, so a
 * later reload of that URL starts fresh.
 */
let pendingResume: {
  versionId: string;
  time: number;
  selected: Selection | null;
  scrollY: number;
} | null = null;

/** Keep the muted preview video within drift of the audio clock; never touches audio. */
function syncVideo(video: HTMLVideoElement | null, audio: HTMLAudioElement, t: number) {
  if (!video) return;
  // The preview plays at the audio's speed.
  const rate = audio.playbackRate;
  if (Number.isFinite(rate) && rate > 0 && video.playbackRate !== rate) video.playbackRate = rate;
  // Video shorter than the audio: hold the last frame.
  if (video.ended || (Number.isFinite(video.duration) && t >= video.duration)) {
    if (!video.paused) video.pause();
    return;
  }
  if (Math.abs(video.currentTime - t) > VIDEO_DRIFT_SECONDS) {
    try {
      video.currentTime = t;
    } catch {
      // Metadata not loaded yet.
    }
  }
  if (audio.paused) {
    if (!video.paused) video.pause();
  } else if (video.paused) {
    void video.play?.()?.catch(() => {});
  }
}

type ValidationIssue = { message: string; l?: number; w?: number };

/** The first schema issue, with the line/word it points at (none for whole-song issues). */
function validationIssue(lines: KaraokeLines): ValidationIssue | null {
  const result = validateKaraokeLines(lines);
  if (result.success) return null;
  const issue = result.error.issues[0]!;
  const [l, w] = issue.path;
  if (typeof l !== "number") return { message: issue.message };
  if (typeof w !== "number") return { message: `Line ${l + 1}: ${issue.message}`, l };
  return { message: `Line ${l + 1}, word ${w + 1}: ${issue.message}`, l, w };
}

export function KaraokeEditor({
  trackId,
  version,
  versions,
  currentVersionId,
  editLockedBy = null,
  heading = null,
}: {
  trackId: string;
  version: KaraokeEditorVersion;
  versions: KaraokeVersionSummary[];
  currentVersionId: string | null;
  /**
   * Display name of whoever else holds the track's karaoke edit lock (checked on
   * load; never taken), or null when nobody else does.
   */
  editLockedBy?: string | null;
  /** The page's title block (back link, h1, artist), shown at the start of the header row. */
  heading?: React.ReactNode;
}) {
  const navigate = useNavigate();
  // Read (not consumed) during render so StrictMode's double render sees the
  // same value; consumed in the layout effect below.
  const [resume] = useState(() => (pendingResume?.versionId === version.id ? pendingResume : null));
  const [lines, setLines] = useState<KaraokeLines>(version.lines);
  const [text, setText] = useState(version.lyricsText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(resume?.time ?? null);
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selection | null>(() => {
    const s = resume?.selected;
    return s && version.lines[s.l]?.[s.w] ? s : null;
  });
  const [peaks, setPeaks] = useState<number[]>([0.5]);
  /** True until waveform decoding settles (success or failure). */
  const [peaksLoading, setPeaksLoading] = useState(true);
  const [duration, setDuration] = useState(0);
  /** The video takes no space until it loads, and is removed if it fails. */
  const [video, setVideo] = useState<"loading" | "ready" | "error">("loading");
  const [videoHidden, setVideoHidden] = useState(false);
  const [playing, setPlaying] = useState(false);
  /** Playback speed (editor-local; resets on remount). */
  const [speed, setSpeed] = useState<number>(1);
  /** The app's player, when the editor renders inside its provider (never controlled beyond pause). */
  const appPlayer = useContext(AudioPlayerContext);
  const [sheet, setSheet] = useState<"realign" | "versions" | "shortcuts" | "video" | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  /** Add/Replace video: upload or YouTube attach running, its error, the typed URL. */
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  /** Add/Replace video pressed with unsaved edits: ask to save or discard first. */
  const [confirmVideoEdits, setConfirmVideoEdits] = useState(false);
  /** Mark ready pressed on a version without a video. */
  const [confirmNoVideo, setConfirmNoVideo] = useState(false);
  /** Undo history: whole `lines` snapshots. Resets with the editor (remount per version). */
  const [past, setPast] = useState<KaraokeLines[]>([]);
  const [future, setFuture] = useState<KaraokeLines[]>([]);
  /** Coalesce key of the last commit; a repeat of it adds no undo step (word typing). */
  const lastEditKeyRef = useRef<string | null>(null);
  const [tapMode, setTapMode] = useState(false);
  /** Set when an arrow key moved the selection while a chip had focus. */
  const focusChipRef = useRef(false);
  /** Lines before the current drag, until its first real change is recorded. */
  const dragBaseRef = useRef<KaraokeLines | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  /** Audio time to apply once metadata is available (post-Save resume). */
  const pendingSeekRef = useRef<number | null>(resume?.time ?? null);
  /** Set right before the editor's own navigations away; never reset (they remount). */
  const leavingRef = useRef(false);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [confirmRegen, setConfirmRegen] = useState<"realign" | "retranscribe" | null>(null);
  /**
   * The validation problem from the last Save, tied to the `lines` it was found
   * in: it shows only while those lines are unchanged, so any edit clears it.
   */
  const [problem, setProblem] = useState<
    (ValidationIssue & { l: number; lines: KaraokeLines }) | null
  >(null);
  /** Set (as a new object) by each failed Save validation, so every click reveals the problem again. */
  const [reveal, setReveal] = useState<{ wordLevel: boolean } | null>(null);
  const linesSectionRef = useRef<HTMLElement>(null);
  const playerRef = useRef<HTMLElement>(null);
  /** Set by hand scrolling; Lines stops following playback until the next play. */
  const followPausedRef = useRef(false);
  /** Play line / L / Shift+L: the time range being played (looped when `loop`). */
  const rangeRef = useRef<{ start: number; end: number; loop: boolean } | null>(null);
  /** The range watcher's pending frame (0: not running). */
  const rangeFrameRef = useRef(0);
  /**
   * Bumped by Ctrl/⌘+S; the save runs on the next render so a time field
   * committed by the shortcut's blur is part of the saved lines.
   */
  const [saveRequest, setSaveRequest] = useState(0);
  /** A save-edit POST is in flight (set before `busy` renders), so a repeat posts nothing. */
  const savingRef = useRef(false);
  /** The field Ctrl/⌘+S blurred; refocused when nothing ends up saved. */
  const shortcutBlurredRef = useRef<HTMLElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  /** Wide window: the selected-word editor sits beside Lines. Client-only (false on SSR and jsdom). */
  const [editorBeside, setEditorBeside] = useState(false);
  /**
   * Phone (< 768 px): compact pinned player, tools row, timeline on demand, the
   * word sheet and bottom sheets. Client-only (false on SSR and jsdom).
   */
  const [phone, setPhone] = useState(false);
  /** Phone: the timeline shows in the pinned player only after Show timeline. */
  const [timelineShown, setTimelineShown] = useState(false);
  /** Wall clock for the generating status; null until mounted, so SSR never shows elapsed time. */
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(EDITOR_BESIDE_QUERY);
    setEditorBeside(query.matches);
    const onChange = (e: MediaQueryListEvent) => setEditorBeside(e.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(PHONE_QUERY);
    let hiddenOnce = false;
    const apply = (matches: boolean) => {
      setPhone(matches);
      // The video starts hidden on a phone, so the pinned player stays compact; a video the
      // user showed is not hidden again by a later switch into the phone layout.
      if (matches && !hiddenOnce) {
        hiddenOnce = true;
        setVideoHidden(true);
      }
    };
    apply(query.matches);
    const onChange = (e: MediaQueryListEvent) => apply(e.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);

  // The pinned player's height, as a CSS variable, so the side editor sticks just below it.
  useLayoutEffect(() => {
    const player = playerRef.current;
    const root = rootRef.current;
    if (!player || !root) return;
    const measure = () =>
      root.style.setProperty("--karaoke-player-h", `${player.getBoundingClientRect().height}px`);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(player);
    return () => ro.disconnect();
  }, []);

  const applyPendingSeek = useCallback((audio: HTMLAudioElement) => {
    const t = pendingSeekRef.current;
    if (t === null) return;
    pendingSeekRef.current = null;
    audio.currentTime = t;
    syncVideo(videoRef.current, audio, t);
  }, []);

  useLayoutEffect(() => {
    // Any editor mount ends the post-Save handoff, so a place left behind by a
    // navigation that never reached its editor cannot resurface later.
    pendingResume = null;
    if (!resume) return;
    window.scrollTo(0, resume.scrollY);
    const audio = audioRef.current;
    if (audio && audio.readyState >= 1) applyPendingSeek(audio);
    // Mount-only: `resume` is fixed for this editor instance and `applyPendingSeek` never changes.
  }, [resume, applyPendingSeek]);

  useEffect(() => {
    let cancelled = false;
    setAudioSrc(null);
    setAudioError(null);
    // The video may have loaded (or failed) before hydration attached its handlers.
    const v = videoRef.current;
    setVideo(v?.error ? "error" : v && v.readyState >= 1 ? "ready" : "loading");
    resolveTrackPlaybackSource(trackId)
      .then((url) => {
        if (cancelled) return;
        if (url) setAudioSrc(url);
        else
          setAudioError(
            "Could not load audio for preview. You may not have access to this track's audio.",
          );
      })
      .catch(() => {
        if (!cancelled) setAudioError("Could not load audio for preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  // Client-side waveform peaks; fall back to a flat line on any failure.
  useEffect(() => {
    let cancelled = false;
    setPeaks([0.5]);
    setPeaksLoading(true);
    computePeaks(`/resources/audio/${trackId}?stream=1`)
      .then((p) => {
        if (!cancelled && p.length > 0) setPeaks(p);
      })
      .catch(() => {
        if (!cancelled) setPeaks([0.5]);
      })
      .finally(() => {
        if (!cancelled) setPeaksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  const flatWords = useMemo<FlatWord[]>(
    () =>
      lines.flatMap((line, l) =>
        line.map((word, w) => ({
          l,
          w,
          word: word.word,
          start: word.start,
          end: word.end,
        })),
      ),
    [lines],
  );

  const generating =
    version.jobStatus !== null &&
    version.jobStatus !== "completed" &&
    version.jobStatus !== "failed";
  const jobStartedAt = version.jobStartedAt ?? null;
  useEffect(() => {
    if (!generating || !jobStartedAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [generating, jobStartedAt]);
  const jobStartMs = jobStartedAt ? Date.parse(jobStartedAt) : Number.NaN;
  const elapsedSeconds =
    generating && now !== null && Number.isFinite(jobStartMs) ? (now - jobStartMs) / 1000 : null;
  const elapsed = elapsedSeconds === null ? null : formatElapsed(elapsedSeconds);
  /** Whole minutes for screen readers, so the live status changes at most once a minute. */
  const elapsedMinutes =
    elapsedSeconds === null || elapsedSeconds < 60
      ? "less than a minute"
      : formatElapsed(Math.floor(elapsedSeconds / 60) * 60);
  const dirty = useMemo(
    () => JSON.stringify(lines) !== JSON.stringify(version.lines),
    [lines, version.lines],
  );
  const versionPath = (id: string) => `/library/${trackId}/karaoke/${id}`;

  // Only cross-path navigations remount and lose edits; Restore and Mark ready
  // navigate to the current URL and keep them.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !leavingRef.current && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  /** Adopt new lines (edit, undo or redo), keeping the selection only where it still fits. */
  const adopt = (next: KaraokeLines) => {
    // Structural edits (delete/split/move/remove) can shift which word occupies
    // the selected slot. Keep the selection only if that slot still holds a word
    // with the same start (e.g. merge, text/time edits); otherwise clear it so the
    // list and waveform never disagree.
    if (selected) {
      const sameShape =
        next.length === lines.length && next.every((line, i) => line.length === lines[i]!.length);
      const before = lines[selected.l]?.[selected.w];
      const after = next[selected.l]?.[selected.w];
      if (!after || (!sameShape && after.start !== before?.start)) setSelected(null);
    }
    setLines(next);
    setNotice(null);
    setProblem(null);
  };

  /** Push the current lines as one undo step; any new step clears redo. */
  function record(key: string | null = null, snapshot: KaraokeLines = lines) {
    lastEditKeyRef.current = key;
    setPast((p) => [...p.slice(-(HISTORY_CAP - 1)), snapshot]);
    setFuture([]);
  }

  /**
   * The single entry for Lines edits. Consecutive edits with the same
   * `coalesceKey` (typing into one Word input) share one undo step. `select`
   * selects that slot afterwards (a new or moved word), without seeking.
   */
  function commit(next: KaraokeLines, coalesceKey?: string, select?: Selection) {
    if (next === lines) return;
    if (!coalesceKey || coalesceKey !== lastEditKeyRef.current) record(coalesceKey ?? null);
    adopt(next);
    if (select && next[select.l]?.[select.w]) setSelected(select);
  }

  function undo() {
    const prev = past[past.length - 1];
    if (!prev) return;
    lastEditKeyRef.current = null;
    const current = lines;
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [current, ...f]);
    adopt(prev);
  }

  function redo() {
    const next = future[0];
    if (!next) return;
    lastEditKeyRef.current = null;
    const current = lines;
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-(HISTORY_CAP - 1)), current]);
    adopt(next);
  }

  function selectWord(l: number, w: number) {
    // Typing in another word's input later is a new undo step.
    lastEditKeyRef.current = null;
    setSelected({ l, w });
    const word = lines[l]?.[w];
    if (word) seek(word.start);
  }

  /** Current playback time, preferring a seek still waiting for metadata. */
  function audioTime() {
    return pendingSeekRef.current ?? audioRef.current?.currentTime ?? playhead ?? 0;
  }

  /** Apply the chosen speed to the audio clock (and the preview video following it). */
  const applySpeed = useCallback(
    (audio: HTMLAudioElement) => {
      audio.defaultPlaybackRate = speed;
      audio.playbackRate = speed;
      syncVideo(videoRef.current, audio, audio.currentTime);
    },
    [speed],
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) applySpeed(audio);
    // The source change resets the element's rate.
  }, [applySpeed, audioSrc]);

  /** Back 2 s: seek back, never before 0; ends a Play line range like any seek. */
  function back() {
    if (!audioRef.current || !audioSrc || audioError) return;
    seek(Math.max(0, audioTime() - BACK_STEP));
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      try {
        void Promise.resolve(audio.play()).catch(() => {});
      } catch {
        // No playable source yet.
      }
    } else {
      audio.pause();
    }
  }

  /** ←/→: move the selection through every word in reading order. */
  function stepWord(dir: -1 | 1) {
    const slots = wordSlots(lines);
    if (slots.length === 0) return;
    let target;
    const cur = selected ? slots.findIndex((s) => s.l === selected.l && s.w === selected.w) : -1;
    if (cur >= 0) {
      target = slots[Math.max(0, Math.min(slots.length - 1, cur + dir))]!;
    } else {
      const t = audioTime();
      target = slots.find((s) => lines[s.l]![s.w]!.end > t) ?? slots[0]!;
    }
    selectWord(target.l, target.w);
  }

  /** ↑/↓: select the first word of the previous / next line with words; stays put at the ends. */
  function stepLine(dir: -1 | 1) {
    if (!selected) return;
    for (let l = selected.l + dir; l >= 0 && l < lines.length; l += dir) {
      if (lines[l]!.length > 0) {
        selectWord(l, 0);
        return;
      }
    }
  }

  /**
   * Play line `l` from its first word's start to its last word's end, then
   * pause; with `loop`, seek back to the start at the end until the editor
   * pauses. Any pause, other seek or new range ends it.
   */
  function playLine(l: number, loop: boolean) {
    const line = lines[l];
    const audio = audioRef.current;
    if (!line || line.length === 0 || !audio) return;
    const start = line[0]!.start;
    rangeRef.current = { start, end: line[line.length - 1]!.end, loop };
    seekAudio(start);
    // Already playing: no `playing` change will start the watcher for this range.
    if (playing) watchRange();
    if (audio.paused) {
      // A play that fails leaves no range behind for a later play to inherit.
      const endRange = () => {
        rangeRef.current = null;
      };
      try {
        void Promise.resolve(audio.play()).catch(endRange);
      } catch {
        // No playable source yet.
        endRange();
      }
    }
  }

  /** End of a Play line range: pause, or loop back to its start. */
  function checkRange(audio: HTMLAudioElement) {
    const range = rangeRef.current;
    if (!range || audio.currentTime < range.end) return;
    if (range.loop) {
      seekAudio(range.start);
    } else {
      rangeRef.current = null;
      audio.pause();
    }
  }

  /** S: start to the playhead; in tap mode also advance to the next word without seeking. */
  function setStartToPlayhead() {
    if (!selected) return;
    commit(setWordStartAt(lines, selected.l, selected.w, audioTime()));
    if (!tapMode) return;
    const slots = wordSlots(lines);
    const i = slots.findIndex((s) => s.l === selected.l && s.w === selected.w);
    const next = slots[i + 1];
    if (next) setSelected(next);
  }

  /** Shared guard: should a key event on this target run editor shortcuts? */
  function shortcutsActive(e: KeyboardEvent) {
    if (!shortcutsAvailable(e)) return false;
    const target = e.target;
    return !(target instanceof Element && target.closest(NO_SHORTCUT_TARGETS));
  }

  /** The guard without the focus-target part: no sheet or dialog, not generating, not composing. */
  function shortcutsAvailable(e: KeyboardEvent) {
    if (
      generating ||
      sheet !== null ||
      confirmRegen !== null ||
      confirmVideoEdits ||
      confirmNoVideo ||
      blocker.state === "blocked"
    ) {
      return false;
    }
    return !(e.isComposing || e.keyCode === 229);
  }

  /**
   * Ctrl/⌘+S saves from anywhere, including the Word and time fields (unlike
   * every other shortcut). Returns true when the key was Ctrl/⌘+S.
   */
  function onSaveShortcut(e: KeyboardEvent) {
    // `code` too: on non-Latin layouts (e.g. Cyrillic) `key` is not "s".
    const isS = e.key.toLowerCase() === "s" || e.code === "KeyS";
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !isS) return false;
    // Never the browser's Save page dialog, even when nothing is saved.
    e.preventDefault();
    const target = e.target;
    // Any dialog holding focus, the editor's or the app's, keeps its own keys.
    const inDialog =
      target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]') !== null;
    if (
      e.repeat ||
      busy ||
      savingRef.current ||
      leavingRef.current ||
      inDialog ||
      !shortcutsAvailable(e)
    ) {
      return true;
    }
    // Blurring commits a typed but uncommitted Start/End time first.
    const active = document.activeElement;
    shortcutBlurredRef.current = null;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      shortcutBlurredRef.current = active;
      active.blur();
    }
    setSaveRequest((n) => n + 1);
    return true;
  }

  // Ctrl/⌘+S: save on the render after the request, with the lines it committed.
  const runSaveRequestRef = useRef(() => {});
  runSaveRequestRef.current = () => {
    const blurred = shortcutBlurredRef.current;
    shortcutBlurredRef.current = null;
    if (dirty && !busy && !generating && !savingRef.current && !leavingRef.current) save();
    // Nothing to save: give the caret back to the field the shortcut blurred.
    else if (!dirty && blurred?.isConnected) blurred.focus();
  };
  useEffect(() => {
    if (saveRequest === 0) return;
    // Only a new request runs this; the ref holds the latest render's `save` and lines.
    runSaveRequestRef.current();
  }, [saveRequest, runSaveRequestRef]);

  function onShortcutKeyDown(e: KeyboardEvent) {
    if (onSaveShortcut(e)) return;
    if (!shortcutsActive(e)) return;
    const key = e.key;
    // A focused progress bar keeps its arrows, Page Up/Down and Home/End; only Space plays/pauses.
    if (e.target instanceof Element && e.target.closest(SLIDER_TARGET) && key !== " ") return;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    // Undo / redo: Ctrl or Cmd, without Alt.
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const isUndo = lower === "z" && !e.shiftKey;
      const isRedo = (lower === "z" && e.shiftKey) || (lower === "y" && e.ctrlKey && !e.metaKey);
      if (!isUndo && !isRedo) return;
      e.preventDefault();
      if (busy) return;
      if (isUndo) undo();
      else redo();
      return;
    }
    // Single keys: never with Meta, or Ctrl without Alt (Ctrl+Alt is AltGr on some layouts).
    if (e.metaKey) return;
    const sel = selected;
    const edit = (fn: (l: number, w: number) => void) => {
      if (sel && !busy) fn(sel.l, sel.w);
    };
    // Held keys: Space, S, T, L and ? act once (Space still blocks page scroll).
    if (
      e.repeat &&
      (lower === " " || lower === "s" || lower === "t" || lower === "l" || lower === "?")
    ) {
      if (lower === " ") e.preventDefault();
      return;
    }
    switch (lower) {
      case " ":
        togglePlay();
        break;
      case "ArrowLeft":
      case "ArrowRight": {
        if (e.altKey || e.ctrlKey) return; // Alt+← is browser Back.
        const active = document.activeElement;
        focusChipRef.current =
          active instanceof HTMLElement && active.hasAttribute("data-word-chip");
        stepWord(key === "ArrowLeft" ? -1 : 1);
        break;
      }
      case "ArrowUp":
      case "ArrowDown": {
        // Without a selection the page scrolls as usual.
        if (e.altKey || e.ctrlKey || !sel) return;
        const active = document.activeElement;
        focusChipRef.current =
          active instanceof HTMLElement && active.hasAttribute("data-word-chip");
        stepLine(key === "ArrowUp" ? -1 : 1);
        break;
      }
      case "l":
        // Playing is not an edit: works while busy too.
        if (sel) playLine(sel.l, e.shiftKey);
        break;
      case "s":
        edit(() => setStartToPlayhead());
        break;
      case "e":
        edit((l, w) => commit(setWordEndAt(lines, l, w, audioTime())));
        break;
      case "[":
      case "]":
        edit((l, w) =>
          commit(nudgeWordClamped(lines, l, w, "start", key === "[" ? -NUDGE : NUDGE)),
        );
        break;
      case "{":
      case "}":
        edit((l, w) => commit(nudgeWordClamped(lines, l, w, "end", key === "{" ? -NUDGE : NUDGE)));
        break;
      case "t":
        setTapMode((on) => !on);
        break;
      case "?":
        setSheet("shortcuts");
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  // Latest handlers, read by stable window listeners (no stale state, no re-subscribing).
  const keyHandlersRef = useRef({ down: onShortcutKeyDown, active: shortcutsActive });
  keyHandlersRef.current = { down: onShortcutKeyDown, active: shortcutsActive };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keyHandlersRef.current.down(e);
    // Space also activates a focused button on keyup; swallow that when Space played/paused.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " " && !e.metaKey && !e.ctrlKey && keyHandlersRef.current.active(e)) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [keyHandlersRef]);

  // After ←/→ from a focused chip, keep focus on the newly selected chip (roving tabindex).
  useEffect(() => {
    if (!focusChipRef.current) return;
    focusChipRef.current = false;
    // The new selection has rendered: its chip is the pressed one.
    if (selected) {
      document.querySelector<HTMLElement>('[data-word-chip][aria-pressed="true"]')?.focus();
    }
  }, [selected]);

  // After a failed Save validation, bring the offending word (or line) into view.
  useEffect(() => {
    if (!reveal) return;
    const section = linesSectionRef.current;
    // Word-level: the selected chip; line-level: the message in that line's box.
    const { wordLevel } = reveal;
    const target = section?.querySelector<HTMLElement>(
      wordLevel
        ? '[data-word-chip][aria-pressed="true"]'
        : '[data-testid="karaoke-line"] [role="alert"]',
    );
    if (!target) return;
    if (wordLevel) target.focus({ preventScroll: true });
    // jsdom has no scrollIntoView.
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center" });
  }, [reveal]);

  // Phone: keep the selected chip in view between the pinned player and the word sheet.
  useEffect(() => {
    if (!phone || !selected) return;
    let frame = 0;
    let passes = 0;
    const revealChip = () => {
      const chip = linesSectionRef.current?.querySelector<HTMLElement>(
        '[data-word-chip][aria-pressed="true"]',
      );
      const sheetTop = wordSheetTop();
      if (!chip || sheetTop === null) return;
      const rect = chip.getBoundingClientRect();
      const playerBottom = Math.max(0, playerRef.current?.getBoundingClientRect().bottom ?? 0);
      const delta = revealChipScroll(rect.top, rect.bottom, playerBottom, sheetTop);
      if (delta === null || Math.abs(delta) < 1) return;
      window.scrollTo({ top: window.scrollY + delta });
      // The sticky player may only stick after this scroll; check once more next frame.
      if (++passes < 2 && typeof requestAnimationFrame === "function") {
        frame = requestAnimationFrame(revealChip);
      }
    };
    revealChip();
    // The word sheet grows (group switch, tap mode, new-word form): keep the chip above it.
    const node = document.querySelector(WORD_SHEET_SELECTOR);
    let lastHeight = node?.getBoundingClientRect().height ?? 0;
    const ro =
      node && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const height = node.getBoundingClientRect().height;
            if (height === lastHeight) return;
            lastHeight = height;
            passes = 0;
            revealChip();
          })
        : null;
    ro?.observe(node!);
    return () => {
      ro?.disconnect();
      if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    };
  }, [phone, selected, sheet]);

  // Lines follows playback: keep the playing line in view below the pinned player.
  const view = playhead === null ? null : selectKaraokeView(lines, playhead);
  const playingLine = view?.currentLineIndex ?? null;
  const activeWord = view?.activeWordIndex ?? null;
  const playingWord = useMemo(
    () => (playingLine !== null && activeWord !== null ? { l: playingLine, w: activeWord } : null),
    [playingLine, activeWord],
  );
  useEffect(() => {
    if (!playing || followPausedRef.current || playingLine === null) return;
    const line = linesSectionRef.current?.querySelector<HTMLElement>(
      `[data-line-index="${playingLine}"]`,
    );
    if (!line) return;
    const rect = line.getBoundingClientRect();
    const playerBottom = Math.max(0, playerRef.current?.getBoundingClientRect().bottom ?? 0);
    // Fixed bottom chrome (phone nav, mini player) is the root's scroll-padding-bottom.
    const bottomChrome =
      Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0;
    // The phone word sheet is bottom chrome too: the line stays above it.
    const sheetTop = wordSheetTop();
    const viewBottom = Math.min(window.innerHeight - bottomChrome, sheetTop ?? Infinity);
    const delta = linesFollowScroll(rect.top, rect.bottom, playerBottom, viewBottom);
    if (delta !== null) window.scrollTo({ top: window.scrollY + delta });
  }, [playing, playingLine]);

  // Hand scrolling pauses the follow until the next play. Programmatic scrolls
  // fire `scroll` too, so listen to the hand inputs instead.
  useEffect(() => {
    const pause = () => {
      followPausedRef.current = true;
    };
    const inDialog = (target: EventTarget | null) =>
      target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]') !== null;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY !== 0 && !inDialog(e.target)) pause();
    };
    // A touch drag on the pinned player (timeline blocks) edits; it does not scroll the page.
    const onTouchMove = (e: TouchEvent) => {
      const target = e.target;
      if (inDialog(target)) return;
      if (target instanceof Node && playerRef.current?.contains(target)) return;
      // The phone word sheet is bottom chrome: a drag on it does not scroll the page.
      if (target instanceof Element && target.closest(WORD_SHEET_SELECTOR)) return;
      pause();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // ↑/↓ scroll the page only when no word is selected (otherwise they move by line).
      const arrowScroll = (e.key === "ArrowUp" || e.key === "ArrowDown") && !selectedRef.current;
      if (!HAND_SCROLL_KEYS.has(e.key) && !arrowScroll) return;
      const target = e.target;
      if (target instanceof Element && target.closest(`${NO_SHORTCUT_TARGETS}, ${SLIDER_TARGET}`)) {
        return;
      }
      pause();
    };
    // A press on the page scrollbar targets the root element.
    const onPointerDown = (e: PointerEvent) => {
      if (e.target === document.documentElement) pause();
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  // While a Play line range is set and audio plays, watch for its end every frame. The watcher
  // stops by itself when the range ends; `playLine` starts it again for a range set while
  // already playing.
  const checkRangeRef = useRef(checkRange);
  checkRangeRef.current = checkRange;
  const watchRange = useCallback(() => {
    cancelAnimationFrame(rangeFrameRef.current);
    const tick = () => {
      const audio = audioRef.current;
      if (!rangeRef.current || !audio) {
        rangeFrameRef.current = 0;
        return;
      }
      checkRangeRef.current(audio);
      rangeFrameRef.current = requestAnimationFrame(tick);
    };
    rangeFrameRef.current = requestAnimationFrame(tick);
  }, [checkRangeRef]);
  useEffect(() => {
    if (!playing) return;
    if (rangeRef.current) watchRange();
    return () => {
      cancelAnimationFrame(rangeFrameRef.current);
      rangeFrameRef.current = 0;
    };
  }, [playing, watchRange]);

  /** Any seek from the editor (chip, timeline, arrows) ends a Play line range. */
  function seek(t: number) {
    rangeRef.current = null;
    seekAudio(t);
  }

  /** Seek without touching the Play line range (used by the range itself). */
  function seekAudio(t: number) {
    // A seek before metadata loads replaces the pending resume position.
    if (pendingSeekRef.current !== null) pendingSeekRef.current = t;
    const audio = audioRef.current;
    if (audio) audio.currentTime = t;
    setPlayhead(t);
    if (audio) syncVideo(videoRef.current, audio, t);
  }

  async function run(
    url: string,
    params: Record<string, string>,
    fallback: string,
    onOk: (json: any) => void,
  ) {
    setError(null);
    setNotice(null);
    setBusy(true);
    const { ok, json } = await postForm(url, params);
    setBusy(false);
    if (ok) onOk(json);
    else setError(errorMessage(json, fallback));
  }

  function save() {
    // One save at a time: a repeat (shortcut or click) during the POST posts nothing.
    if (savingRef.current || leavingRef.current) return;
    const issue = validationIssue(lines);
    if (issue) {
      if (issue.l === undefined) {
        // Whole-song issue (e.g. too many lines): nothing to point at.
        setProblem(null);
        setError(issue.message);
        return;
      }
      setError(null);
      setNotice(null);
      const wordLevel = issue.w !== undefined && lines[issue.l]?.[issue.w] !== undefined;
      if (wordLevel) {
        // Select without seeking; typing afterwards is a new undo step.
        lastEditKeyRef.current = null;
        setSelected({ l: issue.l, w: issue.w! });
      }
      setProblem({ ...issue, l: issue.l, lines });
      setReveal({ wordLevel });
      return;
    }
    savingRef.current = true;
    void run(
      "/resources/karaoke/save-edit",
      {
        versionId: version.id,
        text: linesToText(lines),
        lines: JSON.stringify(lines),
      },
      "Could not save",
      (json) => {
        pendingResume = {
          versionId: json.versionId,
          time: audioTime(),
          selected: selectedRef.current,
          scrollY: window.scrollY,
        };
        leavingRef.current = true;
        void navigate(versionPath(json.versionId), { preventScrollReset: true });
      },
    ).finally(() => {
      savingRef.current = false;
    });
  }

  function regenerate(kind: "realign" | "retranscribe") {
    void run(
      "/resources/karaoke/re-align",
      { versionId: version.id, text: kind === "realign" ? text : "" },
      kind === "realign" ? "Could not re-time" : "Could not transcribe from audio",
      (json) => {
        leavingRef.current = true;
        void navigate(versionPath(json.versionId));
      },
    );
  }

  function requestRegenerate(kind: "realign" | "retranscribe") {
    // Close the sheet first so the confirm and the outcome show on the page.
    setSheet(null);
    if (dirty) setConfirmRegen(kind);
    else regenerate(kind);
  }

  function markReady() {
    void run(
      "/resources/karaoke/mark-ready",
      { versionId: version.id },
      "Could not mark ready",
      () => {
        setNotice("Marked ready");
        navigate(versionPath(version.id));
      },
    );
  }

  function openVideoSheet() {
    setVideoError(null);
    setSheet("video");
  }

  /** Add/Replace video: with unsaved edits, ask to save or discard them first. */
  function requestVideo() {
    if (dirty) setConfirmVideoEdits(true);
    else openVideoSheet();
  }

  /**
   * Ingest the video for the track (upload or YouTube), then make a new draft
   * version of this one with it (copy-on-write) and open that version.
   */
  async function attachVideo(ingest: () => Promise<{ ok: boolean; json: any }>, fallback: string) {
    setVideoError(null);
    setError(null);
    setNotice(null);
    setBusy(true);
    setVideoBusy(true);
    const fail = (message: string) => {
      setBusy(false);
      setVideoBusy(false);
      // A closed sheet cannot show it, so the error goes to the page instead.
      if (sheetRef.current === "video") setVideoError(message);
      else setError(message);
    };
    const ingested = await ingest();
    const videoFileId = ingested.json?.videoFile?.id;
    if (!ingested.ok || typeof videoFileId !== "string") {
      fail(errorMessage(ingested.json, fallback));
      return;
    }
    const attached = await postForm("/resources/karaoke/attach-video", {
      versionId: version.id,
      videoFileId,
    });
    if (!attached.ok || typeof attached.json?.versionId !== "string") {
      fail(errorMessage(attached.json, "Could not add the video to a new version"));
      return;
    }
    setBusy(false);
    setVideoBusy(false);
    setSheet(null);
    leavingRef.current = true;
    void navigate(versionPath(attached.json.versionId));
  }

  function uploadVideo(file: File) {
    const form = new FormData();
    form.set("trackId", trackId);
    // The server checks this version (lock, job, track) before storing the video.
    form.set("versionId", version.id);
    form.set("videoFile", file);
    void attachVideo(() => postBody("/api/upload-video", form), "Video upload failed");
  }

  function attachYoutube() {
    void attachVideo(
      () =>
        postForm("/resources/karaoke/attach-youtube", {
          trackId,
          url: youtubeUrl.trim(),
          versionId: version.id,
        }),
      "Could not attach the YouTube video",
    );
  }

  const videoAction = version.video ? "Replace video" : "Add video";
  // Drags replace `lines` directly, so binding to the reference clears it on any change.
  const shownProblem = problem?.lines === lines ? problem : null;
  /** Lock-affected buttons stay enabled (the lock may expire; a 409 is the fallback) but say why. */
  const lockProps =
    editLockedBy !== null
      ? { title: `${editLockedBy} is editing this karaoke`, "aria-describedby": LOCK_MESSAGE_ID }
      : {};
  const timelineStatus: TimelineStatus | null = audioError
    ? "unavailable"
    : !(duration > 0)
      ? "loading-audio"
      : peaksLoading
        ? "loading-peaks"
        : null;

  const audioDisabled = !audioSrc || audioError !== null;
  const playButton = (
    <Button
      type="button"
      size="sm"
      className={`px-0 ${TOUCH_SQUARE}`}
      aria-label={playing ? "Pause" : "Play"}
      disabled={audioDisabled}
      onClick={togglePlay}
    >
      <Icon name={playing ? "pause" : "play"} className="size-4" />
    </Button>
  );
  const backButton = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={TOUCH_H_SM}
      title="Jump back 2 seconds"
      disabled={audioDisabled}
      onClick={back}
    >
      Back 2 s
    </Button>
  );
  const seekSlider = (
    <PlayerSeekSlider
      currentTime={playhead ?? 0}
      duration={duration}
      onSeekTo={seek}
      hideTimes
      label="Seek"
      className="min-w-32 flex-1"
    />
  );
  const timeReadout = (
    <span data-testid="transport-time" className="text-sm tabular-nums">
      {formatTime(playhead ?? 0)} / {duration > 0 ? formatTime(duration) : "--:--.--"}
    </span>
  );
  const speedGroup = (
    <div role="group" aria-label="Speed" className="flex items-center gap-1">
      {SPEEDS.map((rate) => (
        <Button
          key={rate}
          type="button"
          size="sm"
          variant={speed === rate ? "secondary" : "outline"}
          className={`px-2 text-xs ${TOUCH_H}`}
          aria-pressed={speed === rate}
          onClick={() => setSpeed(rate)}
        >
          {rate}×
        </Button>
      ))}
    </div>
  );
  const videoToggle =
    video === "ready" ? (
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={TOUCH_H_SM}
        onClick={() => setVideoHidden((h) => !h)}
      >
        {videoHidden ? "Show video" : "Hide video"}
      </Button>
    ) : null;

  /** Play/Pause, Back 2 s, progress, time and speed; shares the timeline's zoom row when it shows. */
  const transport = (
    <div
      role="group"
      aria-label="Transport"
      className="flex min-w-[min(100%,28rem)] flex-1 flex-wrap items-center gap-2"
    >
      {playButton}
      {backButton}
      {seekSlider}
      {timeReadout}
      {speedGroup}
      {videoToggle}
    </div>
  );

  const saveState = (
    <span role="status" className={dirty ? "text-sm font-medium" : "text-muted-foreground text-sm"}>
      {dirty ? "Unsaved edits" : "Saved"}
    </span>
  );
  const saveButton = (
    <Button
      type="button"
      size="sm"
      // Clean: aria-disabled, not disabled, so it stays focusable (lock tooltip and
      // description) and a click that commits a typed time by blurring it still lands.
      disabled={busy || generating}
      aria-disabled={!dirty || undefined}
      className={`${TOUCH_H_SM} ${dirty ? "" : "cursor-not-allowed opacity-50"}`}
      onClick={() => {
        if (dirty) save();
      }}
      {...lockProps}
    >
      Save
    </Button>
  );
  const markReadyActions = (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className={TOUCH_H_SM}
        disabled={busy || generating || dirty || lines.length === 0}
        // While dirty, the unsaved-edits reason replaces the lock reason.
        {...(dirty ? {} : lockProps)}
        title={dirty ? "Save your changes first" : lockProps.title}
        onClick={() => {
          if (version.video) markReady();
          else setConfirmNoVideo(true);
        }}
      >
        Mark ready
      </Button>
      {dirty ? <span className="text-muted-foreground text-sm">Save first</span> : null}
    </>
  );
  /** Undo / Redo (and Tap mode, on desktop) / Shortcuts; hidden while generating. */
  const editingToolbar = (withTapMode: boolean) => (
    <div role="group" aria-label="Editing" className="flex flex-wrap items-center gap-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={`px-2 text-xs ${TOUCH_H}`}
        disabled={busy || past.length === 0}
        onClick={undo}
      >
        Undo
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={`px-2 text-xs ${TOUCH_H}`}
        disabled={busy || future.length === 0}
        onClick={redo}
      >
        Redo
      </Button>
      {withTapMode ? (
        <Button
          type="button"
          size="sm"
          variant={tapMode ? "secondary" : "outline"}
          className={`px-2 text-xs ${TOUCH_H}`}
          aria-pressed={tapMode}
          title="S sets the start and selects the next word (T)"
          onClick={() => setTapMode((on) => !on)}
        >
          Tap mode
        </Button>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={`px-2 text-xs ${TOUCH_H}`}
        onClick={() => setSheet("shortcuts")}
      >
        Shortcuts
      </Button>
      {withTapMode && tapMode ? (
        <span className="text-sm font-medium">Tap mode: press S as each word starts</span>
      ) : null}
    </div>
  );
  const previewRows = phone ? 1 : PREVIEW_ROWS;
  const timeline = (
    <KaraokeWaveform
      peaks={peaks}
      duration={duration}
      currentTime={playhead ?? 0}
      playing={playing}
      words={flatWords}
      selected={selected}
      playingWord={playingWord}
      onSeek={seek}
      onSelect={selectWord}
      status={timelineStatus}
      // On a phone the transport is split across the player and the tools row.
      controls={phone ? null : transport}
      onDragStart={() => {
        dragBaseRef.current = lines;
      }}
      onWordTimeChange={(l, w, field, t) => {
        // One undo step per drag, recorded only once a frame changes a value.
        const base = dragBaseRef.current;
        if (base && base[l]?.[w]?.[field] !== t) {
          dragBaseRef.current = null;
          record(null, base);
        }
        // Functional update: a drag may emit several changes per frame.
        setLines((prev) => setWordTime(prev, l, w, field, t));
        setNotice(null);
      }}
    />
  );

  return (
    <div ref={rootRef} data-testid="karaoke-editor" className="space-y-3">
      <div
        data-testid="karaoke-header"
        className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2"
      >
        {heading ? <div className="min-w-0">{heading}</div> : null}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-sm">
            {languageName(version.language)} · {sourceName(version.source)}
          </span>
          <span
            data-testid="karaoke-video-state"
            className={
              version.video ? "min-w-0 text-sm break-all" : "text-muted-foreground min-w-0 text-sm"
            }
          >
            {version.video
              ? `Video: ${version.video.fileName ?? "YouTube video"}`
              : "No video — this version cannot be sung yet"}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={TOUCH_H_SM}
            disabled={busy || generating}
            {...lockProps}
            onClick={requestVideo}
          >
            {videoAction}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={TOUCH_H_SM}
            onClick={() => setSheet("realign")}
          >
            Re-time…
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={TOUCH_H_SM}
            onClick={() => setSheet("versions")}
          >
            Versions
          </Button>
        </div>
      </div>

      {/* Pinned workspace: stays at the top of the viewport while lines scroll under it. */}
      <section
        ref={playerRef}
        aria-label="Player"
        className="bg-background sticky top-0 z-10 space-y-1.5 border-b py-1.5"
      >
        {/* Status, save state and the save actions stay in view however far Lines scrolls. */}
        {phone ? (
          // Phone: Play, Back 2 s, save state and Save in one row; the rest is in the tools row.
          <div data-testid="karaoke-save-bar" className="flex items-center gap-2">
            <div role="group" aria-label="Transport" className="flex items-center gap-2">
              {playButton}
              {backButton}
            </div>
            <div className="min-w-0 flex-1 truncate">{saveState}</div>
            {saveButton}
          </div>
        ) : (
          <div data-testid="karaoke-save-bar" className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{statusLabel(version.status)}</Badge>
            {saveState}
            {!generating ? editingToolbar(true) : null}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {saveButton}
              {markReadyActions}
            </div>
          </div>
        )}
        {/* Messages live in the pinned panel so outcomes stay in view while scrolled. */}
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm">
            {notice}
          </p>
        ) : null}
        {editLockedBy !== null ? (
          <p id={LOCK_MESSAGE_ID} role="status" className="text-sm font-medium">
            {editLockedBy} is editing this karaoke. Save, Mark ready, Re-time, Transcribe from
            audio, Restore and {videoAction} will be refused until they finish (an idle edit lock
            expires after 30 minutes).
          </p>
        ) : null}
        {generating ? (
          <p role="status" className="text-sm font-medium">
            Generating word timings… this page will update when it finishes.
            {elapsed ? (
              <>
                {" "}
                {/* The per-second tick is hidden from the live region (it would be re-announced
                    every second); screen readers get the time to the minute instead. */}
                <span
                  data-testid="generation-elapsed"
                  aria-hidden="true"
                  className="text-muted-foreground font-normal tabular-nums"
                >
                  Running for {elapsed}.
                </span>
                <span className="sr-only">Running for {elapsedMinutes}.</span>
              </>
            ) : null}
          </p>
        ) : null}
        {version.jobStatus === "failed" ? (
          <p role="status" className="text-destructive text-sm">
            Generation failed. Edit the text and re-time, or transcribe from audio.
          </p>
        ) : null}
        {audioError ? (
          <p role="alert" className="text-destructive text-sm">
            {audioError}
          </p>
        ) : null}
        <div className="flex items-start gap-3">
          {video !== "error" ? (
            <video
              ref={videoRef}
              src={`/resources/video/${trackId}`}
              muted
              playsInline
              preload="metadata"
              className={
                video === "ready" && !videoHidden
                  ? "max-h-28 w-48 shrink-0 rounded bg-black"
                  : "hidden"
              }
              onLoadedMetadata={() => setVideo("ready")}
              onLoadedData={() => setVideo("ready")}
              onError={() => setVideo("error")}
            />
          ) : null}
          <div className="min-w-0 flex-1 space-y-2">
            {/* Always three rows (one on a phone), so the pinned player keeps its height on first play. */}
            <div
              data-testid="preview-lines"
              className={phone ? "truncate leading-snug" : "leading-snug"}
            >
              {Array.from({ length: previewRows }, (_, row) => {
                const entry = view?.visible[row];
                const words = entry ? lines[entry.index]! : [];
                if (!entry || words.length === 0) {
                  return (
                    <p
                      key={`empty-${row}`}
                      data-preview-row=""
                      aria-hidden="true"
                      className={phone ? "truncate" : undefined}
                    >
                      {"\u00a0"}
                    </p>
                  );
                }
                const { index, state } = entry;
                return (
                  <p
                    key={index}
                    data-preview-row=""
                    className={`${state === "current" ? "font-semibold" : "opacity-60"} ${phone ? "truncate" : ""}`}
                  >
                    {withPlace(words).map(({ item: w, place: wi }) => (
                      <span
                        key={wi}
                        data-playing={
                          state === "current" && wi === view!.activeWordIndex ? "" : undefined
                        }
                        className={
                          state === "current" && wi === view!.activeWordIndex
                            ? "bg-brand-tint text-brand-ink mr-1 rounded px-0.5 underline decoration-2 underline-offset-2"
                            : "mr-1"
                        }
                      >
                        {w.word}
                      </span>
                    ))}
                  </p>
                );
              })}
            </div>
            {/* The audio element is the clock (no native controls); the transport drives it. */}
            <audio
              ref={audioRef}
              src={audioSrc ?? undefined}
              onPlay={() => {
                // A new play resumes Lines follow after a hand scroll.
                followPausedRef.current = false;
                setPlaying(true);
                // One sound at a time: pause the app's player (never anything more).
                if (appPlayer && (appPlayer.isPlaying || appPlayer.isBuffering)) {
                  appPlayer.pauseTrack();
                }
              }}
              onSeeking={(e) => {
                // A seek that does not land on the range's start ends a Play line range; the
                // range's own seeks land on its start and keep it.
                const range = rangeRef.current;
                if (range && Math.abs(e.currentTarget.currentTime - range.start) > 0.01) {
                  rangeRef.current = null;
                }
              }}
              onPause={() => {
                rangeRef.current = null;
                setPlaying(false);
              }}
              onEnded={() => {
                rangeRef.current = null;
                setPlaying(false);
              }}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setPlayhead(t);
                syncVideo(videoRef.current, e.currentTarget, t);
                checkRange(e.currentTarget);
              }}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || 0);
                // A new source resets the rate; keep the chosen speed.
                applySpeed(e.currentTarget);
                applyPendingSeek(e.currentTarget);
              }}
              onDurationChange={(e) => {
                const d = e.currentTarget.duration;
                setDuration(Number.isFinite(d) ? d : 0);
              }}
              onError={() => {
                if (audioSrc) setAudioError("Audio failed to load. You may not have access to it.");
              }}
            />
            {generating && !phone ? transport : null}
          </div>
        </div>
        {phone ? (
          <div data-testid="karaoke-progress" className="flex items-center gap-2">
            {seekSlider}
            {timeReadout}
          </div>
        ) : null}
        {!generating && (!phone || timelineShown) ? (
          <div id="karaoke-timeline">{timeline}</div>
        ) : null}
      </section>

      {phone ? (
        // Phone: what does not fit the compact pinned player; scrolls with the page.
        <div data-testid="karaoke-tools" className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{statusLabel(version.status)}</Badge>
          {!generating ? editingToolbar(false) : null}
          {speedGroup}
          {videoToggle}
          {!generating ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={TOUCH_H_SM}
              aria-expanded={timelineShown}
              aria-controls={timelineShown ? "karaoke-timeline" : undefined}
              onClick={() => setTimelineShown((shown) => !shown)}
            >
              {timelineShown ? "Hide timeline" : "Show timeline"}
            </Button>
          ) : null}
          {markReadyActions}
        </div>
      ) : null}

      {!generating ? (
        <section
          ref={linesSectionRef}
          aria-label="Lines"
          // Keep focused controls clear of the pinned player when tabbing backwards.
          className="space-y-2 [&_button]:scroll-mt-80 [&_input]:scroll-mt-80"
        >
          {/* The heading is for screen readers; the list right under the player needs no label. */}
          <h2 className="sr-only">Lines</h2>
          {lines.length === 0 ? (
            <div className="space-y-2 text-sm">
              <p>
                This version has no lines yet. Re-time times the lyrics text, Transcribe from audio
                transcribes the audio; or add a first word below.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={TOUCH_H_SM}
                onClick={() => setSheet("realign")}
              >
                Open Re-time…
              </Button>
            </div>
          ) : null}
          <KaraokeLineList
            lines={lines}
            selected={selected}
            disabled={busy}
            onSelect={selectWord}
            onEdit={commit}
            getPlayhead={audioTime}
            problem={shownProblem}
            playingWord={playingWord}
            playingLine={playingLine}
            onPlayLine={(l) => playLine(l, false)}
            placement={editorBeside ? "beside" : phone ? "sheet" : "inline"}
            sheet={{
              // At most one sheet: the word sheet steps aside for Re-time, Versions, Shortcuts, video.
              hidden: sheet !== null,
              tapMode,
              onToggleTapMode: () => setTapMode((on) => !on),
              onSetStart: () => {
                if (!busy) setStartToPlayhead();
              },
              onSetEnd: () => {
                if (selected && !busy) {
                  commit(setWordEndAt(lines, selected.l, selected.w, audioTime()));
                }
              },
              onClose: () => setSelected(null),
            }}
          />
        </section>
      ) : null}

      <EditorSheet
        phone={phone}
        open={sheet === "realign"}
        onOpenChange={(open) => setSheet(open ? "realign" : null)}
        title="Re-time"
        description="Regenerates all word timings from the text below as a new draft. Edits in Lines are not carried over."
      >
        <Label htmlFor="karaoke-realign-text">Lyrics text</Label>
        <Textarea
          id="karaoke-realign-text"
          rows={12}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-10 pointer-coarse:h-11"
            disabled={busy || generating || !text.trim()}
            {...lockProps}
            onClick={() => requestRegenerate("realign")}
          >
            Re-time
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-10 pointer-coarse:h-11"
            disabled={busy || generating}
            {...lockProps}
            onClick={() => requestRegenerate("retranscribe")}
          >
            Transcribe from audio
          </Button>
        </div>
      </EditorSheet>

      <EditorSheet
        phone={phone}
        open={sheet === "versions"}
        onOpenChange={(open) => setSheet(open ? "versions" : null)}
        title="Version history"
        description="Open a version, or restore one to make it the version rooms play."
      >
        <ul className="divide-y">
          {versions.map((v) => {
            // The sheet only renders on the client, so local time can't mismatch hydration.
            const date = formatVersionDate(v.createdAt);
            const viewing = v.id === version.id;
            const current = v.id === currentVersionId;
            return (
              <li
                key={v.id}
                data-testid="version-row"
                className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <Link
                    className="underline"
                    to={versionPath(v.id)}
                    aria-current={viewing ? "page" : undefined}
                    onClick={() => setSheet(null)}
                  >
                    {date}
                  </Link>
                  <p className="text-muted-foreground">
                    {statusLabel(v.status)} · {languageName(v.language)} · {sourceName(v.source)}
                  </p>
                  <p className="text-muted-foreground">by {v.author}</p>
                </div>
                {current ? <Badge variant="secondary">Current</Badge> : null}
                {viewing ? <Badge variant="outline">Viewing</Badge> : null}
                {current || viewing ? null : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={TOUCH_H_SM}
                    aria-label={`Restore version from ${date}`}
                    disabled={busy || generating}
                    {...lockProps}
                    onClick={() => {
                      setSheet(null);
                      void run(
                        "/resources/karaoke/restore",
                        { versionId: v.id },
                        "Could not restore",
                        () => {
                          setNotice("Restored");
                          navigate(versionPath(version.id));
                        },
                      );
                    }}
                  >
                    Restore
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </EditorSheet>

      <EditorSheet
        phone={phone}
        open={sheet === "video"}
        onOpenChange={(open) => setSheet(open ? "video" : null)}
        title={videoAction}
        description="Upload a video file or attach a YouTube link. A new draft version is made with the video; this version stays as it is. The track keeps one video, so every version that has a video plays the new one too."
        className="space-y-4"
      >
        <div className="space-y-1">
          <Label htmlFor="karaoke-editor-video-file">Upload video</Label>
          <Input
            id="karaoke-editor-video-file"
            type="file"
            accept="video/*"
            className="h-11 sm:h-10 pointer-coarse:h-11"
            disabled={busy || generating}
            {...lockProps}
            onChange={(e) => {
              const file = e.target.files?.[0];
              // Clear it so picking the same file again after an error still fires.
              e.target.value = "";
              if (file) uploadVideo(file);
            }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="karaoke-editor-youtube-url">YouTube URL</Label>
          <div className="flex gap-2">
            <Input
              id="karaoke-editor-youtube-url"
              type="url"
              placeholder="https://www.youtube.com/watch?v=…"
              className="h-11 sm:h-10 pointer-coarse:h-11"
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-10 pointer-coarse:h-11"
              disabled={busy || generating || !youtubeUrl.trim()}
              {...lockProps}
              onClick={attachYoutube}
            >
              Attach YouTube
            </Button>
          </div>
        </div>
        {videoBusy ? (
          <p role="status" className="text-sm">
            Processing video…
          </p>
        ) : null}
        {videoError ? (
          <p role="alert" className="text-destructive text-sm">
            {videoError}
          </p>
        ) : null}
      </EditorSheet>

      <EditorSheet
        phone={phone}
        open={sheet === "shortcuts"}
        onOpenChange={(open) => setSheet(open ? "shortcuts" : null)}
        title="Keyboard shortcuts"
        description="Work when focus is not in a text or time field or a dialog. On the progress bar only Space and Ctrl+S (⌘S) run; it keeps its own arrow keys."
      >
        <dl className="space-y-2 text-sm">
          {SHORTCUTS.map(({ keys, effect }) => (
            <div key={keys}>
              <dt>
                <kbd className="bg-muted rounded px-1 font-mono text-xs">{keys}</kbd>
              </dt>
              <dd className="text-muted-foreground">{effect}</dd>
            </div>
          ))}
        </dl>
      </EditorSheet>

      <AlertDialog
        open={confirmRegen !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRegen(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved edits?</AlertDialogTitle>
            <AlertDialogDescription>
              Your unsaved edits in Lines will be lost. The new draft is generated from the lyrics
              text, not from your edits.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={DIALOG_H}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={`${buttonVariants({ variant: "destructive" })} ${DIALOG_H}`}
              onClick={() => {
                if (confirmRegen) regenerate(confirmRegen);
              }}
            >
              {confirmRegen === "retranscribe"
                ? "Discard edits and transcribe from audio"
                : "Discard edits and re-time"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmVideoEdits} onOpenChange={setConfirmVideoEdits}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save or discard your edits first?</AlertDialogTitle>
            <AlertDialogDescription>
              A new version is made from the saved lines. Your unsaved edits in Lines would be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={DIALOG_H}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={`${buttonVariants({ variant: "outline" })} ${DIALOG_H}`}
              onClick={save}
            >
              Save
            </AlertDialogAction>
            <AlertDialogAction
              className={`${buttonVariants({ variant: "destructive" })} ${DIALOG_H}`}
              // Edits are dropped only when the new version opens; closing the sheet keeps them.
              onClick={openVideoSheet}
            >
              {version.video ? "Discard edits and replace video" : "Discard edits and add video"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmNoVideo} onOpenChange={setConfirmNoVideo}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark ready without a video?</AlertDialogTitle>
            <AlertDialogDescription>It cannot be sung until it has one.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={DIALOG_H}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={`${buttonVariants({ variant: "outline" })} ${DIALOG_H}`}
              onClick={openVideoSheet}
            >
              Add video
            </AlertDialogAction>
            <AlertDialogAction className={DIALOG_H} onClick={markReady}>
              Mark ready anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Controlled by the blocker only: each button settles it exactly once. */}
      <AlertDialog open={blocker.state === "blocked"}>
        <AlertDialogContent onEscapeKeyDown={() => blocker.reset?.()}>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved edits in Lines. They will be lost if you leave this page.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={DIALOG_H} onClick={() => blocker.reset?.()}>
              Stay
            </AlertDialogCancel>
            <AlertDialogAction
              className={`${buttonVariants({ variant: "destructive" })} ${DIALOG_H}`}
              onClick={() => blocker.proceed?.()}
            >
              Leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
