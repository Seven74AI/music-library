/**
 * A track's audio is "processing" (gh-804, PRD R13) when it has no TrackAudioFile yet and its
 * ArchiveJob is still owed: `pending` or `processing`. A `failed` or `completed` job, or no job,
 * is not processing. Shared by the track page loader and `/resources/track-audio-status`.
 */
export function isAudioProcessing({
  hasAudioFile,
  archiveJobStatus,
}: {
  hasAudioFile: boolean;
  archiveJobStatus: string | null | undefined;
}) {
  return !hasAudioFile && (archiveJobStatus === "pending" || archiveJobStatus === "processing");
}

/**
 * A track's audio is "unavailable" (gh-805, PRD R15) when it has no TrackAudioFile and its
 * ArchiveJob has `failed`. Never inferred from a missing file alone: no job, or a job still owed,
 * is not unavailable.
 */
export function isAudioUnavailable({
  hasAudioFile,
  archiveJobStatus,
}: {
  hasAudioFile: boolean;
  archiveJobStatus: string | null | undefined;
}) {
  return !hasAudioFile && archiveJobStatus === "failed";
}
