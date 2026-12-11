import { useRef, useState } from "react";
import { useNavigate } from "react-router";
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
import { ONLY_CURATORS_VIDEO } from "./karaoke-api.ts";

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

/** Sources that fill the text box and so would overwrite what the user typed. */
const REPLACING_SOURCES = new Set<KaraokeTextSource>(["track-lyrics", "whisper", "az-genius"]);

const FIELD_SENTENCES = {
  text: "Add the lyrics before you create.",
  language: "Choose a language.",
  textSource: "Choose a lyrics source.",
} as const;
type FieldName = keyof typeof FIELD_SENTENCES;
type FieldErrors = Partial<Record<FieldName, string>>;

const CREATE_FAILED = "Couldn't create karaoke. Try again.";
const GENERATION_OFF = "Karaoke can't be created right now. Generation is switched off.";

type AttachedVideo = { id: string; label: string };
type VideoProgress = { kind: "file"; name: string; pct: number } | { kind: "youtube" };
type PendingReplace =
  | { kind: "source"; source: KaraokeTextSource }
  | { kind: "video"; run: () => void; cancel: () => void };

async function postJson(url: string, body: BodyInit) {
  try {
    const res = await fetch(url, { method: "POST", body });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      // non-JSON body (e.g. a redirected login page)
    }
    return { ok: res.ok && json?.success === true, json, network: false, status: res.status };
  } catch {
    return { ok: false, json: null, network: true, status: 0 };
  }
}

function uploadWithProgress(
  xhr: XMLHttpRequest,
  url: string,
  body: FormData,
  onProgress: (pct: number) => void,
) {
  return new Promise<{ ok: boolean; json: any; aborted: boolean; status: number }>((resolve) => {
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
      resolve({
        ok: xhr.status < 300 && json?.success === true,
        json,
        aborted: false,
        status: xhr.status,
      });
    };
    xhr.onerror = () => resolve({ ok: false, json: null, aborted: false, status: 0 });
    xhr.onabort = () => resolve({ ok: false, json: null, aborted: true, status: 0 });
    xhr.send(body);
  });
}

/** A server error made safe to show: no field names, ids or byte counts. */
function serverMessage(json: any, fallback: string, status = 0): string {
  const error = typeof json?.error === "string" ? json.error.trim() : "";
  if (status === 403) return ONLY_CURATORS_VIDEO;
  if (status === 413 || /exceeds maximum size/i.test(error)) return "This video is too large.";
  if (!error || /trackId|videoFileId|\burl\b|required/i.test(error)) return fallback;
  return error;
}

