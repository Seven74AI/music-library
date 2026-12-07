import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#app/components/ui/alert-dialog.tsx";
import { Button } from "#app/components/ui/button.tsx";
import { Input } from "#app/components/ui/input.tsx";
import { Label } from "#app/components/ui/label.tsx";
import { Progress } from "#app/components/ui/progress.tsx";
import { Textarea } from "#app/components/ui/textarea.tsx";

export type KaraokeTextSource = "paste" | "track-lyrics" | "whisper" | "az-genius";
type Language = "en" | "fr";

export type CreateKaraokeTrack = {
  id: string;
  title: string;
  artist: string;
  lyrics: string | null;
};

const TEXT_SOURCES: Array<{ value: KaraokeTextSource; label: string }> = [
  { value: "paste", label: "Paste lyrics" },
  { value: "track-lyrics", label: "Use this track's lyrics" },
  { value: "whisper", label: "Transcribe from audio" },
  { value: "az-genius", label: "Find lyrics online" },
];

const LANGUAGES: Array<{ value: Language; label: string }> = [
  { value: "en", label: "English" },
  { value: "fr", label: "French" },
];

/** Sentence shown under a field the server rejected; unknown fields get GENERIC_FORM_ERROR. */
const FIELD_ERRORS: Record<string, string> = {
  text: "Add the lyrics, or choose Transcribe from audio.",
  language: "Choose a language.",
  textSource: "Choose where the lyrics come from.",
  videoFileId: "This video cannot be used. Attach it again.",
};
const GENERIC_FORM_ERROR = "Check the form and try again.";
const NETWORK_ERROR = "Couldn't reach the server. Try again.";

const FOCUS_RING =
  "ring-ring ring-offset-background rounded-sm outline-hidden focus-visible:ring-2 focus-visible:ring-offset-2";

type AttachedVideo = { id: string; label: string };
type Result = { ok: boolean; json: any; status: number };
type Confirm =
  | { kind: "lyrics"; source: KaraokeTextSource }
  | { kind: "video"; attach: () => Promise<void> };

async function postJson(url: string, body: BodyInit): Promise<Result> {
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
    return { ok: false, json: { error: NETWORK_ERROR }, status: 0 };
  }
}

/** Same result shape as `postJson`, but reports upload progress (0–100) as it goes. */
function uploadWithProgress(
  url: string,
  form: FormData,
  onProgress: (percent: number) => void,
): Promise<Result> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let json: any = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        // non-JSON body
      }
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300 && json?.success === true,
        json,
        status: xhr.status,
      });
    };
    xhr.onerror = () => resolve({ ok: false, json: { error: NETWORK_ERROR }, status: 0 });
    xhr.send(form);
  });
}

function messageOf(json: any, fallback: string): string {
  return typeof json?.error === "string" && json.error ? json.error : fallback;
}

/** A 400 from the lyrics/video endpoints carries technical text, so show our own sentence. */
function sentenceFor({ json, status }: Result, fallback: string): string {
  return status === 400 ? fallback : messageOf(json, fallback);
}

