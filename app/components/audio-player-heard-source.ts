import { type FullTrack } from "#app/types/frontend/shared";

/**
 * The heard source (docs/decisions/048-heard-source-external-master.md, arch AD-4 to AD-8).
 *
 * The player (`AudioPlayer`) is the single owner of end-of-track, queue advance, play events,
 * Media Session, loop, sleep timer and volume. On track sound its source is the `<audio>`. On video
 * sound a video becomes its *external master*: the player drives the video through a
 * `HeardSourceHandle` and reads position, duration and playing from it, while the `<audio>` stays
 * paused and untouched. Only the source changes, never the owner.
 */

export type HeardSource = "track" | "video";

/** What the player drives on video sound. Built by the video host over its one `<video>`. */
export type HeardSourceHandle = {
  play(): Promise<void>;
  pause(): void;
  /** The host queues it until `loadedmetadata` (I-9). */
  seek(seconds: number): void;
  setVolume(volume: number, muted: boolean): void;
  /** Seconds; the queued seek target while a seek is pending. */
  readonly position: number;
  /** Seconds; NaN until known. */
  readonly duration: number;
  readonly paused: boolean;
};

/** Media events the host forwards from its element while a claim is active. */
export type HeardSourceEvent =
  | "playing"
  | "pause"
  | "timeupdate"
  | "seeked"
  | "durationchange"
  | "waiting"
  | "ended";

/** A track watched with no playable audio (AD-8): never the current track, never in the queue. */
export type StandaloneTrack = Pick<FullTrack, "id" | "title" | "artist" | "coverImage">;

export type ExternalMasterClaim = (
  | { kind: "current"; trackId: string; handle: HeardSourceHandle }
  | { kind: "standalone"; track: StandaloneTrack; handle: HeardSourceHandle }
) & {
  /**
   * Called once when the player takes the claim back itself (track change, close player, new
   * playback, room speaker, a standalone track ending). Not called after `release`.
   */
  onRevoked?: () => void;
};

export type ExternalMasterSession = {
  notify(event: HeardSourceEvent): void;
  /** Hand back to track sound at this position (AD-6). Ignored once the session is over. */
  release(resumeAtSeconds: number): void;
};

/** `null` means refused (a room, or the claim names a track that is not the current one). */
export type ClaimExternalMaster = (claim: ExternalMasterClaim) => ExternalMasterSession | null;

/**
 * A hand-back this close to the track's end is not applied as a seek: seeking a paused audio to
 * its end fires `ended` from the silent side (PR #728 failure 3). It counts as the track ending.
 */
const HAND_BACK_END_GUARD_SECONDS = 0.25;

function isUsableDuration(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** The first usable duration, in order of trust (element, player state, catalog). */
export function knownDuration(...candidates: Array<number | null | undefined>): number | null {
  for (const candidate of candidates) {
    if (isUsableDuration(candidate)) return candidate;
  }
  return null;
}

/**
 * Hand-back decision (AD-6, I-2): one seek to `position`, or the single completion path when the
 * position is at or past the audio's end. With no known duration the position is applied.
 */
export function handBackOutcome(position: number, audioDuration: number | null): "seek" | "ended" {
  if (audioDuration === null) return "seek";
  return position >= audioDuration - HAND_BACK_END_GUARD_SECONDS ? "ended" : "seek";
}

/** The player chrome's track for a standalone watch: the bar shows the watched track. */
export function standaloneDisplayTrack(track: StandaloneTrack): FullTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    coverImage: track.coverImage,
    duration: null,
    audioFiles: [],
  };
}
