import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import { TrackThumbnail } from "#app/components/track-thumbnail";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#app/components/ui/alert-dialog";
import { Button } from "#app/components/ui/button";
import { Progress } from "#app/components/ui/progress";
import { Skeleton } from "#app/components/ui/skeleton";
import { toast } from "#app/components/ui/use-toast.ts";
import { broadcastCuratorMessage } from "#app/features/curator/sync.client";
import { formatVideoLimit } from "#app/features/track-video/youtube-link.ts";

/** What `GET /api/tracks/:trackId/cover` answers. */
export type CoverTabState = {
  hasCover: boolean;
  coverObjectKey: string | null;
  width: number | null;
  height: number | null;
  format: string | null;
  ownYoutubeUrl: string | null;
  attachRunning: boolean;
  maxBytes: number;
};

type Row = "own" | "upload";
type Running = { row: Row; phase: "uploading" | "fetching" | "processing"; percent: number };
type ChangeResponse = { status: number; json: any };

/** While another curator's attach runs, the state is asked again this often. */
const ATTACH_RUNNING_POLL_MS = 5000;

const COPY = {
  invalidImage: "That file isn't an image we can read. Try another.",
  youtubeUnavailable: "That YouTube video isn't available. Try uploading a cover instead.",
  youtubeFailed: "Couldn't get the cover from YouTube. Try again.",
  attachRunning: "A cover is already being attached. Wait for it to finish, then try again.",
  attachFailed: "Couldn't attach the cover. Try again.",
  notCurator: "You need the curator role to change this cover.",
  removeFailed: "Couldn't remove the cover. Try again.",
} as const;

function tooLargeCopy(maxBytes: number) {
  return `That file is over ${formatVideoLimit(maxBytes)}. Choose a smaller one.`;
}

/** A failed change → the message shown under the row it was made from. */
function failureCopy({ status, json }: ChangeResponse, fallback: string, maxBytes: number): string {
  if (status === 403) return COPY.notCurator;
  switch (json?.code) {
    case "too_large":
      return tooLargeCopy(maxBytes);
    case "invalid_image":
      return COPY.invalidImage;
    case "youtube_unavailable":
      return COPY.youtubeUnavailable;
    case "youtube_failed":
      return COPY.youtubeFailed;
    case "attach_running":
      return COPY.attachRunning;
    case "track_locked":
      return typeof json.error === "string" ? json.error : fallback;
    default:
      return status === 413 ? tooLargeCopy(maxBytes) : fallback;
  }
}

const SUCCESS_TOAST = {
  attached: "Cover added.",
  replaced: "Cover replaced.",
  removed: "Cover removed.",
} as const;

/** The cover's facts line: "JPEG · 1000 × 1000". */
function coverFacts(state: CoverTabState): string {
  const size = state.width && state.height ? `${state.width} × ${state.height}` : null;
  return [state.format?.toUpperCase(), size].filter(Boolean).join(" · ");
}

async function postChange(url: string, fields: Record<string, string>): Promise<ChangeResponse> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams(fields),
    });
    let json: any = null;
    try {
      json = await response.json();
    } catch {
      // Not JSON (a redirect to login, a proxy error page).
    }
    return { status: response.status, json };
  } catch {
    return { status: 0, json: null };
  }
}

export interface CoverTabProps {
  trackId: string;
  title: string;
  artist: string;
  /** Someone else holds the curator edit lock: nothing can be changed. */
  disabled?: boolean;
  /**
   * A cover was attached, replaced or removed (also after the tab unmounted): the dialog reloads
   * its details so the header thumbnail shows it.
   */
  onCoverChanged?: (trackId: string) => void;
}

/**
 * Track editor › Cover (#849): the track's cover, uploaded from a file or taken from the track's
 * own YouTube video, replaced or removed (the generated cover shows then). Curators and admins
 * only; the routes check it again.
 */
