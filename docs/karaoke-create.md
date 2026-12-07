# Create karaoke form

How the create-karaoke form behaves. Tickets describe a change; this doc describes the result. Any change that alters a behaviour described here updates this doc in the same pull request.

Related: [`karaoke-editor.md`](./karaoke-editor.md) (where the form leads), [`CONTEXT.md`](./CONTEXT.md) for domain terms.

## Scope

- Page: `/library/:trackId/karaoke/new` (route `app/routes/library.$trackId_.karaoke.new.tsx`).
- Form: `app/components/karaoke/create-karaoke-form.tsx`.
- Submits to `/resources/karaoke/create` (`app/routes/resources+/karaoke+/create.tsx`), which stores a draft version and a pending generation job. Field names `trackId, language, textSource, text, videoFileId`; `textSource` is one of `paste | track-lyrics | whisper | az-genius`.

## Layout

From the top: a "Back to {track title}" link to `/library/:trackId`, the heading, the track title and artist, then Language, Lyrics source, Video and the Create karaoke button.

## Generation switched off

The loader passes `generationEnabled` (`KARAOKE_GENERATION_ENABLED === "true"`). When it is off, a notice at the top says karaoke cannot be created right now, and every control in the form is disabled (one `<fieldset disabled>`). The back link still works. The server also refuses with 503.

## Language

English or French, English by default. Each choice is at least 44 px tall on touch screens.

## Lyrics source

Four buttons, shown by what they do, never by tool name:

| Button                  | Sends          | Effect on the text box                                                      |
| ----------------------- | -------------- | --------------------------------------------------------------------------- |
| Paste lyrics            | `paste`        | Shows the box with whatever text it already holds.                          |
| Use this track's lyrics | `track-lyrics` | Fills the box with the track's lyrics.                                      |
| Transcribe from audio   | `whisper`      | Hides the box. The text is kept (not sent), so Paste lyrics brings it back. |
| Find lyrics online      | `az-genius`    | Fetches lyrics (`/resources/karaoke/fetch-lyrics`) and fills the box.       |

- **Typed text is never lost without asking.** Once the user types in the box, choosing Use this track's lyrics (when the lyrics differ) or Find lyrics online opens the dialog "Replace your lyrics?". Cancel keeps the text and the previous source; Replace goes ahead. Text that came from a source is replaced without asking.
- **No lyrics on the track.** Use this track's lyrics is disabled and the line "This track has no lyrics." explains why (`aria-describedby`).
- **Find lyrics online fails.** The box keeps its text. An alert shows the message with **Try again** (fetches again; if the text was typed or edited, it first asks "Replace your lyrics?" like choosing the source) and **Paste instead** (switches to Paste lyrics, text kept). Create karaoke stays disabled until the error clears (Paste instead, another source, or a successful Try again).
- **While lyrics are being fetched** the box is read-only, so nothing typed meanwhile is overwritten.
- **One thing at a time.** While lyrics are fetched or a video uploads or attaches, the source buttons, the file input and Attach YouTube are disabled.

## Video

Help text: "Needed to sing. You can add it later in the editor."

- **Upload video** posts the file to `/api/upload-video` with a progress bar and percent, then shows the file name with **Remove**.
- **YouTube link** + Attach YouTube (the field is not checked by the browser on Create, so a partial link left in it never blocks Create; Attach YouTube checks it on the server) posts to `/resources/karaoke/attach-youtube` with an indeterminate bar ("Attaching video…"), then shows "YouTube video" with **Remove**.
- **Attaching when a video is already attached** opens "Replace the video?". Cancel keeps the current video; if the replacement fails, the current video stays attached. Focus returns to the control that opened the dialog.
- **Remove** only detaches the video from this form; the uploaded file is not deleted.
- A failed upload or attach shows an alert under Video and attaches nothing. A file that is too large (413) reads "This video is too big to upload."; a rejected YouTube link (400, `kind: "invalid_url"`) asks for a link like `https://www.youtube.com/watch?v=…`. A file or YouTube video that cannot be read as a video (400, `kind: "invalid_media"`, from the shared ingest step) reads "This file cannot be used as a video. Try another file." or "This YouTube video cannot be used. Upload the video file instead." Other 400 responses from the lyrics and video endpoints show the form's own sentence, never the server's technical text.

## Create

Create karaoke is enabled once a source is chosen and, unless transcribing, the box has text. On success the page opens the editor at `/library/:trackId/karaoke/:versionId`, which shows generation progress. The button stays disabled ("Creating…") until the editor opens, so a second press cannot store another version.

Rejected fields show a sentence under the field, never `field: message`:

| Field         | Sentence                                         |
| ------------- | ------------------------------------------------ |
| `text`        | Add the lyrics, or choose Transcribe from audio. |
| `language`    | Choose a language.                               |
| `textSource`  | Choose where the lyrics come from.               |
| `videoFileId` | This video cannot be used. Attach it again.      |

Any other field gives "Check the form and try again." at the form level. Other server errors (generation off, a video from another track) show their sentence at the form level, and the form stays editable.

## Touch and focus

Buttons have a 44 px hit area on coarse pointers; inputs and language choices grow to 44 px (`pointer-coarse:h-11` / `pointer-coarse:min-h-11`). Every control shows the focus ring on keyboard focus.
