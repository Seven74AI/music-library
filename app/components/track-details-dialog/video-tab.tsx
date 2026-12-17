import { useCallback, useEffect, useId, useRef, useState, type MutableRefObject } from "react";
import { useRevalidator } from "react-router";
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
import { Input } from "#app/components/ui/input";
import { Label } from "#app/components/ui/label";
import { Progress } from "#app/components/ui/progress";
import { Skeleton } from "#app/components/ui/skeleton";
import { toast } from "#app/components/ui/use-toast.ts";
import { invalidateTrackVideoPresence } from "#app/features/track-video/video-presence.ts";
import {
  formatVideoFacts,
  formatVideoLimit,
  toYoutubeWatchUrl,
} from "#app/features/track-video/youtube-link.ts";

/** What `GET /api/tracks/:trackId/video` answers. */
export type VideoTabState = {
  hasVideo: boolean;
  format: string | null;
  fileSize: number | null;
  karaokeVersionCount: number;
  attachRunning: boolean;
  ownYoutubeUrl: string | null;
  maxBytes: number;
};

type Row = "own" | "upload" | "link";
type Running = { row: Row; phase: "uploading" | "fetching" | "processing"; percent: number };
type ChangeResponse = { status: number; json: any };

/** "Getting the video from YouTube…" gives way to "Processing video…" after this long. */
const YOUTUBE_PROCESSING_AFTER_MS = 2000;
/** While another curator's attach runs, the state is asked again this often. */
const ATTACH_RUNNING_POLL_MS = 5000;

const COPY = {
  notYoutube: "Enter a YouTube link, like https://www.youtube.com/watch?v=…",
  invalidMedia: "That file isn't a video we can read. Try another file.",
  youtubeUnavailable: "That YouTube video isn't available. Try another link.",
  youtubeFailed: "Couldn't get the video from YouTube. Try again.",
  attachRunning: "A video is already being attached. Wait for it to finish, then try again.",
  attachFailed: "Couldn't attach the video. Try again.",
  notCurator: "You need the curator role to change this video.",
  removeFailed: "Couldn't remove the video. Try again.",
  karaokeLocked: "Someone is editing this track's karaoke. Try again later.",
} as const;

function tooLargeCopy(maxBytes: number) {
  return `That file is over ${formatVideoLimit(maxBytes)}. Choose a smaller one.`;
}

/** A failed change → the contract's message for the row it was made from. */
function failureCopy({ status, json }: ChangeResponse, fallback: string, maxBytes: number): string {
  if (status === 403) return COPY.notCurator;
  switch (json?.code) {
    case "too_large":
      return tooLargeCopy(maxBytes);
    case "invalid_media":
      return COPY.invalidMedia;
    case "not_youtube":
      return COPY.notYoutube;
    case "youtube_unavailable":
      return COPY.youtubeUnavailable;
    case "youtube_failed":
      return COPY.youtubeFailed;
    case "attach_running":
      return COPY.attachRunning;
    case "karaoke_locked":
      return COPY.karaokeLocked;
    default:
      return status === 413 ? tooLargeCopy(maxBytes) : fallback;
  }
}

const SUCCESS_TOAST = {
  attached: "Video attached.",
  replaced: "Video replaced.",
  removed: "Video removed.",
} as const;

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

export interface VideoTabProps {
  trackId: string;
  title: string;
  /** Someone else holds the curator edit lock: nothing can be changed. */
  disabled?: boolean;
  /** True while a file is being sent (the dialog asks before closing). */
  onUploadingChange?: (uploading: boolean) => void;
  /** Set to a function that stops the running upload (nothing is attached). */
  abortUploadRef?: MutableRefObject<(() => void) | null>;
}

/**
 * Track editor › Video (#737, docs/specs/music-videos/ux-contract.md § "Track editor — Video
 * tab"): the track's one video, attached from a file, a YouTube link or the track's own YouTube
 * video, replaced or removed. Curators and admins only; the routes check it again.
 */
