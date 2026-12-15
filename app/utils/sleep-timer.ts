export const SLEEP_TIMER_PRESETS_MINUTES = [15, 30, 45, 60] as const;

export const SLEEP_TIMER_MAX_MINUTES = 720;

export type SleepTimerPresetMinutes = (typeof SLEEP_TIMER_PRESETS_MINUTES)[number];

export type SleepTimerMinutesParseResult =
  | { ok: true; minutes: number }
  | { ok: false; message: string };

export function isValidSleepTimerMinutes(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= SLEEP_TIMER_MAX_MINUTES;
}

/** Parses a custom sleep timer entry: whole minutes from 1 to SLEEP_TIMER_MAX_MINUTES. */
export function parseSleepTimerMinutes(input: string): SleepTimerMinutesParseResult {
  const trimmed = input.trim();
  if (trimmed === "") return { ok: false, message: "Enter a number of minutes." };
  const minutes = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!isValidSleepTimerMinutes(minutes)) {
    return {
      ok: false,
      message: `Enter a whole number of minutes from 1 to ${SLEEP_TIMER_MAX_MINUTES}.`,
    };
  }
  return { ok: true, minutes };
}

export function formatSleepTimerMinutes(minutes: number): string {
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export function createSleepTimerEndAt(minutes: number, now = Date.now()): number | null {
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return now + minutes * 60_000;
}

export function getSleepTimerRemainingMs(endAt: number | null, now = Date.now()): number {
  if (endAt === null) return 0;
  return Math.max(0, endAt - now);
}

/** Time left as `m:ss`, or `h:mm:ss` once it is an hour or more. */
export function formatSleepTimerRemaining(endAt: number | null, now = Date.now()): string | null {
  const remainingMs = getSleepTimerRemainingMs(endAt, now);
  if (remainingMs <= 0) return null;

  const totalSeconds = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  if (hours > 0) return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds}`;
  return `${minutes}:${seconds}`;
}

/** Local wall-clock time the timer stops at. Client-only state, so no hydration mismatch. */
export function formatSleepTimerStopTime(endAt: number): string {
  return new Date(endAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function isSleepTimerExpired(endAt: number | null, now = Date.now()): boolean {
  return endAt !== null && endAt <= now;
}
