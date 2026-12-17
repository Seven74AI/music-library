import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useSyncExternalStore,
  memo,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Link, useFetcher } from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-provider";
import { NowPlayingBars } from "#app/components/now-playing-bars";
import { useRowReveal } from "#app/hooks/use-row-reveal";
import { useOfflineRowUnavailable } from "#app/hooks/use-offline-row-unavailable.ts";
import { FlagForReviewDialog } from "#app/components/flag-for-review-dialog.tsx";
import { TrackThumbnail } from "#app/components/track-thumbnail";
import { Button } from "#app/components/ui/button";
import { Checkbox } from "#app/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "#app/components/ui/dropdown-menu.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { BottomSheet, SHEET_CLOSE_MS } from "#app/components/ui/bottom-sheet.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#app/components/ui/tooltip";
import { toast } from "#app/components/ui/use-toast.ts";
import {
  useOfflineTrackDownload,
  type OfflineDownloadTrack,
} from "#app/hooks/use-offline-track-download.ts";
import { useTrackAudioFileDownload } from "#app/hooks/use-track-audio-file-download.ts";
import { type DiscoverSortOption } from "#app/utils/discover.ts";
import { formatDuration } from "#app/utils/format-duration.ts";
import { isPlayableTrack } from "#app/utils/playable-track";
import { type TrackPopularityStats } from "#app/utils/discover.ts";
import { formatPopularityStats } from "#app/utils/popularity-format.ts";
import { useIsMobile } from "#app/utils/use-mobile.ts";
import { useOptionalUser, userIsCuratorOrAdmin } from "#app/utils/user.ts";
import { AddToPlaylistMenu } from "./add-to-playlist-menu";
import { NotesBadge } from "./notes-badge";
import { AddToRoomQueueAction } from "./party-room/add-to-room-queue-action";
import { ReportIssueDialog } from "./report-issue-dialog";
import { useMetadataClipboard } from "./metadata-clipboard.tsx";
import { TrackDetailsDialog } from "./track-details-dialog";
import {
  clearRestoredTrackDialog,
  getRestoredDialogs,
  getServerRestoredDialogs,
  subscribeRestoredDialogs,
} from "#app/features/curator/session-restore.ts";
import { useOptionalPartyRoom } from "#app/features/party-room/party-room-provider.tsx";
import {
  isAudioProcessing,
  isAudioUnavailable,
} from "#app/features/audio-archive/audio-processing.ts";

interface TrackListItemData {
  id: string;
  title: string;
  artist: { id: string; name: string };
  duration: number | null;
  coverImage: { objectKey: string } | null;
  thumbnailUrl?: string | null; // Placeholder thumbnail URL (e.g., from YouTube) when coverImage is not available
  serviceUrl: string | null;
  service?: { displayName: string; logoUrl: string | null } | null;
  audioFiles?: Array<{ id: string; format: string | null; objectKey: string }>;
  /**
   * ArchiveJob state. Omitted (undefined) keeps the legacy rule: "Archiving" whenever no audio.
   * Given, a `completed` job with no audio file hides the chip, a `failed` one shows "Audio
   * unavailable" instead (gh-805), and any other state (none, pending, processing) keeps it.
   */
  archiveJob?: { status: string } | null;
  album?: { id: string; name: string } | null;
  isInUserLibrary?: boolean;
  releaseDate?: string | Date | null;
  originalDate?: string | Date | null;
  createdAt?: string | Date | null;
  popularityStats?: TrackPopularityStats;
}

interface UserTrack {
  createdAt: string | Date;
}

interface TrackListItemProps {
  track: TrackListItemData;
  userTrack: UserTrack;
  index: number;
  playlistContext?: {
    type:
      | "library"
      | "playlist"
      | "artist"
      | "album"
      | "track"
      | "discover"
      | "onRepeatSnapshot"
      | "downloads";
    playlistId?: string;
    artistId?: string;
    albumId?: string;
    trackId?: string;
    sort?: "custom" | "title" | "artist" | "duration" | "dateAdded";
    librarySort?: "dateAdded" | "mostPlayedMonth" | "mostPlayedEver";
    discoverSort?: DiscoverSortOption;
    sortDirection?: "asc" | "desc";
    snapshotId?: string;
  };
  isDeleted?: boolean;
  showQueueActions?: boolean;
  onRemoveFromQueue?: (trackId: string) => void;
  showPlaylistActions?: boolean;
  onRemoveFromPlaylist?: (trackId: string) => void;
  playlists?: Array<{
    id: string;
    title: string;
    description: string | null;
    _count: { tracks: number };
  }>;
  showDuration?: boolean; // New prop to control duration display
  variant?: "default" | "compact";
  showQuickAddToPlaylist?: boolean;
  /** Visible control beside add-to-playlist. Hidden once the track is saved. */
  showAddToLibrary?: boolean;
  /** When false, playTrack resolves spine position by track id instead of list index */
  usePlaybackIndex?: boolean;
  /** Render prop for custom per-track action buttons. Receives trackId, isInLibrary, and isDeleted. */
  itemActions?: (props: { trackId: string; isInLibrary: boolean; isDeleted: boolean }) => ReactNode;
  /** Static per-track action content; preferred over itemActions when both are set. */
  itemActionsContent?: ReactNode;
  /** When true, "Download" saves the audio file to disk (browser download) inside the three-dot menu */
  showAudioFileDownload?: boolean;
  /** When set, offline pin/remove actions appear inside the three-dot menu (PWA offline storage) */
  offlineDownloadTrack?: OfflineDownloadTrack;
  offlineDownloadPlaylistId?: string;
  /** Shown beside the title on the Downloads page when set. */
  offlineStorageKind?: "downloaded" | "auto-cached";
  /** Called after a successful offline download toggle from the row menu. */
  onOfflineDownloadChange?: () => void;
  /** When true, show a checkbox for bulk selection */
  showCheckbox?: boolean;
  /** When true, the track is selected */
  isSelected?: boolean;
  /** Callback when checkbox is toggled */
  onToggleSelection?: (trackId: string) => void;
  /** Curator notes on this track. The badge stays hidden when this is 0. */
  curatorNotesCount?: number;
  /**
   * ARIA role for the row root. Defaults to "listitem" (list consumers).
   * Pass "presentation" when an ancestor already provides list-item
   * semantics — e.g. a real `<li>` wrapper or a sortable item that carries
   * `role="listitem"` itself, so the inner row is not announced as a
   * nested list item.
   */
  listRole?: "listitem" | "presentation";
}

