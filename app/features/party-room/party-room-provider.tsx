import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  addPlaylistToRoomQueue,
  addTrackToRoomQueue,
  becomeHost,
  createRoom,
  endRoom,
  fetchCurrentRoom,
  fetchRoomQrDataUrl,
  joinRoom,
  kickParticipant,
  leaveRoom,
  readActiveRoomCode,
  reclaimHost,
  reorderRoomQueue,
  resolveRoomActionCode,
  RoomApiError,
  ROOM_API,
  sendHostHeartbeat,
  sendRoomTransport,
  type RoomHeartbeatResult,
  setParticipantRole,
  updateRoomSettings,
  writeActiveRoomCode,
} from "./api.client.ts";
import {
  canAddToRoomQueue,
  canBecomeHost,
  canControlTransport,
  canManageRoom,
  canReclaimHost,
  isCurrentHost,
  parseRoomCodeInput,
} from "./index.ts";
import {
  ROOM_HOST_HEARTBEAT_INTERVAL_MS,
  type RoomDefaultJoinRole,
  type RoomRole,
} from "./constants.ts";
import { parseRoomPlaybackAnchor, roomPlaybackPositionMs, ServerClock } from "./playback-anchor.ts";
import { type RoomPlaybackAnchor, type RoomSnapshot, type RoomTransportAction } from "./types.ts";
import { useOptionalUser } from "#app/utils/user.ts";

type PartyRoomContextValue = {
  room: RoomSnapshot | null;
  loading: boolean;
  error: string | null;
  /** Backend APIs not yet available (501, or a 404 that is not a Party Room error). */
  apiUnavailable: boolean;
  /** Set when the open room's join QR could not be loaded. */
  qrLoadError: string | null;
  isHost: boolean;
  canAddTracks: boolean;
  canTransport: boolean;
  canManage: boolean;
  showBecomeHost: boolean;
  showReclaimHost: boolean;
  refresh: () => Promise<void>;
  create: (defaultJoinRole?: RoomDefaultJoinRole) => Promise<RoomSnapshot>;
  join: (codeOrUrl: string, displayName?: string) => Promise<RoomSnapshot>;
  leave: (codeOverride?: string) => Promise<boolean>;
  end: () => Promise<boolean>;
  becomeHostNow: () => Promise<void>;
  reclaimHostNow: () => Promise<void>;
  setDefaultJoinRole: (role: RoomDefaultJoinRole) => Promise<boolean>;
  addTrack: (trackId: string) => Promise<void>;
  addPlaylist: (playlistId: string) => Promise<void>;
  reorderUpcoming: (orderedUpcomingIds: string[]) => Promise<void>;
  setRole: (participantId: string, role: Exclude<RoomRole, "host">) => Promise<void>;
  kick: (participantId: string) => Promise<void>;
  transport: (action: RoomTransportAction) => Promise<void>;
  clearError: () => void;
};

const PartyRoomContext = createContext<PartyRoomContextValue | null>(null);

type RoomPlaybackContextValue = {
  /** Latest speaker anchor for the current song and speaker, or null. */
  anchor: RoomPlaybackAnchor | null;
  /** Estimated server clock (epoch ms), or null before any sample. */
  serverNowMs: () => number | null;
};

/**
 * Kept apart from PartyRoomContext so position events (every few seconds while
 * playing) do not re-render `usePartyRoom` consumers.
 */
const RoomPlaybackContext = createContext<RoomPlaybackContextValue | null>(null);

/**
 * An anchor plus the speaker it came from, so a host change drops it.
 * `hostParticipantId` is undefined until the first render that shows the
 * anchor binds it to that render's Host (snapshots apply asynchronously).
 */
type ReceivedAnchor = { anchor: RoomPlaybackAnchor; hostParticipantId?: string | null };

function currentQueueItemId(room: RoomSnapshot): string | null {
  return room.queue[room.playback.currentIndex]?.id ?? null;
}

