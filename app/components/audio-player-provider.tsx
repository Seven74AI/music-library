import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  type ReactNode,
} from "react";
import {
  roomStateAfterAutoplay,
  type RoomAutoplayOutcome,
} from "#app/components/audio-player-room-playback.ts";
import type { RoomPlaybackCommand } from "#app/components/audio-player-room-speaker.ts";
import {
  type ClaimExternalMaster,
  type ExternalMasterClaim,
  type HeardSource,
} from "#app/components/audio-player-heard-source.ts";
import { type RoomTransportAction } from "#app/features/party-room/types.ts";
import { isOfflineEnvironment } from "#app/features/offline-app/is-offline-environment.ts";
import { getOfflineStorage } from "#app/features/offline-storage/offline-storage.client.ts";
import { offlineSummaryToFullTrack } from "#app/features/offline-storage/offline-track-summary.client.ts";
import { isQueueCacheEnabled } from "#app/features/offline-storage/queue-cache-preference.client.ts";
import {
  peekCachedPlaybackUrl,
  prefetchPlaybackAudioUrl,
} from "#app/features/offline-storage/resolve-playback-url.client.ts";
import {
  collectHydrationIds,
  fetchPlaybackBatch,
  hydratePlaybackCacheInBatches,
  isPlaybackHydrationStub,
  isRoomSpeakerHydrationStub,
  PlaybackHydrationCache,
  resolveFullTrack,
  resolveFullTracks,
} from "#app/features/queue/queue-hydration.ts";
import { PLAYBACK_SPINE_SKIP_MAX } from "#app/features/queue/constants.ts";
import {
  advanceAfterPlay,
  buildFlatQueueView,
  findSpinePositionForTrackId,
  getTrackAtTarget,
  getQueueSpineDisplayTracks,
  hasNextTrack,
  hasPreviousTrack,
  jumpToTarget,
  removeSpineAtOrderIndex,
  resolveNextTrack,
  resolvePreviousTrack,
  type LoopMode,
  type QueueNavigationState,
  type QueueTarget,
  type QueueZone,
} from "#app/features/queue/queue-navigation.ts";
import {
  createShuffledOrder,
  generateShuffleSeed,
  reshuffleFromCurrent,
} from "#app/features/queue/queue-shuffle.ts";
import {
  AuthExpiredError,
  fetchQueueSpine,
  queueTrackFromFullTrack,
} from "#app/features/queue/queue-spine.ts";
import {
  readCachedPlayerStateWithMeta,
  writeCachedPlayerState,
} from "#app/features/player-state/player-state-cache.client.ts";
import {
  clampUpNextPlayNextCountOnRestore,
  fetchPlayerState,
  inferAudibleSourceForRestore,
  isAudibleSourceZoneUnknown,
  persistPlayerState,
  withPlayerStateDefaults,
  type PlayerStateData,
} from "#app/features/player-state/player-state.ts";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";
import { type FullTrack, type QueueTrack } from "#app/types/frontend/shared";
import { isPlayableTrack } from "#app/utils/playable-track";
import { type PlaylistTrackSortOption } from "#app/utils/playlist-track-sort.ts";
import {
  DEFAULT_LIBRARY_SORT,
  type LibrarySortOption,
} from "#app/features/listening-insights/heavy-rotation.ts";
import {
  hasPersistableQueue,
  isSamePlayContext,
  librarySortOrDefault,
  playContextToJson,
  playlistContextFromJson,
  playlistSortOrCustom,
  shouldPersistPlayerState,
  toQueueSpineContext,
  type PlaylistContext,
} from "./audio-player-play-context";
import { AudioPlayerContext } from "./audio-player-context";
import { AudioPlayer } from "./audio-player";
import { InstallAppBanner } from "./pwa/install-app-banner";
import { TrackVideoProvider } from "./track-video/track-video-provider";
import { toast } from "./ui/use-toast";

async function offlineHasTrack(trackId: string): Promise<boolean> {
  const { hasTrack } = getOfflineStorage();
  if (typeof hasTrack !== "function") return false;
  return hasTrack(trackId);
}

/** Same access gate as `/api/tracks/playback` / library spine ownership filtering. */
async function userOwnsLibraryTrack(trackId: string, isOnline: boolean): Promise<boolean> {
  const storage = getOfflineStorage();
  if (typeof storage.getRecord === "function") {
    const record = await storage.getRecord(trackId);
    if (record?.isPinned) return true;
  }
  if (!isOnline || isOfflineEnvironment()) return false;
  try {
    const tracks = await fetchPlaybackBatch([trackId]);
    return tracks.some((candidate) => candidate.id === trackId && isPlayableTrack(candidate));
  } catch {
    return false;
  }
}

type Track = FullTrack;

type NavigationCommitScope = "full" | "position" | "spine-position" | "track-only";

const EMPTY_PLAYER_STATE: PlayerStateData = {
  playContext: null,
  currentTrackId: null,
  upNextIds: [],
  shuffleSeed: null,
  loopMode: "off",
  spinePosition: 0,
  audibleSourceZone: null,
  upNextPlayNextCount: 0,
};

interface AudioPlayerProviderProps {
  children: ReactNode;
  /** The authenticated user's id, or `null` when signed out. Drives queue persistence + restore. */
  userId?: string | null;
}

