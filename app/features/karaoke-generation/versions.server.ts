import { data } from "react-router";
import { z } from "zod";
import { parseKaraokeLines, type KaraokeLines } from "#app/features/track-video/karaoke-lines.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import {
  acquireLock,
  assertEditLockInTransaction,
  EditLockTransactionError,
  findWriteBlockedLock,
  getLockStatus,
} from "#app/utils/locks.server.ts";

/**
 * Lock key: ONE `karaoke_version` lock per TRACK (entityId = trackId). Each save
 * creates a new version id, so a version-keyed lock would never collide.
 */
export const KARAOKE_LOCK_TYPE = "karaoke_version" as const;

export function jsonError(error: string, status: number) {
  return data({ success: false, error }, { status });
}

/** Fallback holder name when the lock vanished between the check and the read. */
const UNKNOWN_HOLDER = "Someone else";

/** 409 text naming the lock holder (display name = `user.name || user.username`). */
export function lockedMessage(name: string) {
  return `${name} is editing this karaoke`;
}

/** Take (or extend) the track's karaoke edit lock; error response naming the holder otherwise. */
export async function requireKaraokeEditLock(trackId: string, userId: string) {
  const lock = await acquireLock(KARAOKE_LOCK_TYPE, trackId, userId);
  if (lock) return null;
  const holder = await getLockStatus(KARAOKE_LOCK_TYPE, trackId);
  return jsonError(lockedMessage(holder?.lockedByName ?? UNKNOWN_HOLDER), 409);
}

/**
 * Non-acquiring: the display name of whoever other than `userId` holds the
 * track's karaoke edit lock, or null when nobody else does. Never creates or
 * extends a lock.
 */
export async function karaokeLockHolderName(
  trackId: string,
  userId: string,
): Promise<string | null> {
  const blocked = await findWriteBlockedLock(userId, [
    { entityType: KARAOKE_LOCK_TYPE, entityId: trackId },
  ]);
  return blocked?.lockedByName ?? null;
}

/** Non-acquiring: does someone other than `userId` hold the track's karaoke edit lock? */
export async function isKaraokeLockedByOther(trackId: string, userId: string): Promise<boolean> {
  return (await karaokeLockHolderName(trackId, userId)) !== null;
}

/** Non-acquiring check used by publish/restore. */
export async function karaokeLockBlocker(trackId: string, userId: string) {
  const holder = await karaokeLockHolderName(trackId, userId);
  return holder === null ? null : jsonError(lockedMessage(holder), 409);
}

class CasLostError extends Error {}
class JobIncompleteError extends Error {}

function isConflict(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "P2002" || code === "P2034";
}

export type RepointResult =
  | { ok: true; previousVersionId: string | null }
  | { ok: false; reason: "conflict" | "job_incomplete" }
  | { ok: false; reason: "locked"; lockedByName: string | null };

/**
 * Compare-and-swap the track's `currentVersionId` to `versionId` and mark that
 * version ready, atomically. Creates the TrackKaraoke row when absent.
 * Rejects (`job_incomplete`) a version whose generation job has not completed
 * (a version with no job, e.g. a manual edit, is publishable). When `userId`
 * is given, the edit lock is re-checked inside the transaction.
 */
export async function casRepointCurrentVersion(
  trackId: string,
  versionId: string,
  userId?: string,
): Promise<RepointResult> {
  const existing = await prisma.trackKaraoke.findUnique({ where: { trackId } });
  const expected = existing?.currentVersionId ?? null;
  try {
    return await prisma.$transaction(async (tx) => {
      if (userId) {
        await assertEditLockInTransaction(tx, KARAOKE_LOCK_TYPE, trackId, userId, null);
      }
      const job = await tx.karaokeGenerationJob.findUnique({
        where: { versionId },
        select: { status: true },
      });
      if (job && job.status !== "completed") throw new JobIncompleteError();
      if (!existing) await tx.trackKaraoke.create({ data: { trackId } });
      const swapped = await tx.trackKaraoke.updateMany({
        where: { trackId, currentVersionId: expected },
        data: { currentVersionId: versionId },
      });
      if (swapped.count !== 1) throw new CasLostError();
      await tx.trackKaraokeVersion.update({
        where: { id: versionId },
        data: { status: "ready" },
      });
      return { ok: true as const, previousVersionId: expected };
    });
  } catch (error) {
    if (error instanceof JobIncompleteError) return { ok: false, reason: "job_incomplete" };
    if (error instanceof EditLockTransactionError) {
      const lockedByName = error.violation.kind === "other" ? error.violation.lockedByName : null;
      return { ok: false, reason: "locked", lockedByName };
    }
    if (error instanceof CasLostError || isConflict(error))
      return { ok: false, reason: "conflict" };
    throw error;
  }
}

