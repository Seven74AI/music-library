import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-context";
import { AddToPlaylistMenu } from "#app/components/add-to-playlist-menu";
import { MarqueeText } from "#app/components/marquee-text";
import { NowPlayingBars } from "#app/components/now-playing-bars";
import { TrackDetailsDialog } from "#app/components/track-details-dialog";
import { TrackThumbnail } from "#app/components/track-thumbnail";
import { Button } from "#app/components/ui/button";
import { Icon } from "#app/components/ui/icon";
import { toast } from "#app/components/ui/use-toast.ts";
import {
  isKaraokeRoomPath,
  showKaraokeLyrics,
  useKaraokeLyrics,
} from "#app/features/party-room/karaoke-lyrics-store.ts";
import { useTrackVideoPresence } from "#app/features/track-video/video-presence.ts";
import { useSwipeSkip } from "#app/hooks/use-swipe-skip";
import { cn } from "#app/utils/misc.tsx";
import { type FullTrack } from "#app/types/frontend/shared";
import { nowPlayingCoverPixelSize } from "#app/utils/cover-image-url.ts";
import { getPlaybackProgressPercent } from "./audio-player-format";
import { FullPlayerSheet } from "./full-player-sheet";
import { PlayPauseMorphButton } from "./play-pause-morph-button";
import {
  PlayerLoopShuffleDownload,
  PlayerSeekBar,
  PlayerTransportControls,
} from "./player-controls";
import { PlayerSeekSlider } from "./player-seek-slider";
import { RecordStage } from "./record-disc";
import { PlayButtonSlot, PlayButtonSpinner } from "./play-button-states";
import { BottomSheet } from "./ui/bottom-sheet";
import { QueueSheet } from "./player-queue-sheet";
import { PlayerTrackIdentity } from "./player-track-identity";
import { isSleepTimerMenuTarget, SleepTimerControl } from "./sleep-timer-control";
import { PlaybackSourceIndicator, type PlaybackSourceInfo } from "./player-playback-source";
import { SoundSwitch } from "./track-video/sound-switch";
import { useTrackVideo } from "./track-video/track-video-provider";
import { frameButtonClass, VideoFrame } from "./track-video/video-frame";

type Track = FullTrack;

interface PlayerChromeProps {
  track: Track;
  isPlaying: boolean;
  isAudioLoading: boolean;
  /** Playback is waiting for data: ring spinner on the play button, bars frozen. */
  isBuffering: boolean;
  /** Autoplay was blocked: the play button pulses once. */
  autoplayBlocked: boolean;
  currentTime: number;
  duration: number;
  loopMode: "off" | "all" | "one";
  isShuffleEnabled: boolean;
  isDownloading: boolean;
  /** When the sleep timer stops playback (epoch ms), or null when none is set. */
  sleepTimerEndAt: number | null;
  sleepTimerLabel: string | null;
  hasNext: boolean;
  hasPrevious: boolean;
  isMuted: boolean;
  volume: number;
  onPrevious: () => void;
  onNext: () => void;
  onTogglePlayPause: () => void;
  onToggleLoop: () => void;
  onToggleShuffle: () => void;
  onClose: () => void;
  onDownload: () => void;
  onSeek: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** Seek to a position in seconds (the full player's slider). */
  onSeekTo: (seconds: number) => void;
  onSeekStart: () => void;
  onSeekEnd: () => void;
  onVolumeChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onToggleMute: () => void;
  onStartSleepTimer: (minutes: number) => void;
  onClearSleepTimer: () => void;
  playbackSource: PlaybackSourceInfo | null;
}

/**
 * Karaoke room host: brings the lyrics overlay back after Hide lyrics, or
 * opens the room page from anywhere else. Shown only while the current song
 * has lyrics loaded on this device and they are not already on screen.
 */
function ShowLyricsButton({ variant }: { variant: "mini" | "desktop" }) {
  const { roomCode, available, hidden } = useKaraokeLyrics();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (!available || !roomCode) return null;
  const onRoomPage = isKaraokeRoomPath(pathname, roomCode);
  if (onRoomPage && !hidden) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      data-testid="karaoke-show-lyrics"
      aria-label={variant === "mini" ? "Show lyrics" : undefined}
      title="Show lyrics"
      onClick={() => {
        showKaraokeLyrics();
        if (!onRoomPage) void navigate(`/rooms/${roomCode}`);
      }}
      className={cn(
        "shrink-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        variant === "mini"
          ? "h-11 w-11 p-0 text-white hover:bg-white/10 hover:text-white"
          : "h-8 gap-1.5 px-2",
      )}
    >
      <Icon name="microphone" className="h-4 w-4" aria-hidden="true" />
      {variant === "desktop" ? "Show lyrics" : null}
    </Button>
  );
}