function mergeHeartbeat(room: RoomSnapshot, beat: RoomHeartbeatResult): RoomSnapshot {
  const seenAt = new Map(
    beat.participants.map((participant) => [participant.id, participant.lastSeenAt]),
  );
  const hostLast = seenAt.get(room.currentHostParticipantId);
  return {
    ...room,
    hostTakeoverAvailable: beat.hostTakeoverAvailable,
    hostLastHeartbeatAt: hostLast ?? room.hostLastHeartbeatAt,
    participants: room.participants.map((participant) => {
      const lastHeartbeatAt = seenAt.get(participant.id);
      return lastHeartbeatAt ? { ...participant, lastHeartbeatAt } : participant;
    }),
  };
}

const QR_LOAD_ERROR = "The join QR code could not be loaded.";

/** Codes returned by Party Room JSON errors. A 404 without one of these is an undeployed route. */
const PARTY_ROOM_ERROR_CODES = new Set([
  "unauthorized",
  "forbidden",
  "not_found",
  "room_ended",
  "invalid_code",
  "invalid_display_name",
  "invalid_role",
  "room_full",
  "already_in_room",
  "creator_has_active_room",
  "host_still_present",
  "not_original_host",
  "rate_limited",
  "queue_full",
  "track_no_audio",
  "track_not_karaoke_ready",
  "invalid_queue_op",
  "conflict",
]);

function partyRoomErrorCode(err: RoomApiError): string | null {
  const body = err.body;
  if (!body || typeof body !== "object" || !("code" in body)) return null;
  const code = (body as { code: unknown }).code;
  return typeof code === "string" && code.length > 0 ? code : null;
}

function isApiUnavailableError(err: unknown): boolean {
  if (!(err instanceof RoomApiError)) return false;
  if (err.status === 501) return true;
  if (err.status === 404 && !PARTY_ROOM_ERROR_CODES.has(partyRoomErrorCode(err) ?? "")) {
    return true;
  }
  return false;
}

