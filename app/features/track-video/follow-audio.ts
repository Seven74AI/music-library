/**
 * Track sound (arch AD-3): the muted video follows the player's audio clock and never writes to
 * the audio. The caller reads the clock (`audioElementRef`, read-only) and passes plain numbers,
 * so this helper cannot reach the `<audio>` at all.
 */

/** Picture and sound stay within this many seconds (the epic's "within 0.3 s"). */
const VIDEO_DRIFT_SECONDS = 0.3;

export type VideoLike = {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  play: () => Promise<void> | void;
  pause: () => void;
};

export type AudioClock = { time: number; paused: boolean };

export type FollowResult =
  /** The audio is past the video's end: the video is paused and the frame shows the poster. */
  | { state: "ended" }
  /**
   * Following. `pendingTime` is set when the seek threw (no metadata yet): the caller applies the
   * clock's position on `loadedmetadata`, so a fresh picture never starts at 0.
   */
  | { state: "following"; pendingTime: number | null };

export function followAudioClock(video: VideoLike, clock: AudioClock): FollowResult {
  if (Number.isFinite(video.duration) && clock.time >= video.duration) {
    if (!video.paused) video.pause();
    return { state: "ended" };
  }
  let pendingTime: number | null = null;
  if (Math.abs(video.currentTime - clock.time) > VIDEO_DRIFT_SECONDS) {
    try {
      video.currentTime = clock.time;
    } catch {
      pendingTime = clock.time;
    }
  }
  if (clock.paused) {
    if (!video.paused) video.pause();
  } else if (video.paused) {
    try {
      const played = video.play();
      if (played && typeof played.catch === "function") played.catch(() => {});
    } catch {
      // Autoplay refused or no source yet: the next frame tries again.
    }
  }
  return { state: "following", pendingTime };
}