interface PlayerMiniBarProps extends PlayerChromeProps {
  onOpenNowPlaying: () => void;
  /** Receives the "Open full player" button: the full player returns focus to it on close. */
  openButtonRef?: React.RefObject<HTMLButtonElement | null>;
}

function PlayerMiniBar({
  track,
  isPlaying,
  isAudioLoading,
  isBuffering,
  autoplayBlocked,
  currentTime,
  duration,
  hasNext,
  hasPrevious,
  onPrevious,
  onNext,
  onTogglePlayPause,
  onClose,
  onOpenNowPlaying,
  openButtonRef,
}: PlayerMiniBarProps) {
  const progress = getPlaybackProgressPercent(currentTime, duration);
  const { cardProps, style } = useSwipeSkip({ hasNext, hasPrevious, onNext, onPrevious });

  return (
    <div
      role="region"
      aria-label="Now playing"
      data-testid="player-mini-bar"
      onClick={(event) => {
        // Portaled children (the queue sheet) bubble through React; only our own DOM counts.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if ((event.target as Element).closest("[data-swipe-ignore]")) return;
        onOpenNowPlaying();
      }}
      {...cardProps}
      style={style}
      className="mini-player-card relative cursor-pointer touch-pan-y select-none overflow-hidden rounded-2xl bg-[#0F172A] text-white shadow-[0_10px_24px_rgba(15,23,42,0.2)] md:hidden dark:bg-[#1E293B]"
    >
      <div className="flex items-center gap-2 px-3 pb-3 pt-2">
        <button
          ref={openButtonRef}
          type="button"
          aria-label="Open full player"
          aria-description={`${track.title} by ${track.artist.name}`}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none"
        >
          <TrackThumbnail
            title={track.title}
            artist={track.artist.name}
            coverImage={track.coverImage}
            alt=""
            size="sm"
            className="shrink-0"
          />
          <div className="min-w-0 flex-1">
            <MarqueeText className="text-sm font-semibold text-white">{track.title}</MarqueeText>
            <MarqueeText className="text-xs text-slate-400">{track.artist.name}</MarqueeText>
          </div>
          <NowPlayingBars playing={isPlaying && !isBuffering} className="shrink-0" />
        </button>
        <div data-swipe-ignore className="flex shrink-0 items-center gap-1">
          <PlayButtonSlot pulse={autoplayBlocked}>
            <Button
              variant="default"
              size="lg"
              onClick={onTogglePlayPause}
              disabled={isAudioLoading}
              aria-busy={isBuffering || undefined}
              aria-label={`${isPlaying ? "Pause" : "Play"} ${track.title}`}
              className="relative h-11 w-11 shrink-0 rounded-full bg-[#4f46e5] p-0 text-white hover:bg-[#4338ca]"
            >
              {isBuffering ? (
                <PlayButtonSpinner />
              ) : (
                <Icon
                  name={isPlaying ? "pause" : "play"}
                  className={`h-5 w-5 ${isPlaying ? "" : "ml-0.5"}`}
                />
              )}
            </Button>
          </PlayButtonSlot>
          <ShowLyricsButton variant="mini" />
          <QueueSheet
            triggerClassName="h-11 w-11 shrink-0 p-0 text-white hover:bg-white/10 hover:text-white"
            isPlaying={isPlaying}
            onTogglePlayPause={onTogglePlayPause}
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="Close player"
            title="Close player"
            className="h-11 w-11 shrink-0 p-0 text-white hover:bg-white/10 hover:text-white"
          >
            <Icon name="x-mark" className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div
        className="absolute inset-x-0 bottom-0 h-1 bg-white/15"
        role="progressbar"
        aria-valuenow={Math.round(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Playback progress"
      >
        <div
          className="h-full bg-[#818cf8] transition-[width] duration-150"
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

interface PlayerNowPlayingSheetProps extends PlayerChromeProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The mini player's open button; focus returns to it when the sheet closes. */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

function PlayerNowPlayingSheet({
  open,
  onOpenChange,
  track,
  isPlaying,
  isAudioLoading,
  isBuffering,
  autoplayBlocked,
  currentTime,
  duration,
  loopMode,
  isShuffleEnabled,
  isDownloading,
  sleepTimerEndAt,
  sleepTimerLabel,
  playbackSource,
  hasNext,
  hasPrevious,
  onPrevious,
  onNext,
  onTogglePlayPause,
  onToggleLoop,
  onToggleShuffle,
  onDownload,
  onSeekTo,
  onStartSleepTimer,
  onClearSleepTimer,
  returnFocusRef,
}: PlayerNowPlayingSheetProps) {
  const { playNextTrack, addToUpNext, addToQueue } = useAudioPlayer();
  const [isOverflowOpen, setIsOverflowOpen] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isPlaylistSheetOpen, setIsPlaylistSheetOpen] = useState(false);
  // The ⋯ or + button that opened a sheet; focus returns to it when the sheet closes.
  const sheetOpenerRef = useRef<HTMLElement | null>(null);

  // A title or artist link inside the sheet navigates; the sheet closes once the new page is
  // in (closing first would pop the sheet's history entry in the middle of the navigation).
  const locationKey = useLocation().key;
  const openLocationKey = useRef(locationKey);
  useEffect(() => {
    if (!open) openLocationKey.current = locationKey;
    else if (openLocationKey.current !== locationKey) onOpenChange(false);
  }, [open, locationKey, onOpenChange]);

  const hasAudioFiles = track.audioFiles != null && track.audioFiles.length > 0;

  // Music video (MV-9): a Watch video pill on the cover; watching puts the video in its place.
  const trackVideo = useTrackVideo();
  const videoPresence = useTrackVideoPresence(trackVideo ? track.id : null);
  const videoSession = trackVideo?.session ?? null;
  const sheetWatching =
    videoSession !== null &&
    videoSession.trackId === track.id &&
    videoSession.surfaces.includes("player-sheet");
  // While the next track's presence is pending the session still names the previous track: keep
  // the frame (on its poster) so the sheet does not flash the square cover between two videos.
  const sheetShowsFrame = videoSession !== null && videoSession.surfaces.includes("player-sheet");
  // Closing the sheet ends its surface but keeps watching for this track: reopening shows the
  // video again. Another current track forgets it unless watching carried over.
  const [rememberedWatchTrackId, setRememberedWatchTrackId] = useState<string | null>(null);
  useEffect(() => {
    setRememberedWatchTrackId((remembered) => (remembered === track.id ? remembered : null));
  }, [track.id]);
  useEffect(() => {
    if (sheetWatching) setRememberedWatchTrackId(track.id);
  }, [sheetWatching, track.id]);
  const wasOpen = useRef(open);
  useEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = open;
    if (!trackVideo || was === open) return;
    if (!open) trackVideo.close("player-sheet");
    else if (
      // Watching this track elsewhere (Track detail): the picture moves into the sheet (MV-3).
      // A session whose video was removed (MV-21) stays on the cover.
      (trackVideo.session?.trackId === track.id && trackVideo.session.hasVideo) ||
      (rememberedWatchTrackId === track.id && videoPresence.hasVideo)
    ) {
      trackVideo.open(track.id, "player-sheet");
    }
  }, [open, trackVideo, rememberedWatchTrackId, track.id, videoPresence.hasVideo]);
  const canWatch = Boolean(trackVideo) && videoPresence.hasVideo;

  const doQueueAction = (action: () => void, description: string) => {
    if (!hasAudioFiles) return;
    action();
    toast({
      title: "Success",
      description,
      variant: "success",
    });
    setIsOverflowOpen(false);
  };

  const handlePlayNext = () => {
    doQueueAction(() => playNextTrack(track), `"${track.title}" will play next`);
  };

  const handleAddToUpNext = () => {
    doQueueAction(() => addToUpNext(track), `"${track.title}" added to up next`);
  };

  const handleAddToQueue = () => {
    doQueueAction(() => addToQueue(track), `"${track.title}" added to queue`);
  };

  return (
    <>
      <FullPlayerSheet
        open={open}
        onOpenChange={onOpenChange}
        title="Now playing"
        titleAccessory={playbackSource ? <PlaybackSourceIndicator {...playbackSource} /> : null}
        description="Expanded playback controls for the current track"
        returnFocusRef={returnFocusRef}
        inert={isDetailsOpen}
        className={isDetailsOpen ? "z-40" : undefined}
        data-testid="player-now-playing-sheet"
        onPointerDownOutside={(event) => {
          // The sleep-timer menu is portaled outside this sheet. A tap on a
          // preset is "outside" the dialog and would dismiss now-playing
          // before the duration is applied.
          if (isSleepTimerMenuTarget(event.target)) event.preventDefault();
        }}
        renderCover={(gestureProps) =>
          sheetShowsFrame ? (
            // The video takes the cover's place at the sheet's width; the disc is hidden. A swipe
            // down on the frame still closes the sheet.
            <div
              className="w-full shrink-0 touch-none"
              data-testid="full-player-video"
              {...gestureProps}
            >
              <VideoFrame
                title={track.title}
                artist={track.artist.name}
                coverImage={track.coverImage}
                surface="player-sheet"
                watching={sheetWatching}
                className="rounded-2xl"
              >
                <button
                  type="button"
                  aria-label="Show cover"
                  title="Show cover"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => {
                    setRememberedWatchTrackId(null);
                    trackVideo?.close("player-sheet");
                  }}
                  className={cn(frameButtonClass, "absolute top-2 right-2")}
                >
                  <Icon name="x-mark" className="size-5" aria-hidden="true" />
                </button>
                {sheetWatching ? (
                  <button
                    type="button"
                    aria-label="Full screen"
                    title="Full screen"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) =>
                      trackVideo?.open(track.id, "video-view", event.currentTarget)
                    }
                    className={cn(frameButtonClass, "absolute right-2 bottom-2")}
                  >
                    <Icon name="arrows-pointing-out" className="size-5" aria-hidden="true" />
                  </button>
                ) : null}
              </VideoFrame>
            </div>
          ) : (
            // The disc is as wide as the cover and slides out 35% of that width. Paused, the cover
            // is centred; while the disc is out the stage shifts left by half the peek, so cover
            // and disc together stay centred (half a peek fits in the side gutter).
            <RecordStage
              playing={isPlaying}
              className="aspect-[1/1] w-[min(62vw,18rem)] max-w-full shrink-0 touch-none transition-transform duration-450 ease-[cubic-bezier(0.2,0.8,0.2,1)] data-[record-out=true]:-translate-x-[17.5%] motion-reduce:transition-none"
              data-testid="full-player-cover"
              {...gestureProps}
            >
              <TrackThumbnail
                title={track.title}
                artist={track.artist.name}
                coverImage={track.coverImage}
                alt={track.title}
                size="lg"
                radius="player"
                pixelSize={nowPlayingCoverPixelSize}
                loading="eager"
                className="relative h-full w-full shadow-lg"
              />
              {canWatch ? (
                <button
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => trackVideo?.open(track.id, "player-sheet")}
                  className="absolute right-2 bottom-2 inline-flex h-11 items-center gap-1.5 rounded-full bg-black/70 px-3 text-sm font-semibold text-white hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-black"
                >
                  <Icon name="video-camera" className="size-5" aria-hidden="true" />
                  Watch video
                </button>
              ) : null}
            </RecordStage>
          )
        }
      >
        {/* Under the frame, above the title, only while the sheet shows the picture (MV-16). */}
        {sheetWatching && trackVideo?.activeSurface === "player-sheet" ? (
          <SoundSwitch className="justify-center" />
        ) : null}
        <div className="w-full min-w-0 text-center">
          <PlayerTrackIdentity
            track={track}
            titleClassName="font-heading text-2xl font-extrabold leading-[1.2]"
            artistClassName="text-sm text-muted-foreground"
          />
        </div>
        <PlayerSeekSlider currentTime={currentTime} duration={duration} onSeekTo={onSeekTo} />
        {/* The chrome's status line sits behind this modal sheet, so the sheet carries its own.
            Always mounted so the line is announced when it appears; `empty:-mb-5` cancels the
            flex gap while it is empty. */}
        <div
          role="status"
          data-testid="player-sheet-autoplay-status"
          className="empty:-mb-5 text-sm text-muted-foreground"
        >
          {autoplayBlocked ? "Tap play to start." : null}
        </div>
        <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div />
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={onPrevious}
              disabled={!hasPrevious}
              aria-label="Previous track"
              className="h-11 w-11 p-0"
            >
              <Icon name="arrow-left" className="h-5 w-5" />
            </Button>
            <PlayPauseMorphButton
              isPlaying={isPlaying}
              disabled={isAudioLoading}
              autoplayBlocked={autoplayBlocked}
              isBuffering={isBuffering}
              onClick={onTogglePlayPause}
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={onNext}
              disabled={!hasNext}
              aria-label="Next track"
              className="h-11 w-11 p-0"
            >
              <Icon name="arrow-right" className="h-5 w-5" />
            </Button>
          </div>
          <div className="flex justify-end">
            <QueueSheet
              triggerClassName="h-11 w-11 shrink-0 p-0"
              isPlaying={isPlaying}
              onTogglePlayPause={onTogglePlayPause}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-1">
          <PlayerLoopShuffleDownload
            loopMode={loopMode}
            isShuffleEnabled={isShuffleEnabled}
            onToggleLoop={onToggleLoop}
            onToggleShuffle={onToggleShuffle}
            buttonClassName="h-11 w-11 p-0"
          />
          <Button
            variant="ghost"
            size="sm"
            className="h-11 w-11 p-0 text-muted-foreground hover:text-foreground hover:bg-muted"
            aria-label="Add to playlist"
            title="Add to playlist"
            onClick={(event) => {
              sheetOpenerRef.current = event.currentTarget;
              setIsPlaylistSheetOpen(true);
            }}
          >
            <Icon name="plus" className="h-4 w-4" />
          </Button>
          <SleepTimerControl
            sleepTimerEndAt={sleepTimerEndAt}
            sleepTimerLabel={sleepTimerLabel}
            onStart={onStartSleepTimer}
            onClear={onClearSleepTimer}
            triggerClassName="h-11 w-11 p-0"
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={(event) => {
              sheetOpenerRef.current = event.currentTarget;
              setIsOverflowOpen(true);
            }}
            aria-label="More actions"
            className="h-11 w-11 p-0 text-muted-foreground hover:text-foreground hover:bg-muted"
            title="More actions"
          >
            <Icon name="dots-horizontal" className="h-4 w-4" />
          </Button>
        </div>
      </FullPlayerSheet>

      <BottomSheet
        open={isOverflowOpen}
        onOpenChange={setIsOverflowOpen}
        title="Track actions"
        header="Track actions"
        description="Additional actions for the current track"
        returnFocusRef={sheetOpenerRef}
      >
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={handlePlayNext}
            className="flex items-center gap-3 rounded-md min-h-[52px] px-3 py-3 text-left hover:bg-accent transition-colors"
          >
            <Icon name="play" className="h-5 w-5" />
            <span className="text-sm">Play Next</span>
          </button>
          <button
            type="button"
            onClick={handleAddToUpNext}
            className="flex items-center gap-3 rounded-md min-h-[52px] px-3 py-3 text-left hover:bg-accent transition-colors"
          >
            <Icon name="arrow-right" className="h-5 w-5" />
            <span className="text-sm">Add to Up Next</span>
          </button>
          <button
            type="button"
            onClick={handleAddToQueue}
            className="flex items-center gap-3 rounded-md min-h-[52px] px-3 py-3 text-left hover:bg-accent transition-colors"
          >
            <Icon name="list-bullet" className="h-5 w-5" />
            <span className="text-sm">Add to Queue</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsOverflowOpen(false);
              setIsDetailsOpen(true);
            }}
            className="flex items-center gap-3 rounded-md min-h-[52px] px-3 py-3 text-left hover:bg-accent transition-colors"
          >
            <Icon name="eye-open" className="h-5 w-5" />
            <span className="text-sm">Track Details</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onDownload();
              setIsOverflowOpen(false);
            }}
            disabled={isDownloading}
            className="flex items-center gap-3 rounded-md min-h-[52px] px-3 py-3 text-left hover:bg-accent transition-colors disabled:opacity-50"
          >
            <Icon
              name={isDownloading ? "arrow-path" : "download"}
              className={`h-5 w-5 ${isDownloading ? "animate-spin" : ""}`}
            />
            <span className="text-sm">Download</span>
          </button>
        </div>
      </BottomSheet>

      <BottomSheet
        open={isPlaylistSheetOpen}
        onOpenChange={setIsPlaylistSheetOpen}
        title="Add to playlist"
        header="Add to playlist"
        description="Add this track to one of your playlists"
        returnFocusRef={sheetOpenerRef}
        className="max-h-[60vh]"
        data-testid="player-add-to-playlist-sheet"
      >
        <AddToPlaylistMenu
          variant="sheet"
          constrainHeight
          trackId={track.id}
          trackTitle={track.title}
          onSuccess={() => setIsPlaylistSheetOpen(false)}
        />
      </BottomSheet>

      <TrackDetailsDialog trackId={track.id} open={isDetailsOpen} onOpenChange={setIsDetailsOpen} />
    </>
  );
}

