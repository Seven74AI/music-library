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