/** Create-karaoke flow for one track: language, text source, video, submit. */
export function CreateKaraokeForm({
  track,
  generationEnabled = true,
}: {
  track: CreateKaraokeTrack;
  generationEnabled?: boolean;
}) {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The element that opened the confirm dialog; focus returns to it when the dialog closes.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [language, setLanguage] = useState<Language>("en");
  const [textSource, setTextSource] = useState<KaraokeTextSource | null>(null);
  const [text, setText] = useState("");
  // True once the user types; false whenever a source fills the box.
  const [textEdited, setTextEdited] = useState(false);
  const [video, setVideo] = useState<AttachedVideo | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [busy, setBusy] = useState<null | "lyrics" | "upload" | "youtube" | "submit">(null);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [lyricsError, setLyricsError] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const trackLyrics = track.lyrics?.trim() ? track.lyrics : null;

  function clearFieldError(...fields: string[]) {
    setFieldErrors((prev) => {
      const next = { ...prev };
      for (const f of fields) delete next[f];
      return next;
    });
  }

  function resetFileInput() {
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function requestSource(source: KaraokeTextSource) {
    const hasTypedText = textEdited && text.trim() !== "";
    const wouldReplace =
      (source === "track-lyrics" && (trackLyrics ?? "") !== text) || source === "az-genius";
    if (hasTypedText && wouldReplace) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      setConfirm({ kind: "lyrics", source });
    } else void applySource(source);
  }

  async function applySource(source: KaraokeTextSource) {
    setLyricsError(null);
    clearFieldError("text", "textSource");
    setTextSource(source);
    if (source === "track-lyrics") {
      setText(trackLyrics ?? "");
      setTextEdited(false);
    }
    if (source === "az-genius") await findLyricsOnline();
  }

  async function findLyricsOnline() {
    setLyricsError(null);
    setBusy("lyrics");
    const result = await postJson(
      "/resources/karaoke/fetch-lyrics",
      new URLSearchParams({ trackId: track.id }),
    );
    const { ok, json } = result;
    setBusy(null);
    if (ok && typeof json?.lyrics === "string") {
      setText(json.lyrics);
      setTextEdited(false);
    } else {
      setLyricsError(sentenceFor(result, "Couldn't find lyrics online."));
    }
  }

  function requestVideo(attach: () => Promise<void>, opener?: HTMLElement | null) {
    if (video) {
      returnFocusRef.current = opener ?? (document.activeElement as HTMLElement | null);
      setConfirm({ kind: "video", attach });
    } else void attach();
  }

  async function uploadVideo(file: File) {
    setVideoError(null);
    clearFieldError("videoFileId");
    setUploadPercent(0);
    setBusy("upload");
    const form = new FormData();
    form.set("trackId", track.id);
    form.set("videoFile", file);
    const result = await uploadWithProgress("/api/upload-video", form, setUploadPercent);
    const { ok, json } = result;
    setBusy(null);
    if (ok && json?.videoFile?.id) setVideo({ id: json.videoFile.id, label: file.name });
    else if (result.status === 413) setVideoError("This video is too big to upload.");
    else if (json?.kind === "invalid_media")
      setVideoError("This file cannot be used as a video. Try another file.");
    else setVideoError(sentenceFor(result, "Couldn't upload the video. Try again."));
  }

  async function attachYoutube() {
    setVideoError(null);
    clearFieldError("videoFileId");
    setBusy("youtube");
    const result = await postJson(
      "/resources/karaoke/attach-youtube",
      new URLSearchParams({ trackId: track.id, url: youtubeUrl.trim() }),
    );
    const { ok, json } = result;
    setBusy(null);
    if (ok && json?.videoFile?.id) setVideo({ id: json.videoFile.id, label: "YouTube video" });
    else if (json?.kind === "invalid_media")
      setVideoError("This YouTube video cannot be used. Upload the video file instead.");
    else if (json?.kind === "invalid_url")
      setVideoError("Use a YouTube link like https://www.youtube.com/watch?v=…");
    else setVideoError(sentenceFor(result, "Couldn't attach the YouTube video. Try again."));
  }

  async function submit() {
    if (!textSource) return;
    setFormError(null);
    setFieldErrors({});
    setBusy("submit");
    const params = new URLSearchParams({ trackId: track.id, language, textSource });
    if (textSource !== "whisper") params.set("text", text);
    if (video) params.set("videoFileId", video.id);
    const { ok, json } = await postJson("/resources/karaoke/create", params);
    if (ok && json?.versionId) {
      // Stay busy until the editor route takes over, so Create cannot store a second version.
      void navigate(`/library/${track.id}/karaoke/${json.versionId}`);
      return;
    }
    setBusy(null);
    const errors = json?.errors && typeof json.errors === "object" ? json.errors : null;
    if (errors && Object.keys(errors).length) {
      const known: Record<string, string> = {};
      let unknown = false;
      for (const field of Object.keys(errors)) {
        if (FIELD_ERRORS[field]) known[field] = FIELD_ERRORS[field];
        else unknown = true;
      }
      setFieldErrors(known);
      if (unknown) setFormError(GENERIC_FORM_ERROR);
    } else {
      setFormError(messageOf(json, "Couldn't create the karaoke version. Try again."));
    }
  }

  const needsText = textSource !== null && textSource !== "whisper";
  const canSubmit =
    generationEnabled &&
    textSource !== null &&
    busy === null &&
    lyricsError === null &&
    (!needsText || text.trim().length > 0);
  const videoBusy = busy === "upload" || busy === "youtube";
  const lyricsSourceError = fieldErrors.text ?? fieldErrors.textSource;

  return (
    <div className="space-y-4">
      <Link
        to={`/library/${track.id}`}
        className={`text-muted-foreground hover:text-foreground inline-flex items-center text-sm underline pointer-coarse:min-h-11 ${FOCUS_RING}`}
      >
        Back to {track.title}
      </Link>
      <h1 className="heading-page">Create karaoke version</h1>
      <p className="text-muted-foreground text-sm">
        {track.title} — {track.artist}
      </p>

      {generationEnabled ? null : (
        <p role="status" className="bg-muted rounded-md p-3 text-sm">
          Karaoke cannot be created right now. Generation is switched off on this server.
        </p>
      )}

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={!generationEnabled} className="min-w-0 space-y-6">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Language</legend>
            <div className="flex flex-wrap gap-x-4">
              {LANGUAGES.map(({ value, label }) => (
                <label
                  key={value}
                  className="inline-flex items-center gap-2 text-sm pointer-coarse:min-h-11"
                >
                  <input
                    type="radio"
                    name="language"
                    value={value}
                    checked={language === value}
                    onChange={() => setLanguage(value)}
                    className={FOCUS_RING}
                  />
                  {label}
                </label>
              ))}
            </div>
            {fieldErrors.language ? (
              <p role="alert" className="text-destructive text-sm">
                {fieldErrors.language}
              </p>
            ) : null}
          </fieldset>

          <div className="space-y-2">
            <p className="text-sm font-medium" id="karaoke-source-label">
              Lyrics source
            </p>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-labelledby="karaoke-source-label"
            >
              {TEXT_SOURCES.map(({ value, label }) => {
                const noLyrics = value === "track-lyrics" && !trackLyrics;
                return (
                  <Button
                    key={value}
                    type="button"
                    variant={textSource === value ? "default" : "outline"}
                    aria-pressed={textSource === value}
                    aria-describedby={noLyrics ? "karaoke-no-lyrics" : undefined}
                    disabled={noLyrics || busy !== null}
                    onClick={() => requestSource(value)}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
            {trackLyrics ? null : (
              <p id="karaoke-no-lyrics" className="text-muted-foreground text-sm">
                This track has no lyrics.
              </p>
            )}
            {busy === "lyrics" ? (
              <p role="status" className="text-sm">
                Finding lyrics…
              </p>
            ) : null}
            {lyricsError ? (
              <div role="alert" className="space-y-2">
                <p className="text-destructive text-sm">{lyricsError}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => requestSource("az-genius")}
                  >
                    Try again
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => {
                      setLyricsError(null);
                      setTextSource("paste");
                    }}
                  >
                    Paste instead
                  </Button>
                </div>
              </div>
            ) : null}
            {needsText ? (
              <div className="space-y-1">
                <Label htmlFor="karaoke-text">Lyrics text</Label>
                <Textarea
                  id="karaoke-text"
                  rows={12}
                  value={text}
                  readOnly={busy === "lyrics"}
                  aria-invalid={fieldErrors.text ? true : undefined}
                  aria-describedby={fieldErrors.text ? "karaoke-text-error" : undefined}
                  onChange={(e) => {
                    setText(e.target.value);
                    setTextEdited(true);
                    clearFieldError("text");
                  }}
                />
              </div>
            ) : null}
            {textSource === "whisper" ? (
              <p className="text-muted-foreground text-sm">
                The lyrics will be transcribed from the audio.
              </p>
            ) : null}
            {lyricsSourceError ? (
              <p id="karaoke-text-error" className="text-destructive text-sm">
                {lyricsSourceError}
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Video</p>
            <p className="text-muted-foreground text-sm">
              Needed to sing. You can add it later in the editor.
            </p>
            <div className="space-y-1">
              <Label htmlFor="karaoke-video-file">Upload video</Label>
              <Input
                ref={fileInputRef}
                id="karaoke-video-file"
                type="file"
                accept="video/*"
                className="pointer-coarse:h-11"
                disabled={busy !== null}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  resetFileInput();
                  if (file) requestVideo(() => uploadVideo(file), fileInputRef.current);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="karaoke-youtube-url">YouTube link</Label>
              <div className="flex gap-2">
                <Input
                  id="karaoke-youtube-url"
                  type="url"
                  placeholder="https://www.youtube.com/watch?v=…"
                  className="pointer-coarse:h-11"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="pointer-coarse:h-11"
                  disabled={busy !== null || !youtubeUrl.trim()}
                  onClick={() => requestVideo(attachYoutube)}
                >
                  Attach YouTube
                </Button>
              </div>
            </div>
            {busy === "upload" ? (
              <div className="space-y-1" role="status">
                <Progress value={uploadPercent} aria-label="Uploading video" className="h-2" />
                <p className="text-sm">Uploading video… {uploadPercent}%</p>
              </div>
            ) : null}
            {busy === "youtube" ? (
              <div className="space-y-1" role="status">
                <Progress
                  value={null}
                  aria-label="Attaching video"
                  className="bg-primary/30 h-2 motion-safe:animate-pulse"
                />
                <p className="text-sm">Attaching video…</p>
              </div>
            ) : null}
            {video && !videoBusy ? (
              <div className="flex items-center gap-2">
                <p className="min-w-0 truncate text-sm">{video.label}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Remove ${video.label}`}
                  onClick={() => {
                    setVideo(null);
                    resetFileInput();
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : null}
            {videoError ? (
              <p role="alert" className="text-destructive text-sm">
                {videoError}
              </p>
            ) : null}
            {fieldErrors.videoFileId ? (
              <p role="alert" className="text-destructive text-sm">
                {fieldErrors.videoFileId}
              </p>
            ) : null}
          </div>

          {formError ? (
            <p role="alert" className="text-destructive text-sm">
              {formError}
            </p>
          ) : null}

          <Button type="submit" disabled={!canSubmit}>
            {busy === "submit" ? "Creating…" : "Create karaoke"}
          </Button>
        </fieldset>
      </form>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            returnFocusRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "video" ? "Replace the video?" : "Replace your lyrics?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "video"
                ? "The new video replaces the one you attached."
                : "The text you typed will be replaced."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const current = confirm;
                setConfirm(null);
                if (current?.kind === "lyrics") void applySource(current.source);
                if (current?.kind === "video") void current.attach();
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