/**
 * Individual track list item component with responsive menu system
 *
 * On mobile: Uses bottom sheets for track actions (Spotify-like UX)
 * On desktop: Uses dropdown menus for track actions
 *
 * Features:
 * - Play/pause functionality with visual feedback
 * - Track thumbnail and metadata display
 * - Responsive action menu (sheet on mobile, dropdown on desktop)
 * - Add to playlist functionality with duplicate detection
 * - External link actions
 * - Report Issue for any signed-in user
 * - "View track details" opens `TrackDetailsDialog` for everyone: the server
 *   decides between the curator metadata editor and the read-only panel
 *
 * @param track - Track data including title, artist, duration, etc.
 * @param userTrack - User-specific track data (creation date, etc.)
 * @param index - Position in the list (for numbering)
 * @param playlistContext - Context for playlist-specific actions
 * @param showQueueActions - Whether to show queue-related actions
 * @param onRemoveFromQueue - Callback for removing track from queue
 * @param playlists - Available playlists for "Add to Playlist" functionality
 * @param itemActions - Optional render prop for custom per-track action buttons
 *
 * @example
 * ```tsx
 * <TrackListItem
 *   track={trackData}
 *   userTrack={userTrackData}
 *   index={0}
 *   playlists={userPlaylists}
 * />
 * ```
 */
