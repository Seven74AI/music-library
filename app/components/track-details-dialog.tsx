import { QueryClientContext } from "@tanstack/react-query";
import { useFetcher, useRevalidator } from "react-router";
import { type CSSProperties, type UIEvent, useContext, useEffect, useRef, useState } from "react";
import { TrackThumbnail } from "#app/components/track-thumbnail";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#app/components/ui/alert-dialog";
import { Button, buttonVariants } from "#app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#app/components/ui/dialog";
import { Icon } from "#app/components/ui/icon";
import { useBackToClose } from "#app/components/ui/bottom-sheet";
import { Skeleton } from "#app/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#app/components/ui/tabs";
import { formatDuration } from "#app/utils/format-duration";
import { cn } from "#app/utils/misc";
import { formatServiceDateAdded } from "#app/utils/service-date.ts";
import { DetailsForm, type DetailsFormActions } from "./track-details-dialog/details-form";
import { HistoryTab } from "./track-details-dialog/history-tab";
import { VideoTab } from "./track-details-dialog/video-tab";
import { CoverTab } from "./track-details-dialog/cover-tab";
import { CuratorNotes } from "./curator-notes";
import { LockBanner } from "./lock-banner";
import { useLock } from "#app/hooks/use-lock";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";
import { useSheetSwipeDown } from "#app/hooks/use-sheet-swipe-down";
import { useIsSheetViewport } from "#app/utils/use-mobile";
import { broadcastCuratorMessage, listenToCuratorSync } from "#app/features/curator/sync.client";
import {
  clearSessionState,
  saveSessionState,
  SESSION_SAVE_DEBOUNCE_MS,
} from "#app/features/curator/session-recovery.client.ts";
import { type TrackMetadataChanges } from "#app/types/track-metadata";
import { UndoToast } from "./undo-toast";

export interface TrackDetails {
  id: string;
  title: string;
  artist: { id: string; name: string };
  albumRecord: { id: string; name: string } | null;
  duration: number | null;
  createdAt: string | Date;
  releaseDate: string | Date | null;
  originalDate: string | Date | null;
  coverImage: { objectKey: string } | null;
  service: { displayName: string } | null;
  serviceUrl: string | null;
  // Additional metadata
  genres: Array<{ id: string; name: string }>;
  year: number | null;
  trackNumber: number | null;
  albumArtist: string | null;
  bpm: number | null;
  label: string | null;
  isrc: string | null;
  originalYear: number | null;
  totalTracks: number | null;
  totalDiscs: number | null;
  lyrics: string | null;
}

/**
 * What the row already knows about the track. Shown read-only when the full details can't be
 * loaded (offline, or the request failed), so details still open on offline rows.
 */
export interface TrackDetailsFallback {
  title: string;
  artist: { name: string };
  duration: number | null;
  album?: { name: string } | null;
  coverImage?: { objectKey: string } | null;
}

interface TrackDetailsDialogProps {
  trackId: string;
  fallbackTrack?: TrackDetailsFallback;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "basic" and "extended" are the old tabs (saved sessions): both open Details. */
  initialTab?: "details" | "basic" | "extended" | "video" | "cover" | "history" | "notes";
  initialDraft?: Record<string, unknown> | null;
}

function editorTab(tab: TrackDetailsDialogProps["initialTab"]) {
  return tab === "basic" || tab === "extended" || tab == null ? "details" : tab;
}

type MetadataWriteResult = {
  edit?: { id?: string; coverChange?: string | null };
  error?: string;
};

function isSuccessfulMetadataWrite(data: unknown): data is { edit: { id: string } } {
  if (!data || typeof data !== "object") return false;
  if ("error" in data && (data as MetadataWriteResult).error) return false;
  const edit = (data as MetadataWriteResult).edit;
  return !!edit && typeof edit.id === "string" && edit.id.length > 0;
}