export function CoverTab({
  trackId,
  title,
  artist,
  disabled = false,
  onCoverChanged,
}: CoverTabProps) {
  const revalidator = useRevalidator();
  // The latest callback, so a change that lands after a re-render or unmount still reaches it.
  const onCoverChangedRef = useRef(onCoverChanged);
  onCoverChangedRef.current = onCoverChanged;
  const queryClient = useQueryClient();
  const [state, setState] = useState<CoverTabState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [running, setRunning] = useState<Running | null>(null);
  const [rowError, setRowError] = useState<{ row: Row | "remove"; message: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const loadSeq = useRef(0);
  const uploadHintId = useId();

  const loadState = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoadFailed(false);
    try {
      const response = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/cover`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`cover state ${response.status}`);
      const next = (await response.json()) as CoverTabState;
      if (mountedRef.current && seq === loadSeq.current) setState(next);
    } catch {
      if (mountedRef.current && seq === loadSeq.current) setLoadFailed(true);
    }
  }, [trackId]);

  useEffect(() => {
    mountedRef.current = true;
    void loadState();
    return () => {
      mountedRef.current = false;
    };
  }, [loadState]);

  // Another curator's attach is running: ask again until it clears.
  const othersRunning = Boolean(state?.attachRunning) && !running && !removing;
  useEffect(() => {
    if (!othersRunning) return;
    const timer = window.setInterval(() => void loadState(), ATTACH_RUNNING_POLL_MS);
    return () => window.clearInterval(timer);
  }, [othersRunning, loadState]);

  const maxBytes = state?.maxBytes ?? 0;

  /**
   * Toast, reload the dialog's details (header thumbnail) and the route data, refresh the library
   * rows (react-query caches them) and tell the other tabs (ADR-033); runs even after unmount.
   */
  function announce(change: keyof typeof SUCCESS_TOAST) {
    toast({ description: SUCCESS_TOAST[change] });
    onCoverChangedRef.current?.(trackId);
    void revalidator.revalidate();
    void queryClient.invalidateQueries({ queryKey: ["user-tracks"] });
    broadcastCuratorMessage({ type: "ENTITY_UPDATED", entityType: "track", entityId: trackId });
  }

  function finish(row: Row, result: ChangeResponse) {
    const change = result.json?.change;
    const ok = result.status === 200 && result.json?.ok && change in SUCCESS_TOAST;
    if (!mountedRef.current) {
      // The tab closed while it ran: no local state, but the change still happened.
      if (ok) announce(change);
      return;
    }
    setRunning(null);
    if (ok) {
      setRowError(null);
      announce(change);
    } else {
      setRowError({ row, message: failureCopy(result, COPY.attachFailed, maxBytes) });
    }
    // Show the new cover, or whatever changed meanwhile.
    void loadState();
  }

  async function attachOwnYoutube() {
    setRowError(null);
    setRunning({ row: "own", phase: "fetching", percent: 0 });
    const result = await postChange(`/api/tracks/${encodeURIComponent(trackId)}/cover`, {
      intent: "attach-own-youtube-cover",
    });
    finish("own", result);
  }

  function uploadFile(file: File) {
    setRowError(null);
    const resetInput = () => {
      if (fileInputRef.current) fileInputRef.current.value = "";
    };
    if (state && file.size > state.maxBytes) {
      setRowError({ row: "upload", message: tooLargeCopy(state.maxBytes) });
      resetInput();
      return;
    }
    if (file.type && !file.type.startsWith("image/")) {
      setRowError({ row: "upload", message: COPY.invalidImage });
      resetInput();
      return;
    }
    const form = new FormData();
    form.set("coverFile", file);
    const xhr = new XMLHttpRequest();
    setRunning({ row: "upload", phase: "uploading", percent: 0 });
    xhr.open("POST", `/api/tracks/${encodeURIComponent(trackId)}/cover-upload`);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (event) => {
      if (!mountedRef.current || !event.lengthComputable) return;
      setRunning({
        row: "upload",
        phase: "uploading",
        percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
      });
    };
    xhr.upload.onload = () => {
      if (!mountedRef.current) return;
      setRunning({ row: "upload", phase: "processing", percent: 100 });
    };
    const done = (result: ChangeResponse) => {
      resetInput();
      finish("upload", result);
    };
    xhr.onload = () => {
      let json: any = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        // Not JSON.
      }
      done({ status: xhr.status, json });
    };
    xhr.onerror = () => done({ status: 0, json: null });
    xhr.send(form);
  }

  async function removeCover() {
    setRemoving(true);
    setRowError(null);
    const result = await postChange(`/api/tracks/${encodeURIComponent(trackId)}/cover`, {
      intent: "remove",
    });
    const ok = result.status === 200 && result.json?.ok;
    if (!mountedRef.current) {
      if (ok) announce("removed");
      return;
    }
    setRemoving(false);
    setConfirmRemove(false);
    if (ok) announce("removed");
    else setRowError({ row: "remove", message: failureCopy(result, COPY.removeFailed, maxBytes) });
    void loadState();
  }

  if (!state) {
    if (loadFailed) {
      return (
        <div className="space-y-3 py-2">
          <p className="text-sm" role="alert">
            Couldn&apos;t load the cover details.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadState()}>
            Try again
          </Button>
        </div>
      );
    }
    return (
      <div className="py-2" aria-busy="true">
        <Skeleton className="h-5 w-48" data-testid="cover-tab-skeleton" />
      </div>
    );
  }

  const busy = Boolean(running) || state.attachRunning || removing;
  const locked = disabled || busy;

  const inlineError = (row: Row | "remove") =>
    rowError?.row === row ? (
      <p className="text-sm text-destructive" role="alert">
        {rowError.message}
      </p>
    ) : null;

  const progress = (row: Row) => {
    if (running?.row !== row) return null;
    if (running.phase === "uploading") {
      return (
        <div className="space-y-2">
          <Progress
            value={running.percent}
            className="h-2"
            aria-label={`Uploading… ${running.percent}%`}
          />
          <p className="text-sm text-muted-foreground">Uploading… {running.percent}%</p>
        </div>
      );
    }
    return (
      <div className="space-y-2" role="status">
        <Progress value={null} className="h-2" aria-label="Working" />
        <p className="text-sm text-muted-foreground">
          {running.phase === "fetching" ? "Getting the cover from YouTube…" : "Processing cover…"}
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <TrackThumbnail
              title={title}
              artist={artist}
              coverImage={state.coverObjectKey ? { objectKey: state.coverObjectKey } : null}
              alt={state.hasCover ? `Cover of ${title}` : `Generated cover of ${title}`}
              size="lg"
              pixelSize={192}
              loading="eager"
              className="h-24 w-24"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {state.hasCover ? "Cover attached" : "No cover yet."}
              </p>
              <p className="text-sm text-muted-foreground">
                {state.hasCover ? coverFacts(state) : "A generated cover shows instead."}
              </p>
            </div>
          </div>
          {state.hasCover ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={locked}
              onClick={() => setConfirmRemove(true)}
            >
              Remove cover
            </Button>
          ) : null}
        </div>
        {state.attachRunning && !running ? (
          <p className="text-sm text-muted-foreground" role="status">
            {COPY.attachRunning}
          </p>
        ) : null}
        {inlineError("remove")}
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">
          {state.hasCover ? "Replace cover" : "Add a cover"}
        </h3>

        {state.ownYoutubeUrl ? (
          <div className="space-y-3 rounded-lg border p-4">
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => void attachOwnYoutube()}
            >
              Get cover from YouTube
            </Button>
            {progress("own")}
            {inlineError("own")}
          </div>
        ) : null}

        <div className="space-y-3 rounded-lg border p-4">
          <p className="text-sm font-medium">Upload an image</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              aria-describedby={uploadHintId}
              onClick={() => fileInputRef.current?.click()}
            >
              Choose image
            </Button>
            <span id={uploadHintId} className="text-sm text-muted-foreground">
              Up to {formatVideoLimit(state.maxBytes)}.
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              tabIndex={-1}
              aria-label="Cover image"
              disabled={locked}
              data-testid="cover-tab-file-input"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) uploadFile(file);
              }}
            />
          </div>
          {progress("upload")}
          {inlineError("upload")}
        </div>
      </div>

      <AlertDialog
        open={confirmRemove}
        onOpenChange={(open) => {
          if (!removing) setConfirmRemove(open);
        }}
      >
        <AlertDialogContent className="z-[90]" overlayClassName="z-[90]">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this cover?</AlertDialogTitle>
            <AlertDialogDescription>
              “{title}” will show a generated cover instead. You can add a cover again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={removing}
              onClick={() => void removeCover()}
            >
              {removing ? "Removing…" : "Remove cover"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
