import { useSyncExternalStore } from "react";

/**
 * Device-local UI state shared by every mounted `TrackVideoPlayer` (track
 * page, now-playing sheet, fullscreen view). Not persisted: each track load
 * starts in track-audio mode.
 *
 * - `mode` is "video" while the music video's own sound plays (track audio
 *   paused). It applies to `trackId` only; any other track reads "track".
 * - `owner` is the player instance whose toggle entered video mode; only it
 *   plays sound, the others stay muted followers.
 * - `fullscreenTrackId` is the track whose fullscreen view is open.
 * - `handoff` is set while the video sound moves to the fullscreen view: the
 *   covered owner released it (`owner` is null, `mode` stays "video") at this
 *   position, and the fullscreen player claims it.
 */
export type TrackVideoModeState = {
  trackId: string | null;
  mode: "track" | "video";
  owner: string | null;
  fullscreenTrackId: string | null;
  handoff: VideoSoundHandoff | null;
};

export type VideoSoundHandoff = { time: number; playing: boolean };

const INITIAL_STATE: TrackVideoModeState = {
  trackId: null,
  mode: "track",
  owner: null,
  fullscreenTrackId: null,
  handoff: null,
};

let state: TrackVideoModeState = INITIAL_STATE;
const listeners = new Set<() => void>();

function setState(patch: Partial<TrackVideoModeState>) {
  const next = { ...state, ...patch };
  if (
    next.trackId === state.trackId &&
    next.mode === state.mode &&
    next.owner === state.owner &&
    next.fullscreenTrackId === state.fullscreenTrackId &&
    next.handoff === state.handoff
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getTrackVideoModeState(): TrackVideoModeState {
  return state;
}

export function enterVideoSound(trackId: string, owner: string) {
  setState({ trackId, mode: "video", owner, handoff: null });
}

export function exitVideoSound() {
  setState({ mode: "track", owner: null, handoff: null });
}

/**
 * The owner is covered by (or closed for) the fullscreen view of its track:
 * keep video sound on with no owner until the fullscreen player claims it.
 */
export function releaseVideoSoundToFullscreen(handoff: VideoSoundHandoff) {
  setState({ owner: null, handoff });
}

export function openVideoFullscreen(trackId: string) {
  setState({ fullscreenTrackId: trackId });
}

export function closeVideoFullscreen() {
  setState({ fullscreenTrackId: null });
}

/** Back to the initial state (tests, sign-out). */
export function resetTrackVideoMode() {
  setState(INITIAL_STATE);
}

export function useTrackVideoModeState(): TrackVideoModeState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL_STATE,
  );
}

/** Mode for one track: "video" only while that track's video sound is on. */
export function videoModeFor(s: TrackVideoModeState, trackId: string): "track" | "video" {
  return s.trackId === trackId ? s.mode : "track";
}
