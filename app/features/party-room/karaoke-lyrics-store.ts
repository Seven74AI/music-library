import { useSyncExternalStore } from "react";

/**
 * Host-device-only UI state shared by the karaoke overlay (under
 * `RoomSpeakerBridge`) and the player bar's Show lyrics button. Not room
 * state: nothing here goes to the server or the SSE channel.
 */
export type KaraokeLyricsState = {
  /** Room whose current song has lyrics loaded, else null. */
  roomCode: string | null;
  /** The current song's lyrics snapshot is loaded on this device. */
  available: boolean;
  /** The host pressed Hide lyrics (or Escape) during this song. */
  hidden: boolean;
};

const SERVER_STATE: KaraokeLyricsState = { roomCode: null, available: false, hidden: false };

let state: KaraokeLyricsState = SERVER_STATE;
const listeners = new Set<() => void>();

function setState(next: KaraokeLyricsState) {
  if (
    next.roomCode === state.roomCode &&
    next.available === state.available &&
    next.hidden === state.hidden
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

/**
 * Publish whether the current song's lyrics are loaded. `roomCode: null`
 * clears availability (no song, no lyrics, overlay unmounted).
 */
export function setKaraokeLyricsAvailability(roomCode: string | null) {
  setState({ ...state, roomCode, available: roomCode !== null });
}

export function hideKaraokeLyrics() {
  setState({ ...state, hidden: true });
}

export function showKaraokeLyrics() {
  setState({ ...state, hidden: false });
}

export function getKaraokeLyricsState(): KaraokeLyricsState {
  return state;
}

export function useKaraokeLyrics(): KaraokeLyricsState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER_STATE,
  );
}

/** `/rooms` (hub) or `/rooms/<code>`, any case, trailing slash tolerated. */
export function isKaraokeRoomPath(pathname: string, code: string | null | undefined): boolean {
  const path = pathname.replace(/\/+$/, "").toLowerCase();
  if (path === "/rooms") return true;
  if (!code) return false;
  return path === `/rooms/${code.toLowerCase()}`;
}
