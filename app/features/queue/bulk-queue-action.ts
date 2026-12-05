export type BulkQueueAction = "playNext" | "addToUpNext" | "addToQueue";

export type BulkQueueHandlers<T> = {
  /** Batch Play next: owns ordering and the idle-player case (see the audio player provider). */
  playNextTracks: (tracks: readonly T[]) => void;
  addToUpNext: (track: T) => void;
  addToQueue: (track: T) => void;
};

/**
 * Apply a queue action to a selection, keeping the selection's order in the
 * queue. "Play next" hands the whole selection to the batch handler, which
 * cues the first track when the player is idle and keeps the rest in order;
 * the add actions append each track in turn.
 */
export function applyBulkQueueAction<T>(
  tracks: readonly T[],
  action: BulkQueueAction,
  handlers: BulkQueueHandlers<T>,
): void {
  if (tracks.length === 0) return;

  if (action === "playNext") {
    handlers.playNextTracks(tracks);
    return;
  }

  const add = action === "addToUpNext" ? handlers.addToUpNext : handlers.addToQueue;
  for (const track of tracks) {
    add(track);
  }
}