function PlayerDesktopBar({
  track,
  isPlaying,
  isAudioLoading,
  isBuffering,
  autoplayBlocked,
  currentTime,
  duration,
  loopMode,
  isShuffleEnabled,
  isDownloading,
  sleepTimerEndAt,
  sleepTimerLabel,
  hasNext,
  hasPrevious,
  isMuted,
  volume,
  onPrevious,
  onNext,
  onTogglePlayPause,
  onToggleLoop,
  onToggleShuffle,
  onClose,
  onDownload,
  onSeek,
  onSeekStart,
  onSeekEnd,
  onVolumeChange,
  onToggleMute,
  onStartSleepTimer,
  onClearSleepTimer,
}: PlayerChromeProps) {
  // Music video (MV-10): an entry to the video view, never a picture in the bar.
  const trackVideo = useTrackVideo();
  const videoPresence = useTrackVideoPresence(trackVideo ? track.id : null);
  return (
    <div className="hidden min-w-0 items-center gap-4 md:flex" data-testid="player-desktop-bar">
      <div className="flex min-w-0 flex-1 max-w-xs items-center gap-3 lg:max-w-sm">
        {/* The disc is as wide as the cover (3.5rem) and slides out 35% of that width; the
            stage makes room for it only while it is out, so the title closes up on pause. */}
        <RecordStage
          playing={isPlaying}
          className="size-14 shrink-0 transition-[margin] duration-450 ease-[cubic-bezier(0.2,0.8,0.2,1)] data-[record-out=true]:mr-[calc(3.5rem*0.35)] motion-reduce:transition-none"
          data-testid="desktop-cover-stage"
        >
          <TrackThumbnail
            title={track.title}
            artist={track.artist.name}
            coverImage={track.coverImage}
            alt={track.title}
            size="lg"
            className="relative shadow-md"
          />
        </RecordStage>
        <PlayerTrackIdentity
          track={track}
          titleClassName="text-sm font-semibold"
          artistClassName="text-xs text-muted-foreground"
          className="flex-1"
        />
      </div>

      <div className="flex min-w-0 max-w-2xl flex-1 flex-col items-center gap-2">
        <PlayerTransportControls
          isPlaying={isPlaying}
          isAudioLoading={isAudioLoading}
          isBuffering={isBuffering}
          autoplayBlocked={autoplayBlocked}
          hasNext={hasNext}
          hasPrevious={hasPrevious}
          onPrevious={onPrevious}
          onNext={onNext}
          onTogglePlayPause={onTogglePlayPause}
        />
        <PlayerSeekBar
          currentTime={currentTime}
          duration={duration}
          onSeek={onSeek}
          onSeekStart={onSeekStart}
          onSeekEnd={onSeekEnd}
        />
      </div>

      <div className="hidden items-center gap-2 md:flex">
        {trackVideo && videoPresence.hasVideo ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={(event) => trackVideo.open(track.id, "video-view", event.currentTarget)}
            aria-label="Watch video"
            title="Watch video"
            className="h-11 w-11 p-0"
          >
            <Icon name="video-camera" className="h-4 w-4" />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          onClick={onToggleMute}
          aria-label={isMuted ? "Unmute" : "Mute"}
          className="h-8 w-8 p-0"
          title={isMuted ? "Unmute (M)" : "Mute (M)"}
        >
          <Icon
            name={isMuted || volume === 0 ? "speaker-x-mark" : "speaker-wave"}
            className="h-4 w-4"
          />
        </Button>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={isMuted ? 0 : volume}
          onChange={onVolumeChange}
          className="h-1 w-20 cursor-pointer appearance-none rounded-lg bg-muted accent-primary"
          aria-label="Volume"
        />
      </div>
      <SleepTimerControl
        sleepTimerEndAt={sleepTimerEndAt}
        sleepTimerLabel={sleepTimerLabel}
        onStart={onStartSleepTimer}
        onClear={onClearSleepTimer}
      />
      <div className="flex shrink-0 items-center gap-1">
        <ShowLyricsButton variant="desktop" />
        <QueueSheet isPlaying={isPlaying} onTogglePlayPause={onTogglePlayPause} />
        <PlayerLoopShuffleDownload
          loopMode={loopMode}
          isShuffleEnabled={isShuffleEnabled}
          isDownloading={isDownloading}
          onToggleLoop={onToggleLoop}
          onToggleShuffle={onToggleShuffle}
          onDownload={onDownload}
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
          aria-label="Close player"
          className="h-8 w-8 p-0"
        >
          <Icon name="x-mark" className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

export { PlayerDesktopBar, PlayerMiniBar, PlayerNowPlayingSheet, ShowLyricsButton };
export type { PlayerChromeProps };