export function AudioPlayerProvider({ children, userId }: AudioPlayerProviderProps) {
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [isPlayerVisible, setIsPlayerVisible] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [upNext, setUpNext] = useState<QueueTrack[]>([]);
  const [upNextPlayNextCount, setUpNextPlayNextCount] = useState(0);
  const [spine, setSpine] = useState<QueueTrack[]>([]);
  const [spineTotal, setSpineTotal] = useState(0);
  const [spineOrder, setSpineOrder] = useState<number[]>([]);
  const [spinePosition, setSpinePosition] = useState(0);
  const [playContext, setPlayContext] = useState<PlaylistContext | null>(null);
  const [loopMode, setLoopMode] = useState<LoopMode>("off");
  const [shuffleSeed, setShuffleSeed] = useState<number | null>(null);
  const [isLoadingNext, setIsLoadingNext] = useState(false);
  const [playbackToken, setPlaybackToken] = useState(0);
  const [audibleSourceZone, setAudibleSourceZone] = useState<QueueZone | null>(null);
  const audibleSourceZoneRef = useRef<QueueZone | null>(null);
  const [roomSpeaker, setRoomSpeaker] = useState<{ roomId: string; code: string } | null>(null);
  // The room's last play/pause command (null outside a room). Each command is a new object, so
  // the player applies a repeated command again.
  const [roomPlayback, setRoomPlayback] = useState<RoomPlaybackCommand | null>(null);
  const roomTransportRef = useRef<
    | ((action: Extract<RoomTransportAction, { action: "play" } | { action: "pause" }>) => void)
    | null
  >(null);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  // Personal persistence is suspended while this device is a room speaker. The ref is what async
  // work reads; the state is what effects that wait on the suspension depend on.
  const persistenceSuspendedRef = useRef(false);
  const [persistenceSuspended, setPersistenceSuspended] = useState(false);
  // Explicit personal restore may run while persistence is still suspended so
  // the room queue cannot be written as PlayerState on the way out.
  const allowRestoreWhileSuspendedRef = useRef(false);
  const roomOnEndedRef = useRef<(() => void) | null>(null);
  const roomSpeakerRef = useRef<{ roomId: string; code: string } | null>(null);
  /** Keeps room play-event routing after host UI state clears while room audio is still active. */
  const roomPlayEventTargetRef = useRef<{ roomId: string; code: string } | null>(null);
  const roomQueueSignatureRef = useRef<string | null>(null);
  const roomTrackIdRef = useRef<string | null>(null);
  const roomAutoplayListenersRef = useRef(new Set<(outcome: RoomAutoplayOutcome) => void>());

  const isShuffleEnabled = shuffleSeed !== null;

  const playbackCacheRef = useRef(new PlaybackHydrationCache());
  // What render reads the cache through; replaced each time the cache changes.
  const [playbackCacheReader, setPlaybackCacheReader] = useState(() =>
    playbackCacheRef.current.reader(),
  );
  const playlistFetchEpochRef = useRef(0);
  const queueJumpEpochRef = useRef(0);
  // Monotonic count of "Play next" front-inserts. They don't bump the
  // navigation epoch, so async commits diff this to undo the index shift.
  const playNextFrontInsertsRef = useRef(0);
  const wantsAutoPlayRef = useRef(false);
  // One-shot: the next track load stays paused (restore-and-wait), see `AudioPlayer`.
  const holdPausedRef = useRef(false);
  const unlockAutoplayRef = useRef<((trackId: string, cachedUrl: string) => boolean) | null>(null);
  const pausePlaybackRef = useRef<(() => void) | null>(null);
  const resumePlaybackRef = useRef<(() => void) | null>(null);
  // Heard source (ADR-048): the player fills these, as it fills the pause/resume bridges.
  const claimExternalMasterRef = useRef<ClaimExternalMaster | null>(null);
  const revokeExternalMasterRef = useRef<(() => void) | null>(null);
  const [heardSource, setHeardSource] = useState<HeardSource>("track");
  const [standaloneWatching, setStandaloneWatching] = useState(false);
  const upNextPlayNextCountRef = useRef(0);

  // Throttle scroll-driven hydration: accumulate IDs during rapid scrolling,
  // flush as a single batch 300ms after the last scroll event.
  const pendingHydrationIdsRef = useRef(new Set<string>());
  const displayHydrationFetchedIdsRef = useRef(new Set<string>());
  const hydrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mirror of the serializable queue state, kept in a ref so the debounced
  // write and the beforeunload flush always read the latest committed values.
  const playerStateRef = useRef<PlayerStateData>(EMPTY_PLAYER_STATE);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // User id we last completed a successful *online* restore for. Persist and
  // unload-flush are gated on this matching the current user so we never:
  // - flush the initial empty snapshot over a saved queue (tab close mid-restore)
  // - write another user's in-memory queue onto this account after a switch
  // - persist an offline-truncated Up Next (undownloaded ids dropped) to the server
  // The ref is what async work and the unload flush read; the state is what the debounced write
  // depends on, so it runs again when the restore completes.
  const onlineRestoredForUserIdRef = useRef<string | null>(null);
  const [onlineRestoredForUserId, setOnlineRestoredForUserId] = useState<string | null>(null);
  // Bumped when `userId` changes so an in-flight restore cannot apply after a switch.
  const restoreEpochRef = useRef(0);
  // Track which restore path has run so a connectivity change doesn't re-run it
  // (or clobber an already-complete queue): offline partial restore runs at most
  // once, and a full online restore (initial load or post-offline backfill) runs
  // at most once.
  const offlineRestoreDoneRef = useRef(false);
  const onlineRestoreDoneRef = useRef(false);
  // Set immediately before the online restore writes queue state. A slower
  // offline partial restore must not apply after this — it would wipe the
  // spine and persist a truncated Up Next (only downloaded ids).
  const onlineRestoreAppliedRef = useRef(false);
  // Saved PlayerState fetched while this device was already the speaker
  // (refresh on the room page). The in-memory suspend snapshot is empty in
  // that case; apply this on the way out instead of persisting an empty queue.
  const deferredPersonalRestoreRef = useRef<PlayerStateData | null>(null);
  // Set when the user starts or edits a queue before (or instead of) restore.
  // In-flight restore must not overwrite that session.
  const userMutatedQueueRef = useRef(false);
  // Logout/login are client-side actions, so this provider stays mounted in
  // `root.tsx`. Drop the previous account's in-memory queue immediately — a
  // later 204 restore would otherwise enable persist while the old tracks are
  // still in state and write them onto the next user's PlayerState row.
  const [sessionUserId, setSessionUserId] = useState(userId);
  if (sessionUserId !== userId) {
    setSessionUserId(userId);
    restoreEpochRef.current += 1;
    queueJumpEpochRef.current += 1;
    playlistFetchEpochRef.current += 1;
    onlineRestoreDoneRef.current = false;
    offlineRestoreDoneRef.current = false;
    onlineRestoreAppliedRef.current = false;
    userMutatedQueueRef.current = false;
    onlineRestoredForUserIdRef.current = null;
    setOnlineRestoredForUserId(null);
    deferredPersonalRestoreRef.current = null;
    wantsAutoPlayRef.current = false;
    upNextPlayNextCountRef.current = 0;
    playbackCacheRef.current.clear();
    pendingHydrationIdsRef.current.clear();
    displayHydrationFetchedIdsRef.current.clear();
    if (hydrationTimerRef.current) {
      clearTimeout(hydrationTimerRef.current);
      hydrationTimerRef.current = null;
    }
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    playerStateRef.current = EMPTY_PLAYER_STATE;
    persistenceSuspendedRef.current = false;
    setPersistenceSuspended(false);
    allowRestoreWhileSuspendedRef.current = false;
    roomOnEndedRef.current = null;
    roomSpeakerRef.current = null;
    roomPlayEventTargetRef.current = null;
    roomQueueSignatureRef.current = null;
    roomTrackIdRef.current = null;
    setRoomSpeaker(null);
    setRoomPlayback(null);
    setCurrentTrack(null);
    setIsPlayerVisible(false);
    setUpNext([]);
    setUpNextPlayNextCount(0);
    setSpine([]);
    setSpineTotal(0);
    setSpineOrder([]);
    setSpinePosition(0);
    setAudibleSourceZone(null);
    audibleSourceZoneRef.current = null;
    setPlayContext(null);
    setLoopMode("off");
    setShuffleSeed(null);
    setIsLoadingNext(false);
  }

  const isOnline = useOnlineStatus();

  const noteUserQueueMutation = useCallback(() => {
    userMutatedQueueRef.current = true;
  }, []);

  const navigationState = useMemo<QueueNavigationState>(
    () => ({
      upNext,
      spine,
      spineOrder,
      spinePosition,
      loopMode,
    }),
    [upNext, spine, spineOrder, spinePosition, loopMode],
  );

  const navigationStateRef = useRef(navigationState);
  navigationStateRef.current = navigationState;

  const playlist = useMemo(
    () => resolveFullTracks(playbackCacheReader, buildFlatQueueView(navigationState)),
    [navigationState, playbackCacheReader],
  );

  const upNextView = useMemo(
    () => resolveFullTracks(playbackCacheReader, upNext),
    [upNext, playbackCacheReader],
  );

  const audibleIsSpineHead = currentTrack !== null && audibleSourceZone === "spine";

  const spineView = useMemo(
    () =>
      resolveFullTracks(
        playbackCacheReader,
        getQueueSpineDisplayTracks(
          navigationState,
          currentTrack !== null,
          currentTrack === null || audibleIsSpineHead,
        ),
      ),
    [navigationState, playbackCacheReader, currentTrack, audibleIsSpineHead],
  );

  const currentIndex = useMemo(() => {
    if (!currentTrack) return -1;

    if (audibleSourceZone === "upNext") {
      const upNextIndex = upNext.findIndex((track) => track.id === currentTrack.id);
      return upNextIndex >= 0 ? upNextIndex : -1;
    }

    if (audibleSourceZone === "spine") {
      const sourceIndex = spineOrder[spinePosition];
      return sourceIndex !== undefined ? sourceIndex : -1;
    }

    const spinePositionForId = findSpinePositionForTrackId(navigationState, currentTrack.id);
    if (spinePositionForId !== null) {
      const sourceIndex = spineOrder[spinePositionForId];
      return sourceIndex !== undefined ? sourceIndex : -1;
    }

    const upNextIndex = upNext.findIndex((track) => track.id === currentTrack.id);
    return upNextIndex >= 0 ? upNextIndex : -1;
  }, [currentTrack, upNext, navigationState, spinePosition, spineOrder, audibleSourceZone]);

  const pauseTrack = useCallback(() => {
    if (roomSpeakerRef.current) {
      pausePlaybackRef.current?.();
      return;
    }
    wantsAutoPlayRef.current = false;
    pausePlaybackRef.current?.();
  }, []);

  const resumeTrack = useCallback(() => {
    if (roomSpeakerRef.current) {
      resumePlaybackRef.current?.();
      return;
    }
    // A closed player keeps its track: resuming it opens the player again.
    if (currentTrack) setIsPlayerVisible(true);
    resumePlaybackRef.current?.();
  }, [currentTrack]);

  /**
   * Accept a video as the player's heard source (AD-4). Refused, with no handle touched, while
   * this device is a room speaker or room audio is still active (AD-7).
   */
  const claimExternalMaster = useCallback((claim: ExternalMasterClaim) => {
    if (roomSpeakerRef.current || roomPlayEventTargetRef.current) return null;
    return claimExternalMasterRef.current?.(claim) ?? null;
  }, []);

  const handleHeardSourceChange = useCallback((source: HeardSource, standalone: boolean) => {
    setHeardSource(source);
    setStandaloneWatching(standalone);
  }, []);

  const resetQueueState = useCallback(() => {
    setUpNext([]);
    setUpNextPlayNextCount(0);
    upNextPlayNextCountRef.current = 0;
    setSpine([]);
    setSpineTotal(0);
    setSpineOrder([]);
    setSpinePosition(0);
    audibleSourceZoneRef.current = null;
    setAudibleSourceZone(null);
    playbackCacheRef.current.clear();
    setPlaybackCacheReader(playbackCacheRef.current.reader());
    // Cancel any pending scroll hydration from the old queue
    if (hydrationTimerRef.current) {
      clearTimeout(hydrationTimerRef.current);
      hydrationTimerRef.current = null;
    }
    pendingHydrationIdsRef.current.clear();
    displayHydrationFetchedIdsRef.current.clear();
  }, [playbackCacheRef]);

  const commitNavigation = useCallback(
    (
      epoch: number,
      patch: {
        navigation: QueueNavigationState;
        track?: Track | null;
        spineTotal?: number;
        upNextPlayNextCount?: number;
        playContext?: PlaylistContext | null;
        isPlayerVisible?: boolean;
        audibleSourceZone?: QueueZone | null;
      },
      effects?: {
        armAutoplay?: boolean;
        bumpPlaybackToken?: boolean;
        resetQueue?: boolean;
        navigationScope?: NavigationCommitScope;
      },
    ): boolean => {
      if (epoch !== queueJumpEpochRef.current) {
        return false;
      }

      if (effects?.resetQueue) {
        resetQueueState();
      }

      const scope = effects?.navigationScope ?? "full";
      if (scope === "spine-position") {
        setSpinePosition(patch.navigation.spinePosition);
      } else if (scope !== "track-only") {
        setUpNext(patch.navigation.upNext);
        setSpinePosition(patch.navigation.spinePosition);
        if (scope === "full") {
          setSpine(patch.navigation.spine);
          setSpineOrder(patch.navigation.spineOrder);
          setLoopMode(patch.navigation.loopMode);
        }
      }
      if (patch.spineTotal !== undefined) {
        setSpineTotal(patch.spineTotal);
      }
      if (patch.upNextPlayNextCount !== undefined) {
        upNextPlayNextCountRef.current = patch.upNextPlayNextCount;
        setUpNextPlayNextCount(patch.upNextPlayNextCount);
      }
      if (patch.playContext !== undefined) {
        setPlayContext(patch.playContext);
      }
      if (patch.isPlayerVisible !== undefined) {
        setIsPlayerVisible(patch.isPlayerVisible);
      }
      if (patch.track !== undefined) {
        setCurrentTrack(patch.track);
        if (patch.audibleSourceZone !== undefined) {
          audibleSourceZoneRef.current = patch.audibleSourceZone;
          setAudibleSourceZone(patch.audibleSourceZone);
        } else if (patch.track === null) {
          audibleSourceZoneRef.current = null;
          setAudibleSourceZone(null);
        }
      }

      if (effects?.armAutoplay) {
        wantsAutoPlayRef.current = true;
      }
      if (effects?.bumpPlaybackToken) {
        setPlaybackToken((token) => token + 1);
      }
      if (effects?.armAutoplay || effects?.bumpPlaybackToken) {
        if (hydrationTimerRef.current) {
          clearTimeout(hydrationTimerRef.current);
          hydrationTimerRef.current = null;
        }
        pendingHydrationIdsRef.current.clear();
        displayHydrationFetchedIdsRef.current.clear();
      }
      return true;
    },
    [resetQueueState],
  );

  const rememberTrack = useCallback(
    (track: Track) => {
      playbackCacheRef.current.set(track);
      setPlaybackCacheReader(playbackCacheRef.current.reader());
    },
    [playbackCacheRef],
  );

  /** Build a play order for a fresh spine, honouring the current shuffle seed. */
  const buildShuffledOrder = useCallback(
    (length: number) => createShuffledOrder(length, shuffleSeed !== null, shuffleSeed ?? undefined),
    [shuffleSeed],
  );

  const hydrateAround = useCallback(
    async (trackId: string | null, stateOverride?: QueueNavigationState) => {
      if (isOfflineEnvironment()) return;
      const ids = collectHydrationIds(stateOverride ?? navigationState, trackId);
      await playbackCacheRef.current.hydrateMissing(ids);
      setPlaybackCacheReader(playbackCacheRef.current.reader());
    },
    [navigationState, playbackCacheRef],
  );

  const isCatalogDisplayHydrationComplete = useCallback((track: FullTrack) => {
    return !isPlaybackHydrationStub(track) && !isRoomSpeakerHydrationStub(track);
  }, []);

  const clearDisplayHydrationLatch = useCallback((ids: string[]) => {
    for (const id of ids) {
      displayHydrationFetchedIdsRef.current.delete(id);
    }
  }, []);

  const hydrateTracksForDisplay = useCallback(
    (ids: string[]) => {
      if (ids.length === 0 || isOfflineEnvironment()) return;

      for (const id of ids) {
        if (displayHydrationFetchedIdsRef.current.has(id)) continue;

        const cached = playbackCacheRef.current.get(id);
        if (cached === undefined) {
          pendingHydrationIdsRef.current.add(id);
          continue;
        }
        if (!isCatalogDisplayHydrationComplete(cached)) {
          pendingHydrationIdsRef.current.add(id);
          continue;
        }
        displayHydrationFetchedIdsRef.current.add(id);
      }

      if (pendingHydrationIdsRef.current.size === 0) return;

      // Reset the debounce timer — flush 300ms after the last scroll event
      if (hydrationTimerRef.current) {
        clearTimeout(hydrationTimerRef.current);
      }

      hydrationTimerRef.current = setTimeout(() => {
        const needsHydration = [...pendingHydrationIdsRef.current];
        pendingHydrationIdsRef.current.clear();

        void (async () => {
          try {
            const updated = await hydratePlaybackCacheInBatches(
              playbackCacheRef.current,
              needsHydration,
              { refetchIncomplete: true },
            );
            for (const id of needsHydration) {
              const hydrated = playbackCacheRef.current.get(id);
              if (hydrated !== undefined && isCatalogDisplayHydrationComplete(hydrated)) {
                displayHydrationFetchedIdsRef.current.add(id);
              }
            }
            if (updated > 0) {
              setPlaybackCacheReader(playbackCacheRef.current.reader());
            }
          } catch (error) {
            console.error("Scroll hydration failed:", error);
          }
        })();
      }, 300);
    },
    [isCatalogDisplayHydrationComplete, playbackCacheRef],
  );

  const fetchOfflineTracks = useCallback(async (context: PlaylistContext): Promise<Track[]> => {
    const storage = getOfflineStorage();
    const summaries =
      context.type === "playlist" && context.playlistId
        ? await storage.listForPlaylist(context.playlistId)
        : context.type === "downloads"
          ? await storage.listDownloaded()
          : await storage.listPinned();

    return summaries.map(offlineSummaryToFullTrack).filter(isPlayableTrack);
  }, []);

  const buildOfflineSpine = useCallback(
    async (context: PlaylistContext) => {
      const offlineTracks = await fetchOfflineTracks(context);
      for (const track of offlineTracks) {
        playbackCacheRef.current.set(track);
      }
      setPlaybackCacheReader(playbackCacheRef.current.reader());
      const tracks = offlineTracks.map(queueTrackFromFullTrack);
      return { tracks, total: tracks.length };
    },
    [fetchOfflineTracks, playbackCacheRef],
  );

  const loadSpineForContext = useCallback(
    async (context: PlaylistContext): Promise<{ tracks: QueueTrack[]; total: number }> => {
      const spineContext = toQueueSpineContext(context);

      if (!isOnline || isOfflineEnvironment()) {
        return buildOfflineSpine(context);
      }

      if (isOnline && !isOfflineEnvironment() && spineContext) {
        try {
          const result = await fetchQueueSpine(spineContext);
          if (result.tracks.length > 0) return result;
        } catch (error) {
          if (error instanceof AuthExpiredError) {
            window.location.href = "/login";
            return { tracks: [], total: 0 };
          }
          console.error("Failed to fetch queue spine:", error);
        }
      }

      return buildOfflineSpine(context);
    },
    [buildOfflineSpine, isOnline],
  );

  const startSpinePlayback = useCallback(
    async (track: Track, context: PlaylistContext, explicitIndex?: number): Promise<boolean> => {
      rememberTrack(track);

      const navigationEpoch = ++queueJumpEpochRef.current;
      const fetchEpoch = ++playlistFetchEpochRef.current;
      setIsLoadingNext(true);

      try {
        const loadedSpine = await loadSpineForContext(context);
        if (fetchEpoch !== playlistFetchEpochRef.current) return false;

        let spineTracks = loadedSpine.tracks;
        let loadedSpineTotal = loadedSpine.total;
        const buildOwnedSingleTrackSpine = async (): Promise<{
          spineTracks: QueueTrack[];
          spineTotal: number;
        } | null> => {
          if (context.type === "library") {
            if (!(await userOwnsLibraryTrack(track.id, isOnline))) return null;
            return { spineTracks: [queueTrackFromFullTrack(track)], spineTotal: 1 };
          }
          if (await offlineHasTrack(track.id)) {
            return { spineTracks: [queueTrackFromFullTrack(track)], spineTotal: 1 };
          }
          return null;
        };

        if (spineTracks.length === 0) {
          const single = await buildOwnedSingleTrackSpine();
          if (!single) return false;
          spineTracks = single.spineTracks;
          loadedSpineTotal = single.spineTotal;
        }

        let order = buildShuffledOrder(spineTracks.length);
        const navigationPreview: QueueNavigationState = {
          upNext: [],
          spine: spineTracks,
          spineOrder: order,
          spinePosition: 0,
          loopMode: "off",
        };
        let resolvedPosition = (() => {
          if (explicitIndex !== undefined && spineTracks[explicitIndex]?.id === track.id) {
            return order.findIndex((index) => index === explicitIndex);
          }
          return findSpinePositionForTrackId(navigationPreview, track.id);
        })();

        if (resolvedPosition === null || resolvedPosition < 0) {
          const single = await buildOwnedSingleTrackSpine();
          if (!single) return false;
          spineTracks = single.spineTracks;
          loadedSpineTotal = single.spineTotal;
          order = buildShuffledOrder(spineTracks.length);
          resolvedPosition = 0;
        }

        if (fetchEpoch !== playlistFetchEpochRef.current) return false;

        const needsQueueReset = Boolean(playContext && !isSamePlayContext(playContext, context));

        noteUserQueueMutation();

        const navigationAfterSpine: QueueNavigationState = {
          upNext: [],
          spine: spineTracks,
          spineOrder: order,
          spinePosition: resolvedPosition,
          loopMode: "off",
        };

        if (
          !commitNavigation(
            navigationEpoch,
            {
              navigation: navigationAfterSpine,
              track,
              spineTotal: loadedSpineTotal,
              upNextPlayNextCount: 0,
              playContext: context,
              isPlayerVisible: true,
              audibleSourceZone: "spine",
            },
            {
              armAutoplay: true,
              bumpPlaybackToken: true,
              resetQueue: needsQueueReset,
              navigationScope: "full",
            },
          )
        ) {
          return false;
        }

        await hydrateAround(track.id, navigationAfterSpine);
        return true;
      } finally {
        if (fetchEpoch === playlistFetchEpochRef.current) {
          setIsLoadingNext(false);
        }
      }
    },
    [
      buildShuffledOrder,
      commitNavigation,
      hydrateAround,
      isOnline,
      loadSpineForContext,
      noteUserQueueMutation,
      playContext,
      rememberTrack,
    ],
  );

  const resolvePlayableTrack = useCallback(
    async (queueTrack: QueueTrack, options?: { silent?: boolean }): Promise<FullTrack | null> => {
      const cachedFull = resolveFullTrack(playbackCacheRef.current, queueTrack);
      if (isPlayableTrack(cachedFull)) {
        void hydrateAround(queueTrack.id).catch((error) => {
          console.error("Background track hydration failed:", error);
        });
        return cachedFull;
      }

      try {
        await hydrateAround(queueTrack.id);
      } catch {
        if (!options?.silent) {
          toast({
            title: "Playback failed",
            description: "Could not load the next track. Check your connection and try again.",
            variant: "destructive",
          });
        }
        return null;
      }

      const fullTrack = resolveFullTrack(playbackCacheRef.current, queueTrack);
      if (!isPlayableTrack(fullTrack)) {
        if (!options?.silent) {
          toast({
            title: "Playback failed",
            description: "This track is unavailable. Try another track.",
            variant: "destructive",
          });
        }
        return null;
      }

      return fullTrack;
    },
    [hydrateAround, playbackCacheRef],
  );

  const playResolvedTrack = useCallback(
    async (
      queueTrack: QueueTrack,
      options: {
        navigationEpoch: number;
        navigation?: QueueNavigationState;
        spineTotal?: number;
        upNextPlayNextCount?: number;
        playNextCountDiscard?: number;
        navigationScope?: NavigationCommitScope;
        audibleSourceZone?: QueueZone;
        /** Recompute queue navigation from the latest committed state at commit time. */
        applyNavigation?: (latest: QueueNavigationState) => QueueNavigationState;
      },
    ): Promise<boolean> => {
      const navigationEpoch = options.navigationEpoch;
      const isLatestNavigation = () => navigationEpoch === queueJumpEpochRef.current;

      const resolveUpNextPlayNextCount = (): number | undefined => {
        if (options.playNextCountDiscard !== undefined && options.playNextCountDiscard > 0) {
          return Math.max(0, upNextPlayNextCountRef.current - options.playNextCountDiscard);
        }
        return options.upNextPlayNextCount;
      };

      // Apply a cached URL before the first await so Previous/Next stay inside
      // the user gesture. Otherwise the bar can show the returned track while
      // the element is still on the one we just left.
      const cachedUrl = peekCachedPlaybackUrl(queueTrack.id);
      let appliedSynchronously = false;
      if (cachedUrl && unlockAutoplayRef.current) {
        appliedSynchronously = unlockAutoplayRef.current(queueTrack.id, cachedUrl);
      }
      if (!appliedSynchronously && isLatestNavigation()) {
        wantsAutoPlayRef.current = true;
      }

      const navigationScope =
        options.navigationScope ??
        (options.navigation || options.applyNavigation ? "position" : "track-only");

      const navigationForCommit = (): QueueNavigationState => {
        const latest = navigationStateRef.current;
        if (options.applyNavigation) {
          return options.applyNavigation(latest);
        }
        if (options.navigation) {
          if (navigationScope === "spine-position") {
            return { ...latest, spinePosition: options.navigation.spinePosition };
          }
          return options.navigation;
        }
        return latest;
      };

      const commitPatch = () => ({
        navigation: navigationForCommit(),
        spineTotal: options.spineTotal,
        upNextPlayNextCount: resolveUpNextPlayNextCount(),
        audibleSourceZone: options.audibleSourceZone,
      });
      const commitEffects = (extra?: { armAutoplay?: boolean; bumpPlaybackToken?: boolean }) => ({
        ...extra,
        navigationScope,
      });

      const cachedFull = resolveFullTrack(playbackCacheRef.current, queueTrack);
      if (isPlayableTrack(cachedFull)) {
        if (!isLatestNavigation()) {
          return false;
        }
        if (
          !commitNavigation(
            navigationEpoch,
            { ...commitPatch(), track: cachedFull },
            appliedSynchronously
              ? { navigationScope }
              : commitEffects({ armAutoplay: true, bumpPlaybackToken: true }),
          )
        ) {
          return false;
        }
        void hydrateAround(queueTrack.id).catch((error) => {
          console.error("Background track hydration failed:", error);
          toast({
            title: "Playback failed",
            description: "Could not refresh track data. Check your connection and try again.",
            variant: "destructive",
          });
        });
        return true;
      }

      const fullTrack = await resolvePlayableTrack(queueTrack);
      if (!isLatestNavigation()) {
        return false;
      }
      if (!fullTrack) {
        if (isLatestNavigation()) {
          wantsAutoPlayRef.current = false;
        }
        return false;
      }

      return commitNavigation(
        navigationEpoch,
        { ...commitPatch(), track: fullTrack },
        appliedSynchronously
          ? { navigationScope }
          : commitEffects({ armAutoplay: true, bumpPlaybackToken: true }),
      );
    },
    [commitNavigation, hydrateAround, resolvePlayableTrack, playbackCacheRef],
  );

  const playTrack = useCallback(
    async (track: Track, context: PlaylistContext, index?: number) => {
      if (roomSpeakerRef.current) return;
      if (!isPlayableTrack(track)) return;

      await startSpinePlayback(track, context, index);
    },
    [startSpinePlayback],
  );

  const playPlaylist = useCallback(
    (tracks: Track[], context: PlaylistContext, startIndex: number = 0) => {
      if (roomSpeakerRef.current) return;
      noteUserQueueMutation();
      const navigationEpoch = ++queueJumpEpochRef.current;
      setIsLoadingNext(true);
      try {
        const playableTracks = tracks.filter(isPlayableTrack);
        if (playableTracks.length === 0) return;

        const requestedTrack = tracks[startIndex];
        let startTrack: Track | undefined;
        if (requestedTrack && isPlayableTrack(requestedTrack)) {
          startTrack = requestedTrack;
        } else {
          startTrack =
            tracks.slice(startIndex).find(isPlayableTrack) ?? tracks.find(isPlayableTrack);
        }
        if (!startTrack) return;

        const needsQueueReset = Boolean(playContext && !isSamePlayContext(playContext, context));

        const loadedSpine = playableTracks.map(queueTrackFromFullTrack);
        const order = buildShuffledOrder(loadedSpine.length);

        for (const track of playableTracks) {
          playbackCacheRef.current.set(track);
        }
        setPlaybackCacheReader(playbackCacheRef.current.reader());

        const startSpinePosition = order.findIndex(
          (index) => loadedSpine[index]?.id === startTrack.id,
        );

        const startSpinePositionResolved = startSpinePosition >= 0 ? startSpinePosition : 0;
        const navigationAfterPlaylist: QueueNavigationState = {
          upNext: [],
          spine: loadedSpine,
          spineOrder: order,
          spinePosition: startSpinePositionResolved,
          loopMode: "off",
        };

        commitNavigation(
          navigationEpoch,
          {
            navigation: navigationAfterPlaylist,
            track: startTrack,
            spineTotal: loadedSpine.length,
            upNextPlayNextCount: 0,
            playContext: context,
            isPlayerVisible: true,
            audibleSourceZone: "spine",
          },
          {
            armAutoplay: true,
            bumpPlaybackToken: true,
            resetQueue: needsQueueReset,
            navigationScope: "full",
          },
        );

        void hydrateAround(startTrack.id, navigationAfterPlaylist).catch((error) => {
          console.error("Playlist hydration failed:", error);
          toast({
            title: "Playback failed",
            description: "Could not load upcoming tracks. Check your connection and try again.",
            variant: "destructive",
          });
        });
      } finally {
        setIsLoadingNext(false);
      }
    },
    [
      buildShuffledOrder,
      commitNavigation,
      hydrateAround,
      noteUserQueueMutation,
      playContext,
      playbackCacheRef,
    ],
  );

  const playContextSpine = useCallback(
    async (context: PlaylistContext) => {
      if (roomSpeakerRef.current) return;
      const navigationEpoch = ++queueJumpEpochRef.current;
      const fetchEpoch = ++playlistFetchEpochRef.current;
      setIsLoadingNext(true);
      try {
        const loadedSpine = await loadSpineForContext(context);
        if (fetchEpoch !== playlistFetchEpochRef.current) return;
        if (loadedSpine.tracks.length === 0) return;

        const order = buildShuffledOrder(loadedSpine.tracks.length);
        const firstQueueTrack = loadedSpine.tracks[order[0] ?? 0];
        if (!firstQueueTrack) return;

        await hydrateAround(firstQueueTrack.id);
        if (fetchEpoch !== playlistFetchEpochRef.current) return;
        const fullTrack = resolveFullTrack(playbackCacheRef.current, firstQueueTrack);
        if (!isPlayableTrack(fullTrack)) return;

        noteUserQueueMutation();

        const needsQueueReset = !isSamePlayContext(playContext, context);

        const navigationAfterSpine: QueueNavigationState = {
          upNext: [],
          spine: loadedSpine.tracks,
          spineOrder: order,
          spinePosition: 0,
          loopMode: "off",
        };

        commitNavigation(
          navigationEpoch,
          {
            navigation: navigationAfterSpine,
            track: fullTrack,
            spineTotal: loadedSpine.total,
            upNextPlayNextCount: 0,
            playContext: context,
            isPlayerVisible: true,
            audibleSourceZone: "spine",
          },
          {
            armAutoplay: true,
            bumpPlaybackToken: true,
            resetQueue: needsQueueReset,
            navigationScope: "full",
          },
        );
      } finally {
        if (fetchEpoch === playlistFetchEpochRef.current) {
          setIsLoadingNext(false);
        }
      }
    },
    [
      buildShuffledOrder,
      commitNavigation,
      hydrateAround,
      loadSpineForContext,
      noteUserQueueMutation,
      playContext,
      playbackCacheRef,
    ],
  );

  const playLibrary = useCallback(
    async (sort: LibrarySortOption = DEFAULT_LIBRARY_SORT) => {
      await playContextSpine({
        type: "library",
        librarySort: librarySortOrDefault(sort),
      });
    },
    [playContextSpine],
  );

  const playUserPlaylist = useCallback(
    async (playlistId: string, sort: PlaylistTrackSortOption = "custom") => {
      await playContextSpine({
        type: "playlist",
        playlistId,
        sort: playlistSortOrCustom(sort),
      });
    },
    [playContextSpine],
  );

  const addTrackToPlaylist = useCallback(
    (track: Track, position: "next" | "upNext" | "end" = "end") => {
      if (roomSpeakerRef.current) return;
      if (!isPlayableTrack(track)) return;

      noteUserQueueMutation();

      const queueTrack = queueTrackFromFullTrack(track);
      rememberTrack(track);

      if (position === "next") {
        const nextCount = upNextPlayNextCountRef.current + 1;
        upNextPlayNextCountRef.current = nextCount;
        playNextFrontInsertsRef.current += 1;
        setUpNextPlayNextCount(nextCount);
        setUpNext((prev) => {
          const next = [...prev];
          next.splice(0, 0, queueTrack);
          return next;
        });
        return;
      }

      if (position === "upNext") {
        setUpNext((prev) => [...prev, queueTrack]);
        return;
      }

      setSpine((prev) => [...prev, queueTrack]);
      setSpineOrder((prev) => [...prev, prev.length]);
      setSpineTotal((total) => total + 1);
    },
    [noteUserQueueMutation, rememberTrack],
  );

  const openPlayerWithoutAutoplay = useCallback(() => {
    wantsAutoPlayRef.current = false;
    setIsPlayerVisible(true);
  }, []);

  const isWarmPlayback = isPlayerVisible && currentTrack !== null;

  const removeTrackFromPlaylist = useCallback(
    (target: QueueTarget) => {
      if (roomSpeakerRef.current) return;
      const navigationEpoch = ++queueJumpEpochRef.current;
      const playNextCountAtStart = upNextPlayNextCountRef.current;

      if (target.zone === "upNext") {
        const latest = navigationStateRef.current;
        const nextUpNext = latest.upNext.filter((_, itemIndex) => itemIndex !== target.index);
        const nextPlayNextCount =
          target.index < playNextCountAtStart
            ? Math.max(0, playNextCountAtStart - 1)
            : playNextCountAtStart;
        commitNavigation(
          navigationEpoch,
          {
            navigation: { ...latest, upNext: nextUpNext },
            upNextPlayNextCount: nextPlayNextCount,
          },
          { navigationScope: "position" },
        );
        return;
      }

      const orderIndex = target.index;
      const result = removeSpineAtOrderIndex(navigationStateRef.current, orderIndex);
      if (!result) return;

      const playNextDiscard =
        result.consumedUpNextIndex !== null && result.consumedUpNextIndex < playNextCountAtStart
          ? 1
          : 0;
      const nextPlayNextCount =
        playNextDiscard > 0
          ? Math.max(0, playNextCountAtStart - playNextDiscard)
          : playNextCountAtStart;

      // Play next front-inserts without bumping the navigation epoch, so the Up
      // Next row consumed at start (index 0) may have shifted by commit time.
      // Drop the spine row against the latest state, then consume the
      // successor by id rather than re-consuming whatever is now at index 0.
      const consumedUpNextTrackId =
        result.consumedUpNextIndex !== null ? (result.playTrack?.id ?? null) : null;
      const applySpineRemoval = (latest: QueueNavigationState): QueueNavigationState => {
        if (consumedUpNextTrackId === null) {
          const removed = removeSpineAtOrderIndex(latest, orderIndex);
          return removed?.state ?? latest;
        }
        const spineOnly = removeSpineAtOrderIndex({ ...latest, upNext: [] }, orderIndex);
        if (!spineOnly) return latest;
        const successorIndex = latest.upNext.findIndex(
          (track) => track.id === consumedUpNextTrackId,
        );
        return advanceAfterPlay(
          { ...spineOnly.state, upNext: latest.upNext },
          { zone: "upNext", index: successorIndex >= 0 ? successorIndex : 0 },
        );
      };

      if (!result.removedCurrent) {
        const latest = navigationStateRef.current;
        const fresh = removeSpineAtOrderIndex(latest, orderIndex);
        if (!fresh) return;
        commitNavigation(
          navigationEpoch,
          {
            navigation: fresh.state,
            spineTotal: Math.max(0, spineTotal - 1),
            upNextPlayNextCount: nextPlayNextCount,
          },
          { navigationScope: "full" },
        );
        return;
      }

      if (result.playTrack) {
        void playResolvedTrack(result.playTrack, {
          navigationEpoch,
          applyNavigation: applySpineRemoval,
          spineTotal: Math.max(0, spineTotal - 1),
          playNextCountDiscard: playNextDiscard > 0 ? playNextDiscard : undefined,
          navigationScope: "full",
          audibleSourceZone: result.consumedUpNextIndex !== null ? "upNext" : "spine",
        });
        return;
      }

      commitNavigation(
        navigationEpoch,
        {
          navigation: applySpineRemoval(navigationStateRef.current),
          track: null,
          spineTotal: Math.max(0, spineTotal - 1),
          upNextPlayNextCount: nextPlayNextCount,
        },
        { navigationScope: "full" },
      );
    },
    [commitNavigation, playResolvedTrack, spineTotal],
  );

  const removeCurrentFromQueue = useCallback(() => {
    if (roomSpeakerRef.current) return;
    if (!currentTrack) return;

    const sourceZone = audibleSourceZoneRef.current;
    if (sourceZone === "upNext") {
      const upNextIndex = upNext.findIndex((track) => track.id === currentTrack.id);
      if (upNextIndex >= 0) {
        removeTrackFromPlaylist({ zone: "upNext", index: upNextIndex });
        return;
      }
    } else if (sourceZone === "spine") {
      if (findSpinePositionForTrackId(navigationState, currentTrack.id) === spinePosition) {
        removeTrackFromPlaylist({ zone: "spine", index: spinePosition });
        return;
      }
    }

    const navigationEpoch = ++queueJumpEpochRef.current;
    const playNextCountAtStart = upNextPlayNextCountRef.current;
    const nextTarget = resolveNextTrack(navigationState);
    if (nextTarget) {
      const queueTrack = getTrackAtTarget(navigationState, nextTarget);
      if (!queueTrack) return;

      const successorTrackId = queueTrack.id;
      const playNextDiscard =
        nextTarget.zone === "upNext" && nextTarget.index < playNextCountAtStart ? 1 : 0;

      void playResolvedTrack(queueTrack, {
        navigationEpoch,
        applyNavigation: (latest) => {
          if (nextTarget.zone === "upNext") {
            const successorIndex = latest.upNext.findIndex(
              (track) => track.id === successorTrackId,
            );
            if (successorIndex >= 0) {
              return advanceAfterPlay(latest, { zone: "upNext", index: successorIndex });
            }
          }
          return advanceAfterPlay(latest, nextTarget);
        },
        playNextCountDiscard: playNextDiscard > 0 ? playNextDiscard : undefined,
        navigationScope: "position",
        audibleSourceZone: nextTarget.zone,
      });
      return;
    }

    commitNavigation(
      navigationEpoch,
      {
        navigation: navigationState,
        track: null,
      },
      { navigationScope: "position" },
    );
  }, [
    commitNavigation,
    currentTrack,
    navigationState,
    playResolvedTrack,
    removeTrackFromPlaylist,
    spinePosition,
    upNext,
  ]);

  // A closed player keeps its queue, so it still counts: Play next adds to it and reopens it.
  const activeQueueSession =
    currentTrack !== null ||
    upNext.length > 0 ||
    getTrackAtTarget(navigationState, { zone: "spine", index: spinePosition }) !== null;

  const playNextTrack = useCallback(
    (track: Track) => {
      if (roomSpeakerRef.current) return;
      if (!isPlayableTrack(track)) return;

      noteUserQueueMutation();

      if (activeQueueSession) {
        addTrackToPlaylist(track, "next");
        if (!isPlayerVisible) openPlayerWithoutAutoplay();
        return;
      }

      rememberTrack(track);
      wantsAutoPlayRef.current = false;
      audibleSourceZoneRef.current = null;
      setAudibleSourceZone(null);
      setCurrentTrack(track);
      setIsPlayerVisible(true);
    },
    [
      activeQueueSession,
      addTrackToPlaylist,
      isPlayerVisible,
      noteUserQueueMutation,
      openPlayerWithoutAutoplay,
      rememberTrack,
    ],
  );

  const playNextTracks = useCallback(
    (tracks: readonly Track[]) => {
      if (roomSpeakerRef.current) return;
      const playable = tracks.filter(isPlayableTrack);
      const [first, ...rest] = playable;
      if (!first) return;

      if (activeQueueSession) {
        for (const track of [...playable].reverse()) {
          addTrackToPlaylist(track, "next");
        }
        if (!isPlayerVisible) openPlayerWithoutAutoplay();
        return;
      }

      // Idle: cue the first track as current (like single-track Play next), then
      // front-insert the rest in reverse so Up Next keeps the batch's order.
      // Calling playNextTrack again here would replace the current track, since
      // its closure still sees the idle state.
      playNextTrack(first);
      for (const track of rest.reverse()) {
        addTrackToPlaylist(track, "next");
      }
    },
    [
      activeQueueSession,
      addTrackToPlaylist,
      isPlayerVisible,
      openPlayerWithoutAutoplay,
      playNextTrack,
    ],
  );

  const addToUpNext = useCallback(
    (track: Track) => {
      if (roomSpeakerRef.current) return;
      if (!isPlayableTrack(track)) return;

      addTrackToPlaylist(track, "upNext");

      if (!isWarmPlayback) {
        openPlayerWithoutAutoplay();
      }
    },
    [addTrackToPlaylist, isWarmPlayback, openPlayerWithoutAutoplay],
  );

  const addToQueue = useCallback(
    (track: Track) => {
      if (roomSpeakerRef.current) return;
      if (!isPlayableTrack(track)) return;

      addTrackToPlaylist(track, "end");

      if (!isWarmPlayback) {
        openPlayerWithoutAutoplay();
      }
    },
    [addTrackToPlaylist, isWarmPlayback, openPlayerWithoutAutoplay],
  );

  const addToCurrentPlaylist = useCallback(
    (track: Track) => {
      addToUpNext(track);
    },
    [addToUpNext],
  );

  const jumpToQueueTrack = useCallback(
    (
      target: QueueTarget,
      options: {
        noteMutation: boolean;
        computeNextState: (
          state: QueueNavigationState,
          target: QueueTarget,
        ) => QueueNavigationState;
        discardPlayNextCount: (target: QueueTarget, playNextCount: number) => number;
        /** When computeNextState drops through the skipped index in one step (jump). */
        playNextPrefixRemovedOnSkip?: (target: QueueTarget, playNextCount: number) => number;
      },
    ) => {
      if (roomSpeakerRef.current) return;
      const queueTrack = getTrackAtTarget(navigationState, target);
      if (!queueTrack) return;

      if (options.noteMutation) {
        noteUserQueueMutation();
      }

      const jumpEpoch = ++queueJumpEpochRef.current;

      // Try to get the prefetched URL synchronously. If it exists, we can apply
      // it and call play() within the user gesture, satisfying autoplay policy.
      const cachedUrl = peekCachedPlaybackUrl(queueTrack.id);
      let appliedSynchronously = false;

      if (cachedUrl && unlockAutoplayRef.current) {
        // Apply the prefetched source and play synchronously within the gesture
        appliedSynchronously = unlockAutoplayRef.current(queueTrack.id, cachedUrl);
      }

      if (!appliedSynchronously) {
        // No cached URL or sync application failed - set autoplay intent for async flow
        wantsAutoPlayRef.current = true;
      }

      // Resolve the full track and update queue state. Even if we played synchronously,
      // we still need the full track metadata for the UI.
      const initialUpNextLength = navigationState.upNext.length;
      const frontInsertsAtStart = playNextFrontInsertsRef.current;

      void (async () => {
        let workingState = navigationState;
        let attemptTarget: QueueTarget | null = target;
        let fullTrack: FullTrack | null = null;
        let playedTarget: QueueTarget | null = null;
        let attempts = 0;
        let skippedPlayNextPrefix = 0;
        const initialPlayNextCount = upNextPlayNextCountRef.current;

        while (attemptTarget && attempts < PLAYBACK_SPINE_SKIP_MAX) {
          attempts += 1;
          const candidate = getTrackAtTarget(workingState, attemptTarget);
          if (!candidate) break;

          const hasMoreTargets =
            resolveNextTrack(options.computeNextState(workingState, attemptTarget)) !== null;
          const silent = hasMoreTargets && attempts < PLAYBACK_SPINE_SKIP_MAX;
          const resolved = await resolvePlayableTrack(candidate, { silent });
          if (resolved) {
            fullTrack = resolved;
            playedTarget = attemptTarget;
            break;
          }

          if (attemptTarget.zone === "upNext") {
            const playNextCountAtSkip = Math.max(0, initialPlayNextCount - skippedPlayNextPrefix);
            const removed =
              options.playNextPrefixRemovedOnSkip?.(attemptTarget, playNextCountAtSkip) ??
              (attemptTarget.index < playNextCountAtSkip ? 1 : 0);
            skippedPlayNextPrefix += removed;
          }

          workingState = options.computeNextState(workingState, attemptTarget);
          attemptTarget = resolveNextTrack(workingState);
        }

        if (!fullTrack || !playedTarget) {
          if (jumpEpoch === queueJumpEpochRef.current) {
            wantsAutoPlayRef.current = false;
          }
          return;
        }

        if (jumpEpoch !== queueJumpEpochRef.current) {
          return;
        }

        const latestAtCommit = navigationStateRef.current;
        const upNextPrefixRemoved = Math.max(0, initialUpNextLength - workingState.upNext.length);
        // Play next front-inserts during the await without bumping the epoch,
        // shifting every Up Next index. Keep the newly inserted rows ahead of
        // the jump instead of letting stale indexes consume them.
        const frontInserted = Math.min(
          latestAtCommit.upNext.length,
          Math.max(0, playNextFrontInsertsRef.current - frontInsertsAtStart),
        );
        const insertedRows = latestAtCommit.upNext.slice(0, frontInserted);
        const baseState: QueueNavigationState = {
          ...latestAtCommit,
          upNext: latestAtCommit.upNext.slice(frontInserted + upNextPrefixRemoved),
        };
        const computedState = options.computeNextState(baseState, playedTarget);
        const nextState: QueueNavigationState =
          frontInserted > 0
            ? { ...computedState, upNext: [...insertedRows, ...computedState.upNext] }
            : computedState;
        // Discard is relative to the rows that existed when the jump started;
        // front-inserted play-next rows survive and keep their count.
        const effectivePlayNextCount = Math.max(
          0,
          upNextPlayNextCountRef.current - frontInserted - skippedPlayNextPrefix,
        );
        const discard =
          skippedPlayNextPrefix +
          (playedTarget.zone === "upNext"
            ? options.discardPlayNextCount(playedTarget, effectivePlayNextCount)
            : 0);
        const nextPlayNextCount =
          discard > 0 ? Math.max(0, upNextPlayNextCountRef.current - discard) : undefined;

        commitNavigation(
          jumpEpoch,
          {
            navigation: nextState,
            track: fullTrack,
            upNextPlayNextCount: nextPlayNextCount,
            isPlayerVisible: true,
            audibleSourceZone: playedTarget.zone,
          },
          {
            navigationScope: "position",
            ...(!appliedSynchronously ? { bumpPlaybackToken: true } : {}),
          },
        );
      })();
    },
    [commitNavigation, navigationState, noteUserQueueMutation, resolvePlayableTrack],
  );

  const advanceToTarget = useCallback(
    (target: QueueTarget) => {
      jumpToQueueTrack(target, {
        noteMutation: false,
        computeNextState: advanceAfterPlay,
        discardPlayNextCount: (t, playNextCount) =>
          t.zone === "upNext" && t.index < playNextCount ? 1 : 0,
      });
    },
    [jumpToQueueTrack],
  );

  const playNext = useCallback(() => {
    const target = resolveNextTrack(navigationState);
    if (!target) return;
    advanceToTarget(target);
  }, [advanceToTarget, navigationState]);

  /**
   * Jump the queue to a specific track and play it immediately.
   *
   * Spine: advance `spinePosition` to the target, dropping the skipped tracks.
   * Up Next: play the target and drop it plus everything before it, decrementing
   * the "play next" count by however many of those discarded items were play-next.
   * Loop mode is left untouched — `loop="one"` re-applies to the new current track.
   */
  const playQueueTrack = useCallback(
    (target: QueueTarget) => {
      jumpToQueueTrack(target, {
        noteMutation: true,
        computeNextState: jumpToTarget,
        discardPlayNextCount: (t, playNextCount) =>
          t.zone === "upNext" ? Math.min(t.index + 1, playNextCount) : 0,
        playNextPrefixRemovedOnSkip: (t, playNextCount) =>
          t.zone === "upNext" ? Math.min(t.index + 1, playNextCount) : 0,
      });
    },
    [jumpToQueueTrack],
  );

  const startQueuePlayback = useCallback(() => {
    if (roomSpeakerRef.current) return;
    if (currentTrack) return;

    if (upNext.length > 0) {
      advanceToTarget({ zone: "upNext", index: 0 });
      return;
    }

    const navigationEpoch = ++queueJumpEpochRef.current;
    const queueTrack = getTrackAtTarget(navigationState, {
      zone: "spine",
      index: spinePosition,
    });
    if (queueTrack) {
      void playResolvedTrack(queueTrack, { navigationEpoch, audibleSourceZone: "spine" });
    }
  }, [
    advanceToTarget,
    currentTrack,
    navigationState,
    playResolvedTrack,
    spinePosition,
    upNext.length,
  ]);

  const playPrevious = useCallback(() => {
    if (roomSpeakerRef.current) return;
    const target = resolvePreviousTrack(navigationState, {
      audibleIsSpineHead: currentTrack === null || audibleSourceZone === "spine",
    });
    if (!target) return;

    const queueTrack = getTrackAtTarget(navigationState, target);
    if (!queueTrack) return;

    const jumpEpoch = ++queueJumpEpochRef.current;

    void playResolvedTrack(queueTrack, {
      navigationEpoch: jumpEpoch,
      navigation: { ...navigationState, spinePosition: target.index },
      navigationScope: "spine-position",
      audibleSourceZone: "spine",
    });
  }, [audibleSourceZone, navigationState, playResolvedTrack, currentTrack]);

  const toggleLoop = useCallback(() => {
    setLoopMode((prev) => {
      switch (prev) {
        case "off":
          return "all";
        case "all":
          return "one";
        case "one":
          return "off";
        default:
          return "off";
      }
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    if (shuffleSeed === null) {
      // Shuffle ON: mint a fresh seed and reshuffle from the current position,
      // so the identical permutation can be regenerated on restore.
      const seed = generateShuffleSeed();
      setShuffleSeed(seed);
      setSpineOrder((order) =>
        reshuffleFromCurrent(
          order.length === spine.length ? order : createShuffledOrder(spine.length, false),
          spinePosition,
          seed,
        ),
      );
    } else {
      // Shuffle OFF: restore identity order and drop the seed.
      setShuffleSeed(null);
      const currentSpineIndex = spineOrder[spinePosition];
      const identityOrder = createShuffledOrder(spine.length, false);
      setSpineOrder(identityOrder);
      if (currentSpineIndex !== undefined) {
        setSpinePosition(currentSpineIndex);
      }
    }
  }, [shuffleSeed, spine.length, spineOrder, spinePosition]);

  // Empties the player: leaving room speaker with no personal queue to go back to.
  const clearPlayer = useCallback(() => {
    if (roomSpeakerRef.current) return;
    revokeExternalMasterRef.current?.();
    playlistFetchEpochRef.current += 1;
    queueJumpEpochRef.current += 1;
    wantsAutoPlayRef.current = false;
    setIsPlayerVisible(false);
    setCurrentTrack(null);
    resetQueueState();
    setPlayContext(null);
  }, [resetQueueState]);

  // Closing pauses and hides the player but keeps the current track, queue, play context and
  // audio position (and so the saved PlayerState): reopening offers the same track, paused.
  const closePlayer = useCallback(() => {
    if (roomSpeakerRef.current) return;
    revokeExternalMasterRef.current?.();
    playlistFetchEpochRef.current += 1;
    queueJumpEpochRef.current += 1;
    wantsAutoPlayRef.current = false;
    // A track still loading when the player closes must not start playing hidden.
    holdPausedRef.current = true;
    pausePlaybackRef.current?.();
    setIsPlayerVisible(false);
  }, []);

  const hasQueuedPlayback =
    upNext.length > 0 ||
    getTrackAtTarget(navigationState, { zone: "spine", index: spinePosition }) !== null;
  const hasNext = hasNextTrack(navigationState);
  const hasPrevious = hasPreviousTrack(navigationState, {
    audibleIsSpineHead: currentTrack === null || audibleSourceZone === "spine",
  });

  const currentTrackId = currentTrack?.id;

  // Room Speaker audio comes from the speaker grant. Queue auto-cache and
  // personal URL prefetch both hit `/resources/audio/:id`, which 403s when the
  // speaker's user has no personal grant for a catalog track. Stay skipped
  // through the handoff while personal PlayerState persistence is suspended.
  const skipPersonalAudioFetch = useCallback(
    () => roomSpeakerRef.current !== null || persistenceSuspendedRef.current,
    [],
  );

  useEffect(() => {
    if (!isPlayerVisible || !currentTrackId || isOfflineEnvironment()) return;
    // The state says when to look again. The refs behind `skipPersonalAudioFetch` move before
    // the state renders, and are what the async steps below check again.
    if (roomSpeaker || persistenceSuspended || skipPersonalAudioFetch()) return;
    if (!isQueueCacheEnabled(userId ?? "")) return;

    const storage = getOfflineStorage();

    void (async () => {
      try {
        await hydrateAround(currentTrackId);
      } catch {
        // Best-effort prefetch; play path surfaces hydration errors to the user.
        return;
      }
      if (skipPersonalAudioFetch()) return;
      const ids = collectHydrationIds(navigationState, currentTrackId);

      for (const id of ids) {
        if (skipPersonalAudioFetch()) return;
        const queueTrack = playbackCacheRef.current.get(id);
        if (!queueTrack || !isPlayableTrack(queueTrack)) continue;
        try {
          await storage.cacheQueueTrack(queueTrack);
        } catch (error) {
          console.warn("Queue auto-cache failed:", error);
        }
      }
    })();
  }, [
    currentTrackId,
    hydrateAround,
    isPlayerVisible,
    navigationState,
    persistenceSuspended,
    roomSpeaker,
    skipPersonalAudioFetch,
    userId,
    playbackCacheRef,
  ]);

  const restoreQueueFromServerRef = useRef<
    ((saved: PlayerStateData, options?: { keepHidden?: boolean }) => Promise<void>) | null
  >(null);

  const suspendPersonalPersistence = useCallback(() => {
    persistenceSuspendedRef.current = true;
    setPersistenceSuspended(true);
  }, []);

  const evictRoomSpeakerHydrationStubs = useCallback(async () => {
    const evicted = playbackCacheRef.current.evictRoomSpeakerStubs();
    if (evicted.length === 0) return;
    clearDisplayHydrationLatch(evicted);
    setPlaybackCacheReader(playbackCacheRef.current.reader());
  }, [clearDisplayHydrationLatch, playbackCacheRef]);

  const resumePersonalPersistence = useCallback(() => {
    // Leave persistence suspended until the personal snapshot is applied.
    // Clearing it here would let this render's room queue be saved as PlayerState.
    roomSpeakerRef.current = null;
    roomQueueSignatureRef.current = null;
    roomTrackIdRef.current = null;
    roomOnEndedRef.current = null;
    setRoomSpeaker(null);
    setRoomPlayback(null);
    void evictRoomSpeakerHydrationStubs();
  }, [evictRoomSpeakerHydrationStubs]);

  const releasePersonalPersistence = useCallback(() => {
    queueMicrotask(() => {
      persistenceSuspendedRef.current = false;
      setPersistenceSuspended(false);
    });
  }, []);

  const getPersonalPlayerSnapshot = useCallback((): PlayerStateData => {
    return { ...playerStateRef.current };
  }, []);

  const restorePersonalPlayerSnapshot = useCallback(
    async (snapshot: PlayerStateData, wasVisible: boolean) => {
      setRoomSpeaker(null);
      roomOnEndedRef.current = null;
      roomSpeakerRef.current = null;
      roomQueueSignatureRef.current = null;
      roomTrackIdRef.current = null;
      // roomPlayEventTargetRef stays set until restore completes so play events
      // still route to the room while room audio may be playing.
      try {
        const evicted = playbackCacheRef.current.evictRoomSpeakerStubs();
        if (evicted.length > 0) {
          clearDisplayHydrationLatch(evicted);
          setPlaybackCacheReader(playbackCacheRef.current.reader());
          try {
            await hydratePlaybackCacheInBatches(playbackCacheRef.current, evicted);
            setPlaybackCacheReader(playbackCacheRef.current.reader());
          } catch (error) {
            console.error("Failed to refetch tracks after leaving room speaker:", error);
          }
        }
        let nextSnapshot = hasPersistableQueue(snapshot)
          ? snapshot
          : deferredPersonalRestoreRef.current;
        if (!nextSnapshot || !hasPersistableQueue(nextSnapshot)) {
          try {
            nextSnapshot = (await fetchPlayerState()) ?? nextSnapshot;
          } catch {
            // Keep the empty snapshot; close the player below.
          }
        }
        const nextVisible = wasVisible || hasPersistableQueue(nextSnapshot ?? snapshot);
        if (!nextSnapshot || !nextVisible || !hasPersistableQueue(nextSnapshot)) {
          clearPlayer();
          return;
        }
        allowRestoreWhileSuspendedRef.current = true;
        // A player closed before speaker mode kept its queue: bring it back, still closed.
        const closedBeforeSpeaker = !wasVisible && hasPersistableQueue(snapshot);
        await restoreQueueFromServerRef.current?.(nextSnapshot, {
          keepHidden: closedBeforeSpeaker,
        });
        deferredPersonalRestoreRef.current = null;
        if (userId) {
          onlineRestoredForUserIdRef.current = userId;
          setOnlineRestoredForUserId(userId);
        }
      } finally {
        allowRestoreWhileSuspendedRef.current = false;
        roomPlayEventTargetRef.current = null;
        if (!roomSpeakerRef.current) {
          releasePersonalPersistence();
        }
      }
    },
    [clearDisplayHydrationLatch, clearPlayer, releasePersonalPersistence, userId, playbackCacheRef],
  );

  const syncRoomSpeakerQueue = useCallback(
    (options: {
      roomId: string;
      code: string;
      nowPlaying: Track | null;
      upcoming: Track[];
      onEnded?: () => void;
      autoplay?: boolean;
    }) => {
      roomOnEndedRef.current = options.onEnded ?? null;
      const signature = `${options.code}|${options.nowPlaying?.id ?? ""}|${options.upcoming
        .map((track) => track.id)
        .join(",")}`;
      if (roomQueueSignatureRef.current === signature) return;

      roomQueueSignatureRef.current = signature;
      // Becoming a speaker takes video sound back before room playback starts (AD-7).
      revokeExternalMasterRef.current?.();
      const speaker = { roomId: options.roomId, code: options.code };
      roomSpeakerRef.current = speaker;
      roomPlayEventTargetRef.current = speaker;
      setRoomSpeaker(speaker);

      setPlayContext(null);
      setShuffleSeed(null);
      setSpine([]);
      setSpineOrder([]);
      setSpinePosition(0);
      setSpineTotal(0);
      setUpNextPlayNextCount(0);
      upNextPlayNextCountRef.current = 0;
      setUpNext(options.upcoming.map(queueTrackFromFullTrack));

      for (const track of [options.nowPlaying, ...options.upcoming]) {
        if (track && isPlayableTrack(track)) {
          playbackCacheRef.current.set(track);
        }
      }
      setPlaybackCacheReader(playbackCacheRef.current.reader());

      const nextId = options.nowPlaying?.id ?? null;
      roomTrackIdRef.current = nextId;
      // Room playback does not use the personal autoplay token. That path
      // stacks a toast, an inline error, and the autoplay dialog when the
      // browser blocks play(). setRoomPlaybackPlaying asks the media element
      // to play; the element reports whether audio actually started.
      wantsAutoPlayRef.current = false;

      if (!options.nowPlaying) {
        setCurrentTrack(null);
        setIsPlayerVisible(false);
        return;
      }

      setCurrentTrack(options.nowPlaying);
      setIsPlayerVisible(true);
    },
    [playbackCacheRef],
  );

  const playRoomSpeakerTrack = useCallback(
    (track: Track, options: { roomId: string; code: string; onEnded?: () => void }) => {
      syncRoomSpeakerQueue({
        roomId: options.roomId,
        code: options.code,
        nowPlaying: track,
        upcoming: [],
        onEnded: options.onEnded,
      });
    },
    [syncRoomSpeakerQueue],
  );

  const setRoomPlaybackPlaying = useCallback((playing: boolean) => {
    setRoomPlayback({ playing });
  }, []);

  const notifyRoomAutoplayOutcome = useCallback((outcome: RoomAutoplayOutcome) => {
    const next = roomStateAfterAutoplay(outcome);
    if (!next.isPlaying) {
      // Not a command from the room: a room already paused stays as it is.
      setRoomPlayback((current) => (current?.playing === false ? current : { playing: false }));
    }
    for (const listener of roomAutoplayListenersRef.current) {
      listener(outcome);
    }
  }, []);

  const subscribeRoomAutoplay = useCallback((listener: (outcome: RoomAutoplayOutcome) => void) => {
    roomAutoplayListenersRef.current.add(listener);
    return () => {
      roomAutoplayListenersRef.current.delete(listener);
    };
  }, []);

  const handleRoomSpeakerEnded = useCallback(() => {
    roomOnEndedRef.current?.();
  }, []);

  // A standalone watch shows the player bar even with an empty queue (AD-8).
  const playerVisible = isPlayerVisible || standaloneWatching;

  const contextValue = useMemo(
    () => ({
      currentTrack,
      isPlayerVisible: playerVisible,
      playlist,
      upNext: upNextView,
      upNextPlayNextCount,
      spine: spineView,
      spineTotal,
      spinePosition,
      audibleSourceZone,
      queueNavigationState: navigationState,
      currentIndex,
      playContext,
      loopMode,
      isShuffleEnabled,
      playTrack,
      playPlaylist,
      playLibrary,
      playUserPlaylist,
      playNext,
      playPrevious,
      toggleLoop,
      toggleShuffle,
      closePlayer,
      startQueuePlayback,
      hasQueuedPlayback,
      hasNext,
      hasPrevious,
      isLoadingNext,
      isPlaying,
      isBuffering,
      pauseTrack,
      resumeTrack,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      removeCurrentFromQueue,
      playNextTrack,
      playNextTracks,
      addToUpNext,
      addToQueue,
      playQueueTrack,
      hydrateTracksForDisplay,
      addToCurrentPlaylist,
      suspendPersonalPersistence,
      resumePersonalPersistence,
      getPersonalPlayerSnapshot,
      restorePersonalPlayerSnapshot,
      syncRoomSpeakerQueue,
      playRoomSpeakerTrack,
      setRoomPlaybackPlaying,
      subscribeRoomAutoplay,
      roomSpeaker,
      roomTransportRef,
      audioElementRef,
      heardSource,
      claimExternalMaster,
    }),
    [
      currentTrack,
      playerVisible,
      playlist,
      upNextView,
      upNextPlayNextCount,
      spineView,
      spineTotal,
      spinePosition,
      audibleSourceZone,
      navigationState,
      currentIndex,
      playContext,
      loopMode,
      isShuffleEnabled,
      playTrack,
      playPlaylist,
      playLibrary,
      playUserPlaylist,
      playNext,
      playPrevious,
      toggleLoop,
      toggleShuffle,
      closePlayer,
      startQueuePlayback,
      hasQueuedPlayback,
      hasNext,
      hasPrevious,
      isLoadingNext,
      isPlaying,
      isBuffering,
      pauseTrack,
      resumeTrack,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      removeCurrentFromQueue,
      playNextTrack,
      playNextTracks,
      addToUpNext,
      addToQueue,
      playQueueTrack,
      hydrateTracksForDisplay,
      addToCurrentPlaylist,
      suspendPersonalPersistence,
      resumePersonalPersistence,
      getPersonalPlayerSnapshot,
      restorePersonalPlayerSnapshot,
      syncRoomSpeakerQueue,
      playRoomSpeakerTrack,
      setRoomPlaybackPlaying,
      subscribeRoomAutoplay,
      roomSpeaker,
      roomTransportRef,
      audioElementRef,
      heardSource,
      claimExternalMaster,
    ],
  );

  // Prefetch the next track's presigned URL while the current one plays so the
  // auto-advance transition needs no network round-trip. On a locked screen the
  // page is hidden and background fetches are throttled, so resolving the URL
  // at transition time is what makes the next track stall/silent.
  useEffect(() => {
    if (!currentTrackId || isOfflineEnvironment()) return;
    // The state says when to look again; the refs behind `skipPersonalAudioFetch` move before
    // the state renders.
    if (roomSpeaker || persistenceSuspended || skipPersonalAudioFetch()) return;
    const nextTarget = resolveNextTrack(navigationState);
    if (!nextTarget) return;
    const nextQueueTrack = getTrackAtTarget(navigationState, nextTarget);
    if (nextQueueTrack) {
      prefetchPlaybackAudioUrl(nextQueueTrack.id);
    }
  }, [currentTrackId, navigationState, persistenceSuspended, roomSpeaker, skipPersonalAudioFetch]);

  // Rebuild the restored queue from a saved `PlayerState`: re-derive the spine
  // from the play context, replay Up Next + position on top, and leave the
  // player paused (restore-and-wait — no autoplay).
  const restoreQueueFromServer = useCallback(
    async (rawSaved: PlayerStateData, options?: { keepHidden?: boolean }) => {
      const zoneUnknown = isAudibleSourceZoneUnknown(rawSaved.audibleSourceZone);
      const saved = withPlayerStateDefaults(rawSaved);
      const epoch = restoreEpochRef.current;
      const shouldAbortRestore = () =>
        userMutatedQueueRef.current ||
        roomSpeakerRef.current !== null ||
        (persistenceSuspendedRef.current && !allowRestoreWhileSuspendedRef.current) ||
        epoch !== restoreEpochRef.current;

      if (shouldAbortRestore()) return;

      const context = playlistContextFromJson(saved.playContext);

      // Resolve the current track + Up Next ids to full tracks via the playback
      // batch endpoint, which enforces the user's library access and therefore
      // drops tracks removed since the last session.
      const idsToResolve = [
        ...(saved.currentTrackId ? [saved.currentTrackId] : []),
        ...saved.upNextIds,
      ];
      if (idsToResolve.length > 0) {
        try {
          await hydratePlaybackCacheInBatches(playbackCacheRef.current, idsToResolve);
        } catch (error) {
          console.error("Failed to resolve player state tracks:", error);
        }
      }
      if (shouldAbortRestore()) return;

      const byId = new Map<string, FullTrack>();
      for (const id of idsToResolve) {
        const track = playbackCacheRef.current.get(id);
        if (track) byId.set(id, track);
      }

      // Re-derive the spine from the play context (never snapshotted).
      let spineTracks: QueueTrack[] = [];
      let total = 0;
      if (context) {
        const loaded = await loadSpineForContext(context);
        spineTracks = loaded.tracks;
        total = loaded.total;
      }
      if (shouldAbortRestore()) return;

      const resolvedUpNext = saved.upNextIds
        .map((id) => byId.get(id))
        .filter((track): track is FullTrack => track !== undefined)
        .map(queueTrackFromFullTrack);

      const restoredPlayNextCount = clampUpNextPlayNextCountOnRestore(
        saved.upNextIds,
        resolvedUpNext.map((track) => track.id),
        saved.upNextPlayNextCount,
      );

      const order = createShuffledOrder(
        spineTracks.length,
        saved.shuffleSeed !== null,
        saved.shuffleSeed ?? undefined,
      );

      // Claim the queue before writing so a concurrent offline restore cannot
      // apply a truncated snapshot after these setStates.
      onlineRestoreAppliedRef.current = true;

      setPlayContext(context);
      setLoopMode(saved.loopMode);
      setShuffleSeed(saved.shuffleSeed);
      setUpNext(resolvedUpNext);
      setUpNextPlayNextCount(restoredPlayNextCount);
      upNextPlayNextCountRef.current = restoredPlayNextCount;
      setSpine(spineTracks);
      setSpineTotal(total);
      setSpineOrder(order);
      setSpinePosition(saved.spinePosition);

      const currentFullTrack = saved.currentTrackId
        ? (byId.get(saved.currentTrackId) ?? null)
        : null;

      let spinePositionForPersist = saved.spinePosition;
      if (currentFullTrack && isPlayableTrack(currentFullTrack)) {
        const inferred = inferAudibleSourceForRestore(
          zoneUnknown,
          saved.audibleSourceZone,
          saved.spinePosition,
          {
            upNext: resolvedUpNext,
            spine: spineTracks,
            spineOrder: order,
            spinePosition: saved.spinePosition,
            loopMode: saved.loopMode,
          },
          currentFullTrack.id,
          resolvedUpNext.map((track) => track.id),
        );
        spinePositionForPersist = inferred.spinePosition;
        if (inferred.spinePosition !== saved.spinePosition) {
          setSpinePosition(inferred.spinePosition);
        }
        if (inferred.audibleSourceZone !== null) {
          audibleSourceZoneRef.current = inferred.audibleSourceZone;
          setAudibleSourceZone(inferred.audibleSourceZone);
        } else {
          audibleSourceZoneRef.current = null;
          setAudibleSourceZone(null);
        }

        holdPausedRef.current = true;
        setCurrentTrack(currentFullTrack);
        setPlaybackCacheReader(playbackCacheRef.current.reader());
      }

      // Unload flush can run before the playerStateRef mirror effect; sync now so
      // pagehide never persists an empty Up Next after a multi-batch restore.
      playerStateRef.current = {
        playContext: playContextToJson(context),
        currentTrackId: currentFullTrack?.id ?? saved.currentTrackId,
        upNextIds: resolvedUpNext.map((track) => track.id),
        shuffleSeed: saved.shuffleSeed,
        loopMode: saved.loopMode,
        spinePosition: spinePositionForPersist,
        audibleSourceZone: audibleSourceZoneRef.current,
        upNextPlayNextCount: restoredPlayNextCount,
      };

      // Restore-and-wait: show the player paused, never auto-play.
      wantsAutoPlayRef.current = false;
      if (options?.keepHidden) {
        setIsPlayerVisible(false);
      } else if (currentFullTrack || resolvedUpNext.length > 0 || spineTracks.length > 0) {
        setIsPlayerVisible(true);
      }
    },
    [loadSpineForContext, playbackCacheRef],
  );

  restoreQueueFromServerRef.current = restoreQueueFromServer;

  // Offline partial restore: rebuild the current track + Up Next from the
  // locally mirrored player state, resolving only tracks that are downloaded
  // for offline playback. The spine is intentionally NOT re-derived (no network
  // round-trips); it backfills via a full online restore once the network
  // returns. A client-side spine snapshot is never cached.
  const restoreQueueOffline = useCallback(
    async (restoreUserId: string) => {
      const epoch = restoreEpochRef.current;
      const cachedRead = readCachedPlayerStateWithMeta(restoreUserId);
      if (!cachedRead) return;
      const { saved, zoneUnknown } = cachedRead;
      if (
        userMutatedQueueRef.current ||
        roomSpeakerRef.current !== null ||
        (persistenceSuspendedRef.current && !allowRestoreWhileSuspendedRef.current) ||
        epoch !== restoreEpochRef.current
      ) {
        return;
      }

      const storage = getOfflineStorage();
      const downloaded = await storage.listDownloaded();
      if (
        userMutatedQueueRef.current ||
        roomSpeakerRef.current !== null ||
        (persistenceSuspendedRef.current && !allowRestoreWhileSuspendedRef.current) ||
        epoch !== restoreEpochRef.current
      ) {
        return;
      }
      const byId = new Map(downloaded.map((summary) => [summary.trackId, summary]));

      const toFullTrack = (id: string): FullTrack | null => {
        const summary = byId.get(id);
        return summary ? offlineSummaryToFullTrack(summary) : null;
      };

      const currentFullTrack = saved.currentTrackId ? toFullTrack(saved.currentTrackId) : null;
      const resolvedUpNext = saved.upNextIds
        .map(toFullTrack)
        .filter((track): track is FullTrack => track !== null);

      const restoredPlayNextCount = clampUpNextPlayNextCountOnRestore(
        saved.upNextIds,
        resolvedUpNext.map((track) => track.id),
        saved.upNextPlayNextCount,
      );

      for (const track of [currentFullTrack, ...resolvedUpNext]) {
        if (track) playbackCacheRef.current.set(track);
      }

      // Online restore already applied the full queue (or persist is unlocked
      // after a successful fetch). Applying now would drop undownloaded Up Next
      // ids and wipe the backfilled spine.
      if (onlineRestoreAppliedRef.current || onlineRestoreDoneRef.current) return;

      setPlaybackCacheReader(playbackCacheRef.current.reader());

      setPlayContext(playlistContextFromJson(saved.playContext));
      setLoopMode(saved.loopMode);
      setShuffleSeed(saved.shuffleSeed);
      setUpNext(resolvedUpNext.map(queueTrackFromFullTrack));
      setUpNextPlayNextCount(restoredPlayNextCount);
      upNextPlayNextCountRef.current = restoredPlayNextCount;
      // No spine offline — leave it empty and backfill on reconnect.
      setSpine([]);
      setSpineTotal(0);
      setSpineOrder([]);
      setSpinePosition(saved.spinePosition);

      if (currentFullTrack && isPlayableTrack(currentFullTrack)) {
        if (zoneUnknown) {
          audibleSourceZoneRef.current = null;
          setAudibleSourceZone(null);
        } else {
          audibleSourceZoneRef.current = saved.audibleSourceZone;
          setAudibleSourceZone(saved.audibleSourceZone);
        }
        holdPausedRef.current = true;
        setCurrentTrack(currentFullTrack);
      }

      // Restore-and-wait: show the player paused, never auto-play.
      wantsAutoPlayRef.current = false;
      if (currentFullTrack || resolvedUpNext.length > 0) {
        setIsPlayerVisible(true);
      }
    },
    [playbackCacheRef],
  );

  // Migrated rows may omit zone; persisted spine rows may carry a stale index
  // after the spine re-derives. Re-anchor from currentTrackId before debounced
  // persist writes the wrong index — but never override a user queue edit.
  useEffect(() => {
    const track = currentTrack;
    if (!track?.id || !isPlayableTrack(track)) return;
    if (userMutatedQueueRef.current) return;
    const zoneUnknown = isAudibleSourceZoneUnknown(audibleSourceZone);
    if (!zoneUnknown && audibleSourceZone !== "spine") return;
    if (spine.length === 0 || spineOrder.length === 0) return;

    const inferred = inferAudibleSourceForRestore(
      zoneUnknown,
      audibleSourceZone,
      spinePosition,
      navigationState,
      track.id,
      upNext.map((queueTrack) => queueTrack.id),
    );
    if (inferred.audibleSourceZone === null) return;

    if (inferred.spinePosition !== spinePosition) {
      setSpinePosition(inferred.spinePosition);
    }
    audibleSourceZoneRef.current = inferred.audibleSourceZone;
    setAudibleSourceZone(inferred.audibleSourceZone);
  }, [
    currentTrack,
    audibleSourceZone,
    spine.length,
    spineOrder,
    upNext,
    spinePosition,
    navigationState,
  ]);

  // Keep the serializable-state mirror in sync for the debounced write + flush.
  // `useLayoutEffect` (not `useEffect`) so the ref is updated synchronously with
  // the commit: a `beforeunload`/`pagehide` flush can otherwise read a stale
  // mirror (e.g. an empty Up Next right after an online restore) and persist the
  // wrong queue.
  const playerState = useMemo<PlayerStateData>(
    () => ({
      playContext: playContextToJson(playContext),
      currentTrackId: currentTrack?.id ?? null,
      upNextIds: upNext.map((track) => track.id),
      shuffleSeed,
      loopMode,
      spinePosition,
      audibleSourceZone,
      upNextPlayNextCount,
    }),
    [
      playContext,
      currentTrack?.id,
      upNext,
      shuffleSeed,
      loopMode,
      spinePosition,
      audibleSourceZone,
      upNextPlayNextCount,
    ],
  );
  useLayoutEffect(() => {
    playerStateRef.current = playerState;
  }, [playerState]);

  // Debounced write: ~1s after the last queue mutation. Gated so the initial
  // empty snapshot, a previous user's queue, or an offline-truncated Up Next
  // can never overwrite the saved row. A user-started queue may persist even
  // when the online restore GET failed — otherwise the session is silently lost.
  // Each change of the queue state, the suspension or the restore gate restarts the debounce.
  // The timer reads the refs: they hold what is true when it fires.
  useEffect(() => {
    if (
      !userId ||
      persistenceSuspended ||
      !shouldPersistPlayerState(
        userId,
        onlineRestoredForUserId,
        userMutatedQueueRef.current,
        playerState,
      )
    ) {
      return;
    }

    if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    persistTimerRef.current = setTimeout(() => {
      if (
        persistenceSuspendedRef.current ||
        !shouldPersistPlayerState(
          userId,
          onlineRestoredForUserIdRef.current,
          userMutatedQueueRef.current,
          playerStateRef.current,
        )
      ) {
        return;
      }
      writeCachedPlayerState(userId, playerStateRef.current);
      persistPlayerState(playerStateRef.current);
    }, 1000);

    return () => {
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
    };
  }, [userId, playerState, persistenceSuspended, onlineRestoredForUserId]);

  // Flush on page unload so the latest state survives a tab close / navigation.
  useEffect(() => {
    if (!userId) return;

    const flush = () => {
      if (
        persistenceSuspendedRef.current ||
        !shouldPersistPlayerState(
          userId,
          onlineRestoredForUserIdRef.current,
          userMutatedQueueRef.current,
          playerStateRef.current,
        )
      ) {
        return;
      }
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current);
      writeCachedPlayerState(userId, playerStateRef.current);
      persistPlayerState(playerStateRef.current, { keepalive: true });
    };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);

    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [userId]);

  // Online full restore: fetch the saved queue from the server and re-derive the
  // spine. Runs once per sign-in when the network is available — on initial load
  // and again as a backfill when the network returns after an offline partial
  // restore.
  useEffect(() => {
    if (!userId || !isOnline || onlineRestoreDoneRef.current) return;

    const epoch = restoreEpochRef.current;
    void (async () => {
      try {
        const saved = await fetchPlayerState();
        if (epoch !== restoreEpochRef.current) return;
        const blockedBySpeaker =
          Boolean(roomSpeakerRef.current) ||
          (persistenceSuspendedRef.current && !allowRestoreWhileSuspendedRef.current);
        if (saved && !userMutatedQueueRef.current && !blockedBySpeaker) {
          await restoreQueueFromServer(saved);
        } else if (saved && blockedBySpeaker) {
          // Refresh while speaker: do not paint the personal queue over the
          // room, but keep the saved row so leave-speaker cannot persist empty.
          deferredPersonalRestoreRef.current = saved;
        }
        if (epoch !== restoreEpochRef.current) return;
        onlineRestoreDoneRef.current = true;
        if (!deferredPersonalRestoreRef.current) {
          onlineRestoredForUserIdRef.current = userId;
          setOnlineRestoredForUserId(userId);
        }
      } catch (error) {
        if (epoch === restoreEpochRef.current) {
          console.error("Failed to restore player state:", error);
        }
      }
    })();
  }, [userId, isOnline, restoreQueueFromServer]);

  // Offline partial restore: rebuild the current track + Up Next from the local
  // mirror *if those tracks are downloaded*, without any spine fetch. Runs at
  // most once, only when the app loads offline (a full online restore has not
  // yet happened).
  useEffect(() => {
    if (
      !userId ||
      isOnline ||
      offlineRestoreDoneRef.current ||
      onlineRestoreDoneRef.current ||
      onlineRestoreAppliedRef.current
    ) {
      return;
    }

    const epoch = restoreEpochRef.current;
    void (async () => {
      try {
        await restoreQueueOffline(userId);
        if (epoch !== restoreEpochRef.current) return;
        offlineRestoreDoneRef.current = true;
      } catch (error) {
        if (epoch === restoreEpochRef.current) {
          offlineRestoreDoneRef.current = false;
          console.error("Failed to restore player state offline:", error);
        }
      }
    })();
  }, [userId, isOnline, restoreQueueOffline]);

  return (
    <AudioPlayerContext.Provider value={contextValue}>
      <TrackVideoProvider>
        {children}
        <InstallAppBanner playerVisible={playerVisible} />
        <AudioPlayer
          track={currentTrack}
          isVisible={playerVisible}
          onClose={closePlayer}
          onStartQueuePlayback={startQueuePlayback}
          hasQueuedPlayback={hasQueuedPlayback}
          onNext={roomSpeaker ? handleRoomSpeakerEnded : playNext}
          onPrevious={roomSpeaker ? () => {} : playPrevious}
          onToggleLoop={toggleLoop}
          onToggleShuffle={toggleShuffle}
          hasNext={roomSpeaker ? true : hasNext}
          hasPrevious={roomSpeaker ? false : hasPrevious}
          loopMode={roomSpeaker ? "off" : loopMode}
          isShuffleEnabled={roomSpeaker ? false : isShuffleEnabled}
          playbackToken={playbackToken}
          wantsAutoPlayRef={wantsAutoPlayRef}
          holdPausedRef={holdPausedRef}
          unlockAutoplayRef={unlockAutoplayRef}
          pausePlaybackRef={pausePlaybackRef}
          resumePlaybackRef={resumePlaybackRef}
          roomSpeaker={roomSpeaker}
          roomPlayEventTargetRef={roomPlayEventTargetRef}
          roomPlayback={roomPlayback}
          roomTransportRef={roomTransportRef}
          audioElementRef={audioElementRef}
          onRoomAutoplayOutcome={notifyRoomAutoplayOutcome}
          onPlayingChange={setIsPlaying}
          onBufferingChange={setIsBuffering}
          onHeardSourceChange={handleHeardSourceChange}
          claimExternalMasterRef={claimExternalMasterRef}
          revokeExternalMasterRef={revokeExternalMasterRef}
          audioSrcOverride={
            roomSpeaker && currentTrack ? `/resources/rooms/audio/${currentTrack.id}` : undefined
          }
        />
      </TrackVideoProvider>
    </AudioPlayerContext.Provider>
  );
}

export { useAudioPlayer } from "./audio-player-context";
