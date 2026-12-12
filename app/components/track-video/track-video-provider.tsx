import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useAudioPlayer } from "#app/components/audio-player-context";
import {
  type ExternalMasterSession,
  type HeardSource,
  type HeardSourceEvent,
  type HeardSourceHandle,
  type StandaloneTrack,
} from "#app/components/audio-player-heard-source.ts";
import { toast } from "#app/components/ui/use-toast.ts";
import { followAudioClock } from "#app/features/track-video/follow-audio.ts";
import {
  markTrackVideoRemoved,
  recheckTrackVideoPresence,
  useTrackVideoPresence,
} from "#app/features/track-video/video-presence.ts";
import {
  type VideoSurface,
  type WatchAction,
  type WatchSession,
  watchReducer,
} from "#app/features/track-video/watch-session.ts";

/**
 * One watch session, one `<video>` element, one host (docs/music-videos.md, arch AD-2 and AD-3).
 *
 * Mounted once inside `AudioPlayerProvider`. The element is created on the first Watch press
 * (nothing of the video exists before, MV-1), moved into the top surface's slot and never
 * recreated for the same track, and dropped with its source cleared when the session ends. While
 * it shows the current track it follows the player's `<audio>` clock read-only: this module only
 * reads `audioElementRef` and never controls playback.
 *
 * Video sound (ADR-048, arch AD-4 to AD-8): the host builds one `HeardSourceHandle` over its
 * element and hands it to the player with `claimExternalMaster`, inside the listener's tap. While
 * claimed the follower stops, the element's events are forwarded with `notify`, and the player
 * drives the element. When the last surface goes away, or the video fails, the host hands back
 * with `release(handle.position)`; the player decides between a seek and the end of the track.
 * Whenever it is not claimed the element is muted.
 */

/** The sound switch's state for the surface showing the picture (MV-15 to MV-17). */
export type SoundSwitchState = {
  value: HeardSource;
  /** Why the whole switch is disabled: the video is still loading. */
  loading: boolean;
  /** Video sound is not offered: the video ended before the track (track sound only). */
  videoEnded: boolean;
  /** A standalone watch (no playable audio) has no track sound to go back to. */
  trackDisabled: boolean;
  select: (source: HeardSource) => void;
};

type TrackVideoContextValue = {
  session: WatchSession;
  dispatch: (action: WatchAction) => void;
  /** Open a surface; `opener` gets focus back when the video view closes. */
  open: (trackId: string, surface: VideoSurface, opener?: HTMLElement | null) => void;
  close: (surface: VideoSurface, trackId?: string) => void;
  /** The surface whose slot holds the picture right now (null: nowhere). */
  activeSurface: VideoSurface | null;
  /** The picture is waiting for data mid-play: the frame shows the ring spinner over it. */
  isBuffering: boolean;
  registerSlot: (surface: VideoSurface, element: HTMLDivElement | null) => void;
  /** The control that opened the video view. */
  openerRef: React.MutableRefObject<HTMLElement | null>;
  /** Try again after a failed load: reloads and joins at the track's position. */
  retry: () => void;
  /** The sound switch, or null where it is not offered (no picture, failed, in a room). */
  soundSwitch: SoundSwitchState | null;
  /** The last sound change, for the switch's polite status line. */
  announcement: string;
  /** The element is playing (a standalone watch's picture tap reads it). */
  videoPlaying: boolean;
  /**
   * Watch a track with no playable audio on video sound (arch AD-8). Call it inside the tap: the
   * element is created and played in the gesture. Returns false when refused (in a room).
   */
  openStandalone: (track: StandaloneTrack, surface?: VideoSurface) => boolean;
  /** Set by the Party Room bridge: seated in an open room, video sound is never offered (C2). */
  setInRoom: (inRoom: boolean) => void;
};

type ActiveClaim = {
  session: ExternalMasterSession;
  trackId: string;
  standalone: boolean;
};

/** Picture and sound are aligned before video sound takes over when they drift more than this. */
const ALIGN_DRIFT_SECONDS = 0.3;

/**
 * The handle the player drives on video sound. A seek before `loadedmetadata` is queued and
 * applied then (I-9); `position` reports the queued target meanwhile, never 0.
 */
