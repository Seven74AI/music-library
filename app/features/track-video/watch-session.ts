/**
 * The watch session (docs/music-videos.md, arch AD-2): which surfaces show the current track's
 * video right now. Pure reducer, no React. One session holds one track; "the listener left the
 * video" means exactly that the reducer returned `null` (no surfaces), never that a component
 * unmounted.
 */

export type VideoSurface = "track-detail" | "player-sheet" | "video-view";

export type WatchStatus = "loading" | "ready" | "failed" | "ended";

export type WatchSessionState = {
  trackId: string;
  /** Open surfaces, bottom to top; the last one shows the picture. */
  surfaces: VideoSurface[];
  status: WatchStatus;
  /** False once a view carried over to a track with no video: poster, no play button. */
  hasVideo: boolean;
  /**
   * A track with no playable audio, watched on video sound only (arch AD-8). It is never the
   * current track: its surfaces show it anyway, and a track change does not end it (the host
   * closes it when the player revokes the watch).
   */
  standalone?: true;
};

export type WatchSession = WatchSessionState | null;

export type WatchAction =
  | { type: "open"; trackId: string; surface: VideoSurface; standalone?: boolean }
  /** `trackId`, when given, must match the session or the close is ignored (a stale surface). */
  | { type: "close"; surface: VideoSurface; trackId?: string }
  | { type: "current-track-changed"; trackId: string | null; hasVideo: boolean }
  | { type: "status"; trackId: string; status: WatchStatus }
  /** MV-21: a recheck after a failed load found the track no longer has a video. */
  | { type: "video-removed"; trackId: string };

/** Fixed stacking order: a surface later in this list covers the ones before it. */
const SURFACE_ORDER: readonly VideoSurface[] = ["track-detail", "player-sheet", "video-view"];

function ordered(surfaces: Iterable<VideoSurface>): VideoSurface[] {
  const set = new Set(surfaces);
  return SURFACE_ORDER.filter((surface) => set.has(surface));
}

export function topSurface(session: WatchSession): VideoSurface | null {
  return session?.surfaces.at(-1) ?? null;
}

export function watchReducer(state: WatchSession, action: WatchAction): WatchSession {
  switch (action.type) {
    case "open": {
      const standalone = action.standalone === true;
      // Another surface of a standalone watch joins it; a standalone open starts its own session.
      if (!state || state.trackId !== action.trackId || (standalone && !state.standalone)) {
        return {
          trackId: action.trackId,
          surfaces: [action.surface],
          status: "loading",
          hasVideo: true,
          ...(standalone ? { standalone: true as const } : {}),
        };
      }
      if (state.surfaces.includes(action.surface)) return state;
      return { ...state, surfaces: ordered([...state.surfaces, action.surface]) };
    }
    case "close": {
      if (!state || !state.surfaces.includes(action.surface)) return state;
      if (action.trackId !== undefined && action.trackId !== state.trackId) return state;
      const surfaces = state.surfaces.filter((surface) => surface !== action.surface);
      return surfaces.length === 0 ? null : { ...state, surfaces };
    }
    case "current-track-changed": {
      if (!state) return null;
      // A standalone watch is not the current track; only its revocation ends it.
      if (state.standalone) return state;
      if (action.trackId === state.trackId) return state;
      if (action.trackId === null) return null;
      // Watching carries to the next track only where a video is on screen (MV-2): the sheet
      // when the next track has a video, the video view always. Track detail shows its own track.
      const surfaces = state.surfaces.filter(
        (surface) => surface !== "track-detail" && (surface !== "player-sheet" || action.hasVideo),
      );
      if (surfaces.length === 0) return null;
      return { trackId: action.trackId, surfaces, status: "loading", hasVideo: action.hasVideo };
    }
    case "video-removed": {
      if (!state || state.trackId !== action.trackId) return state;
      // Track detail and the sheet go back to the cover; the video view stays open on the
      // poster with no play button, as for a track with no video.
      const surfaces = state.surfaces.filter((surface) => surface === "video-view");
      if (surfaces.length === 0) return null;
      return { ...state, surfaces, hasVideo: false };
    }
    case "status": {
      if (!state || state.trackId !== action.trackId || state.status === action.status) {
        return state;
      }
      return { ...state, status: action.status };
    }
  }
}