/** Turns a create failure into per-field sentences plus one general message. */
function createErrors(json: any): { fields: FieldErrors; general: string | null } {
  const raw = json?.errors;
  if (raw && typeof raw === "object") {
    const fields: FieldErrors = {};
    let other = false;
    for (const key of Object.keys(raw)) {
      if (key in FIELD_SENTENCES) fields[key as FieldName] = FIELD_SENTENCES[key as FieldName];
      else other = true;
    }
    return { fields, general: other ? CREATE_FAILED : null };
  }
  return { fields: {}, general: CREATE_FAILED };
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
  const [language, setLanguage] = useState<Language>("en");
  const [textSource, setTextSource] = useState<KaraokeTextSource | null>(null);
  const [text, setText] = useState("");
  const [textEdited, setTextEdited] = useState(false);
  const [video, setVideo] = useState<AttachedVideo | null>(null);
  const [videoProgress, setVideoProgress] = useState<VideoProgress | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [busy, setBusy] = useState<null | "lyrics" | "video" | "submit">(null);
  const [lyricsError, setLyricsError] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [pendingReplace, setPendingReplace] = useState<PendingReplace | null>(null);
  const [generationOff, setGenerationOff] = useState(!generationEnabled);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  // Set when Replace is clicked, so the dialog's close does not also run the cancel path.
  const replaceConfirmedRef = useRef(false);

  const hasTrackLyrics = Boolean(track.lyrics?.trim());

  function fillText(value: string) {
    setText(value);
    setTextEdited(false);
  }

  function wouldReplaceText(source: KaraokeTextSource) {
    return (
      REPLACING_SOURCES.has(source) &&
      (source !== textSource || source === "az-genius") &&
      textEdited &&
      text.trim().length > 0
    );
  }

  function requestSource(source: KaraokeTextSource) {
    if (wouldReplaceText(source)) setPendingReplace({ kind: "source", source });
    else void applySource(source);
  }

  async function applySource(source: KaraokeTextSource) {
    setLyricsError(null);
    setFieldErrors((prev) => ({ ...prev, textSource: undefined, text: undefined }));
    setTextSource(source);
    if (source === "track-lyrics") fillText(track.lyrics ?? "");
    if (source === "whisper") fillText("");
    if (source === "az-genius") {
      setBusy("lyrics");
      const { ok, json, network } = await postJson(
        "/resources/karaoke/fetch-lyrics",
        new URLSearchParams({ trackId: track.id }),
      );
      setBusy(null);
      if (ok && typeof json?.lyrics === "string") fillText(json.lyrics);
      else
        setLyricsError(
          network
            ? "Couldn't find lyrics online."
            : serverMessage(json, "Couldn't find lyrics online."),
        );
    }
  }

  function resetFileInput() {
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function guardVideo(run: () => void, cancel: () => void = () => {}) {
    if (video) setPendingReplace({ kind: "video", run, cancel });
    else run();
  }

  async function uploadVideo(file: File) {
    setVideoError(null);
    setBusy("video");
    setVideoProgress({ kind: "file", name: file.name, pct: 0 });
    const form = new FormData();
    form.set("trackId", track.id);
    form.set("videoFile", file);
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    const { ok, json, aborted, status } = await uploadWithProgress(
      xhr,
      "/api/upload-video",
      form,
      (pct) => setVideoProgress({ kind: "file", name: file.name, pct }),
    );
    if (xhrRef.current !== xhr) return;
    xhrRef.current = null;
    setBusy(null);
    setVideoProgress(null);
    if (aborted) return;
    if (ok && json?.videoFile?.id) {
      setVideo({ id: json.videoFile.id, label: file.name });
    } else {
      setVideoError(serverMessage(json, "Couldn't upload the video. Try again.", status));
      resetFileInput();
    }
  }

  async function attachYoutube() {
    setVideoError(null);
    setBusy("video");
    setVideoProgress({ kind: "youtube" });
    const { ok, json, network, status } = await postJson(
      "/resources/karaoke/attach-youtube",
      new URLSearchParams({ trackId: track.id, url: youtubeUrl.trim() }),
    );
    setBusy(null);
    setVideoProgress(null);
    if (ok && json?.videoFile?.id) {
      setVideo({ id: json.videoFile.id, label: "YouTube video" });
    } else {
      setVideoError(
        network
          ? "Couldn't attach the video. Try again."
          : serverMessage(json, "Couldn't attach the video. Try again.", status),
      );
    }
  }

  function removeVideo() {
    const xhr = xhrRef.current;
    if (xhr) {
      // During an upload, Remove only cancels it; an earlier video stays attached.
      xhrRef.current = null;
      xhr.abort();
      setBusy(null);
      setVideoProgress(null);
      resetFileInput();
      return;
    }
    setVideo(null);
    setVideoError(null);
    resetFileInput();
  }

  async function submit() {
    if (!textSource) return;
    setFieldErrors({});
    setGeneralError(null);
    setBusy("submit");
    const params = new URLSearchParams({
      trackId: track.id,
      language,
      textSource,
    });
    if (textSource !== "whisper") params.set("text", text);
    if (video) params.set("videoFileId", video.id);
    const { ok, json, status } = await postJson("/resources/karaoke/create", params);
    setBusy(null);
    if (ok && json?.versionId) {
      void navigate(`/library/${track.id}/karaoke/${json.versionId}`);
      return;
    }
    if (status === 503) {
      setGenerationOff(true);
      return;
    }
    const { fields, general } = createErrors(json);
    // A text error with no text box on screen (Transcribe from audio) goes to the general alert.
    if (fields.text && textSource === "whisper") {
      delete fields.text;
      setGeneralError(CREATE_FAILED);
    }
    setFieldErrors(fields);
    if (general) setGeneralError(general);
  }

  const needsText = textSource !== null && textSource !== "whisper";
  const canSubmit =
    !generationOff &&
    textSource !== null &&
    busy === null &&
    (!needsText || text.trim().length > 0);

  return (
    <>
      {generationOff ? (
        <p role="status" className="bg-muted mb-4 rounded-md p-3 text-sm">
          {GENERATION_OFF}
        </p>
      ) : null}
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={generationOff} className="min-w-0 space-y-6">
          <p className="text-muted-foreground text-sm">
            {track.title} — {track.artist}
          </p>

          <fieldset
            className="space-y-2"
            aria-describedby={fieldErrors.language ? "karaoke-language-error" : undefined}
          >
            <legend className="text-sm font-medium">Language</legend>
            {LANGUAGES.map(({ value, label }) => (
              <label key={value} className="mr-4 inline-flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="language"
                  value={value}
                  checked={language === value}
                  onChange={() => setLanguage(value)}
                  className="ring-ring ring-offset-background ring-offset-2 outline-hidden focus-visible:ring-2"
                />
                {label}
              </label>
            ))}
            {fieldErrors.language ? (
              <p id="karaoke-language-error" className="text-destructive text-sm">
                {fieldErrors.language}
              </p>
            ) : null}
          </fieldset>

          <div className="space-y-2">
            <p id="karaoke-source-label" className="text-sm font-medium">
              Lyrics source
            </p>
            <div
              role="group"
              aria-labelledby="karaoke-source-label"
              aria-describedby={fieldErrors.textSource ? "karaoke-source-error" : undefined}
              className="flex flex-wrap gap-2"
            >
              {TEXT_SOURCES.map(({ value, label }) => {
                const noTrackLyrics = value === "track-lyrics" && !hasTrackLyrics;
                return (
                  <Button
                    key={value}
                    type="button"
                    className="min-h-11"
                    variant={textSource === value ? "default" : "outline"}
                    aria-pressed={textSource === value}
                    aria-describedby={noTrackLyrics ? "karaoke-no-track-lyrics" : undefined}
                    disabled={noTrackLyrics || busy !== null}
                    onClick={() => requestSource(value)}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
            {!hasTrackLyrics ? (
              <p id="karaoke-no-track-lyrics" className="text-muted-foreground text-sm">
                This track has no lyrics.
              </p>
            ) : null}
            {fieldErrors.textSource ? (
              <p id="karaoke-source-error" className="text-destructive text-sm">
                {fieldErrors.textSource}
              </p>
            ) : null}
            {busy === "lyrics" ? (
              <p role="status" className="text-sm">
                Finding lyrics…
              </p>
            ) : null}
            {needsText ? (
              <div className="space-y-1">
                <Label htmlFor="karaoke-text">Lyrics text</Label>
                <Textarea
                  id="karaoke-text"
                  rows={12}
                  className="min-h-11"
                  value={text}
                  readOnly={busy === "lyrics"}
                  aria-invalid={fieldErrors.text ? true : undefined}
                  aria-describedby={fieldErrors.text ? "karaoke-text-error" : undefined}
                  onChange={(e) => {
                    setText(e.target.value);
                    setTextEdited(true);
                  }}
                />
                {fieldErrors.text ? (
                  <p id="karaoke-text-error" className="text-destructive text-sm">
                    {fieldErrors.text}
                  </p>
                ) : null}
              </div>
            ) : null}
            {lyricsError ? (
              <div role="alert" className="space-y-2">
                <p className="text-destructive text-sm">{lyricsError}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={busy !== null}
                    onClick={() => requestSource("az-genius")}
                  >
                    Try again
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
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
            {textSource === "whisper" ? (
              <p className="text-muted-foreground text-sm">
                The lyrics will be transcribed automatically from the audio.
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
                className="min-h-11"
                disabled={busy !== null}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) guardVideo(() => void uploadVideo(file), resetFileInput);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="karaoke-youtube-url">YouTube URL</Label>
              <div className="flex gap-2">
                <Input
                  id="karaoke-youtube-url"
                  type="url"
                  className="min-h-11"
                  placeholder="https://www.youtube.com/watch?v=…"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={busy !== null || !youtubeUrl.trim()}
                  onClick={() => guardVideo(() => void attachYoutube())}
                >
                  Attach YouTube
                </Button>
              </div>
            </div>
            {videoProgress?.kind === "file" ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p role="status" className="text-sm">
                    Uploading {videoProgress.name}…
                  </p>
                  <span className="text-muted-foreground text-sm" aria-hidden="true">
                    {videoProgress.pct}%
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={removeVideo}
                  >
                    Remove
                  </Button>
                </div>
                <Progress
                  value={videoProgress.pct}
                  aria-label={`Uploading ${videoProgress.name}`}
                  className="h-2"
                />
              </div>
            ) : null}
            {videoProgress?.kind === "youtube" ? (
              <div className="space-y-1">
                <p role="status" className="text-sm">
                  Attaching video…
                </p>
                <Progress aria-label="Attaching video" className="h-2 animate-pulse" />
              </div>
            ) : null}
            {video && !videoProgress ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm">{video.label}</p>
                <Button type="button" variant="outline" className="min-h-11" onClick={removeVideo}>
                  Remove
                </Button>
              </div>
            ) : null}
            {videoError ? (
              <p role="alert" className="text-destructive text-sm">
                {videoError}
              </p>
            ) : null}
          </div>

          {generalError ? (
            <p role="alert" className="text-destructive text-sm">
              {generalError}
            </p>
          ) : null}

          <Button type="submit" className="min-h-11" disabled={!canSubmit}>
            Create karaoke
          </Button>
        </fieldset>
      </form>

      <AlertDialog
        open={pendingReplace?.kind === "source"}
        onOpenChange={(open) => {
          if (!open) setPendingReplace(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your lyrics?</AlertDialogTitle>
            <AlertDialogDescription>
              The lyrics you typed will be replaced by the new source.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                const pending = pendingReplace;
                setPendingReplace(null);
                if (pending?.kind === "source") void applySource(pending.source);
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingReplace?.kind === "video"}
        onOpenChange={(open) => {
          if (!open) {
            if (pendingReplace?.kind === "video" && !replaceConfirmedRef.current) {
              pendingReplace.cancel();
            }
            replaceConfirmedRef.current = false;
            setPendingReplace(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the video?</AlertDialogTitle>
            <AlertDialogDescription>
              The video you added will be replaced by the new one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                const pending = pendingReplace;
                replaceConfirmedRef.current = true;
                setPendingReplace(null);
                if (pending?.kind === "video") pending.run();
              }}
            >
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
