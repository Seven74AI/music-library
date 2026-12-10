import {
  type RoomDefaultJoinRole,
  type RoomKind,
  type RoomRole,
  type RoomStatus,
} from "./constants.ts";

/** Lightweight track stub embedded in room queue snapshots. */
export type RoomQueueTrackStub = {
  id: string;
  title: string;
  artistName: string;
  duration: number | null;
  coverObjectKey: string | null;
  hasAudio: boolean;
  /** Ready karaoke version (with video) for this track, if any. */
  karaoke: { hasReady: boolean; versionId: string | null };
};

export type RoomParticipantDto = {
  id: string;
  displayName: string;
  role: RoomRole;
  userId: string | null;
  isGuest: boolean;
  /** ISO timestamp of this participant's last presence heartbeat. */
  lastHeartbeatAt: string | null;
  isOriginalHost: boolean;
};

export type RoomQueueItemDto = {
  id: string;
  position: number;
  trackId: string;
  track: RoomQueueTrackStub;
  addedByParticipantId: string;
  addedByDisplayName: string;
  createdAt: string;
};

export type RoomPlaybackDto = {
  /** Whether the speaker should be playing. */
  isPlaying: boolean;
  currentIndex: number;
  /** Track at currentIndex, if any. */
  currentTrackId: string | null;
};

export type RoomSnapshot = {
  id: string;
  code: string;
  status: RoomStatus;
  defaultJoinRole: RoomDefaultJoinRole;
  /** Room kind; absent on older payloads (treated as "party"). */
  kind?: RoomKind;
  roomVersion: number;
  createdAt: string;
  endedAt: string | null;
  originalHostParticipantId: string;
  /** Seat allowed to reclaim the speaker. Null only before a holder exists. */
  reclaimParticipantId: string | null;
  currentHostParticipantId: string;
  /** ISO of last successful host heartbeat (server clock). */
  hostLastHeartbeatAt: string | null;
  /** True when grace elapsed and Become host is offered. */
  hostTakeoverAvailable: boolean;
  me: RoomParticipantDto | null;
  participants: RoomParticipantDto[];
  queue: RoomQueueItemDto[];
  playback: RoomPlaybackDto;
  joinUrl: string;
  qrDataUrl: string | null;
};

/**
 * Where the speaker is in the current song, stamped with the server clock.
 * Ephemeral: lives in server memory only and never bumps `roomVersion`.
 */
export type RoomPlaybackAnchor = {
  /** Queue item the speaker was playing (the room's current item at report time). */
  queueItemId: string;
  trackId: string;
  /** Speaker playhead in ms at `serverTimeMs`. */
  positionMs: number;
  playbackRate: number;
  isPlaying: boolean;
  /** Server clock (epoch ms) when the report was accepted. */
  serverTimeMs: number;
};

export type RoomSseEvent =
  | { type: "snapshot"; roomVersion: number; room: RoomSnapshot }
  | { type: "version"; roomVersion: number }
  | {
      type: "position";
      /** Null: the anchor was dropped (speaker, current item or room changed). */
      anchor: RoomPlaybackAnchor | null;
      /** Server clock (epoch ms) when this event was sent; a clock sample for receivers. */
      serverNowMs?: number;
    };

export type CreateRoomInput = {
  defaultJoinRole?: RoomDefaultJoinRole;
};

export type JoinRoomInput = {
  code: string;
  displayName?: string;
};

export type RoomTransportAction =
  | { action: "play" }
  | { action: "pause" }
  | { action: "skip" }
  | { action: "jump"; index: number };

export type RoomPlayEventType = "room_play_started" | "room_play_completed";
