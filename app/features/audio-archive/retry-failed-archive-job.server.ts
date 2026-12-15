import { prisma } from "#app/utils/db.server.ts";
import { scheduleQueueTick } from "./worker.server.ts";
import { ErrorCategory } from "./yt-dlp.server.ts";

/**
 * How long after a listener's retry another listener retry is accepted. The clock is
 * `ArchiveJob.listenerRetryAt`, set only by a listener retry, never the worker's `lastAttemptAt`:
 * the first retry of a download that has just failed is always offered. Non-retriable errors fail
 * on the first attempt, so without this a listener could loop yt-dlp runs and admin notifications
 * by pressing Retry.
 */
export const LISTENER_RETRY_COOLDOWN_MS = 60 * 60_000;

const AUTH_CATEGORIES: ReadonlySet<string> = new Set([
  ErrorCategory.AUTH,
  ErrorCategory.COOKIE_EXPIRED,
]);

function lastErrorIsAuth(errorHistory: string): boolean {
  try {
    const errors = JSON.parse(errorHistory) as unknown;
    if (!Array.isArray(errors) || errors.length === 0) return false;
    const latest = errors[errors.length - 1] as { category?: unknown } | null;
    return typeof latest?.category === "string" && AUTH_CATEGORIES.has(latest.category);
  } catch {
    // Unparseable history counts as not auth.
    return false;
  }
}

/**
 * Whether a listener may retry this ArchiveJob (gh-805, PRD R15). Only a `failed` job, only while
 * downloads are switched on, never when the last error is AUTH/COOKIE_EXPIRED (an admin's cookie
 * upload resets those, and a listener retry would invalidate every cookie and count toward pausing
 * the worker), and, once a listener has retried it, only {@link LISTENER_RETRY_COOLDOWN_MS} after
 * that retry. A job no listener has retried can be retried as soon as it fails.
 */
export function canListenerRetryArchiveJob({
  status,
  listenerRetryAt,
  errorHistory,
  now,
  archiveEnabled,
}: {
  status: string | null | undefined;
  listenerRetryAt: Date | null | undefined;
  errorHistory: string | null | undefined;
  now: Date;
  archiveEnabled: boolean;
}): boolean {
  if (status !== "failed" || !archiveEnabled) return false;
  if (lastErrorIsAuth(errorHistory ?? "[]")) return false;
  if (listenerRetryAt && now.getTime() - listenerRetryAt.getTime() < LISTENER_RETRY_COOLDOWN_MS) {
    return false;
  }
  return true;
}

export function isAudioArchiveEnabled(): boolean {
  return process.env.AUDIO_ARCHIVE_ENABLED === "true";
}

/**
 * Put one track's failed ArchiveJob back in the queue (gh-805, PRD R15) and wake the worker, when
 * {@link canListenerRetryArchiveJob} allows it. The reset is one conditional write keyed on
 * `failed` and the cooldown, and stamps `listenerRetryAt` to start the next cooldown, so a double click or two listeners retrying at once reset it once.
 * `priority` is left as it was: a listener's retry does not jump the queue (the admin audio queue
 * keeps its own priority retry). Returns whether a job was reset.
 */
export async function retryFailedArchiveJob(trackId: string, now = new Date()): Promise<boolean> {
  const job = await prisma.archiveJob.findUnique({
    where: { trackId },
    select: { status: true, listenerRetryAt: true, errorHistory: true },
  });
  if (
    !job ||
    !canListenerRetryArchiveJob({ ...job, now, archiveEnabled: isAudioArchiveEnabled() })
  ) {
    return false;
  }

  const cooledDownBefore = new Date(now.getTime() - LISTENER_RETRY_COOLDOWN_MS);
  const { count } = await prisma.archiveJob.updateMany({
    where: {
      trackId,
      status: "failed",
      OR: [{ listenerRetryAt: null }, { listenerRetryAt: { lte: cooledDownBefore } }],
    },
    data: {
      status: "pending",
      retryCount: 0,
      nextAttemptAt: null,
      errorHistory: "[]",
      listenerRetryAt: now,
    },
  });
  if (count === 0) return false;
  scheduleQueueTick();
  return true;
}
