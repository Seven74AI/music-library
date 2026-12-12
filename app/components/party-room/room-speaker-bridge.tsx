import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router";
import { roomStateAfterAutoplay } from "#app/components/audio-player-room-playback.ts";
import { useAudioPlayer } from "#app/components/audio-player-provider";
import { KARAOKE_LYRICS_ANCHOR } from "#app/components/party-room/guest-karaoke-lyrics-panel.tsx";
import { KaraokeOverlay } from "#app/components/party-room/karaoke-overlay.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { isCurrentHost, splitRoomQueue } from "#app/features/party-room/index.ts";
import { isKaraokeRoomPath } from "#app/features/party-room/karaoke-lyrics-store.ts";
import { useOptionalPartyRoom } from "#app/features/party-room/party-room-provider.tsx";
import {
  suspendPersonalPlayerSnapshot,
  takeSuspendedPersonalPlayer,
} from "#app/features/party-room/player-suspend.ts";
import { type RoomSnapshot } from "#app/features/party-room/types.ts";
import { type FullTrack } from "#app/types/frontend/shared";

/**
 * Coordinates Party Room speaker mode with the personal audio player:
 * - Host device: suspend personal PlayerState persistence; play room queue;
 *   emit room play events (not personal UsageEvent).
 * - Other participants: read-only now-playing bar linking to the room, plus a
 *   sing-along link to the guest lyrics panel when the song can be sung.
 */
export function RoomSpeakerBridge() {
  const party = useOptionalPartyRoom();
  const audio = useAudioPlayer();
  const { pathname } = useLocation();
  const wasSpeakerRef = useRef(false);
  const blockedAttemptRef = useRef<string | null>(null);
  const partyRef = useRef(party);
  partyRef.current = party;

  const room = party?.room ?? null;
  const isSpeaker = Boolean(room && room.status === "open" && isCurrentHost(room));
  const roomRef = useRef(room);
  roomRef.current = room;

  // Enter / leave speaker mode → suspend or restore personal PlayerState
  useEffect(() => {
    if (isSpeaker && !wasSpeakerRef.current) {
      wasSpeakerRef.current = true;
      audio.suspendPersonalPersistence();
      suspendPersonalPlayerSnapshot(audio.getPersonalPlayerSnapshot(), audio.isPlayerVisible);
    } else if (!isSpeaker && wasSpeakerRef.current) {
      wasSpeakerRef.current = false;
      const suspended = takeSuspendedPersonalPlayer();
      audio.resumePersonalPersistence();
      void audio.restorePersonalPlayerSnapshot(
        suspended?.snapshot ?? {
          playContext: null,
          currentTrackId: null,
          upNextIds: [],
          shuffleSeed: null,
          loopMode: "off",
        },
        suspended?.wasVisible ?? false,
      );
    }
  }, [isSpeaker, audio]);

  // Host: replace the on-screen queue with the room queue, including an empty room.
  useEffect(() => {
    if (!isSpeaker || !room || !party) return;
    const { nowPlaying, upcoming } = splitRoomQueue(room);
    audio.syncRoomSpeakerQueue({
      roomId: room.id,
      code: room.code,
      nowPlaying: nowPlaying ? roomQueueItemToFullTrack(nowPlaying.track) : null,
      upcoming: upcoming.map((item) => roomQueueItemToFullTrack(item.track)),
      autoplay: room.playback.isPlaying,
      onEnded: () => {
        void party.transport({ action: "skip" });
      },
    });
  }, [isSpeaker, room, party, audio]);

  // Host: ask the media element to play only while this attempt has not been blocked.
  useEffect(() => {
    if (!isSpeaker || !room) return;
    if (!room.playback.isPlaying) {
      blockedAttemptRef.current = null;
      audio.setRoomPlaybackPlaying(false);
      return;
    }
    const attemptKey = roomPlayAttemptKey(room);
    if (blockedAttemptRef.current === attemptKey) {
      audio.setRoomPlaybackPlaying(false);
      return;
    }
    audio.setRoomPlaybackPlaying(true);
  }, [isSpeaker, room, audio]);

  // Host speaker: user play/pause must go through room transport, not only the
  // local media element.
  useEffect(() => {
    if (!isSpeaker || !party) return;
    const transportRef = audio.roomTransportRef;
    transportRef.current = (action) => {
      void party.transport(action);
    };
    return () => {
      transportRef.current = null;
    };
  }, [isSpeaker, party, audio]);

  // Blocked autoplay keeps the room paused. Started audio is reported by the
  // player itself; this bridge does not send a second play event.
  useEffect(() => {
    if (!isSpeaker) return;
    return audio.subscribeRoomAutoplay((outcome) => {
      const next = roomStateAfterAutoplay(outcome);
      const currentRoom = roomRef.current;
      const currentParty = partyRef.current;
      if (!currentRoom || !currentParty || next.reportPlaying) return;
      const attemptKey = roomPlayAttemptKey(currentRoom);
      if (blockedAttemptRef.current === attemptKey) return;
      blockedAttemptRef.current = attemptKey;
      audio.setRoomPlaybackPlaying(false);
      void currentParty.transport({ action: "pause" });
    });
  }, [isSpeaker, audio]);

  // Karaoke snapshot key: pinned per track start. The version is captured once
  // (the first time one is ready) so a mid-song `hasReady`/version change does
  // not re-snapshot; only skip/failover (a new attempt key) does.
  const karaokeKeyRef = useRef<{ attempt: string; versionId: string | null }>({
    attempt: "",
    versionId: null,
  });
  const karaokeStartKey = room ? karaokeStartKeyFor(room, karaokeKeyRef.current) : "";

  if (!room || room.status !== "open") return null;

  // Non-host: read-only now-playing bar
  if (!isSpeaker) {
    const { nowPlaying } = splitRoomQueue(room);
    if (!nowPlaying) return null;
    return (
      <div
        className="fixed inset-x-0 z-50 border-t border-border bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/80 md:bottom-0"
        style={{
          bottom:
            "calc(var(--bottom-bar-height, 64px) + var(--player-error-height, 0px) + env(safe-area-inset-bottom))",
        }}
        data-testid="room-now-playing-bar"
      >
        <div className="container flex items-center gap-2">
          <Link
            to={`/rooms/${room.code}`}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-sm hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            <Icon name="speaker-wave" className="h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{nowPlaying.track.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                {nowPlaying.track.artistName} · Room {room.code}
              </p>
              {speakerDisplayName(room) ? (
                <p className="truncate text-xs text-muted-foreground">
                  {speakerDisplayName(room)} is the speaker
                </p>
              ) : null}
            </div>
            <span className="text-xs text-muted-foreground">View queue</span>
          </Link>
          {nowPlaying.track.karaoke?.hasReady ? (
            // Opens the guest lyrics panel on the room page (lyrics only, no video).
            <Link
              to={{ pathname: `/rooms/${room.code}`, hash: `#${KARAOKE_LYRICS_ANCHOR}` }}
              data-testid="room-karaoke-hint"
              className="flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-primary hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              <Icon name="speaker-wave" className="h-3.5 w-3.5" />
              Karaoke — sing along!
            </Link>
          ) : null}
        </div>
      </div>
    );
  }

  // Host: karaoke overlay only when the current track has a ready version;
  // otherwise the existing audio-only player bar is all that shows. It stays
  // mounted on every page (one lyrics fetch per track start) but only shows on
  // the room page; the player bar's Show lyrics button brings it back.
  const hostNowPlaying = splitRoomQueue(room).nowPlaying;
  if (!hostNowPlaying) return null;
  return (
    <KaraokeOverlay
      trackId={hostNowPlaying.track.id}
      startKey={karaokeStartKey}
      hasReady={hostNowPlaying.track.karaoke?.hasReady === true}
      getAudioElement={() => audio.audioElementRef?.current ?? null}
      roomCode={room.code}
      qrDataUrl={room.qrDataUrl ?? null}
      title={hostNowPlaying.track.title}
      artistName={hostNowPlaying.track.artistName}
      coverObjectKey={hostNowPlaying.track.coverObjectKey}
      visible={isKaraokeRoomPath(pathname, room.code)}
    />
  );
}

