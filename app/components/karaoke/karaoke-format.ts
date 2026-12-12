/** Display formats for the karaoke editor: times, version status, language, source, dates. */

/** `mm:ss.cc`, rounded to the centisecond (59.999 → `01:00.00`, never `00:60.00`). */
export function formatTime(t: number): string {
  const cs = Math.round(Math.max(0, Number.isFinite(t) ? t : 0) * 100);
  const m = Math.floor(cs / 6000);
  const s = (cs % 6000) / 100;
  return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

const CLOCK = /^(\d+):(\d{1,2})(?:\.(\d{1,3}))?$/;
const SECONDS = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * Seconds from `[m]m:ss[.c{1,3}]` (ss < 60) or bare non-negative seconds
 * (`17.4`); null for anything else.
 */
export function parseTime(text: string): number | null {
  const s = text.trim();
  const clock = CLOCK.exec(s);
  if (clock) {
    const sec = Number(clock[2]);
    if (sec >= 60) return null;
    const frac = clock[3] ? Number(`0.${clock[3]}`) : 0;
    return Math.round((Number(clock[1]) * 60 + sec + frac) * 1000) / 1000;
  }
  if (SECONDS.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
  }
  return null;
}

/** `foo-bar` / `foo_bar` → `Foo bar`. */
function humanise(code: string): string {
  const words = code.replace(/[-_]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : code;
}

export function statusLabel(status: string): string {
  if (status === "draft") return "Draft";
  if (status === "ready") return "Ready";
  return humanise(status);
}

export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    return name || code;
  } catch {
    return code;
  }
}

const SOURCES: Record<string, string> = {
  paste: "Pasted lyrics",
  "track-lyrics": "Track lyrics",
  whisper: "Transcription",
  "az-genius": "AZLyrics/Genius",
};

export function sourceName(source: string): string {
  return SOURCES[source] ?? humanise(source);
}

/** Medium date + time with seconds in the viewer's locale and time zone. */
export function formatVersionDate(date: string | number | Date): string {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return String(date);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(d);
}

/** Elapsed whole seconds as "42 s" or "1 min 5 s" ("2 min" on the minute). */
export function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s} s`;
  return s === 0 ? `${m} min` : `${m} min ${s} s`;
}