function errorMessage(err: unknown): string {
  if (err instanceof RoomApiError) {
    const code = partyRoomErrorCode(err);
    if (code === "not_found") return "No room with that code.";
    if (code === "room_ended") return "This room has ended.";
    if (isApiUnavailableError(err)) {
      return "Party Room APIs are not available yet. Backend #286–#288 must land first.";
    }
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return "Something went wrong";
}

export function PartyRoomProvider({
  children,
  enabled = true,
}: {
  children: ReactNode;
  /** When false (signed out), skip polling. */
  enabled?: boolean;
}) {
  const user = useOptionalUser();
  const meUserId = user?.id ?? null;
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiUnavailable, setApiUnavailable] = useState(false);
  const [qrLoadError, setQrLoadError] = useState<string | null>(null);
  const roomCodeRef = useRef<string | null>(null);
  const qrByCodeRef = useRef<{ code: string; qrDataUrl: string } | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const roomVersionRef = useRef(0);
  /** Max room version applied while seated; kept after leave so stale snapshots cannot re-enter. */
  const maxAppliedRoomVersionRef = useRef(0);
  /** Bumped on leave/end/clear so in-flight refresh/SSE completions are ignored. */
  const syncGenerationRef = useRef(0);
  const serverClockRef = useRef<ServerClock | null>(null);
  if (!serverClockRef.current) serverClockRef.current = new ServerClock();
  const [receivedAnchor, setReceivedAnchor] = useState<ReceivedAnchor | null>(null);

  const applyRoom = useCallback((next: RoomSnapshot | null, options?: { freshSeat?: boolean }) => {
    if (!next) {
      if (roomCodeRef.current !== null) {
        syncGenerationRef.current += 1;
      }
      roomVersionRef.current = maxAppliedRoomVersionRef.current;
      setReceivedAnchor(null);
      qrByCodeRef.current = null;
      setQrLoadError(null);
      setRoom(null);
      roomCodeRef.current = null;
      return;
    }

    if (options?.freshSeat) {
      maxAppliedRoomVersionRef.current = 0;
      roomVersionRef.current = 0;
    }

    setRoom((prev) => {
      if (
        prev === null &&
        !options?.freshSeat &&
        roomCodeRef.current === null &&
        next.roomVersion <= maxAppliedRoomVersionRef.current
      ) {
        return prev;
      }
      const appliedVersion = Math.max(roomVersionRef.current, prev?.roomVersion ?? 0);
      if (next.roomVersion < appliedVersion) return prev;
      roomVersionRef.current = next.roomVersion;
      maxAppliedRoomVersionRef.current = Math.max(
        maxAppliedRoomVersionRef.current,
        next.roomVersion,
      );

      let snapshot = next;
      if (!snapshot.qrDataUrl) {
        if (qrByCodeRef.current?.code === snapshot.code) {
          snapshot = { ...snapshot, qrDataUrl: qrByCodeRef.current.qrDataUrl };
        } else if (prev?.qrDataUrl && prev.code === snapshot.code) {
          snapshot = { ...snapshot, qrDataUrl: prev.qrDataUrl };
          qrByCodeRef.current = { code: snapshot.code, qrDataUrl: prev.qrDataUrl };
        }
      }

      // SSE / shared snapshots often omit `me`. Keep the local seat when still present.
      if (!snapshot.me && prev?.me) {
        const stillHere = snapshot.participants.find((p) => p.id === prev.me!.id);
        if (stillHere) {
          return {
            ...snapshot,
            me: {
              ...prev.me,
              ...stillHere,
              isOriginalHost: stillHere.isOriginalHost || prev.me.isOriginalHost,
            },
          };
        }
      }
      return snapshot;
    });

    if (roomVersionRef.current !== next.roomVersion) return;

    if (next.qrDataUrl) {
      qrByCodeRef.current = { code: next.code, qrDataUrl: next.qrDataUrl };
      setQrLoadError(null);
    } else if (qrByCodeRef.current?.code === next.code) {
      setQrLoadError(null);
    } else {
      qrByCodeRef.current = null;
    }

    roomCodeRef.current = next.code;
    writeActiveRoomCode(next.code);
  }, []);

  const ensureQr = useCallback(async (snapshot: RoomSnapshot) => {
    if (!snapshot.code) return;
    if (
      snapshot.qrDataUrl ||
      (qrByCodeRef.current?.code === snapshot.code && qrByCodeRef.current.qrDataUrl)
    ) {
      setQrLoadError(null);
      return;
    }
    const qr = await fetchRoomQrDataUrl(snapshot.code);
    if (qr) {
      qrByCodeRef.current = { code: snapshot.code, qrDataUrl: qr };
      setQrLoadError(null);
      setRoom((prev) => (prev && prev.code === snapshot.code ? { ...prev, qrDataUrl: qr } : prev));
      return;
    }
    if (qrByCodeRef.current?.code === snapshot.code && qrByCodeRef.current.qrDataUrl) {
      setQrLoadError(null);
      return;
    }
    setQrLoadError(QR_LOAD_ERROR);
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) {
      applyRoom(null);
      setLoading(false);
      return;
    }
    const refreshGeneration = syncGenerationRef.current;
    setLoading(true);
    try {
      const current = await fetchCurrentRoom(meUserId);
      if (refreshGeneration !== syncGenerationRef.current) {
        // fetchCurrentRoom updates sessionStorage; restore the seat that won the race.
        if (current) {
          writeActiveRoomCode(roomCodeRef.current);
        }
        return;
      }
      applyRoom(current, current ? undefined : { freshSeat: true });
      setApiUnavailable(false);
      // A join/create error can land while this refresh is in flight. Do not
      // wipe it when the open seat arrives — the room page needs that sentence.
      if (current) await ensureQr(current);
    } catch (err) {
      if (refreshGeneration !== syncGenerationRef.current) {
        return;
      }
      if (isApiUnavailableError(err)) {
        setApiUnavailable(true);
        setError(errorMessage(err));
        applyRoom(null);
      } else {
        setApiUnavailable(false);
        setError(errorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, [applyRoom, enabled, ensureQr, meUserId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // SSE live sync while participating
  useEffect(() => {
    const code = room?.code;
    if (!code || room.status !== "open") {
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
      return;
    }

    if (eventSourceRef.current) return;
    if (typeof EventSource === "undefined") return;

    let cancelled = false;
    const es = new EventSource(ROOM_API.events(code));
    eventSourceRef.current = es;
    // Snapshots apply asynchronously; chain every event so a `position` that
    // follows a snapshot on the wire is handled after that snapshot.
    let pending: Promise<void> = Promise.resolve();

    es.onmessage = (event) => {
      if (cancelled) return;
      try {
        const payload = JSON.parse(event.data) as Record<string, unknown>;
        const type = typeof payload.type === "string" ? payload.type : null;

        // Handshake / non-snapshot events must not be treated as RoomSnapshots
        // (`connected` carries roomId; `room_ended` would wipe queue into "open").
        if (type === "connected") return;
        if (type === "room_ended") {
          applyRoom(null);
          writeActiveRoomCode(null);
          return;
        }
        if (type === "version") {
          void refresh();
          return;
        }
        if (type === "position") {
          const anchor = parseRoomPlaybackAnchor(payload.anchor);
          if (!anchor) return;
          const receivedAt = serverClockRef.current!.now();
          // The envelope stamp is the send time; the anchor's own may be seconds old (replay).
          const sentAtServer =
            typeof payload.serverTimeMs === "number" ? payload.serverTimeMs : null;
          const messageGeneration = syncGenerationRef.current;
          pending = pending.then(() => {
            if (cancelled || messageGeneration !== syncGenerationRef.current) return;
            if (sentAtServer !== null) {
              serverClockRef.current!.addOneWay(sentAtServer, receivedAt);
            }
            setReceivedAnchor({ anchor });
          });
          return;
        }

        const isSnapshot =
          type === "room_snapshot" ||
          type === "snapshot" ||
          (type == null && (payload.queue != null || payload.participants != null));
        if (!isSnapshot) return;

        const raw = (payload.room as Record<string, unknown> | undefined) ?? payload;
        const messageGeneration = syncGenerationRef.current;
        pending = pending
          .then(() => import("./api.client.ts"))
          .then(({ normalizeRoomSnapshot }) => {
            if (cancelled || messageGeneration !== syncGenerationRef.current) return;
            applyRoom(normalizeRoomSnapshot(raw, meUserId));
          })
          .catch(() => {});
      } catch {
        // ignore malformed SSE
      }
    };

    es.onerror = () => {
      // Browser reconnects; refresh covers permanent failure.
    };

    return () => {
      cancelled = true;
      es.close();
      if (eventSourceRef.current === es) eventSourceRef.current = null;
    };
  }, [applyRoom, meUserId, refresh, room?.code, room?.status]);

  // Every open room page heartbeats ~2.5s, for every role. Visible pages keep
  // this interval even while playback is paused. A locked screen throttles it;
  // the speaker also heartbeats from playback progress while audio advances.
  // Depend on code/status only so a presence merge does not restart the timer.
  const roomCode = room?.code ?? null;
  const roomStatus = room?.status ?? null;
  useEffect(() => {
    if (!roomCode || roomStatus !== "open") return;
    let cancelled = false;

    const tick = () => {
      const clock = serverClockRef.current!;
      const sentAt = clock.now();
      void sendHostHeartbeat(roomCode)
        .then((beat) => {
          if (cancelled || !beat) return;
          if (typeof beat.serverTimeMs === "number") {
            clock.addRoundTrip(sentAt, clock.now(), beat.serverTimeMs);
          }
          setRoom((prev) => (prev && prev.code === roomCode ? mergeHeartbeat(prev, beat) : prev));
        })
        .catch(() => {});
    };
    tick();
    const id = window.setInterval(tick, ROOM_HOST_HEARTBEAT_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [roomCode, roomStatus]);

  const create = useCallback(
    async (defaultJoinRole: RoomDefaultJoinRole = "listener") => {
      setError(null);
      try {
        const next = await createRoom({ defaultJoinRole }, meUserId);
        applyRoom(next, { freshSeat: true });
        setApiUnavailable(false);
        await ensureQr(next);
        return next;
      } catch (err) {
        setError(errorMessage(err));
        setApiUnavailable(isApiUnavailableError(err));
        throw err;
      }
    },
    [applyRoom, ensureQr, meUserId],
  );

  const join = useCallback(
    async (codeOrUrl: string, displayName?: string) => {
      const code = parseRoomCodeInput(codeOrUrl);
      if (!code) {
        const msg = "Enter a valid 6-character room code or join link";
        setError(msg);
        throw new Error(msg);
      }
      setError(null);
      try {
        const next = await joinRoom({ code, displayName }, meUserId);
        applyRoom(next, { freshSeat: true });
        setApiUnavailable(false);
        await ensureQr(next);
        return next;
      } catch (err) {
        setError(errorMessage(err));
        setApiUnavailable(isApiUnavailableError(err));
        throw err;
      }
    },
    [applyRoom, ensureQr, meUserId],
  );

  const leave = useCallback(
    async (codeOverride?: string) => {
      const code = resolveRoomActionCode({
        override: codeOverride,
        refCode: roomCodeRef.current,
        storedCode: readActiveRoomCode(),
      });
      if (!code) {
        const msg = "Not in a room";
        setError(msg);
        return false;
      }
      setError(null);
      try {
        syncGenerationRef.current += 1;
        await leaveRoom(code);
        applyRoom(null);
        return true;
      } catch (err) {
        setError(errorMessage(err));
        return false;
      }
    },
    [applyRoom],
  );

  const end = useCallback(async () => {
    const code = resolveRoomActionCode({
      refCode: roomCodeRef.current,
      storedCode: readActiveRoomCode(),
    });
    if (!code) {
      const msg = "Not in a room";
      setError(msg);
      return false;
    }
    setError(null);
    try {
      syncGenerationRef.current += 1;
      await endRoom(code);
      applyRoom(null);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }, [applyRoom]);

  const becomeHostNow = useCallback(async () => {
    const code = roomCodeRef.current;
    if (!code) return;
    const next = await becomeHost(code, meUserId);
    applyRoom(next);
  }, [applyRoom, meUserId]);

  const reclaimHostNow = useCallback(async () => {
    const code = roomCodeRef.current;
    if (!code) return;
    const next = await reclaimHost(code, meUserId);
    applyRoom(next);
  }, [applyRoom, meUserId]);

  const setDefaultJoinRole = useCallback(
    async (role: RoomDefaultJoinRole) => {
      const code = roomCodeRef.current;
      if (!code) {
        const msg = "Not in a room";
        setError(msg);
        return false;
      }
      setError(null);
      try {
        const next = await updateRoomSettings(code, { defaultJoinRole: role }, meUserId);
        applyRoom(next);
        return true;
      } catch (err) {
        setError(errorMessage(err));
        return false;
      }
    },
    [applyRoom, meUserId],
  );

  const addTrack = useCallback(
    async (trackId: string) => {
      const code = roomCodeRef.current;
      if (!code) throw new Error("Not in a room");
      const next = await addTrackToRoomQueue(code, trackId, meUserId);
      applyRoom(next);
    },
    [applyRoom, meUserId],
  );

  const addPlaylist = useCallback(
    async (playlistId: string) => {
      const code = roomCodeRef.current;
      if (!code) throw new Error("Not in a room");
      const next = await addPlaylistToRoomQueue(code, playlistId, meUserId);
      applyRoom(next);
    },
    [applyRoom, meUserId],
  );

  const reorderUpcoming = useCallback(
    async (orderedUpcomingIds: string[]) => {
      const code = roomCodeRef.current;
      if (!code) throw new Error("Not in a room");
      const next = await reorderRoomQueue(code, orderedUpcomingIds, meUserId);
      applyRoom(next);
    },
    [applyRoom, meUserId],
  );

  const setRole = useCallback(
    async (participantId: string, role: Exclude<RoomRole, "host">) => {
      const code = roomCodeRef.current;
      if (!code) throw new Error("Not in a room");
      const next = await setParticipantRole(code, participantId, role, meUserId);
      applyRoom(next);
    },
    [applyRoom, meUserId],
  );

  const kick = useCallback(
    async (participantId: string) => {
      const code = roomCodeRef.current;
      if (!code) throw new Error("Not in a room");
      const next = await kickParticipant(code, participantId, meUserId);
      applyRoom(next);
    },
    [applyRoom, meUserId],
  );

  const transport = useCallback(
    async (action: RoomTransportAction) => {
      const code = roomCodeRef.current;
      if (!code) return;
      const next = await sendRoomTransport(code, action, meUserId);
      applyRoom(next);
    },
    [applyRoom, meUserId],
  );

  const value = useMemo<PartyRoomContextValue>(() => {
    const role = room?.me?.role;
    return {
      room,
      loading,
      error,
      apiUnavailable,
      qrLoadError,
      isHost: room ? isCurrentHost(room) : false,
      canAddTracks: role ? canAddToRoomQueue(role) : false,
      canTransport: role ? canControlTransport(role) : false,
      canManage: role ? canManageRoom(role) : false,
      showBecomeHost: room ? canBecomeHost(room) : false,
      showReclaimHost: room ? canReclaimHost(room) : false,
      refresh,
      create,
      join,
      leave,
      end,
      becomeHostNow,
      reclaimHostNow,
      setDefaultJoinRole,
      addTrack,
      addPlaylist,
      reorderUpcoming,
      setRole,
      kick,
      transport,
      clearError: () => setError(null),
    };
  }, [
    room,
    loading,
    error,
    apiUnavailable,
    qrLoadError,
    refresh,
    create,
    join,
    leave,
    end,
    becomeHostNow,
    reclaimHostNow,
    setDefaultJoinRole,
    addTrack,
    addPlaylist,
    reorderUpcoming,
    setRole,
    kick,
    transport,
  ]);

  // Bind a new anchor to the Host of the snapshot it arrived after.
  const currentHostParticipantId = room?.currentHostParticipantId ?? null;
  const anchorUnbound = receivedAnchor !== null && receivedAnchor.hostParticipantId === undefined;
  useEffect(() => {
    if (!anchorUnbound) return;
    setReceivedAnchor((prev) =>
      prev && prev.hostParticipantId === undefined
        ? { ...prev, hostParticipantId: currentHostParticipantId }
        : prev,
    );
  }, [anchorUnbound, currentHostParticipantId]);

  // Ignore an anchor for another song or from a speaker who is no longer Host.
  const liveAnchor =
    receivedAnchor &&
    room &&
    (receivedAnchor.hostParticipantId === undefined ||
      receivedAnchor.hostParticipantId === room.currentHostParticipantId) &&
    receivedAnchor.anchor.queueItemId === currentQueueItemId(room)
      ? receivedAnchor.anchor
      : null;
  // Drop (not just hide) a stale anchor, so jumping back to that item cannot revive it.
  const staleAnchor =
    receivedAnchor !== null && room !== null && liveAnchor === null ? receivedAnchor : null;
  useEffect(() => {
    if (!staleAnchor) return;
    setReceivedAnchor((prev) => (prev === staleAnchor ? null : prev));
  }, [staleAnchor]);
  const serverNowMs = useCallback(() => serverClockRef.current!.serverNowMs(), []);
  const playbackValue = useMemo<RoomPlaybackContextValue>(
    () => ({ anchor: liveAnchor, serverNowMs }),
    [liveAnchor, serverNowMs],
  );

  return (
    <PartyRoomContext.Provider value={value}>
      <RoomPlaybackContext.Provider value={playbackValue}>{children}</RoomPlaybackContext.Provider>
    </PartyRoomContext.Provider>
  );
}

/**
 * Where the room speaker is in the current song (ADR-047). `getPositionMs()`
 * extrapolates from the latest anchor with the estimated server clock; call it
 * per frame. Null when there is no live anchor (or no provider).
 */
export function useRoomPlaybackPosition(): {
  anchor: RoomPlaybackAnchor | null;
  getPositionMs: () => number | null;
} {
  const ctx = useContext(RoomPlaybackContext);
  const anchor = ctx?.anchor ?? null;
  const serverNowMs = ctx?.serverNowMs;
  const getPositionMs = useCallback(() => {
    if (!anchor) return null;
    return roomPlaybackPositionMs(anchor, serverNowMs?.() ?? anchor.serverTimeMs);
  }, [anchor, serverNowMs]);
  return { anchor, getPositionMs };
}

export function usePartyRoom(): PartyRoomContextValue {
  const ctx = useContext(PartyRoomContext);
  if (!ctx) {
    throw new Error("usePartyRoom must be used within a PartyRoomProvider");
  }
  return ctx;
}

/** Safe when provider may be absent (e.g. tests / marketing). */
export function useOptionalPartyRoom(): PartyRoomContextValue | null {
  return useContext(PartyRoomContext);
}
