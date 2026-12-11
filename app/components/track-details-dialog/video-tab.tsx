import { useId, useRef, useState } from "react";
import { Button } from "#app/components/ui/button.tsx";
import { Input } from "#app/components/ui/input.tsx";
import { Label } from "#app/components/ui/label.tsx";
import { formatBytes, FILE_SIZE_DETAIL_FORMAT } from "#app/utils/format-bytes.ts";
import { type TrackDetails } from "../track-details-dialog";

type Busy = { kind: "upload"; pct: number } | { kind: "youtube" } | { kind: "remove" } | null;

type PostResult = { ok: boolean; json: any; status: number };

async function postForm(url: string, body: BodyInit): Promise<PostResult> {
  try {
    const res = await fetch(url, { method: "POST", body });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      // non-JSON body (e.g. a redirected login page)
    }
    return { ok: res.ok && json?.success === true, json, status: res.status };
  } catch {
    return { ok: false, json: null, status: 0 };
  }
}

function uploadWithProgress(
  url: string,
  body: FormData,
  onProgress: (pct: number) => void,
): Promise<PostResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let json: any = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON body
      }
      resolve({ ok: xhr.status < 300 && json?.success === true, json, status: xhr.status });
    };
    xhr.onerror = () => resolve({ ok: false, json: null, status: 0 });
    xhr.onabort = () => resolve({ ok: false, json: null, status: 0 });
    xhr.send(body);
  });
}

/** A server error made safe to show: no field names or byte counts. */
function failureMessage({ json, status }: PostResult, fallback: string): string {
  if (status === 403) return "Only curators can change a track's video.";
  if (status === 413) return "This video is too large.";
  const error = typeof json?.error === "string" ? json.error.trim() : "";
  if (!error || /trackId|\burl\b|required|bytes/i.test(error)) return fallback;
  return error;
}

/**
 * Curator Video tab of the track editor: the track's single music video.
 * Upload a file, attach a YouTube link (or the track's own YouTube video),
 * or remove it. `onChanged` reloads the track details after a success.
 */
export function VideoTab({
  trackId,
  videoFile,
  youtubeVideoUrl,
  onChanged,
}: {
  trackId: string;
  videoFile: TrackDetails["videoFile"];
  youtubeVideoUrl: string | null;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileId = useId();
  const urlId = useId();
  const encodedId = encodeURIComponent(trackId);

  async function run(
    work: () => Promise<PostResult>,
    fallback: string,
    done: string,
  ): Promise<boolean> {
    setError(null);
    setNotice(null);
    const result = await work();
    setBusy(null);
    if (!result.ok) {
      setError(failureMessage(result, fallback));
      return false;
    }
    setNotice(done);
    onChanged();
    return true;
  }

  function upload(file: File) {
    const body = new FormData();
    body.append("trackId", trackId);
    body.append("videoFile", file);
    setBusy({ kind: "upload", pct: 0 });
    void run(
      () =>
        uploadWithProgress("/api/upload-video", body, (pct) => setBusy({ kind: "upload", pct })),
      "Couldn't upload the video. Try again.",
      "Video uploaded.",
    ).finally(() => {
      if (fileInputRef.current) fileInputRef.current.value = "";
    });
  }

  function attachYoutube(link: string) {
    setBusy({ kind: "youtube" });
    void run(
      () =>
        postForm(
          `/resources/tracks/${encodedId}/attach-video-youtube`,
          new URLSearchParams({ url: link }),
        ),
      "Couldn't attach the YouTube video. Try again.",
      "Video attached.",
    ).then((ok) => {
      if (ok) setUrl("");
    });
  }

  function remove() {
    setBusy({ kind: "remove" });
    void run(
      () => postForm(`/resources/tracks/${encodedId}/remove-video`, new URLSearchParams()),
      "Couldn't remove the video. Try again.",
      "Video removed.",
    );
  }

  const isBusy = busy !== null;
  const details = videoFile
    ? [
        videoFile.format?.toUpperCase(),
        videoFile.fileSize ? formatBytes(videoFile.fileSize, FILE_SIZE_DETAIL_FORMAT) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <div className="space-y-5" data-testid="track-video-tab">
      <p className="text-sm">
        {videoFile ? (
          <>
            Video attached{details ? ` · ${details}` : ""}
            {videoFile.fileName ? (
              <span className="block break-all text-xs text-muted-foreground">
                {videoFile.fileName}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-muted-foreground">No video</span>
        )}
      </p>

      {busy ? (
        <div role="status" className="space-y-1 text-sm text-muted-foreground">
          {busy.kind === "upload" ? (
            <>
              <span>Uploading video… {busy.pct}%</span>
              <progress className="block w-full" max={100} value={busy.pct}>
                {busy.pct}%
              </progress>
            </>
          ) : busy.kind === "youtube" ? (
            "Fetching the YouTube video… This can take a minute."
          ) : (
            "Removing video…"
          )}
        </div>
      ) : notice ? (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="space-y-2">
        <Label htmlFor={fileId}>{videoFile ? "Replace with a file" : "Upload video"}</Label>
        <Input
          id={fileId}
          ref={fileInputRef}
          type="file"
          accept="video/*"
          disabled={isBusy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) upload(file);
          }}
        />
      </div>

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          const link = url.trim();
          if (link) attachYoutube(link);
        }}
      >
        <Label htmlFor={urlId}>YouTube URL</Label>
        <div className="flex gap-2">
          <Input
            id={urlId}
            type="url"
            inputMode="url"
            placeholder="https://www.youtube.com/watch?v=…"
            value={url}
            disabled={isBusy}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
          <Button type="submit" variant="outline" disabled={isBusy || url.trim() === ""}>
            Attach
          </Button>
        </div>
      </form>

      {youtubeVideoUrl ? (
        <Button
          type="button"
          variant="outline"
          disabled={isBusy}
          onClick={() => attachYoutube(youtubeVideoUrl)}
        >
          Use this track's YouTube video
        </Button>
      ) : null}

      {videoFile ? (
        <div className="border-t pt-4">
          <Button type="button" variant="destructive" disabled={isBusy} onClick={remove}>
            Remove video
          </Button>
        </div>
      ) : null}
    </div>
  );
}