function roomPlayAttemptKey(room: RoomSnapshot): string {
  return `${room.id}:${room.playback.currentTrackId ?? ""}:${room.playback.currentIndex}`;
}

/**
 * Track-start key plus the karaoke version pinned for that start. The version
 * only fills in once (null → id when karaoke becomes ready right after the
 * start); later repoints/toggles within the same start leave the key unchanged.
 */
function karaokeStartKeyFor(
  room: RoomSnapshot,
  pinned: { attempt: string; versionId: string | null },
): string {
  const attempt = roomPlayAttemptKey(room);
  const karaoke = splitRoomQueue(room).nowPlaying?.track.karaoke;
  if (pinned.attempt !== attempt) {
    pinned.attempt = attempt;
    pinned.versionId = null;
  }
  if (pinned.versionId === null && karaoke?.hasReady && karaoke.versionId) {
    pinned.versionId = karaoke.versionId;
  }
  return `${attempt}:${pinned.versionId ?? ""}`;
}

function speakerDisplayName(room: RoomSnapshot): string | null {
  const participants = room.participants ?? [];
  const host =
    participants.find((participant) => participant.id === room.currentHostParticipantId) ??
    (room.me?.id === room.currentHostParticipantId ? room.me : null);
  const name = host?.displayName?.trim();
  return name ? name : null;
}

function roomQueueItemToFullTrack(track: {
  id: string;
  title: string;
  artistName: string;
  duration: number | null;
  coverObjectKey: string | null;
}): FullTrack {
  return {
    id: track.id,
    title: track.title,
    duration: track.duration,
    artist: { id: "room-artist", name: track.artistName },
    coverImage: track.coverObjectKey ? { objectKey: track.coverObjectKey } : null,
    audioFiles: [{ id: `room-audio-${track.id}`, format: "mp3", objectKey: "room" }],
  };
}