export function TrackDetailsDialog({
  trackId,
  open,
  onOpenChange,
  initialTab: requestedTab,
  initialDraft = null,
  fallbackTrack,
}: TrackDetailsDialogProps) {
  const initialTab = editorTab(requestedTab);
  const isOnline = useOnlineStatus();
  const detailsFetcher = useFetcher<{
    track: TrackDetails;
    isCurator: boolean;
    notesCount: number;
    currentUserId: string;
  }>();
  const editFetcher = useFetcher<MetadataWriteResult>();
  const restoreFetcher = useFetcher<MetadataWriteResult>();
  const revalidator = useRevalidator();
  // Optional: the dialog is also rendered without a QueryClientProvider (tests).
  const queryClient = useContext(QueryClientContext);
  // Bumped after a cover row is restored, so the mounted Cover tab reloads its state.
  const [coverRestoreCount, setCoverRestoreCount] = useState(0);
  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [fieldDraft, setFieldDraft] = useState<Record<string, unknown> | null>(initialDraft);
  const [showUndoToast, setShowUndoToast] = useState(false);
  const handledEdit = useRef<unknown>(null);
  // A finished edit that did not succeed: the save bar offers Retry with the current note.
  const [saveError, setSaveError] = useState(false);
  // The optional history note on the save bar, sent as the edit's `comment`.
  const [note, setNote] = useState("");
  // Closing with unsaved changes asks first; Save changes there closes once the save lands.
  const formActions = useRef<DetailsFormActions>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closePromptFields, setClosePromptFields] = useState<string[]>([]);
  const closeAfterSave = useRef(false);
  // A Save changes the form refused (invalid field): focus stays on that field, not the trigger.
  const keepFocusOnClose = useRef(false);
  // A save landed and its details reload hasn't: the form still compares against the old track,
  // so its "changes" are the ones just saved ("pending" until the reload starts, then "loading").
  const reloadAfterSave = useRef<"pending" | "loading" | null>(null);
  const awaitingEdit = useRef(false);
  const editDataAtSubmit = useRef<unknown>(undefined);
  const handledRestore = useRef<unknown>(null);
  const requestedTrackId = useRef<string | null>(null);
  const awaitingLoad = useRef(false);
  const [failedTrackId, setFailedTrackId] = useState<string | null>(null);
  const seenTrackId = useRef(trackId);
  // Video tab: mounted once visited and kept mounted (hidden) so a running upload survives tab
  // switches; closing the dialog during an upload asks first (MV contract, "Closing during an
  // upload").
  const [videoTabVisited, setVideoTabVisited] = useState(initialTab === "video");
  const [videoUploading, setVideoUploading] = useState(false);
  const [confirmStopUpload, setConfirmStopUpload] = useState(false);
  const abortVideoUploadRef = useRef<(() => void) | null>(null);
  // The track the dialog shows now: a cover change that lands after the dialog moved to another
  // track must not load the old track's details into the header.
  const currentTrackId = useRef(trackId);
  currentTrackId.current = trackId;
  if (activeTab === "video" && !videoTabVisited) setVideoTabVisited(true);
  // Cover tab: kept mounted once visited too, so a running upload's result is not lost.
  const [coverTabVisited, setCoverTabVisited] = useState(initialTab === "cover");
  if (activeTab === "cover" && !coverTabVisited) setCoverTabVisited(true);

  // Once the file is sent it can no longer be stopped: take the question away.
  useEffect(() => {
    if (!videoUploading) setConfirmStopUpload(false);
  }, [videoUploading]);

  /**
   * Closes at once, or asks first when the Details form has unsaved changes. True when it closed
   * (a refused swipe snaps the sheet back).
   */
  const requestClose = () => {
    // The form is read-only until the reload lands: there can be no newer edits to lose.
    if (reloadAfterSave.current) {
      onOpenChange(false);
      return true;
    }
    const fields = formActions.current?.changedLabels() ?? [];
    if (fields.length === 0) {
      onOpenChange(false);
      return true;
    }
    setClosePromptFields(fields);
    setConfirmClose(true);
    return false;
  };

  /**
   * The single close path: Close, Escape, the backdrop, a swipe down and back all come here.
   * True when the editor closed.
   */
  const handleOpenChange = (next: boolean) => {
    if (next) {
      onOpenChange(true);
      return true;
    }
    // "Stop uploading?" comes first; the unsaved-changes check follows Stop upload.
    if (videoUploading) {
      setConfirmStopUpload(true);
      return false;
    }
    return requestClose();
  };

  // Once the form scrolls the phone header shrinks to the title and Close.
  const [compactHeader, setCompactHeader] = useState(false);
  const handleContentScroll = (event: UIEvent<HTMLDivElement>) => {
    const target = event.target;
    // Only the editor's own scrollers count (the form, a tab's panel): not the section chips,
    // a field scrolling its text sideways, or an autocomplete list. The listener panel never compacts.
    if (!showEditor || !(target instanceof HTMLElement)) return;
    if (!target.matches("[data-editor-scroll]")) return;
    updateCompactHeader(target);
  };
  const updateCompactHeader = (scroller: HTMLElement | null | undefined) => {
    const top = scroller?.scrollTop ?? 0;
    if (top > 16) setCompactHeader(true);
    else if (top <= 0) setCompactHeader(false);
  };

  const loadedTrack = detailsFetcher.data?.track;
  const track = loadedTrack?.id === trackId ? loadedTrack : undefined;
  const isCurator = track ? (detailsFetcher.data?.isCurator ?? false) : false;
  const isStale = loadedTrack != null && loadedTrack.id !== trackId;
  // Offline the resource route can't answer, and a failed load won't be retried: stop waiting.
  const loadFailed = !track && (!isOnline || failedTrackId === trackId);
  const isLoading =
    !track &&
    !loadFailed &&
    (detailsFetcher.state !== "idle" || detailsFetcher.data == null || isStale);
  const showFallback = loadFailed && fallbackTrack != null;
  // The curator editor pins its header, tabs and save bar; only the tab content scrolls.
  const showEditor = !showFallback && !isLoading && !isStale && track != null && isCurator;

  // Phones (< 48rem, the same query as the sheet CSS): the editor is a bottom sheet. Swipe down on
  // the handle or header, and back, close it through handleOpenChange, so unsaved changes still ask
  // first. The read-only listener panel and the offline fallback stay the centred dialog.
  const isSheetViewport = useIsSheetViewport();
  const showLoading = isLoading || (isStale && !loadFailed);
  const asSheet = !(showFallback || (!showLoading && track != null && !isCurator));
  const isPhone = isSheetViewport && asSheet;
  const sheetRef = useRef<HTMLDivElement>(null);
  const { gestureProps } = useSheetSwipeDown(sheetRef, () => handleOpenChange(false));
  const sheetGestureProps = isPhone ? gestureProps : {};
  // Not while a prompt is open: a back press the prompt refused re-registers after Keep editing.
  useBackToClose(isPhone && open && !confirmClose && !confirmStopUpload, (next) => {
    handleOpenChange(next);
  });
  // While a prompt shows, back answers it like its safe button (Keep editing / Keep uploading),
  // instead of leaving the page under it.
  useBackToClose(isPhone && open && confirmClose, setConfirmClose);
  useBackToClose(isPhone && open && confirmStopUpload, setConfirmStopUpload);
  const keyboardInset = useKeyboardInset(open && isPhone);

  // Lock integration - only acquire if curator
  const {
    lock,
    isLockedByOther,
    refresh: refreshLock,
  } = useLock("track", trackId, {
    autoAcquire: open && isCurator,
    autoRelease: true,
  });

  // Opening, another tab asked for, or another track: show the tab asked for, not the one last
  // looked at.
  const [syncedOpening, setSyncedOpening] = useState({ open, initialTab, trackId });
  if (
    syncedOpening.open !== open ||
    syncedOpening.initialTab !== initialTab ||
    syncedOpening.trackId !== trackId
  ) {
    setSyncedOpening({ open, initialTab, trackId });
    if (open) setActiveTab(initialTab);
    setCompactHeader(false);
  }

  useEffect(() => {
    if (seenTrackId.current === trackId) return;
    seenTrackId.current = trackId;
    setShowUndoToast(false);
    setFieldDraft(null);
    setSaveError(false);
    setNote("");
    setConfirmClose(false);
    closeAfterSave.current = false;
    reloadAfterSave.current = null;
    awaitingEdit.current = false;
    setVideoTabVisited(false);
    setCoverTabVisited(false);
  }, [trackId]);

  useEffect(() => {
    if (!open) {
      requestedTrackId.current = null;
      setFailedTrackId(null);
      return;
    }
    if (!isOnline) return;
    if (detailsFetcher.state !== "idle") return;
    if (loadedTrack?.id === trackId) {
      requestedTrackId.current = null;
      return;
    }
    // A failed load leaves the previous payload in place. Don't retry it forever.
    if (requestedTrackId.current === trackId) return;
    requestedTrackId.current = trackId;
    detailsFetcher.load(`/resources/track-details?trackId=${encodeURIComponent(trackId)}`);
  }, [open, isOnline, trackId, detailsFetcher, loadedTrack?.id]);

  // A load that settles without this track's details failed (network error, offline service
  // worker, server error).
  useEffect(() => {
    if (detailsFetcher.state !== "idle") {
      awaitingLoad.current = true;
      return;
    }
    if (!awaitingLoad.current) return;
    awaitingLoad.current = false;
    if (detailsFetcher.data?.track?.id !== trackId) setFailedTrackId(trackId);
  }, [detailsFetcher.state, detailsFetcher.data, trackId]);

  useEffect(() => {
    if (editFetcher.state !== "idle" || !editFetcher.data) return;
    if (handledEdit.current === editFetcher.data) return;
    if (!isSuccessfulMetadataWrite(editFetcher.data)) return;
    handledEdit.current = editFetcher.data;

    broadcastCuratorMessage({
      type: "ENTITY_UPDATED",
      entityType: "track",
      entityId: trackId,
    });
    setShowUndoToast(true);
    setNote("");
    // A load already in flight is superseded by this one: its settling ends the wait.
    reloadAfterSave.current = detailsFetcher.state === "idle" ? "pending" : "loading";
    detailsFetcher.load(`/resources/track-details?trackId=${encodeURIComponent(trackId)}`);
    // Save changes in the close prompt: the editor closes once the save has landed.
    if (closeAfterSave.current) {
      closeAfterSave.current = false;
      onOpenChange(false);
    }
  }, [editFetcher.state, editFetcher.data, trackId, detailsFetcher, onOpenChange]);

  useEffect(() => {
    if (detailsFetcher.state !== "idle") {
      if (reloadAfterSave.current === "pending") reloadAfterSave.current = "loading";
    } else if (reloadAfterSave.current === "loading") {
      reloadAfterSave.current = null;
    }
  }, [detailsFetcher.state]);

  // An edit request that settles without a successful write (an error answer, or no answer).
  useEffect(() => {
    if (editFetcher.state !== "idle") {
      awaitingEdit.current = true;
      return;
    }
    if (!awaitingEdit.current) return;
    awaitingEdit.current = false;
    const settled = editFetcher.data;
    const failed = settled === editDataAtSubmit.current || !isSuccessfulMetadataWrite(settled);
    setSaveError(failed);
    // A failed save keeps the editor open with Retry.
    if (failed) closeAfterSave.current = false;
  }, [editFetcher.state, editFetcher.data]);

  useEffect(() => {
    if (restoreFetcher.state !== "idle" || !restoreFetcher.data) return;
    if (handledRestore.current === restoreFetcher.data) return;
    if (!isSuccessfulMetadataWrite(restoreFetcher.data)) return;
    handledRestore.current = restoreFetcher.data;

    broadcastCuratorMessage({
      type: "ENTITY_UPDATED",
      entityType: "track",
      entityId: trackId,
    });
    detailsFetcher.load(`/resources/track-details?trackId=${encodeURIComponent(trackId)}`);
    // A cover row's restore changed the cover: refresh what the Cover tab's own change refreshes
    // (route data, the library rows' react-query cache) and remount the Cover tab.
    if ((restoreFetcher.data as MetadataWriteResult).edit?.coverChange) {
      void revalidator.revalidate();
      void queryClient?.invalidateQueries({ queryKey: ["user-tracks"] });
      setCoverRestoreCount((count) => count + 1);
    }
  }, [
    restoreFetcher.state,
    restoreFetcher.data,
    trackId,
    detailsFetcher,
    revalidator,
    queryClient,
  ]);

  // A cover change in this tab (#849): reload the details so the header thumbnail shows it. The
  // curator broadcast does not reach the tab that sent it (ADR-033), so this is not left to it.
  function handleCoverChanged(changedTrackId: string) {
    if (changedTrackId !== currentTrackId.current) return;
    detailsFetcher.load(`/resources/track-details?trackId=${encodeURIComponent(changedTrackId)}`);
  }

  // BroadcastChannel integration
  useEffect(() => {
    if (!open) return;

    const cleanup = listenToCuratorSync((message) => {
      if (
        message.type === "LOCK_RELEASED" &&
        message.entityType === "track" &&
        message.entityId === trackId
      ) {
        // Lock was released by another curator, refresh lock status
        refreshLock();
      } else if (
        message.type === "ENTITY_UPDATED" &&
        message.entityType === "track" &&
        message.entityId === trackId
      ) {
        // Track was updated by another curator, reload track details
        detailsFetcher.load(`/resources/track-details?trackId=${encodeURIComponent(trackId)}`);
      }
    });

    return cleanup;
  }, [open, trackId, refreshLock, detailsFetcher]);

  useEffect(() => {
    if (typeof saveSessionState !== "function") return;
    if (!open) {
      clearSessionState?.("dialogs");
      return;
    }
    // The Details draft covers every field; the pending save payload adds nothing to it.
    const unsavedChanges = fieldDraft ?? undefined;
    const timer = window.setTimeout(() => {
      saveSessionState({
        type: "dialogs",
        openDialogs: [
          {
            dialogType: "track-edit",
            entityId: trackId,
            tab: activeTab,
            unsavedChanges:
              unsavedChanges && Object.keys(unsavedChanges).length > 0 ? unsavedChanges : undefined,
          },
        ],
        timestamp: Date.now(),
      });
    }, SESSION_SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, trackId, activeTab, fieldDraft]);

  const serviceDateAdded = track
    ? formatServiceDateAdded({
        releaseDate: track.releaseDate,
        originalDate: track.originalDate,
        createdAt: track.createdAt,
      })
    : null;

  // "Couldn't load this track." Retry: load again; the skeleton shows while it runs.
  const retryLoad = () => {
    setFailedTrackId(null);
    requestedTrackId.current = trackId;
    detailsFetcher.load(`/resources/track-details?trackId=${encodeURIComponent(trackId)}`);
  };

  // Save and Retry send the current note; an empty note sends no comment.
  const submitEdit = (changes: TrackMetadataChanges) => {
    const comment = note.trim();
    const payload = comment ? { ...changes, comment } : changes;
    editDataAtSubmit.current = editFetcher.data;
    setSaveError(false);
    editFetcher.submit(payload, {
      method: "POST",
      action: `/api/metadata/tracks/${trackId}/edit`,
      encType: "application/json",
    });
  };

  // Discarding drops the failed save and the note: nothing is left to save.
  const handleDiscardEdits = () => {
    setSaveError(false);
    setNote("");
  };

  const handlePromptSave = () => {
    // A save already in flight: close once it lands.
    if (editFetcher.state !== "idle") {
      closeAfterSave.current = true;
      return;
    }
    if (formActions.current?.save()) {
      closeAfterSave.current = true;
      return;
    }
    // Refused (an invalid field): show Details so the form can focus that field.
    keepFocusOnClose.current = true;
    setActiveTab("details");
  };

  const handlePromptDiscard = () => {
    formActions.current?.discard();
    setFieldDraft(null);
    clearSessionState?.("dialogs");
    onOpenChange(false);
  };

  const handleRestore = (editId: string, comment: string | null) => {
    if (!comment) return;

    restoreFetcher.submit(
      { comment },
      {
        method: "POST",
        action: `/api/metadata/tracks/${trackId}/restore/${editId}`,
        encType: "application/json",
      },
    );
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          ref={sheetRef}
          overlayClassName={cn("z-[80]", asSheet && "track-editor-backdrop max-md:bg-black/35")}
          overlayTestId="track-details-overlay"
          closeClassName={asSheet ? editorClose : undefined}
          onScrollCapture={handleContentScroll}
          style={
            keyboardInset > 0
              ? ({ "--editor-keyboard-inset": `${keyboardInset}px` } as CSSProperties)
              : undefined
          }
          className={cn(
            showEditor
              ? "z-[80] flex max-h-[90vh] w-[calc(100%-2rem)] max-w-[760px] flex-col overflow-hidden"
              : "z-[80] max-h-[90vh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto",
            // The read-only listener panel and the offline fallback stay the centred dialog.
            asSheet && editorSheet,
            asSheet &&
              "max-md:top-6 max-md:flex max-md:max-h-none max-md:flex-col max-md:overflow-hidden",
          )}
        >
          {asSheet ? (
            <>
              {/* Decorative: Close, Escape, the backdrop and back are the alternatives to swiping. */}
              <div
                aria-hidden
                data-testid="track-editor-handle"
                className="-mb-2 flex h-6 shrink-0 touch-none items-center justify-center md:hidden"
                {...sheetGestureProps}
              >
                <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
              </div>
            </>
          ) : null}
          {showFallback ? (
            <FallbackTrackInfo track={fallbackTrack} />
          ) : showLoading ? (
            <TrackEditorSkeleton />
          ) : !track ? (
            <>
              <DialogTitle className="sr-only">Track details</DialogTitle>
              <div className="flex flex-1 flex-col items-center justify-center gap-4 py-8 text-center">
                <DialogDescription>Couldn&apos;t load this track.</DialogDescription>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={retryLoad}
                  // Offline the request can't run: Retry comes back with the connection.
                  disabled={!isOnline}
                >
                  Retry
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogHeader
                className={cn(
                  "shrink-0 max-md:touch-none max-md:pr-12",
                  compactHeader && "max-md:pt-2",
                )}
                data-compact={compactHeader ? "true" : undefined}
                {...sheetGestureProps}
              >
                <DialogTitle className="text-left">
                  <div className="flex items-center gap-3">
                    <TrackThumbnail
                      title={track.title}
                      artist={track.artist.name}
                      coverImage={track.coverImage}
                      alt={track.title}
                      size="md"
                      className={cn(compactHeader && "max-md:hidden")}
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={cn(
                          isCurator
                            ? "heading-card break-words"
                            : "text-sm leading-snug font-medium break-words",
                          compactHeader && "max-md:line-clamp-1",
                        )}
                        title={track.title}
                      >
                        {track.title}
                      </div>
                      <div
                        className={cn(
                          "text-xs leading-snug break-words text-muted-foreground",
                          compactHeader && "max-md:hidden",
                        )}
                      >
                        <span title={track.artist.name}>{track.artist.name}</span>
                        {isCurator && track.albumRecord ? ` · ${track.albumRecord.name}` : null}
                        {isCurator && track.duration ? (
                          <span className="max-md:hidden"> · {formatDuration(track.duration)}</span>
                        ) : null}
                      </div>
                      {isCurator && (
                        <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-foreground/10 px-2 py-0.5 text-xs text-foreground max-md:hidden">
                          <Icon name="pencil-1" className="h-3 w-3" />
                          Curator
                        </div>
                      )}
                    </div>
                  </div>
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Track details for {track.title} by {track.artist.name}
                </DialogDescription>
              </DialogHeader>

              {/* Lock Banner */}
              {isCurator && isLockedByOther && lock && (
                <LockBanner
                  className="shrink-0"
                  lockedByName={lock.lockedByName}
                  entityType="track"
                  onRefresh={refreshLock}
                />
              )}

              {isCurator ? (
                <Tabs
                  value={activeTab}
                  onValueChange={(tab) => {
                    setActiveTab(tab);
                    // Follow the new tab's scroller: Details keeps its scroll position (force-mounted).
                    requestAnimationFrame(() =>
                      updateCompactHeader(
                        sheetRef.current?.querySelector<HTMLElement>(
                          '[role="tabpanel"][data-state="active"][data-editor-scroll], [role="tabpanel"][data-state="active"] [data-editor-scroll]',
                        ),
                      ),
                    );
                  }}
                  className="flex min-h-0 min-w-0 flex-1 flex-col"
                >
                  {/* Labels never wrap or clip: at 320 px the five tabs fill the width (phones);
                      from 768 px the list may scroll sideways. */}
                  <TabsList className="flex w-full shrink-0 justify-start md:overflow-x-auto max-md:h-auto max-md:justify-between">
                    <TabsTrigger value="details" className={editorTabTrigger}>
                      Details
                    </TabsTrigger>
                    <TabsTrigger value="video" className={editorTabTrigger}>
                      Video
                    </TabsTrigger>
                    <TabsTrigger value="cover" className={editorTabTrigger}>
                      Cover
                    </TabsTrigger>
                    <TabsTrigger value="history" className={editorTabTrigger}>
                      History
                    </TabsTrigger>
                    <TabsTrigger value="notes" className={editorTabTrigger}>
                      Notes
                      {detailsFetcher.data?.notesCount ? (
                        <span className="ml-1 rounded-full bg-foreground/15 px-1.5 py-0.5 text-xs max-md:ml-0.5 max-md:px-1">
                          {detailsFetcher.data.notesCount}
                        </span>
                      ) : null}
                    </TabsTrigger>
                  </TabsList>

                  {/* Force-mounted: Details edits survive a switch to another tab. */}
                  <TabsContent
                    value="details"
                    forceMount
                    className="mt-4 flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
                  >
                    <DetailsForm
                      key={track.id}
                      track={track}
                      onSave={submitEdit}
                      // Read-only until a reload lands, so a save just made can't be sent twice.
                      disabled={isLockedByOther || detailsFetcher.state !== "idle"}
                      saving={editFetcher.state !== "idle"}
                      initialDraft={initialDraft}
                      onDraftChange={setFieldDraft}
                      lockedBy={isLockedByOther ? (lock?.lockedByName ?? "Another curator") : null}
                      saveError={saveError}
                      onRetry={submitEdit}
                      onDiscard={handleDiscardEdits}
                      note={note}
                      onNoteChange={setNote}
                      actionsRef={formActions}
                    />
                  </TabsContent>

                  <TabsContent
                    value="video"
                    forceMount
                    data-editor-scroll
                    className="mt-4 min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
                  >
                    {videoTabVisited ? (
                      <VideoTab
                        key={trackId}
                        trackId={trackId}
                        title={track.title}
                        disabled={isLockedByOther}
                        onUploadingChange={setVideoUploading}
                        abortUploadRef={abortVideoUploadRef}
                      />
                    ) : null}
                  </TabsContent>

                  <TabsContent
                    value="cover"
                    forceMount
                    data-editor-scroll
                    className="mt-4 min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
                  >
                    {coverTabVisited ? (
                      <CoverTab
                        key={`${trackId}:${coverRestoreCount}`}
                        trackId={trackId}
                        title={track.title}
                        artist={track.artist.name}
                        disabled={isLockedByOther}
                        onCoverChanged={handleCoverChanged}
                      />
                    ) : null}
                  </TabsContent>

                  <TabsContent
                    value="history"
                    data-editor-scroll
                    className="mt-4 min-h-0 flex-1 overflow-y-auto"
                  >
                    <HistoryTab key={trackId} trackId={trackId} onRestore={handleRestore} />
                  </TabsContent>

                  <TabsContent
                    value="notes"
                    data-editor-scroll
                    className="mt-4 min-h-0 flex-1 overflow-y-auto"
                  >
                    {detailsFetcher.data?.currentUserId && (
                      <CuratorNotes
                        key={trackId}
                        entityType="track"
                        entityId={trackId}
                        currentUserId={detailsFetcher.data.currentUserId}
                      />
                    )}
                  </TabsContent>
                </Tabs>
              ) : (
                <div className="mt-6 space-y-4">
                  <div className="space-y-2">
                    <div className="text-sm font-medium">Track Information</div>
                    <div className="space-y-1 text-sm text-muted-foreground">
                      <div>Artist: {track.artist.name}</div>
                      {track.albumRecord && <div>Album: {track.albumRecord.name}</div>}
                      {track.genres.length > 0 && (
                        <div>Genres: {track.genres.map((g) => g.name).join(", ")}</div>
                      )}
                      {track.year && <div>Year: {track.year}</div>}
                      <div>Duration: {formatDuration(track.duration)}</div>
                      <div>Added: {new Date(track.createdAt).toLocaleDateString()}</div>
                      {track.service?.displayName && <div>Source: {track.service.displayName}</div>}
                      {serviceDateAdded && <div>Date added: {serviceDateAdded}</div>}
                    </div>
                  </div>
                  {track.serviceUrl && (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          window.open(track.serviceUrl!, "_blank", "noopener,noreferrer")
                        }
                        className="flex-1"
                      >
                        <Icon name="link-2" className="mr-2 h-4 w-4" />
                        Open on YouTube
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmStopUpload} onOpenChange={setConfirmStopUpload}>
        <AlertDialogContent className="z-[90]" overlayClassName="z-[90]">
          <AlertDialogHeader>
            <AlertDialogTitle>Stop uploading?</AlertDialogTitle>
            <AlertDialogDescription>The video won&apos;t be attached.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {/* Radix focuses Cancel first: Keep uploading. */}
            <AlertDialogCancel>Keep uploading</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/80"
              onClick={() => {
                abortVideoUploadRef.current?.();
                setVideoUploading(false);
                requestClose();
              }}
            >
              Stop upload
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent
          className={closePromptSheet}
          overlayClassName="z-[90]"
          onCloseAutoFocus={(event) => {
            if (!keepFocusOnClose.current) return;
            keepFocusOnClose.current = false;
            event.preventDefault();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Save your changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You changed the {joinFieldNames(closePromptFields)} of “{track?.title ?? ""}”. They
              aren&apos;t saved yet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:flex-col sm:justify-start sm:space-x-0 md:flex-row-reverse md:justify-start">
            <AlertDialogAction
              className={closePromptButton}
              onClick={handlePromptSave}
              // Another curator holds the lock: the form can't save.
              disabled={isLockedByOther}
            >
              Save changes
            </AlertDialogAction>
            <AlertDialogAction
              className={cn(
                buttonVariants({ variant: "outline" }),
                closePromptButton,
                "border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive",
              )}
              onClick={handlePromptDiscard}
            >
              Discard changes
            </AlertDialogAction>
            {/* Radix focuses Cancel first: Keep editing. */}
            <AlertDialogCancel className={cn(closePromptButton, "mt-0 sm:mt-0")}>
              Keep editing
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {showUndoToast && (
        <UndoToast
          open={showUndoToast}
          onOpenChange={setShowUndoToast}
          trackId={trackId}
          onUndo={() => {
            // Reload track details after undo
            detailsFetcher.load(`/resources/track-details?trackId=${encodeURIComponent(trackId)}`);
          }}
        />
      )}
    </>
  );
}

/**
 * Below 768 px the editor is a bottom sheet: flush with the bottom (above the on-screen keyboard)
 * and sides, 22 px top corners, sliding up (`.track-editor-sheet` in tailwind.css). From 768 px
 * these classes do nothing and it stays the centred dialog.
 */
const editorSheet = cn(
  "track-editor-sheet",
  "max-md:inset-x-0 max-md:bottom-[var(--editor-keyboard-inset,0px)] max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0",
  // Important: the dialog's own `sm:rounded-lg` would otherwise win from 640 to 767 px.
  "max-md:rounded-t-[22px]! max-md:rounded-b-none! max-md:border-x-0 max-md:border-b-0 max-md:shadow-[0_10px_24px_rgba(15,23,42,0.2)]",
  "max-md:px-4 max-md:pt-0 max-md:pb-[max(1rem,env(safe-area-inset-bottom))]",
);
/** Close: a 44 px target on phones, beside the title. */
const editorClose =
  "max-md:top-5 max-md:right-2 max-md:flex max-md:size-11 max-md:items-center max-md:justify-center max-md:rounded-full max-md:data-[state=open]:bg-transparent";
/** Tabs: equal shares on desktop; on phones they fill the width, at least 44 px tall. */
const editorTabTrigger =
  "flex-1 shrink-0 max-md:min-h-11 max-md:min-w-0 max-md:flex-auto max-md:shrink max-md:px-1.5";

/**
 * Below 768 px the close prompt sits at the bottom as a sheet with full-width 48 px buttons;
 * from 768 px it is the centred alert dialog.
 */
const closePromptSheet = cn(
  "z-[90]",
  "max-md:top-auto max-md:bottom-0 max-md:left-0 max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-t-[22px] max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[max(1.5rem,env(safe-area-inset-bottom))]",
  "max-md:data-[state=open]:zoom-in-100 max-md:data-[state=closed]:zoom-out-100 max-md:data-[state=open]:slide-in-from-left-0 max-md:data-[state=closed]:slide-out-to-left-0 max-md:data-[state=open]:slide-in-from-bottom max-md:data-[state=closed]:slide-out-to-bottom",
);
const closePromptButton = "h-12 w-full md:h-10 md:w-auto";

/** Changed field labels for the close prompt: "title, year and BPM" (BPM and ISRC stay upper case). */
function joinFieldNames(labels: string[]) {
  const names = labels.map((label) =>
    label === "BPM" || label === "ISRC" ? label : label.toLowerCase(),
  );
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Loading: the header, tabs and two sections, announced once as "Loading track". */
function TrackEditorSkeleton() {
  return (
    <>
      <DialogTitle className="sr-only">Track details</DialogTitle>
      <DialogDescription className="sr-only">Loading track</DialogDescription>
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading track"
        data-testid="track-editor-skeleton"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden"
      >
        <div className="flex items-center gap-3 max-md:pr-12">
          <Skeleton className="size-12 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
        <Skeleton className="h-10 w-full max-md:h-12" />
        {[0, 1].map((section) => (
          <div key={section} className="space-y-3">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-10 w-full max-md:h-11" />
            <div className="grid grid-cols-2 gap-4">
              <Skeleton className="h-10 max-md:h-11" />
              <Skeleton className="h-10 max-md:h-11" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** A keyboard is a gap this tall (px) under the unzoomed visual viewport (as on Search). */
const KEYBOARD_GAP_PX = 150;

/**
 * Height of the on-screen keyboard covering the layout viewport (iOS), so the save bar can sit
 * above it. Android resizes the layout viewport itself (`interactive-widget=resizes-content`).
 */
function useKeyboardInset(active: boolean) {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) {
      setInset(0);
      return;
    }
    const update = () => {
      const gap = window.innerHeight - (vv.offsetTop + vv.height);
      // Pinch zoom also shrinks the visual viewport; only an unzoomed gap is a keyboard.
      setInset(Math.abs(vv.scale - 1) < 0.01 && gap >= KEYBOARD_GAP_PX ? Math.round(gap) : 0);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [active]);
  return inset;
}

function FallbackTrackInfo({ track }: { track: TrackDetailsFallback }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-left">
          <div className="flex items-center gap-3">
            <TrackThumbnail
              title={track.title}
              artist={track.artist.name}
              coverImage={track.coverImage ?? null}
              alt={track.title}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm leading-snug font-medium break-words" title={track.title}>
                {track.title}
              </div>
              <div
                className="text-xs leading-snug break-words text-muted-foreground"
                title={track.artist.name}
              >
                {track.artist.name}
              </div>
            </div>
          </div>
        </DialogTitle>
        <DialogDescription className="sr-only">
          Track details for {track.title} by {track.artist.name}
        </DialogDescription>
      </DialogHeader>
      <div className="mt-6 space-y-2">
        <div className="text-sm font-medium">Track Information</div>
        <div className="space-y-1 text-sm text-muted-foreground">
          <div>Artist: {track.artist.name}</div>
          {track.album && <div>Album: {track.album.name}</div>}
          <div>Duration: {formatDuration(track.duration)}</div>
        </div>
      </div>
    </>
  );
}