function createHandle(
  video: HTMLVideoElement,
  pendingSeekRef: React.MutableRefObject<number | null>,
): HeardSourceHandle {
  return {
    play() {
      try {
        return Promise.resolve(video.play());
      } catch (error) {
        return Promise.reject(error);
      }
    },
    pause() {
      video.pause();
    },
    seek(seconds: number) {
      if (video.readyState >= 1) {
        try {
          video.currentTime = seconds;
          pendingSeekRef.current = null;
          return;
        } catch {
          // Not seekable yet: queued below.
        }
      }
      pendingSeekRef.current = seconds;
    },
    setVolume(volume: number, muted: boolean) {
      try {
        video.volume = Math.min(1, Math.max(0, volume));
      } catch {
        // Some browsers (iOS) do not allow setting the volume; mute still applies.
      }
      video.muted = muted;
    },
    get position() {
      return pendingSeekRef.current ?? video.currentTime;
    },
    get duration() {
      return video.duration;
    },
    get paused() {
      return video.paused;
    },
  };
}

const TrackVideoContext = createContext<TrackVideoContextValue | null>(null);

/** The watch session, or null outside `TrackVideoProvider` (then no Watch entry renders). */
export function useTrackVideo() {
  return useContext(TrackVideoContext);
}

export function videoUrl(trackId: string) {
  return `/resources/video/${encodeURIComponent(trackId)}`;
}

function createVideoElement() {
  const video = document.createElement("video");
  // Silent, inline and ours only: no native controls, picture-in-picture or casting (MV-1).
  video.muted = true;
  video.defaultMuted = true;
  video.setAttribute("muted", "");
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.controls = false;
  video.setAttribute("disablepictureinpicture", "");
  video.setAttribute("disableremoteplayback", "");
  video.tabIndex = -1;
  video.preload = "auto";
  video.setAttribute("aria-hidden", "true");
  video.setAttribute("data-testid", "track-video-element");
  video.className = "h-full w-full object-contain";
  return video;
}

function clearSource(video: HTMLVideoElement) {
  try {
    video.pause();
  } catch {
    // Nothing to pause.
  }
  video.removeAttribute("src");
  try {
    video.load();
  } catch {
    // Already empty.
  }
}

/** Read access to the registered slots; each change of the slots publishes a new one. */
function slotReader(slots: Map<VideoSurface, HTMLDivElement>) {
  return { get: (surface: VideoSurface) => slots.get(surface) };
}