export const TrackListItem = memo(function TrackListItem({
  track,
  userTrack: _userTrack,
  index,
  playlistContext,
  isDeleted,
  showQueueActions,
  onRemoveFromQueue,
  showPlaylistActions,
  onRemoveFromPlaylist,
  playlists,
  showDuration = true,
  variant = "default",
  showQuickAddToPlaylist = false,
  showAddToLibrary = false,
  usePlaybackIndex = true,
  itemActions,
  itemActionsContent,
  showAudioFileDownload = false,
  offlineDownloadTrack,
  offlineDownloadPlaylistId,
  offlineStorageKind,
  onOfflineDownloadChange,
  showCheckbox = false,
  isSelected = false,
  onToggleSelection,
  curatorNotesCount = 0,
  listRole = "listitem",
}: TrackListItemProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isActionsSheetOpen, setIsActionsSheetOpen] = useState(false);
  // One bottom sheet hosts both views: the actions list and the playlist picker.
  const [sheetView, setSheetView] = useState<"actions" | "playlists">("actions");
  const sheetOpenerRef = useRef<HTMLElement | null>(null);
  const [isReportDialogOpen, setIsReportDialogOpen] = useState(false);
  const [isFlagDialogOpen, setIsFlagDialogOpen] = useState(false);
  const [addedToLibrary, setAddedToLibrary] = useState(false);
  const libraryFetcher = useFetcher();
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  // Stays true for SHEET_CLOSE_MS after the editor closes, so its exit animation (the phone sheet
  // sliding down, 380 ms) plays before the dialog unmounts.
  const [isEditorMounted, setIsEditorMounted] = useState(false);
  useEffect(() => {
    if (isEditorOpen) {
      setIsEditorMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setIsEditorMounted(false), SHEET_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [isEditorOpen]);
  const [editorRestore, setEditorRestore] = useState<{
    tab?: string;
    unsavedChanges?: Record<string, unknown>;
  } | null>(null);
  const isMobile = useIsMobile();
  const clipboard = useMetadataClipboard(track.id);
  const restoredDialogs = useSyncExternalStore(
    subscribeRestoredDialogs,
    getRestoredDialogs,
    getServerRestoredDialogs,
  );
  const restoredTrackDialog = restoredDialogs.find(
    (dialog) => dialog.dialogType === "track-edit" && dialog.entityId === track.id,
  );
  const user = useOptionalUser();
  const canFlagForReview = userIsCuratorOrAdmin(user);
  const party = useOptionalPartyRoom();
  // A Listener in an open room has no "Add to room queue". Name the personal
  // queue so Play next / Add to queue are not read as room controls.
  const labelPersonalQueue = Boolean(user) && party?.room?.status === "open" && !party.canAddTracks;
  const playNextLabel = labelPersonalQueue ? "Play next in your queue" : "Play next";
  const addToUpNextLabel = labelPersonalQueue ? "Add to up next in your queue" : "Add to up next";
  const addToQueueLabel = labelPersonalQueue ? "Add to your queue" : "Add to queue";
  const {
    currentTrack,
    currentIndex,
    isPlaying,
    isBuffering,
    playTrack,
    pauseTrack,
    resumeTrack,
    playNextTrack,
    addToUpNext,
    addToQueue,
  } = useAudioPlayer();

  const handleRemoveFromQueue = useCallback(() => {
    if (onRemoveFromQueue) {
      onRemoveFromQueue(track.id);
    }
  }, [track.id, onRemoveFromQueue]);

  const handleOpenPlaylistSheet = useCallback(() => {
    setSheetView("playlists");
  }, []);

  const handlePlaylistSuccess = useCallback(() => {
    setIsActionsSheetOpen(false);
  }, []);

  const handleOpenReportDialog = useCallback(() => {
    setIsActionsSheetOpen(false);
    // Opening a dialog in the same turn as a menu or sheet close loops Radix
    // focus restoration. On mobile, also wait for the sheet close animation (380ms) so
    // its overlay does not cover the dialog.
    window.setTimeout(
      () => {
        setIsReportDialogOpen(true);
      },
      isMobile ? SHEET_CLOSE_MS : 0,
    );
  }, [isMobile]);

  // Open after the menu or sheet finishes closing. Opening a dialog in the same
  // turn as a Radix menu close traps focus in a loop.
  const openFlagDialog = useCallback(() => {
    window.setTimeout(() => setIsFlagDialogOpen(true), 0);
  }, []);

  // Open the details dialog only once the menu or sheet has closed. On desktop
  // the dropdown's onCloseAutoFocus opens it after focus is back on the row's
  // More actions button, so closing the dialog returns focus there (a dialog
  // opened while the menu is still mounted returns focus to a removed item and
  // the list stops answering the keyboard). On mobile, wait for the sheet's
  // close animation so its overlay does not cover the dialog.
  const openDetailsOnMenuCloseRef = useRef(false);
  const moreActionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const detailsReturnFocusRef = useRef<HTMLElement | null>(null);
  const handleOpenTrackEditor = useCallback(() => {
    if (!isMobile) {
      detailsReturnFocusRef.current = moreActionsTriggerRef.current;
      openDetailsOnMenuCloseRef.current = true;
      return;
    }
    detailsReturnFocusRef.current = sheetOpenerRef.current;
    setIsActionsSheetOpen(false);
    window.setTimeout(() => {
      setIsEditorOpen(true);
    }, SHEET_CLOSE_MS);
  }, [isMobile]);

  const handleMoreActionsMenuCloseAutoFocus = useCallback(() => {
    if (!openDetailsOnMenuCloseRef.current) return;
    openDetailsOnMenuCloseRef.current = false;
    setIsEditorOpen(true);
  }, []);

  // TrackDetailsDialog is controlled and has no Radix trigger, so on close Radix
  // leaves focus on <body>. Put it back on the button that opened it, without
  // scrolling, so the list keeps answering the keyboard where the user left it.
  const handleEditorOpenChange = useCallback((open: boolean) => {
    setIsEditorOpen(open);
    if (open) return;
    // A restored tab and draft belong to that one reopening, not to later opens.
    setEditorRestore(null);
    const returnTarget = detailsReturnFocusRef.current;
    detailsReturnFocusRef.current = null;
    window.setTimeout(() => {
      if (returnTarget?.isConnected) returnTarget.focus({ preventScroll: true });
    }, 0);
  }, []);

  const openPasteMetadata = useCallback(() => {
    setIsActionsSheetOpen(false);
    clipboard.openPaste(isMobile ? SHEET_CLOSE_MS : 0);
  }, [clipboard, isMobile]);

  useEffect(() => {
    if (!canFlagForReview || !restoredTrackDialog) return;
    setEditorRestore({
      tab: restoredTrackDialog.tab,
      unsavedChanges: restoredTrackDialog.unsavedChanges,
    });
    setIsEditorOpen(true);
    clearRestoredTrackDialog(track.id);
  }, [canFlagForReview, restoredTrackDialog, track.id]);

  const hasAudioFiles = isPlayableTrack({ audioFiles: track.audioFiles, isDeleted });
  const hasNoAudioFile = (track.audioFiles?.length ?? 0) === 0;
  const showAudioUnavailable =
    !isDeleted &&
    isAudioUnavailable({
      hasAudioFile: !hasNoAudioFile,
      archiveJobStatus: track.archiveJob?.status,
    });
  const showArchiving =
    !isDeleted &&
    hasNoAudioFile &&
    !showAudioUnavailable &&
    track.archiveJob?.status !== "completed";
  const isDownloadInFlight = isAudioProcessing({
    hasAudioFile: !hasNoAudioFile,
    archiveJobStatus: track.archiveJob?.status,
  });
  // Audio still owed (pending/processing job) or its download failed: show the play and queue
  // actions disabled, with the reason, instead of hiding them (gh-841). Handlers keep their guard.
  const isAudioNotReady = !isDeleted && (isDownloadInFlight || showAudioUnavailable);
  const audioNotReadyHint = showAudioUnavailable
    ? "Audio unavailable"
    : "Audio is still being processed";
  const showLibraryButton = showAddToLibrary && track.isInUserLibrary === false && !addedToLibrary;
  const canDownloadAudio = showAudioFileDownload || addedToLibrary;

  // The optimistic "added" belongs to one track, and ends when its real flag arrives.
  const [syncedLibrary, setSyncedLibrary] = useState({
    trackId: track.id,
    isInUserLibrary: track.isInUserLibrary,
  });
  if (
    syncedLibrary.trackId !== track.id ||
    syncedLibrary.isInUserLibrary !== track.isInUserLibrary
  ) {
    setSyncedLibrary({ trackId: track.id, isInUserLibrary: track.isInUserLibrary });
    setAddedToLibrary(false);
  }

  useEffect(() => {
    const result = libraryFetcher.data;
    if (!result || libraryFetcher.state !== "idle" || typeof result !== "object") return;
    if ("status" in result && result.status === "error") setAddedToLibrary(false);
  }, [libraryFetcher.data, libraryFetcher.state]);

  const handleAddToLibrary = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      if (libraryFetcher.state !== "idle") return;
      setAddedToLibrary(true);
      void libraryFetcher.submit(
        { trackId: track.id, action: "add" },
        { method: "post", action: "/resources/track-library" },
      );
    },
    [libraryFetcher, track.id],
  );

  // Radix dropdowns portal outside the row. React still bubbles events through the
  // portal's React tree (not the DOM tree), so dropdown content must stopPropagation /
  // preventDefault or the row's onClick=play would fire.
  // Mobile sheets avoid this by rendering as siblings of the row (see below) — overlay
  // dismiss cannot be fixed with stopPropagation on SheetContent alone (Overlay is a sibling).
  // See: https://github.com/radix-ui/primitives/issues/1242
  //      https://github.com/radix-ui/primitives/issues/2267
  //      https://github.com/radix-ui/primitives/issues/3099
  //      https://react.dev/reference/react-dom/createPortal#handling-events-from-a-portal
  const handleMenuPointerDown = useCallback((event: PointerEvent) => {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.closest('input, textarea, select, [contenteditable="true"]')
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, []);

  // Backup click guard for nested dropdown portals.
  const handleMenuClick = useCallback((event: React.MouseEvent) => {
    event.stopPropagation();
  }, []);

  // Current row is the loaded track. Pause is only for audio that is actually playing.
  const isCurrentTrack = usePlaybackIndex
    ? currentTrack?.id === track.id && currentIndex === index
    : currentTrack?.id === track.id;
  const showPauseIcon = isCurrentTrack && isPlaying;
  // Offline and the audio is not on this device: dim the row and say so on tap.
  const isOfflineUnavailable = useOfflineRowUnavailable(track.id) && !isCurrentTrack;
  const reveal = useRowReveal(index);

  const handlePlayTrack = useCallback(() => {
    if (!hasAudioFiles) {
      return;
    }
    if (isOfflineUnavailable) {
      // The toast is a role="status" region, so screen readers hear it too.
      toast({ title: "Not available offline." });
      return;
    }
    if (isCurrentTrack && isPlaying) {
      pauseTrack();
      return;
    }
    if (isCurrentTrack && !isPlaying) {
      resumeTrack();
      return;
    }
    const context = playlistContext || { type: "library" as const };
    if (usePlaybackIndex) {
      playTrack(track, context, index);
      return;
    }
    playTrack(track, context);
  }, [
    hasAudioFiles,
    isOfflineUnavailable,
    isCurrentTrack,
    isPlaying,
    pauseTrack,
    resumeTrack,
    track,
    playlistContext,
    index,
    playTrack,
    usePlaybackIndex,
  ]);

  const openSheet = useCallback((view: "actions" | "playlists", opener: HTMLElement) => {
    // Remember the button so focus returns to it even where taps do not focus buttons.
    sheetOpenerRef.current = opener;
    setSheetView(view);
    setIsActionsSheetOpen(true);
  }, []);

  const handleQuickAddToPlaylist = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (isMobile) {
        openSheet("playlists", event.currentTarget);
      }
    },
    [isMobile, openSheet],
  );

  const handlePlayNext = useCallback(() => {
    if (!hasAudioFiles) return;

    playNextTrack(track);
    toast({
      title: "Success",
      description: `"${track.title}" will play next`,
      variant: "success",
    });
    setIsActionsSheetOpen(false);
  }, [hasAudioFiles, playNextTrack, track]);

  const handleAddToUpNext = useCallback(() => {
    if (!hasAudioFiles) return;

    addToUpNext(track);
    toast({
      title: "Success",
      description: `"${track.title}" added to up next`,
      variant: "success",
    });
    setIsActionsSheetOpen(false);
  }, [hasAudioFiles, addToUpNext, track]);

  const handleAddToQueue = useCallback(() => {
    if (!hasAudioFiles) return;

    addToQueue(track);
    toast({
      title: "Success",
      description: `"${track.title}" added to queue`,
      variant: "success",
    });
    setIsActionsSheetOpen(false);
  }, [hasAudioFiles, addToQueue, track]);

  const isCompact = variant === "compact";
  const rowClassName = isCompact
    ? "group flex items-center gap-3 rounded-lg px-1 py-2.5 sm:px-3 hover:bg-muted/50 transition-colors min-h-14"
    : "group flex items-center gap-3 px-1 py-2 sm:gap-4 sm:px-4 rounded-md hover:bg-muted/50 transition-colors min-h-20";

  return (
    <>
      <div
        className={`${rowClassName} ${hasAudioFiles ? "press-feedback" : ""} ${isCurrentTrack ? "bg-primary/5" : ""} ${
          isDeleted ? "opacity-60" : ""
        } ${
          // 50% opacity halves the secondary text contrast too, so it uses the full-strength
          // foreground (3.5:1 light, 4.9:1 dark at 50%) to stay above 3:1.
          isOfflineUnavailable ? "opacity-50 [&_.text-muted-foreground]:text-foreground" : ""
        } ${reveal.className ?? ""}`}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={hasAudioFiles ? handlePlayTrack : undefined}
        data-offline-unavailable={isOfflineUnavailable ? "true" : undefined}
        role={listRole}
        {...(listRole === "presentation"
          ? {}
          : {
              "aria-label": `Track ${index + 1}: ${track.title} by ${track.artist.name}${isDeleted ? " (Deleted from YouTube)" : ""}${isCurrentTrack ? ", Now playing" : ""}`,
            })}
        style={hasAudioFiles ? { cursor: "pointer", ...reveal.style } : reveal.style}
      >
        {/* Checkbox for bulk selection */}
        {showCheckbox && (
          <div className="w-8 flex items-center justify-center min-w-8">
            <Checkbox
              checked={isSelected}
              onCheckedChange={() => {
                if (onToggleSelection) {
                  onToggleSelection(track.id);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              aria-label={`Select ${track.title}`}
            />
          </div>
        )}

        {/* Track Number / Play Button */}
        {!isCompact && !showCheckbox && (
          <div className="w-8 flex items-center justify-center min-w-8">
            {hasAudioFiles && (isHovered || isCurrentTrack) ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePlayTrack();
                }}
                aria-label={showPauseIcon ? "Pause track" : `Play ${track.title}`}
              >
                <Icon name={showPauseIcon ? "pause" : "play"} className="h-4 w-4" />
              </Button>
            ) : isAudioNotReady && isHovered ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                disabled
                aria-label={`Play ${track.title} (${audioNotReadyHint.toLowerCase()})`}
              >
                <Icon name="play" className="h-4 w-4" />
              </Button>
            ) : (
              <span
                className="text-sm text-muted-foreground group-hover:text-foreground transition-colors"
                aria-label={`Track number ${index + 1}`}
              >
                {index + 1}
              </span>
            )}
          </div>
        )}

        {/* Track Info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3">
            {/* Thumbnail */}
            <div className="flex-shrink-0">
              <TrackThumbnail
                title={track.title}
                artist={track.artist.name}
                coverImage={track.coverImage}
                thumbnailUrl={track.thumbnailUrl}
                alt={track.title}
                size="sm"
              />
            </div>

            {/* Title and Artist */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <div
                  className={`min-w-0 truncate font-medium text-sm transition-colors ${
                    isCurrentTrack ? "text-brand-ink" : "group-hover:text-foreground"
                  }`}
                >
                  {track.title}
                </div>
                {isCurrentTrack ? <span className="sr-only">Now playing</span> : null}
                <NotesBadge count={curatorNotesCount} onClick={() => setIsNotesOpen(true)} />
                {showArchiving ? (
                  <span
                    className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                    title={isDownloadInFlight ? "Audio is being downloaded" : undefined}
                  >
                    Archiving
                  </span>
                ) : null}
                {showAudioUnavailable ? (
                  <span
                    className="shrink-0 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive"
                    title="The audio download failed"
                  >
                    Audio unavailable
                  </span>
                ) : null}
                {offlineStorageKind === "downloaded" ? (
                  <span
                    className="shrink-0 rounded bg-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                    title="Saved on this device until you remove it"
                    onClick={(event) => event.stopPropagation()}
                  >
                    Downloaded
                  </span>
                ) : null}
                {offlineStorageKind === "auto-cached" ? (
                  <span
                    className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                    title="Saved automatically while you listened; may be cleared when space is low"
                    onClick={(event) => event.stopPropagation()}
                  >
                    Auto-cached
                  </span>
                ) : null}
                {isDeleted && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div className="flex-shrink-0">
                        <Icon
                          name="question-mark-circled"
                          className="h-4 w-4 text-muted-foreground"
                        />
                      </div>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>This video has been deleted from YouTube</p>
                    </TooltipContent>
                  </Tooltip>
                )}
                {track.service?.displayName === "YouTube" && !isDeleted && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div className="flex-shrink-0">
                        <Icon name="youtube" className="h-4 w-4 text-red-500" />
                      </div>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>This track comes from YouTube</p>
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
              <div className="text-xs text-muted-foreground truncate">
                {track.artist.name}
                {isDeleted && (
                  <span className="ml-2 text-muted-foreground/70">• Deleted from YouTube</span>
                )}
              </div>
              {track.album?.name ? (
                <Link
                  to={`/albums/${track.album.id}`}
                  className="block truncate text-xs text-muted-foreground hover:underline"
                  onClick={(event) => event.stopPropagation()}
                >
                  {track.album.name}
                </Link>
              ) : null}
              {track.popularityStats && formatPopularityStats(track.popularityStats, true) && (
                <div className="text-xs text-muted-foreground/80 truncate">
                  {formatPopularityStats(track.popularityStats, true)}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Duration */}
        {showDuration && (
          <div className="hidden md:flex text-xs text-muted-foreground w-12 text-center">
            {formatDuration(track.duration)}
          </div>
        )}

        {/* Actions */}
        <div
          className={`flex items-center gap-1 ${
            showQuickAddToPlaylist || showLibraryButton ? "shrink-0" : "w-8"
          }`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {showQuickAddToPlaylist &&
            playlists != null &&
            (isMobile ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                aria-label="Add to playlist"
                onClick={handleQuickAddToPlaylist}
              >
                <Icon name="plus" className="h-4 w-4" />
              </Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0"
                    aria-label="Add to playlist"
                  >
                    <Icon name="plus" className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  onPointerDown={handleMenuPointerDown}
                  onClick={handleMenuClick}
                >
                  <AddToPlaylistMenu
                    trackId={track.id}
                    trackTitle={track.title}
                    playlists={playlists}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            ))}
          {showLibraryButton ? (
            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0 px-2"
              aria-label="Add to library"
              disabled={libraryFetcher.state !== "idle"}
              onClick={handleAddToLibrary}
            >
              {libraryFetcher.state !== "idle" ? (
                <Icon name="update" className="h-4 w-4 animate-spin" />
              ) : (
                "Add to library"
              )}
            </Button>
          ) : null}
          {isMobile ? (
            /* Mobile: Bottom Sheet */
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              aria-label="More actions"
              onClick={(event) => openSheet("actions", event.currentTarget)}
            >
              <Icon name="dots-horizontal" className="h-4 w-4" />
            </Button>
          ) : (
            /* Desktop: Dropdown Menu */
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  ref={moreActionsTriggerRef}
                  variant="ghost"
                  size="sm"
                  className="h-8 w-8 p-0"
                  aria-label="More actions"
                >
                  <Icon name="dots-horizontal" className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onPointerDown={handleMenuPointerDown}
                onClick={handleMenuClick}
                onCloseAutoFocus={handleMoreActionsMenuCloseAutoFocus}
              >
                <DropdownMenuItem
                  onClick={(event) => {
                    event.stopPropagation();
                    handleOpenTrackEditor();
                  }}
                >
                  <Icon name="eye-open" className="h-4 w-4 mr-2" />
                  View track details
                </DropdownMenuItem>
                {canFlagForReview ? (
                  <>
                    <DropdownMenuItem
                      className="min-h-11"
                      onSelect={() => {
                        void clipboard.copy();
                      }}
                    >
                      <Icon name="file-text" className="mr-2 h-4 w-4" />
                      Copy Metadata
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-11" onSelect={openPasteMetadata}>
                      <Icon name="pencil-1" className="mr-2 h-4 w-4" />
                      Paste Metadata
                    </DropdownMenuItem>
                  </>
                ) : null}
                {user ? (
                  <DropdownMenuItem onSelect={handleOpenReportDialog}>
                    <Icon name="question-mark-circled" className="h-4 w-4 mr-2" />
                    Report Issue
                  </DropdownMenuItem>
                ) : null}
                {canFlagForReview && (
                  <DropdownMenuItem onSelect={openFlagDialog}>
                    <Icon name="file-text" className="h-4 w-4 mr-2" />
                    Flag for review
                  </DropdownMenuItem>
                )}
                {track.serviceUrl && (
                  <DropdownMenuItem asChild>
                    <a
                      href={track.serviceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center"
                    >
                      <Icon name="link-2" className="h-4 w-4 mr-2" />
                      Open on YouTube
                    </a>
                  </DropdownMenuItem>
                )}
                {playlists != null && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <Icon name="plus" className="h-4 w-4 mr-2" />
                      Add to Playlist
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent
                      onPointerDown={handleMenuPointerDown}
                      onClick={handleMenuClick}
                    >
                      <AddToPlaylistMenu
                        trackId={track.id}
                        trackTitle={track.title}
                        playlists={playlists}
                      />
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                {hasAudioFiles && (
                  <>
                    <DropdownMenuItem onClick={handlePlayNext}>
                      <Icon name="arrow-right" className="h-4 w-4 mr-2" />
                      {playNextLabel}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleAddToUpNext}>
                      <Icon name="list-bullet" className="h-4 w-4 mr-2" />
                      {addToUpNextLabel}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleAddToQueue}>
                      <Icon name="plus" className="h-4 w-4 mr-2" />
                      {addToQueueLabel}
                    </DropdownMenuItem>
                    <AddToRoomQueueAction trackId={track.id} variant="dropdown" />
                  </>
                )}
                {isAudioNotReady && (
                  <>
                    <DropdownMenuItem disabled>
                      <Icon name="arrow-right" className="h-4 w-4 mr-2" />
                      {playNextLabel}
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled>
                      <Icon name="list-bullet" className="h-4 w-4 mr-2" />
                      {addToUpNextLabel}
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled>
                      <Icon name="plus" className="h-4 w-4 mr-2" />
                      {addToQueueLabel}
                    </DropdownMenuItem>
                    <p className="px-2 pb-1 text-xs text-muted-foreground">{audioNotReadyHint}</p>
                  </>
                )}
                {canDownloadAudio && hasAudioFiles ? (
                  <AudioFileDownloadDropdownItem trackId={track.id} title={track.title} />
                ) : null}
                {offlineDownloadTrack ? (
                  <OfflineDownloadDropdownItem
                    track={offlineDownloadTrack}
                    playlistId={offlineDownloadPlaylistId}
                    onOfflineDownloadChange={onOfflineDownloadChange}
                  />
                ) : null}
                {showQueueActions && (
                  <DropdownMenuItem onClick={handleRemoveFromQueue}>
                    <Icon name="trash" className="h-4 w-4 mr-2" />
                    Remove from Queue
                  </DropdownMenuItem>
                )}
                {showPlaylistActions && onRemoveFromPlaylist && (
                  <DropdownMenuItem onClick={() => onRemoveFromPlaylist(track.id)}>
                    <Icon name="trash" className="h-4 w-4 mr-2" />
                    Remove from Playlist
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* Custom actions from render prop */}
        <div onClick={(e) => e.stopPropagation()}>
          {itemActionsContent ??
            itemActions?.({
              trackId: track.id,
              isInLibrary: !!track.isInUserLibrary,
              isDeleted: !!isDeleted,
            })}
        </div>

        {/* Current track: bars at the end of the row; they freeze while paused. */}
        {isCurrentTrack ? (
          <NowPlayingBars playing={isPlaying && !isBuffering} className="mr-1 shrink-0" />
        ) : null}
      </div>

      {/*
        Mobile sheets must be siblings of the row, not children of the onClick=play node.
        Sheet overlay/content portal to document.body, but React still bubbles events through
        this component tree (https://github.com/radix-ui/primitives/issues/1242,
        https://react.dev/reference/react-dom/createPortal#handling-events-from-a-portal).
        If the Sheet is under the row div, tapping the dimmed overlay to dismiss fires the
        row's play handler. stopPropagation on SheetContent does not cover the Overlay sibling.
      */}
      {curatorNotesCount > 0 ? (
        <TrackDetailsDialog
          trackId={track.id}
          open={isNotesOpen}
          onOpenChange={setIsNotesOpen}
          initialTab="notes"
        />
      ) : null}

      {isMobile && (
        <>
          {/* Actions + Add to playlist: one bottom sheet, two views */}
          <BottomSheet
            open={isActionsSheetOpen}
            onOpenChange={setIsActionsSheetOpen}
            title={sheetView === "playlists" ? "Add to playlist" : `Track actions: ${track.title}`}
            returnFocusRef={sheetOpenerRef}
            className="h-[60vh]"
            data-testid="track-actions-sheet"
            header={
              sheetView === "playlists" ? (
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-11 w-11 shrink-0 p-0"
                    aria-label="Back to track actions"
                    onClick={() => setSheetView("actions")}
                  >
                    <Icon name="arrow-left" className="h-5 w-5" />
                  </Button>
                  <span>Add to playlist</span>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <TrackThumbnail
                    title={track.title}
                    artist={track.artist.name}
                    coverImage={track.coverImage}
                    thumbnailUrl={track.thumbnailUrl}
                    alt={track.title}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-sm truncate" title={track.title}>
                      {track.title}
                    </div>
                    <div
                      className="text-xs text-muted-foreground truncate"
                      title={track.artist.name}
                    >
                      {track.artist.name}
                    </div>
                  </div>
                </div>
              )
            }
          >
            {sheetView === "playlists" ? (
              <AddToPlaylistMenu
                variant="sheet"
                constrainHeight
                trackId={track.id}
                trackTitle={track.title}
                playlists={playlists}
                onSuccess={handlePlaylistSuccess}
              />
            ) : (
              <div className="min-h-0 flex-1 space-y-1" data-testid="track-actions-scroll">
                <Button
                  variant="ghost"
                  className="w-full justify-start h-[52px] text-base"
                  onClick={handleOpenTrackEditor}
                >
                  <Icon name="eye-open" className="h-5 w-5 mr-3" />
                  View track details
                </Button>
                {canFlagForReview ? (
                  <>
                    <Button
                      variant="ghost"
                      className="h-[52px] w-full justify-start text-base"
                      onClick={() => {
                        setIsActionsSheetOpen(false);
                        void clipboard.copy();
                      }}
                    >
                      <Icon name="file-text" className="mr-3 h-5 w-5" />
                      Copy Metadata
                    </Button>
                    <Button
                      variant="ghost"
                      className="h-[52px] w-full justify-start text-base"
                      onClick={openPasteMetadata}
                    >
                      <Icon name="pencil-1" className="mr-3 h-5 w-5" />
                      Paste Metadata
                    </Button>
                  </>
                ) : null}
                {user ? (
                  <Button
                    variant="ghost"
                    className="w-full justify-start h-[52px] text-base"
                    onClick={handleOpenReportDialog}
                  >
                    <Icon name="question-mark-circled" className="h-5 w-5 mr-3" />
                    Report Issue
                  </Button>
                ) : null}
                {canFlagForReview && (
                  <Button
                    variant="ghost"
                    className="w-full justify-start h-[52px] text-base"
                    onClick={() => {
                      setIsActionsSheetOpen(false);
                      openFlagDialog();
                    }}
                  >
                    <Icon name="file-text" className="h-5 w-5 mr-3" />
                    Flag for review
                  </Button>
                )}
                {track.serviceUrl && (
                  <Button
                    variant="ghost"
                    className="w-full justify-start h-[52px] text-base"
                    asChild
                  >
                    <a href={track.serviceUrl} target="_blank" rel="noopener noreferrer">
                      <Icon name="link-2" className="h-5 w-5 mr-3" />
                      Open on YouTube
                    </a>
                  </Button>
                )}
                {playlists != null && (
                  <Button
                    variant="ghost"
                    className="w-full justify-start h-[52px] text-base"
                    onClick={handleOpenPlaylistSheet}
                  >
                    <Icon name="plus" className="h-5 w-5 mr-3" />
                    Add to Playlist
                  </Button>
                )}
                {hasAudioFiles && (
                  <>
                    <Button
                      variant="ghost"
                      className="w-full justify-start h-[52px] text-base"
                      onClick={handlePlayNext}
                    >
                      <Icon name="arrow-right" className="h-5 w-5 mr-3" />
                      {playNextLabel}
                    </Button>
                    <Button
                      variant="ghost"
                      className="w-full justify-start h-[52px] text-base"
                      onClick={handleAddToUpNext}
                    >
                      <Icon name="list-bullet" className="h-5 w-5 mr-3" />
                      {addToUpNextLabel}
                    </Button>
                    <Button
                      variant="ghost"
                      className="w-full justify-start h-[52px] text-base"
                      onClick={handleAddToQueue}
                    >
                      <Icon name="plus" className="h-5 w-5 mr-3" />
                      {addToQueueLabel}
                    </Button>
                    <AddToRoomQueueAction
                      trackId={track.id}
                      variant="sheet"
                      onDone={() => setIsActionsSheetOpen(false)}
                    />
                  </>
                )}
                {isAudioNotReady && (
                  <>
                    <Button
                      variant="ghost"
                      className="w-full justify-start h-[52px] text-base"
                      disabled
                    >
                      <Icon name="arrow-right" className="h-5 w-5 mr-3" />
                      {playNextLabel}
                    </Button>
                    <Button
                      variant="ghost"
                      className="w-full justify-start h-[52px] text-base"
                      disabled
                    >
                      <Icon name="list-bullet" className="h-5 w-5 mr-3" />
                      {addToUpNextLabel}
                    </Button>
                    <Button
                      variant="ghost"
                      className="w-full justify-start h-[52px] text-base"
                      disabled
                    >
                      <Icon name="plus" className="h-5 w-5 mr-3" />
                      {addToQueueLabel}
                    </Button>
                    <p className="px-4 pb-2 text-sm text-muted-foreground">{audioNotReadyHint}</p>
                  </>
                )}
                {canDownloadAudio && hasAudioFiles ? (
                  <AudioFileDownloadSheetButton
                    trackId={track.id}
                    title={track.title}
                    onDone={() => setIsActionsSheetOpen(false)}
                  />
                ) : null}
                {offlineDownloadTrack ? (
                  <OfflineDownloadSheetButton
                    track={offlineDownloadTrack}
                    playlistId={offlineDownloadPlaylistId}
                    onDone={() => setIsActionsSheetOpen(false)}
                    onOfflineDownloadChange={onOfflineDownloadChange}
                  />
                ) : null}
                {showQueueActions && (
                  <Button
                    variant="ghost"
                    className="w-full justify-start h-[52px] text-base"
                    onClick={() => {
                      handleRemoveFromQueue();
                      setIsActionsSheetOpen(false);
                    }}
                  >
                    <Icon name="trash" className="h-5 w-5 mr-3" />
                    Remove from Queue
                  </Button>
                )}
                {showPlaylistActions && onRemoveFromPlaylist && (
                  <Button
                    variant="ghost"
                    className="w-full justify-start h-[52px] text-base"
                    onClick={() => {
                      onRemoveFromPlaylist(track.id);
                      setIsActionsSheetOpen(false);
                    }}
                  >
                    <Icon name="trash" className="h-5 w-5 mr-3" />
                    Remove from Playlist
                  </Button>
                )}
              </div>
            )}
          </BottomSheet>
        </>
      )}
      {isReportDialogOpen ? (
        <ReportIssueDialog
          trackId={track.id}
          trackTitle={track.title}
          open={isReportDialogOpen}
          onOpenChange={setIsReportDialogOpen}
        />
      ) : null}
      {canFlagForReview && (
        <FlagForReviewDialog
          entityType="track"
          entityId={track.id}
          entityName={track.title}
          open={isFlagDialogOpen}
          onOpenChange={setIsFlagDialogOpen}
        />
      )}
      {/*
        Sibling of the row, same as the mobile sheets: the dialog portals to
        document.body, but React events still bubble through this tree. Keeping
        it outside the playable row (and outside the dropdown) means opening or
        using it does not start playback or leave a stale scroll lock. The
        dialog picks the curator editor or the read-only panel from the
        server's role decision.
      */}
      {isEditorOpen || isEditorMounted ? (
        <TrackDetailsDialog
          trackId={track.id}
          open={isEditorOpen}
          onOpenChange={handleEditorOpenChange}
          initialTab={
            editorRestore?.tab === "video" ||
            editorRestore?.tab === "cover" ||
            editorRestore?.tab === "history" ||
            editorRestore?.tab === "notes"
              ? editorRestore.tab
              : "details"
          }
          initialDraft={editorRestore?.unsavedChanges ?? null}
          fallbackTrack={track}
        />
      ) : null}
      {clipboard.dialog}
    </>
  );
});

function AudioFileDownloadDropdownItem({ trackId, title }: { trackId: string; title: string }) {
  const { isDownloading, downloadAudioFile, label } = useTrackAudioFileDownload({
    id: trackId,
    title,
  });

  return (
    <DropdownMenuItem
      disabled={isDownloading}
      onClick={(event) => {
        event.preventDefault();
        void downloadAudioFile();
      }}
    >
      <Icon
        name={isDownloading ? "arrow-path" : "download"}
        className={`h-4 w-4 mr-2 ${isDownloading ? "animate-spin" : ""}`}
      />
      {label}
    </DropdownMenuItem>
  );
}

function AudioFileDownloadSheetButton({
  trackId,
  title,
  onDone,
}: {
  trackId: string;
  title: string;
  onDone: () => void;
}) {
  const { isDownloading, downloadAudioFile, label } = useTrackAudioFileDownload({
    id: trackId,
    title,
  });

  return (
    <Button
      variant="ghost"
      className="w-full justify-start h-[52px] text-base"
      disabled={isDownloading}
      onClick={() => {
        void downloadAudioFile().then(onDone);
      }}
    >
      <Icon
        name={isDownloading ? "arrow-path" : "download"}
        className={`h-5 w-5 mr-3 ${isDownloading ? "animate-spin" : ""}`}
      />
      {label}
    </Button>
  );
}

function OfflineDownloadDropdownItem({
  track,
  playlistId,
  onOfflineDownloadChange,
}: {
  track: OfflineDownloadTrack;
  playlistId?: string;
  onOfflineDownloadChange?: () => void;
}) {
  const { hasAudio, isWorking, isBusy, label, iconName, toggleDownload } = useOfflineTrackDownload(
    track,
    playlistId,
    onOfflineDownloadChange,
  );
  if (!hasAudio) return null;

  return (
    <DropdownMenuItem
      disabled={isWorking || isBusy}
      onClick={(event) => void toggleDownload(event)}
    >
      <Icon name={iconName} className={`h-4 w-4 mr-2 ${isWorking ? "animate-spin" : ""}`} />
      {label}
    </DropdownMenuItem>
  );
}

function OfflineDownloadSheetButton({
  track,
  playlistId,
  onDone,
  onOfflineDownloadChange,
}: {
  track: OfflineDownloadTrack;
  playlistId?: string;
  onDone: () => void;
  onOfflineDownloadChange?: () => void;
}) {
  const { hasAudio, isWorking, isBusy, label, iconName, toggleDownload } = useOfflineTrackDownload(
    track,
    playlistId,
    onOfflineDownloadChange,
  );
  if (!hasAudio) return null;

  return (
    <Button
      variant="ghost"
      className="w-full justify-start h-[52px] text-base"
      disabled={isWorking || isBusy}
      onClick={() => {
        void toggleDownload().then(onDone);
      }}
    >
      <Icon name={iconName} className={`h-5 w-5 mr-3 ${isWorking ? "animate-spin" : ""}`} />
      {label}
    </Button>
  );
}