export function VideoTab({
  trackId,
  title,
  disabled = false,
  onUploadingChange,
  abortUploadRef,
}: VideoTabProps) {
  const revalidator = useRevalidator();
  const [state, setState] = useState<VideoTabState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [running, setRunning] = useState<Running | null>(null);
  const [rowError, setRowError] = useState<{ row: Row | "remove"; message: string } | null>(null);
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  /** The file is still being sent: only then can the upload be stopped (nothing attached). */
  const sendingRef = useRef(false);
  const loadSeq = useRef(0);
  const ids = { link: useId(), linkError: useId(), uploadHint: useId() };

  const loadState = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoadFailed(false);
    try {
      const response = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/video`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`video state ${response.status}`);
      const next = (await response.json()) as VideoTabState;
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
  const othersRunning = Boolean(state?.attachRunning) && !running;
  useEffect(() => {
    if (!othersRunning) return;
    const timer = window.setInterval(() => void loadState(), ATTACH_RUNNING_POLL_MS);
    return () => window.clearInterval(timer);
  }, [othersRunning, loadState]);

  const uploading = running?.phase === "uploading";
  const onUploadingChangeRef = useRef(onUploadingChange);
  onUploadingChangeRef.current = onUploadingChange;
  useEffect(() => {
    onUploadingChangeRef.current?.(uploading);
  }, [uploading]);

  const abortUpload = useCallback(() => {
    // Once the server has the whole file it attaches it anyway: nothing to stop then.
    if (!sendingRef.current) return;
    sendingRef.current = false;
    const xhr = xhrRef.current;
    xhrRef.current = null;
    if (xhr) xhr.abort();
    setRunning(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  useEffect(() => {
    if (!abortUploadRef) return;
    abortUploadRef.current = abortUpload;
    return () => {
      if (abortUploadRef.current === abortUpload) abortUploadRef.current = null;
    };
  }, [abortUploadRef, abortUpload]);

  // Leaving while a file is still being sent stops it (the dialog asks first). One already
  // sent keeps going: its result is still announced (see `finish`).
  useEffect(
    () => () => {
      if (sendingRef.current) {
        sendingRef.current = false;
        xhrRef.current?.abort();
        xhrRef.current = null;
      }
      onUploadingChangeRef.current?.(false);
    },
    [],
  );

  const maxBytes = state?.maxBytes ?? 0;

  /** Tell everyone else about a change; runs even after the tab has closed. */
  function announce(change: keyof typeof SUCCESS_TOAST) {
    toast({ description: SUCCESS_TOAST[change] });
    invalidateTrackVideoPresence(trackId);
    void revalidator.revalidate();
  }

  function succeeded(change: keyof typeof SUCCESS_TOAST) {
    announce(change);
    void loadState();
  }

  function finish(row: Row, result: ChangeResponse) {
    const change = result.json?.change;
    const ok = result.status === 200 && result.json?.ok && change in SUCCESS_TOAST;
    if (!mountedRef.current) {
      // The dialog closed while it processed: no local state, but the change still happened.
      if (ok) announce(change);
      return;
    }
    setRunning(null);
    if (ok) {
      setRowError(null);
      if (row === "link") setLink("");
      succeeded(change);
      return;
    }
    if (row === "link" && result.json?.code === "not_youtube") {
      setLinkError(COPY.notYoutube);
    } else {
      setRowError({ row, message: failureCopy(result, COPY.attachFailed, maxBytes) });
    }
    // Someone else may have started an attach, or the video changed meanwhile.
    void loadState();
  }

  async function attachYoutube(row: "own" | "link") {
    let fields: Record<string, string>;
    if (row === "link") {
      const url = toYoutubeWatchUrl(link);
      if (!url) {
        setLinkError(COPY.notYoutube);
        return;
      }
      fields = { intent: "attach-youtube", url };
    } else {
      fields = { intent: "attach-own-youtube" };
    }
    setRowError(null);
    setLinkError(null);
    setRunning({ row, phase: "fetching", percent: 0 });
    const timer = window.setTimeout(() => {
      if (!mountedRef.current) return;
      setRunning((current) =>
        current?.row === row && current.phase === "fetching"
          ? { ...current, phase: "processing" }
          : current,
      );
    }, YOUTUBE_PROCESSING_AFTER_MS);
    const result = await postChange(`/api/tracks/${encodeURIComponent(trackId)}/video`, fields);
    window.clearTimeout(timer);
    finish(row, result);
  }

  function uploadFile(file: File) {
    setRowError(null);
    if (state && file.size > state.maxBytes) {
      setRowError({ row: "upload", message: tooLargeCopy(state.maxBytes) });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const form = new FormData();
    form.set("videoFile", file);
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    sendingRef.current = true;
    setRunning({ row: "upload", phase: "uploading", percent: 0 });
    xhr.open("POST", `/api/tracks/${encodeURIComponent(trackId)}/video-upload`);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (event) => {
      if (xhrRef.current !== xhr || !event.lengthComputable) return;
      setRunning({
        row: "upload",
        phase: "uploading",
        percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
      });
    };
    xhr.upload.onload = () => {
      if (xhrRef.current !== xhr) return;
      // Sent: the server is processing it; it can no longer be stopped.
      sendingRef.current = false;
      if (!mountedRef.current) return;
      setRunning({ row: "upload", phase: "processing", percent: 100 });
    };
    const done = (result: ChangeResponse) => {
      if (xhrRef.current !== xhr) return;
      xhrRef.current = null;
      sendingRef.current = false;
      if (fileInputRef.current) fileInputRef.current.value = "";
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

  async function removeVideo() {
    setRemoving(true);
    setRowError(null);
    const result = await postChange(`/api/tracks/${encodeURIComponent(trackId)}/video`, {
      intent: "remove",
    });
    if (!mountedRef.current) {
      if (result.status === 200 && result.json?.ok) announce("removed");
      return;
    }
    setRemoving(false);
    setConfirmRemove(false);
    if (result.status === 200 && result.json?.ok) {
      succeeded("removed");
      return;
    }
    setRowError({ row: "remove", message: failureCopy(result, COPY.removeFailed, maxBytes) });
    void loadState();
  }

  if (!state) {
    if (loadFailed) {
      return (
        <div className="space-y-3 py-2">
          <p className="text-sm" role="alert">
            Couldn&apos;t load the video details.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadState()}>
            Try again
          </Button>
        </div>
      );
    }
    return (
      <div className="py-2" aria-busy="true">
        <Skeleton className="h-5 w-48" data-testid="video-tab-skeleton" />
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
          <div className="flex items-center gap-3">
            <Progress
              value={running.percent}
              className="h-2 flex-1"
              aria-label={`Uploading… ${running.percent}%`}
            />
            <Button type="button" variant="outline" size="sm" onClick={abortUpload}>
              Cancel
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">Uploading… {running.percent}%</p>
        </div>
      );
    }
    return (
      <div className="space-y-2" role="status">
        <Progress value={null} className="h-2" aria-label="Working" />
        <p className="text-sm text-muted-foreground">
          {running.phase === "fetching" ? "Getting the video from YouTube…" : "Processing video…"}
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        {state.hasVideo ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">Video attached</p>
              <p className="text-sm text-muted-foreground">
                {formatVideoFacts(state.format, state.fileSize)}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={locked}
              onClick={() => setConfirmRemove(true)}
            >
              Remove video
            </Button>
          </div>
        ) : (
          <p className="text-sm">No video yet.</p>
        )}
        {inlineError("remove")}
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">
            {state.hasVideo ? "Replace video" : "Add a video"}
          </h3>
          {state.hasVideo ? (
            <p className="text-sm text-muted-foreground">
              The current video stays until the new one is ready.
            </p>
          ) : null}
        </div>

        {state.ownYoutubeUrl ? (
          <div className="space-y-3 rounded-lg border p-4">
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => void attachYoutube("own")}
            >
              Use this track&apos;s YouTube video
            </Button>
            {progress("own")}
            {inlineError("own")}
          </div>
        ) : null}

        <div className="space-y-3 rounded-lg border p-4">
          <p className="text-sm font-medium">Upload a file</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              aria-describedby={ids.uploadHint}
              onClick={() => fileInputRef.current?.click()}
            >
              Choose file
            </Button>
            <span id={ids.uploadHint} className="text-sm text-muted-foreground">
              Up to {formatVideoLimit(state.maxBytes)}.
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="sr-only"
              tabIndex={-1}
              aria-label="Video file"
              disabled={locked}
              data-testid="video-tab-file-input"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) uploadFile(file);
              }}
            />
          </div>
          {progress("upload")}
          {inlineError("upload")}
        </div>

        <form
          className="space-y-3 rounded-lg border p-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked && link.trim()) void attachYoutube("link");
          }}
        >
          <Label htmlFor={ids.link}>YouTube link</Label>
          <div className="flex gap-2">
            <Input
              className="min-w-0 flex-1 max-md:h-11"
              id={ids.link}
              type="url"
              inputMode="url"
              value={link}
              disabled={locked}
              aria-invalid={linkError ? true : undefined}
              aria-describedby={linkError ? ids.linkError : undefined}
              onChange={(event) => {
                setLink(event.currentTarget.value);
                setLinkError(null);
              }}
            />
            <Button type="submit" variant="outline" disabled={locked || !link.trim()}>
              Attach
            </Button>
          </div>
          {linkError ? (
            <p id={ids.linkError} className="text-sm text-destructive" role="alert">
              {linkError}
            </p>
          ) : null}
          {progress("link")}
          {inlineError("link")}
        </form>
      </div>

      <AlertDialog
        open={confirmRemove}
        onOpenChange={(open) => {
          if (!removing) setConfirmRemove(open);
        }}
      >
        <AlertDialogContent className="z-[90]" overlayClassName="z-[90]">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this video?</AlertDialogTitle>
            <AlertDialogDescription>
              “{title}” will have no video. This can&apos;t be undone.
              {state.karaokeVersionCount > 0
                ? " Its karaoke versions will show “No video” and can't be sung until a video is added again."
                : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={removing}
              onClick={() => void removeVideo()}
            >
              {removing ? "Removing…" : "Remove video"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