export function TrackVideoProvider({ children }: { children: React.ReactNode }) {
  const { currentTrack, audioElementRef, heardSource, claimExternalMaster, roomSpeaker } =
    useAudioPlayer();
  const currentId = currentTrack?.id ?? null;
  const [session, dispatch] = useReducer(watchReducer, null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const currentIdRef = useRef(currentId);
  currentIdRef.current = currentId;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  /** The track the element's source belongs to. */
  const videoTrackIdRef = useRef<string | null>(null);
  // The slots live in a ref: they change during commit (ref callbacks), and placement must see
  // every change of that commit at once. The placement effect reads them through `slots`; a new
  // reader is published when a slot is registered or removed, which places again.
  const slotsRef = useRef(new Map<VideoSurface, HTMLDivElement>());
  const [slots, setSlots] = useState(() => slotReader(slotsRef.current));
  const [activeSurface, setActiveSurface] = useState<VideoSurface | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);

  // ── Video sound: the handle over the one element and the player's claim on it.
  const handleRef = useRef<HeardSourceHandle | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const claimRef = useRef<ActiveClaim | null>(null);
  const [claimed, setClaimed] = useState<{ trackId: string; standalone: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [inRoom, setInRoomState] = useState(false);
  const standaloneTrackRef = useRef<StandaloneTrack | null>(null);

  const muteElement = useCallback(() => {
    const video = videoRef.current;
    if (video) video.muted = true;
  }, []);

  /** Hand back to track sound at the position the video reached (AD-6). */
  const releaseClaim = useCallback(() => {
    const active = claimRef.current;
    if (!active) return null;
    claimRef.current = null;
    const position = handleRef.current?.position ?? 0;
    pendingSeekRef.current = null;
    setClaimed(null);
    active.session.release(position);
    muteElement();
    return active;
  }, [muteElement]);

  // ── Track changes: decide once the next track's presence is known (MV-2). While undecided the
  // element is detached, since the session's track is no longer the current one.
  const lastCurrentRef = useRef(currentId);
  const [pendingChange, setPendingChange] = useState<{ trackId: string | null } | null>(null);
  useEffect(() => {
    if (lastCurrentRef.current === currentId) return;
    lastCurrentRef.current = currentId;
    setPendingChange({ trackId: currentId });
  }, [currentId]);

  const pendingTrackId = pendingChange?.trackId ?? null;
  // Presence matters only where a video is on screen; Track detail alone just ends watching.
  const needsPresence = Boolean(
    session &&
    pendingTrackId &&
    pendingTrackId !== session.trackId &&
    session.surfaces.some((surface) => surface !== "track-detail"),
  );
  const pendingPresence = useTrackVideoPresence(needsPresence ? pendingTrackId : null);

  useEffect(() => {
    if (!pendingChange) return;
    if (!session) {
      setPendingChange(null);
      return;
    }
    if (needsPresence && !pendingPresence.known) return;
    dispatch({
      type: "current-track-changed",
      trackId: pendingChange.trackId,
      hasVideo: needsPresence ? pendingPresence.hasVideo : false,
    });
    setPendingChange(null);
  }, [pendingChange, session, needsPresence, pendingPresence.known, pendingPresence.hasVideo]);

  // ── Element lifecycle: created on the first open, source swapped on a track change, dropped
  // with its source cleared when the session ends.
  const sessionAlive = session !== null;
  const sourceTrackId = session && session.hasVideo ? session.trackId : null;
  const onLoadedMetadata = useCallback(() => {
    const video = videoRef.current;
    // A seek the player asked for before metadata is applied now (I-9).
    const pending = pendingSeekRef.current;
    if (video && pending !== null) {
      try {
        video.currentTime = pending;
        pendingSeekRef.current = null;
      } catch {
        // Still not seekable: `position` keeps reporting the target.
      }
      claimRef.current?.session.notify("seeked");
      return;
    }
    // On video sound the player drives the element; it does not follow the audio.
    if (claimRef.current) return;
    const audio = audioElementRef.current;
    if (!video || !audio || videoTrackIdRef.current !== currentIdRef.current) return;
    // A just-appeared picture joins at the track's position, never at 0 (AC10, I-9).
    try {
      video.currentTime = audio.currentTime;
    } catch {
      // Still not seekable: the follower retries on the next frame.
    }
  }, [audioElementRef]);

  const listeners = useMemo(() => {
    const status = (next: "ready" | "failed") => () => {
      const trackId = videoTrackIdRef.current;
      if (!trackId) return;
      if (next === "failed") setIsBuffering(false);
      dispatch({ type: "status", trackId, status: next });
    };
    const forward = (event: HeardSourceEvent) => claimRef.current?.session.notify(event);
    const failed = status("failed");
    return {
      loadedmetadata: onLoadedMetadata,
      loadeddata: status("ready"),
      error: () => {
        const trackId = videoTrackIdRef.current;
        failed();
        setVideoPlaying(false);
        // Video sound: the track's sound takes over where the video was (R15), at once: the
        // song never waits for the recheck below.
        const active = releaseClaim();
        const handedBack = Boolean(active && !active.standalone);
        if (handedBack) setAnnouncement("Playing track sound.");
        const sayHandedBack = () => {
          if (handedBack) toast({ description: "Couldn't play the video. Back to track sound." });
        };
        if (!trackId) {
          sayHandedBack();
          return;
        }
        // MV-21: check once whether the track still has a video. Unknown (offline, failed)
        // counts as "still has one": the failed state above stands (MV-22). The toast waits for
        // the answer so a removal is the only toast the listener sees.
        void recheckTrackVideoPresence(trackId).then((hasVideo) => {
          if (hasVideo !== false) {
            sayHandedBack();
            return;
          }
          markTrackVideoRemoved(trackId);
          // Stale: the session moved to another track meanwhile.
          if (sessionRef.current?.trackId !== trackId) return;
          dispatch({ type: "video-removed", trackId });
          toast({ description: "This track's video was removed." });
        });
      },
      waiting: () => {
        setIsBuffering(true);
        forward("waiting");
      },
      playing: () => {
        setIsBuffering(false);
        setVideoPlaying(true);
        forward("playing");
      },
      canplay: () => setIsBuffering(false),
      pause: () => {
        setVideoPlaying(false);
        forward("pause");
      },
      timeupdate: () => forward("timeupdate"),
      seeked: () => forward("seeked"),
      durationchange: () => forward("durationchange"),
      ended: () => {
        setVideoPlaying(false);
        forward("ended");
      },
    } as const;
  }, [onLoadedMetadata, releaseClaim]);

  const ensureElement = useCallback(
    (trackId: string) => {
      let video = videoRef.current;
      if (!video) {
        video = createVideoElement();
        for (const [event, listener] of Object.entries(listeners)) {
          video.addEventListener(event, listener);
        }
        videoRef.current = video;
        handleRef.current = createHandle(video, pendingSeekRef);
      }
      if (videoTrackIdRef.current !== trackId) {
        videoTrackIdRef.current = trackId;
        pendingSeekRef.current = null;
        setIsBuffering(false);
        setVideoPlaying(false);
        video.src = videoUrl(trackId);
      }
      return video;
    },
    [listeners],
  );

  useLayoutEffect(() => {
    let video = videoRef.current;
    // The watched track went away while it was heard: hand back first (MV-17, I-10).
    const active = claimRef.current;
    if (active && (!sessionAlive || sourceTrackId !== active.trackId)) releaseClaim();
    if (!sessionAlive) {
      if (video) {
        for (const [event, listener] of Object.entries(listeners)) {
          video.removeEventListener(event, listener);
        }
        clearSource(video);
        video.remove();
      }
      videoRef.current = null;
      handleRef.current = null;
      videoTrackIdRef.current = null;
      setIsBuffering(false);
      setVideoPlaying(false);
      return;
    }
    if (!sourceTrackId) {
      if (video && videoTrackIdRef.current) {
        clearSource(video);
        video.remove();
        videoTrackIdRef.current = null;
        setIsBuffering(false);
      }
      return;
    }
    video = ensureElement(sourceTrackId);
  }, [sessionAlive, sourceTrackId, ensureElement, releaseClaim, listeners]);

  // Drop the element if the provider itself goes away.
  useEffect(
    () => () => {
      const video = videoRef.current;
      if (video) {
        clearSource(video);
        video.remove();
      }
      videoRef.current = null;
      handleRef.current = null;
    },
    [],
  );

  // ── Placement: the element sits in the top surface's slot while the session shows the current
  // track; covered surfaces show their poster. It is moved, never recreated (I-10).
  useLayoutEffect(() => {
    const video = videoRef.current;
    const showing =
      video &&
      session &&
      session.hasVideo &&
      (session.standalone || session.trackId === currentId) &&
      videoTrackIdRef.current === session.trackId;
    let target: { surface: VideoSurface; element: HTMLDivElement } | null = null;
    if (showing) {
      for (const surface of [...session.surfaces].reverse()) {
        const element = slots.get(surface);
        if (element) {
          target = { surface, element };
          break;
        }
      }
    }
    if (!video) {
      setActiveSurface(null);
      return;
    }
    if (!target) {
      if (video.parentElement) {
        try {
          video.pause();
        } catch {
          // Nothing to pause.
        }
        video.remove();
      }
      setActiveSurface(null);
      return;
    }
    if (video.parentElement !== target.element) target.element.appendChild(video);
    setActiveSurface(target.surface);
  }, [session, currentId, slots]);

  // ── Following the audio clock on every frame while a picture is placed (AD-3). Off on video
  // sound (the video is the clock) and for a standalone watch (it has no audio to follow).
  const following = Boolean(session && session.hasVideo && !session.standalone && !claimed);
  useEffect(() => {
    if (!following) return;
    const raf =
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame.bind(window)
        : (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 16);
    const cancel =
      typeof window.cancelAnimationFrame === "function"
        ? window.cancelAnimationFrame.bind(window)
        : window.clearTimeout.bind(window);
    let frame = 0;
    const tick = () => {
      frame = raf(tick);
      const video = videoRef.current;
      const current = sessionRef.current;
      const audio = audioElementRef.current;
      if (!video || !current || !audio || !video.isConnected || claimRef.current) return;
      if (current.trackId !== currentIdRef.current) return;
      if (videoTrackIdRef.current !== current.trackId || current.status === "failed") return;
      const result = followAudioClock(video, { time: audio.currentTime, paused: audio.paused });
      if (result.state === "ended") {
        if (current.status !== "ended") {
          dispatch({ type: "status", trackId: current.trackId, status: "ended" });
        }
        return;
      }
      // A seek that threw (`pendingTime`) is applied on `loadedmetadata`, from the clock.
      if (current.status === "ended" && video.readyState >= 2) {
        dispatch({ type: "status", trackId: current.trackId, status: "ready" });
      }
    };
    frame = raf(tick);
    return () => cancel(frame);
  }, [following, audioElementRef]);

  const registerSlot = useCallback((surface: VideoSurface, element: HTMLDivElement | null) => {
    const registered = slotsRef.current;
    if (element) {
      if (registered.get(surface) === element) return;
      registered.set(surface, element);
    } else {
      if (!registered.has(surface)) return;
      registered.delete(surface);
    }
    setSlots(slotReader(registered));
  }, []);

  const open = useCallback(
    (trackId: string, surface: VideoSurface, opener?: HTMLElement | null) => {
      if (surface === "video-view") openerRef.current = opener ?? null;
      dispatch({ type: "open", trackId, surface });
    },
    [],
  );

  const close = useCallback((surface: VideoSurface, trackId?: string) => {
    dispatch({ type: "close", surface, trackId });
  }, []);

  /** The player took the claim back itself (track change, new playback, room, standalone end). */
  const onRevoked = useCallback(
    (active: ActiveClaim) => {
      if (claimRef.current !== active) return;
      claimRef.current = null;
      pendingSeekRef.current = null;
      setClaimed(null);
      muteElement();
      if (!active.standalone) return;
      // A standalone watch ends with its claim: nothing else plays (AD-8).
      const current = sessionRef.current;
      if (current?.standalone && current.trackId === active.trackId) {
        for (const surface of current.surfaces) {
          dispatch({ type: "close", surface, trackId: active.trackId });
        }
      }
    },
    [muteElement],
  );

  const claimStandalone = useCallback(
    (track: StandaloneTrack) => {
      const handle = handleRef.current;
      if (!claimExternalMaster || !handle) return false;
      const active = {} as ActiveClaim;
      const granted = claimExternalMaster({
        kind: "standalone",
        track,
        handle,
        onRevoked: () => onRevoked(active),
      });
      if (!granted) {
        muteElement();
        return false;
      }
      Object.assign(active, { session: granted, trackId: track.id, standalone: true });
      claimRef.current = active;
      setClaimed({ trackId: track.id, standalone: true });
      return true;
    },
    [claimExternalMaster, muteElement, onRevoked],
  );

  const retry = useCallback(() => {
    const video = videoRef.current;
    const trackId = videoTrackIdRef.current;
    if (!video || !trackId) return;
    dispatch({ type: "status", trackId, status: "loading" });
    try {
      video.load();
    } catch {
      // The new source loads on its own.
    }
    // A standalone watch has nothing else to hear: Try again plays the video again (in the tap).
    const standalone = standaloneTrackRef.current;
    if (sessionRef.current?.standalone && standalone?.id === trackId && !claimRef.current) {
      claimStandalone(standalone);
    }
  }, [claimStandalone]);

  const openStandalone = useCallback(
    (track: StandaloneTrack, surface: VideoSurface = "track-detail") => {
      if (inRoom || roomSpeaker || !claimExternalMaster) return false;
      standaloneTrackRef.current = track;
      const hadSession = sessionRef.current !== null;
      // Created and played inside the tap, so the browser lets it play with sound.
      const video = ensureElement(track.id);
      dispatch({ type: "open", trackId: track.id, surface, standalone: true });
      if (claimStandalone(track)) return true;
      dispatch({ type: "close", surface, trackId: track.id });
      // Refused: with no session before, the session never comes alive and the lifecycle effect
      // does not run, so drop the element here, as when a session ends.
      if (!hadSession) {
        for (const [event, listener] of Object.entries(listeners)) {
          video.removeEventListener(event, listener);
        }
        clearSource(video);
        video.remove();
        videoRef.current = null;
        handleRef.current = null;
        videoTrackIdRef.current = null;
        setIsBuffering(false);
        setVideoPlaying(false);
      }
      return false;
    },
    [claimExternalMaster, claimStandalone, ensureElement, inRoom, listeners, roomSpeaker],
  );

  const selectSound = useCallback(
    (source: HeardSource) => {
      const current = sessionRef.current;
      const handle = handleRef.current;
      if (!current || !handle || current.standalone) return;
      if (source === "track") {
        if (releaseClaim()) setAnnouncement("Playing track sound.");
        return;
      }
      if (claimRef.current || !claimExternalMaster) return;
      if (current.trackId !== currentIdRef.current) return;
      // Video sound starts from the moment the song reached (MV-15).
      const audio = audioElementRef.current;
      if (audio && Math.abs(handle.position - audio.currentTime) > ALIGN_DRIFT_SECONDS) {
        handle.seek(audio.currentTime);
      }
      const active = {} as ActiveClaim;
      const granted = claimExternalMaster({
        kind: "current",
        trackId: current.trackId,
        handle,
        onRevoked: () => onRevoked(active),
      });
      if (!granted) return;
      Object.assign(active, { session: granted, trackId: current.trackId, standalone: false });
      claimRef.current = active;
      setClaimed({ trackId: current.trackId, standalone: false });
      setAnnouncement("Playing video sound.");
    },
    [audioElementRef, claimExternalMaster, onRevoked, releaseClaim],
  );

  // Seated in a room: no video sound, and any claim is handed back (C2, AD-7).
  const seated = inRoom || Boolean(roomSpeaker);
  useEffect(() => {
    if (seated) releaseClaim();
  }, [seated, releaseClaim]);

  // Whenever the element is not claimed it is silent.
  const isClaimed = claimed !== null && heardSource === "video";
  useLayoutEffect(() => {
    if (!isClaimed) muteElement();
  }, [isClaimed, muteElement]);

  // An announcement belongs to the switch that made it: another surface clears it.
  const [announcedSurface, setAnnouncedSurface] = useState(activeSurface);
  if (announcedSurface !== activeSurface) {
    setAnnouncedSurface(activeSurface);
    setAnnouncement("");
  }

  const setInRoom = useCallback((next: boolean) => setInRoomState(next), []);

  const soundSwitch = useMemo<SoundSwitchState | null>(() => {
    if (!session || !session.hasVideo || !claimExternalMaster || seated) return null;
    if (session.status === "failed") return null;
    if (!session.standalone && session.trackId !== currentId) return null;
    return {
      value: isClaimed && claimed?.trackId === session.trackId ? "video" : "track",
      loading: session.status === "loading",
      videoEnded: session.status === "ended",
      trackDisabled: Boolean(session.standalone),
      select: selectSound,
    };
  }, [session, claimExternalMaster, seated, currentId, isClaimed, claimed, selectSound]);

  const value = useMemo<TrackVideoContextValue>(
    () => ({
      session,
      dispatch,
      open,
      close,
      activeSurface,
      isBuffering,
      registerSlot,
      openerRef,
      retry,
      soundSwitch,
      announcement,
      videoPlaying,
      openStandalone,
      setInRoom,
    }),
    [
      session,
      open,
      close,
      activeSurface,
      isBuffering,
      registerSlot,
      retry,
      soundSwitch,
      announcement,
      videoPlaying,
      openStandalone,
      setInRoom,
    ],
  );

  return <TrackVideoContext.Provider value={value}>{children}</TrackVideoContext.Provider>;
}