/**
 * Gate for Add/Replace video, run BEFORE any video is ingested (upload-video,
 * attach-youtube) and again by attach-video: the version exists on `trackId`,
 * its generation job is not running, and `userId` takes (or extends) the
 * track's karaoke edit lock. Returns an error response, or null to proceed.
 */
export async function requireVideoAttachable(versionId: string, trackId: string, userId: string) {
  const version = await prisma.trackKaraokeVersion.findUnique({
    where: { id: versionId },
    select: { trackId: true, generationJob: { select: { status: true } } },
  });
  if (!version) return jsonError("Version not found", 404);
  if (version.trackId !== trackId) return jsonError("Version does not belong to this track", 400);
  const jobStatus = version.generationJob?.status;
  if (jobStatus && jobStatus !== "completed" && jobStatus !== "failed") {
    return jsonError("Version generation has not completed", 409);
  }
  return requireKaraokeEditLock(trackId, userId);
}

export type EditorVersion = {
  id: string;
  trackId: string;
  status: string;
  language: string;
  source: string;
  lyricsText: string;
  lines: KaraokeLines;
  /** Generation job status, or null for versions without a job (manual edits). */
  jobStatus: string | null;
  /** The version's video; `fileName` is null for a YouTube attach. Null when it has none. */
  video: { fileName: string | null } | null;
  /** When the generation job started (its `createdAt`, ISO), or null without a job. */
  jobStartedAt: string | null;
};

/**
 * Load ONE version's full content for the editor. Returns null when the
 * version does not exist OR does not belong to `trackId`.
 */
export async function loadEditorVersion(
  trackId: string,
  versionId: string,
): Promise<EditorVersion | null> {
  const row = await prisma.trackKaraokeVersion.findUnique({
    where: { id: versionId },
    include: {
      generationJob: { select: { status: true, createdAt: true } },
      videoFile: { select: { fileName: true } },
    },
  });
  if (!row || row.trackId !== trackId) return null;
  return {
    id: row.id,
    trackId: row.trackId,
    status: row.status,
    language: row.language,
    source: row.source,
    lyricsText: row.lyricsText,
    lines: parseKaraokeLines(row.lines) ?? [],
    jobStatus: row.generationJob?.status ?? null,
    video: row.videoFile ? { fileName: row.videoFile.fileName } : null,
    jobStartedAt: row.generationJob?.createdAt.toISOString() ?? null,
  };
}

export const PublishVersionSchema = z.object({ versionId: z.string().min(1) });

/** Shared body of the `mark-ready` and `restore` actions (identical semantics). */
export async function publishVersionAction(request: Request) {
  const userId = await requireUserId(request);
  const parsed = PublishVersionSchema.safeParse(
    Object.fromEntries((await request.formData()).entries()),
  );
  if (!parsed.success) {
    return data({ success: false, errors: parsed.error.flatten().fieldErrors }, { status: 400 });
  }
  const version = await prisma.trackKaraokeVersion.findUnique({
    where: { id: parsed.data.versionId },
    select: { id: true, trackId: true },
  });
  if (!version) return jsonError("Version not found", 404);
  // Early, friendly check; re-asserted inside the CAS transaction.
  const blocked = await karaokeLockBlocker(version.trackId, userId);
  if (blocked) return blocked;

  const result = await casRepointCurrentVersion(version.trackId, version.id, userId);
  if (!result.ok) {
    if (result.reason === "job_incomplete")
      return jsonError("Version generation has not completed", 409);
    if (result.reason === "locked")
      return jsonError(lockedMessage(result.lockedByName ?? UNKNOWN_HOLDER), 409);
    return jsonError("Karaoke changed concurrently; retry", 409);
  }
  return data({
    success: true,
    trackId: version.trackId,
    currentVersionId: version.id,
    previousVersionId: result.previousVersionId,
  });
}
