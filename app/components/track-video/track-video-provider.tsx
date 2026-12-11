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
import { followAudioClock } from "#app/features/track-video/follow-audio.ts";
import { useTrackVideoPresence } from "#app/features/track-video/video-presence.client.ts";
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
 */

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
};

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

export function TrackVideoProvider({ children }: { children: React.ReactNode }) {
  const { currentTrack, audioElementRef } = useAudioPlayer();
  const currentId = currentTrack?.id ?? null;
  const [session, dispatch] = useReducer(watchReducer, null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const currentIdRef = useRef(currentId);
  currentIdRef.current = currentId;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  /** The track the element's source belongs to. */
  const videoTrackIdRef = useRef<string | null>(null);
  const slotsRef = useRef(new Map<VideoSurface, HTMLDivElement>());
  const [slotsVersion, setSlotsVersion] = useState(0);
  const [activeSurface, setActiveSurface] = useState<VideoSurface | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);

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
    return {
      loadedmetadata: onLoadedMetadata,
      loadeddata: status("ready"),
      error: status("failed"),
      waiting: () => setIsBuffering(true),
      playing: () => setIsBuffering(false),
      canplay: () => setIsBuffering(false),
    } as const;
  }, [onLoadedMetadata]);

  useLayoutEffect(() => {
    let video = videoRef.current;
    if (!sessionAlive) {
      if (video) {
        for (const [event, listener] of Object.entries(listeners)) {
          video.removeEventListener(event, listener);
        }
        clearSource(video);
        video.remove();
      }
      videoRef.current = null;
      videoTrackIdRef.current = null;
      setIsBuffering(false);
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
    if (!video) {
      video = createVideoElement();
      for (const [event, listener] of Object.entries(listeners)) {
        video.addEventListener(event, listener);
      }
      videoRef.current = video;
    }
    if (videoTrackIdRef.current !== sourceTrackId) {
      videoTrackIdRef.current = sourceTrackId;
      setIsBuffering(false);
      video.src = videoUrl(sourceTrackId);
    }
  }, [sessionAlive, sourceTrackId, listeners]);

  // Drop the element if the provider itself goes away.
  useEffect(
    () => () => {
      const video = videoRef.current;
      if (video) {
        clearSource(video);
        video.remove();
      }
      videoRef.current = null;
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
      session.trackId === currentId &&
      videoTrackIdRef.current === session.trackId;
    let target: { surface: VideoSurface; element: HTMLDivElement } | null = null;
    if (showing) {
      for (const surface of [...session.surfaces].reverse()) {
        const element = slotsRef.current.get(surface);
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
  }, [session, currentId, slotsVersion]);

  // ── Following the audio clock on every frame while a picture is placed (AD-3).
  const following = Boolean(session && session.hasVideo);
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
      if (!video || !current || !audio || !video.isConnected) return;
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
    const slots = slotsRef.current;
    if (element) {
      if (slots.get(surface) === element) return;
      slots.set(surface, element);
    } else {
      if (!slots.has(surface)) return;
      slots.delete(surface);
    }
    setSlotsVersion((value) => value + 1);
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
  }, []);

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
    }),
    [session, open, close, activeSurface, isBuffering, registerSlot, retry],
  );

  return <TrackVideoContext.Provider value={value}>{children}</TrackVideoContext.Provider>;
}
