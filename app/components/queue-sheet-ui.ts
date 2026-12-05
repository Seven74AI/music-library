import { type PlaylistContext } from "./audio-player-play-context";

export function getSpineSectionLabel(playContext: PlaylistContext | null): string {
  if (playContext?.type === "playlist") return "from playlist";
  if (playContext?.type === "library") return "from library";
  if (playContext?.type === "artist") return "from artist";
  if (playContext?.type === "album") return "from album";
  if (playContext?.type === "track") return "from track";
  if (playContext?.type === "onRepeatSnapshot") return "from on-repeat";
  if (playContext?.type === "discover") return "from discover";
  if (playContext?.type === "downloads") return "from downloads";
  return "from queue";
}

export function formatQueueSheetTitle(
  upNextCount: number,
  spineTotal: number,
  spineLabel: string,
): string {
  const parts: string[] = [];

  if (upNextCount > 0) {
    parts.push(`${upNextCount.toLocaleString()} up next`);
  }

  if (spineTotal > 0) {
    parts.push(`${spineTotal.toLocaleString()} ${spineLabel}`);
  }

  if (parts.length === 0) return "Queue";
  return `Queue (${parts.join(" · ")})`;
}

export function getSpineSectionHeading(playContext: PlaylistContext | null): string {
  if (playContext?.type === "playlist") return "From Playlist";
  if (playContext?.type === "library") return "From Library";
  if (playContext?.type === "artist") return "From Artist";
  if (playContext?.type === "album") return "From Album";
  if (playContext?.type === "track") return "From Track";
  if (playContext?.type === "onRepeatSnapshot") return "From On-Repeat";
  if (playContext?.type === "discover") return "From Discover";
  if (playContext?.type === "downloads") return "From Downloads";
  return "From Queue";
}

/**
 * React keys for queue rows that survive the list shifting. A key is the track id plus how many
 * earlier rows hold the same track, so a track moving from index N to N-1 keeps its row (and its
 * rendered cover) while a track queued twice still gets two distinct rows.
 */
export function getStableRowKeys(tracks: ReadonlyArray<{ id: string }>): string[] {
  const seen = new Map<string, number>();
  return tracks.map((track) => {
    const occurrence = seen.get(track.id) ?? 0;
    seen.set(track.id, occurrence + 1);
    return `${track.id}#${occurrence}`;
  });
}
