/** A karaoke version can be played (overlay + video) only when it is `ready` and has a video. */
export function hasReadyKaraokeVersion(
  version: { status: string; videoFileId: string | null } | null | undefined,
): boolean {
  return version?.status === "ready" && Boolean(version.videoFileId);
}

/**
 * Why a track's current karaoke version cannot be sung (shown beside a disabled
 * Start room), or null when it can (same rule as `hasReadyKaraokeVersion`).
 */
export function singReason(
  version: { status: string; videoFileId: string | null } | null | undefined,
): string | null {
  if (!version) return "No karaoke yet";
  if (version.status !== "ready") return "Draft";
  if (!version.videoFileId) return "No video";
  return null;
}
