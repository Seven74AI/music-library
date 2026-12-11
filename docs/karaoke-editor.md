# Karaoke Editor

How the karaoke editor behaves. This is the source of truth for agents and humans working on the editor: tickets describe a change, this doc describes the result.

> **Keeping this doc current.** Any change that alters a behaviour described here updates this doc in the same pull request. Tickets point at sections of this doc instead of restating behaviour, so a ticket written before your change never overrides what this doc says. If code and doc disagree, treat it as a bug in one of them and say which.

Related: product requirements in [PRD: Karaoke (#482)](https://github.com/Seven74AI/music-library/issues/482), user stories 14–19 and "Editors". Domain terms follow [`CONTEXT.md`](./CONTEXT.md).

---

## Scope

- Page: `/library/:trackId/karaoke/:versionId` (route `app/routes/library.$trackId_.karaoke.$versionId.tsx`).
- Also here: the karaoke list (`/karaoke`, route `app/routes/karaoke.tsx`), see [Karaoke list](#karaoke-list-karaoke).
- Not covered here: the create-karaoke form (`/library/:trackId/karaoke/new`), karaoke rooms and the overlay player, the generation pipeline.

## Karaoke list (`/karaoke`)

The list of tracks that have karaoke (`app/routes/karaoke.tsx`; rows in `app/components/karaoke/karaoke-list-row.tsx`, track picker in `app/components/karaoke/karaoke-track-picker.tsx`). Signed-in users only.

- **Filters.** Two chip groups, Language (All / English / French) and Status (All / Ready to sing / Drafts), stored in the URL as `language=en|fr` and `status=ready|draft` (left out for All; unknown values fall back to All). They test the **current version only**; a track with no current version never matches a filter. "Ready to sing" means singable: ready **and** a video.
- **Search.** "Search by title or artist" writes `q` to the URL after 300 ms (trimmed, at most 100 characters) and matches the track title or artist name, case-insensitive for unaccented letters (SQLite `LIKE`).
- **Paging.** 30 rows a page, newest change first. Scrolling to the end loads the next page (`/karaoke?…&cursor={TrackKaraoke id}`); an unknown cursor loads the first page. Skeleton rows show while a filter change or a page loads.
- **Rows.** Cover (generated when there is no artwork), title (up to two lines) linking to the track, a neutral status pill and "artist · language". The pill reads "Ready", or why the track cannot be sung: "No karaoke yet" (no current version), "Draft" or "No video" (`singReason`). **Sing** (44 px) starts a karaoke room with the track through `/resources/karaoke/start-room` and opens `/rooms/{code}`; when disabled it points at the pill with `aria-describedby`. **⋯** (dropdown on desktop, bottom sheet below 768 px) offers Edit karaoke (current version, else the latest; left out when there are no versions), New karaoke version and Open track.
- **Empty states.** No karaoke in the library: "No karaoke yet." with **Add karaoke to a track**, which opens a track picker (search via `/api/search`) leading to `/library/{id}/karaoke/new`. Karaoke exists but nothing matches: "Nothing matches." with **Clear filters** (back to `/karaoke`).

## Data model in one paragraph

A track's karaoke is a list of **immutable versions** (`TrackKaraokeVersion`: language, source, `lyricsText`, `lines`, an optional `videoFileId`, status `draft | ready`). A pointer row (`TrackKaraoke.currentVersionId`) names the version rooms play. Every edit is **copy-on-write**: saving creates a new version; old versions are never changed. `lines` is an array of lines, each an array of words `{ word, start, end }` in seconds. A version can be **sung** (rooms, Sing on the karaoke list) only when it is Ready **and** has a video (`hasReadyKaraokeVersion` in `app/features/track-video/karaoke-ready.ts`). A track has at most one video file (`TrackVideoFile`, one row per track); versions point at it by id.

## Code map

| Concern                                                 | File                                                                                                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Route, loader (incl. lock check), polling               | `app/routes/library.$trackId_.karaoke.$versionId.tsx`                                                                                                                                                        |
| Editor shell: preview, actions, unsaved-edit protection | `app/components/karaoke/karaoke-editor.tsx`                                                                                                                                                                  |
| Waveform timeline (canvas, zoom, scroll, drag)          | `app/components/karaoke/karaoke-waveform.tsx`                                                                                                                                                                |
| Lines list and selected-word controls                   | `app/components/karaoke/karaoke-line-list.tsx`                                                                                                                                                               |
| Display formats (times, status/language/source, dates)  | `app/components/karaoke/karaoke-format.ts`                                                                                                                                                                   |
| Pure edit operations on `lines`                         | `app/features/track-video/karaoke-edit.ts`                                                                                                                                                                   |
| `lines` schema and limits                               | `app/features/track-video/karaoke-lines.ts`                                                                                                                                                                  |
| Active line/word for the preview                        | `app/features/track-video/karaoke-active.ts`                                                                                                                                                                 |
| Server actions                                          | `app/routes/resources+/karaoke+/{save-edit,mark-ready,re-align,restore}.tsx`                                                                                                                                 |
| Add / Replace video (new version with a video)          | `app/routes/resources+/karaoke+/attach-video.tsx`; ingest via `app/routes/api+/upload-video.tsx` and `app/routes/resources+/karaoke+/attach-youtube.tsx`                                                     |
| Edit lock, publish/repoint                              | `app/features/karaoke-generation/versions.server.ts`                                                                                                                                                         |
| Timeline colour tokens (`--timeline-*`, light and dark) | `app/styles/tailwind.css`                                                                                                                                                                                    |
| Tests                                                   | `app/components/karaoke/karaoke-editor.test.tsx`, `karaoke-waveform.test.ts`, `karaoke-format.test.ts`, `app/features/track-video/karaoke-*.test.ts`, E2E `tests/e2e/karaoke-editor.test.ts` (control sizes) |

The route renders the editor with `key={version.id + ":" + version.jobStatus}`, so the editor **remounts** whenever the version or its generation status changes. That remount is how a finished generation job shows its new lines.

## Page layout

Top to bottom, in one column; the page scrolls on `window`:

1. **Header row**: a **Draft** or **Ready** badge, then the language and source in plain words (e.g. "English · Pasted lyrics"; no version id), then the **video state** — "Video: clip.mp4" (the uploaded file name; a long name wraps), "Video: YouTube video" (a YouTube attach has no file name) or, muted, "No video — this version cannot be sung yet" — then **Save**, **Mark ready**, **Add video** (no video) or **Replace video** (has one), **Re-align…** and **Versions**.
2. **Player** (pinned): a compact panel that sticks to the top of the viewport (`sticky top-0`) while the lines scroll under it. At its top are the **messages** — error (`role="alert"`), notice (`role="status"`), the edit-lock status (see [Edit lock](#edit-lock)), generating and generation-failed statuses — so the outcome of Save, Mark ready, Restore, Re-align or Re-transcribe (notice, alert, or the navigation's new state) is always in view, however far down the page you are. Validation problems tied to a word or line are the exception: they show beside it in Lines (see [Validation](#validation)). Below them it holds the small preview video (only once it has loaded), the current line plus the next two with the active word highlighted, the native `<audio controls>` player with a **Hide video / Show video** toggle, and (except while generating) an **Editing** toolbar — **Undo**, **Redo**, **Tap mode** (`aria-pressed`) and **Shortcuts** — followed by the timeline with its zoom buttons.
3. **Lines** (hidden while generating): one box per line with word chips, in normal page flow below the player.

**Re-align**, **Version history** and the video sheet are not on the page itself: **Re-align…**, **Versions** and **Add video / Replace video** each open a right-side sheet (Radix dialog) in one click (Add/Replace video asks first when there are unsaved edits; see [Unsaved edits](#unsaved-edits)). **Re-align…** and **Versions** stay enabled while generating (the actions inside follow the rules below); **Add/Replace video** is disabled while generating. **Shortcuts** (or `?`) opens a fourth right-side sheet, "Keyboard shortcuts", listing every binding in [Keyboard and accessibility](#keyboard-and-accessibility).

## Audio and preview

- The audio source comes from `resolveTrackPlaybackSource(trackId)` (offline copy or stream). If it can't be resolved (or the audio element fails to load it), an alert says so, the timeline stays blank and says "Timeline unavailable" (see [Timeline](#timeline)).
- The video is the **track's** single video file (`/resources/video/:trackId`), not a per-version file. The header says whether the open version has one; a version without one shows "No video — this version cannot be sung yet" even when the track has a video from another version.
- The video is muted, small (at most 12 rem wide, 7 rem high) and takes **no space until it has loaded** (metadata or first frame). If it fails to load it is removed. Once loaded, **Hide video** hides it (it keeps following the audio) and **Show video** brings it back.
- The video follows the audio clock (resynced when drift exceeds 0.3 s; holds its last frame if shorter than the audio).
- The preview shows nothing until the playhead has a value (after the first play, seek or selection).

## Timeline

- A canvas 120 px high showing waveform peaks (decoded client-side; a flat line on failure) and one block per word. The canvas is only as wide as the view; a spacer of the full song width makes the view **scroll horizontally**, and only the visible window is drawn.
- **Zoom**: buttons **Song**, **30 s** and **10 s** (`aria-pressed` on the active one) above the canvas. The default is **10 s**: the view shows a 10 s window (about 99 px per second on a ~990 px track). **Song** fits the whole song in the width (no scroll). A song shorter than the window always fits; zoom never shrinks it below the width. Changing zoom centres the playhead in the new window. There is no pinch or wheel zoom.
- **Follow**: while the audio is playing (and no drag is in progress), when the playhead leaves the view or comes within 24 px of its right edge, the view scrolls so the playhead sits about 10 % from the left. While paused the view never moves on its own, so you can scroll freely.
- **Reveal**: when the selected word changes (chip, canvas click or post-Save restore), the view scrolls to centre it unless it is already fully visible.
- Word blocks alternate between two word colours by line (blue/pink); unselected blocks are a translucent tint (35 %) of the colour and the selected word is drawn solid. Every word gets a label: inside its block (in the page text colour on a tint, in the label colour on the solid selected block), running on into any gap before the next word's start in the word colour. Colours come from theme tokens (see [Formats shown](#formats-shown)). When the next word starts right at this word's end there is no gap, and the label is clipped to the block, so a short word may show only its first letters.
- Click a word to select it and seek to its start; click empty space to seek.
- Drag a word's **start edge**, **end edge** (8 px hit zone) or **middle** to change its timing. Pointer positions are measured from the start of the song (pointer x plus the horizontal scroll), so drags work at any zoom and scroll position. Drags are clamped so starts never decrease across words and `end ≥ start`. Dragging needs the audio duration, so it does nothing until metadata has loaded; the status line below says so.
- **Status line** (`role="status"`, overlaid on the timeline box so it adds no height to the pinned player and does not block pointer input), shown only while the timeline is not fully ready:
  - audio duration not known yet: "Loading audio… Dragging words on the timeline works once it has loaded.", and the scroller has `aria-busy="true"`;
  - duration known but the waveform still decoding: "Loading waveform…" (dragging already works; still `aria-busy`); a decoding failure ends this (flat line);
  - the audio failed to load: "Timeline unavailable: the audio could not be loaded." instead of any loading text (not busy);
  - ready (duration known, waveform settled): no status line.
- A whole drag is **one undo step**: the step is recorded when the pointer first moves, not per frame.
- The canvas is not focusable (`role="img"`, no keyboard).

## Selecting and editing words

- Each word is a chip (`aria-pressed` when selected). Clicking a chip selects the word and seeks the audio to its start; the start time shows under the chip as `mm:ss.cc` (e.g. `00:01.60`).
- The word list is **one tab stop** (roving tabindex): only the selected chip, or the song's first chip when nothing is selected, has `tabIndex=0`. **Enter** activates a focused chip (Space plays/pauses instead); **←/→** move the selection (see [Keyboard and accessibility](#keyboard-and-accessibility)); when a chip had focus, focus follows the newly selected chip.
- The selected word opens one **selected-word editor** under its line, in three labelled groups (`role="group"` named **Timing**, **Word** and **Line**, each with a small visible heading). Every button shows its meaning as visible text (some with a leading symbol); its `title` tooltip describes it in full, and timing tooltips name their shortcut. Accessible names (`aria-label`, e.g. `Start earlier 1.2`, `Delete word 1.2`) are unchanged from the old icon buttons. Controls are 32 px tall on desktop and 44 px on phones and touch screens (`h-11 sm:h-8 pointer-coarse:h-11`).
  - **Timing**: a **Start** row and an **End** row, each `− 50 ms` · time input · `+ 50 ms`.
    - The time inputs show `mm:ss.cc` (e.g. `00:01.60`, rounded to the centisecond; 59.999 shows `01:00.00`). They accept `mm:ss.cc` and its short forms (`1:02`, `0:7.25`, 1–3 decimals, seconds below 60) or bare seconds (`17.4`), and commit on blur or Enter. Leaving the displayed text unchanged commits nothing (no rounding, no undo step); invalid text (`abc`, `1:75`, `-1`, empty) reverts to the current value. Tooltip: "Start time, mm:ss.cc (S sets it to the playhead)" / "End time … (E …)".
    - `− 50 ms` / `+ 50 ms` nudge start or end by 50 ms, clamped like a timeline drag (start between the previous word's start and its own end / the next start; end between its start and the next word's start). Tooltips: "Start 50 ms earlier ([)", "Start 50 ms later (])", "End 50 ms earlier (Shift+[)", "End 50 ms later (Shift+])".
  - **Word**:
    - **Text** input (accessible name `Word 1.2`; changes apply as you type; editing text never re-aligns). Typing into one word's input is a single undo step until another edit, undo or redo happens.
    - **+ Before** / **+ After** (Add word before / after) open a small **New word text** field (focused, up to 100 characters) with **Add** and **Cancel**; clicking the same button again closes it, and it closes when the selection moves. **Enter** or **Add** inserts the trimmed text (Add is disabled while it is blank); **Escape** or **Cancel** closes it without adding. The new word is timed into the gap next to the selected word:
      - after: from the word's end, up to 1 s long, never past the next word's start;
      - before: the last (up to) 1 s before the word's start, never before the previous word's end;
      - no gap (the neighbour starts right at, or overlaps, the word's edge): the new word and the selected word split the selected word's span at its middle (clamped to the next word's start). A zero-length word gives two zero-length words. Either way the timings stay valid.
    - The new word is then selected (no seek) and its Start/End show its gap time. Focus moves to its chip; **Escape**/**Cancel** returns focus to the + Before/+ After button that opened the field.
    - **Merge with next** joins the word with the next one in the line (disabled on the last word).
    - **Delete** deletes the word. If it was the line's only word, the emptied line is removed too.
  - **Line**:
    - **⏎ Break line** breaks the line before this word (disabled on the first word).
    - **↑ To previous line** moves the word, with every word before it in its line, to the end of the previous line; **↓ To next line** moves the word, with every word after it, to the start of the next line (the next line may be an empty one). Any word can move; reading order never changes. A line the move empties is removed. The moved word stays selected. ↑ is disabled on the first line, ↓ on the last.
- After an edit that changes the shape of the lines, the selection is kept only if the same slot still holds a word with the same start; otherwise it clears. Adding and moving a word select that word instead.

## Editing lines

- Each line box has **Join** (join this line with the next one: the next line's words are appended and the next line disappears). It is disabled on the last line and when this line or the next has no words. Only the selected word's line has its **Join** in the tab order; the others are click-only. There is no control to add an empty line; new lines come from **⏎ Break line**.
- No editor action creates a line without words: Delete and ↑/↓ remove a line they empty.
- Empty lines are still valid data (instrumental breaks, e.g. from generation or older versions) and are saved as `[]`. An empty line shows **Remove** (accessible name `Remove line 2`) to remove it (always a tab stop).
- An empty line has no chips, so nothing can be selected in it; words only arrive via ↓ from the line above or ↑ from the line below (which then fills it).
- With zero lines (and not generating) the Lines section first explains how to get lines: "This version has no lines yet. Re-align times the lyrics text, Re-transcribe transcribes the audio; or add a first word below.", with an **Open Re-align…** button that opens the Re-align sheet. The list then says "No lines yet." Whenever the song has no words at all (zero lines, or only empty lines) it offers a **First word text** field and **Add first word** (disabled while the text is blank; Enter also adds). The word goes on a new first line, starting at the playhead and 1 s long, and is selected.

## Undo and redo

- Every edit to Lines — chip editor buttons (including adding a word with its text), Word text, Start/End inputs, line **Join**/**×**, **Add first word**, timeline drags and keyboard timing — is recorded as a whole-`lines` snapshot. **Undo** / **Redo** (toolbar, or `Ctrl/⌘+Z` and `Ctrl/⌘+Shift+Z` / `Ctrl+Y`) step back and forward one edit at a time. Any new edit clears the redo list.
- One step per action: a drag is one step; consecutive typing in the same Word input is one step; each S/E/`[`/`]`/`{`/`}` key press that changes a timing is one step (a press clamped to no change records nothing).
- Up to 200 steps are kept; older ones are dropped. Undo and Redo are disabled when there is nothing to undo/redo (and while an action is running).
- Undo/redo keep the selection by the same rule as an edit (same slot, same start); otherwise it clears.
- Undoing back to the loaded lines means **no unsaved edits** again (Mark ready re-enables, no leave prompt).
- History is not persisted. It is empty whenever the editor remounts: after Save, opening another version, or a generation job finishing.

## Validation

- Before Save, `lines` is validated client-side with the same zod schema the server uses (`karaoke-lines.ts`): non-empty words up to 100 characters, non-negative times, non-decreasing starts, `end ≥ start`, at most 500 lines and 200 words per line.
- Only the **first** issue is shown, and nothing is posted.
  - **Word-level issue** ("Line 2, word 1: …"): that word is selected (no seek), its chip gets focus and is scrolled to the centre of the view, and the message shows as an alert inside that line's box, under its chips. Every failed Save reveals it again.
  - **Line-level issue** (e.g. more than 200 words in a line): the alert shows in that line's box, which is scrolled into view; nothing is selected.
  - **Whole-song issue** (e.g. more than 500 lines): the alert shows at the top of the pinned player; nothing is selected.
  - A word- or line-level message disappears as soon as Lines change (any edit, undo, redo or timeline drag); Save checks again.

## Save and versions

- **Save** posts `versionId`, `text` (derived from the lines) and `lines` to `/resources/karaoke/save-edit`, which creates a **new draft version** (copy-on-write) and returns its id. The editor then navigates to the new version.
- **Keeping your place across Save**: just before that navigation the editor records the audio time, the selected word and the page scroll, and navigates with `preventScrollReset`. The new version's editor restores them once on mount: the audio seeks when its metadata loads, the selection returns only if that line/word slot exists, and the page scrolls back. The record is cleared on the next editor mount, so a later reload or visit starts fresh. Playback does not auto-resume.
- **Mark ready** (disabled while generating, with unsaved edits, or with no lines) posts to `/resources/karaoke/mark-ready`, which marks the version ready and repoints the track to it. When the version has **no video**, it first opens the dialog **"Mark ready without a video?"** ("It cannot be sung until it has one.") with **Cancel**, **Add video** (closes the dialog and opens the video sheet) and **Mark ready anyway** (posts as above). Escape, Cancel or closing it posts nothing. With a video there is no dialog.
- **Add video / Replace video** (disabled while busy or generating) opens a right-side sheet titled the same: **Upload video** (a file input, `video/*`) and **YouTube URL** with **Attach YouTube**. The file goes to `/api/upload-video`, the link to `/resources/karaoke/attach-youtube`, each with the open `versionId`. Both are **curator-only** (`requireCuratorOrAdmin`: signed out → login redirect, signed-in non-curator → 403 before anything is parsed or downloaded), like every way of changing a track's video (see [Music videos](./music-videos.md)); the rest of the editor stays open to any signed-in user. The editor's video sheet and the create form keep their video controls for everyone; a non-curator's attempt shows "Only curators can add videos." as the video error. Before storing anything, both run the same gate as attach-video (`requireVideoAttachable` in `versions.server.ts`): unknown version 404, version of another track 400, generation job still running 409, someone else holds the edit lock 409 (otherwise the editor takes or extends it). Only then do they store the track's video and return its id. The create form sends no `versionId` and is not version-gated (still curator-only). The editor then posts `versionId` and `videoFileId` to `/resources/karaoke/attach-video`, which creates a **new draft version** (copy-on-write: same language, source, lyrics text and lines, plus the video; the open version is untouched) and returns its id, and the editor navigates to it. Becoming singable still goes through Mark ready on the new draft. While it runs the sheet shows "Processing video…" (`role="status"`); a failure shows as an alert in the sheet (or in the pinned player if the sheet was closed) and nothing navigates.
  - attach-video refuses with 400 when the video file is missing or belongs to another track, 404 for an unknown version, 409 while the version's generation job is still running, and 409 when someone else holds the edit lock.
  - Because the track has one video row whose id survives a re-upload, **Add video** and **Replace video** both change what every version pointing at that video plays (including the current Ready one); the sheet says so. The new version still records the change in history. A refused Add/Replace video leaves the track's video untouched.
- **Versions** opens the version history sheet: one row per version (a link with the creation date in the viewer's locale and time zone, e.g. "Jan 2, 2026, 1:00:00 AM"; then status · language · source in plain words, e.g. "Draft · English · Pasted lyrics"), "Current" on the pointed version, **Restore** (accessible name "Restore version from `<date>`") on the others. Following a version link closes the sheet first.
- **Restore** closes the sheet, posts the chosen version to `/resources/karaoke/restore` (same publish semantics as Mark ready) and reloads the current page; the "Restored" notice or the error shows on the page.

## Unsaved edits

"Unsaved edits" means the editor's `lines` differ from the loaded version's `lines`.

- **Leaving the page in-app** (any link or navigation to a different path) while there are unsaved edits opens a **"Leave without saving?"** dialog: **Stay** (or Escape) keeps the edits, **Leave** continues.
- **Closing or reloading the tab** with unsaved edits triggers the browser's own leave prompt.
- No prompt for: navigations to the same URL (Mark ready, Restore), and the editor's own navigations after a successful Save, Re-align, Re-transcribe or Add/Replace video.
- **Add video / Replace video** with unsaved edits first asks **"Save or discard your edits first?"** ("A new version is made from the saved lines. Your unsaved edits in Lines would be lost.") with **Cancel** (keeps the edits, opens nothing), **Save** (runs Save) and **Discard edits and add video** / **…replace video** (opens the video sheet). Edits are dropped only when the new version opens; closing the sheet keeps them.
- Mark ready is disabled while there are unsaved edits ("Save your changes first").

## Re-align and Re-transcribe

- Both live in the **Re-align** sheet, opened with **Re-align…** in the header: helper text, the "Lyrics text" textarea, **Re-align** and **Re-transcribe**. Either button closes the sheet before anything else, so the confirm dialog and any error appear on the page.
- **Re-align** posts the "Lyrics text" textarea to `/resources/karaoke/re-align`; **Re-transcribe** posts an explicit empty text, forcing a fresh transcription. Both create a new draft version with a generation job and navigate to it.
- The textarea starts with the version's `lyricsText` and is **not** kept in sync with edits in Lines.
- With unsaved edits in Lines, either button first asks **"Discard unsaved edits?"**; **Cancel** sends nothing and keeps the edits, **Discard edits and re-align / re-transcribe** proceeds. With no unsaved edits they run immediately.
- The server refuses with 503 when generation is disabled (`KARAOKE_GENERATION_ENABLED`).

## Generation states

- While a job is running (`jobStatus` not null, `completed` or `failed`): Lines is hidden, a status says the page will update, Save, Mark ready, Re-align, Re-transcribe and Restore are disabled, and the route revalidates every 5 s. When the job finishes the editor remounts with the new lines.
- Job failed: a status suggests editing the text and re-aligning, or re-transcribing.

## Edit lock

- One karaoke edit lock per **track** (`EditLock` with `entityType = "karaoke_version"`, `entityId = trackId`). Save, Re-align, Re-transcribe and Add/Replace video (the upload or YouTube step, and attach-video) take or extend it; publish re-checks it.
- Opening the page **never takes the lock**. The loader only checks it (`isKaraokeLockedByOther`, the same non-acquiring check publish uses; like every lock check it first prunes expired locks) and returns only a boolean `editLocked`; a lock held by the viewer themself counts as no lock. Revalidation (polling while generating, the same-URL navigation after Mark ready or Restore) refreshes it; there is no other polling.
- When someone else holds it, the pinned player shows a status (`id="karaoke-lock-message"`): "Someone else is editing this karaoke. Save, Mark ready, Re-align, Re-transcribe, Restore and Add video will be refused until they finish (an idle edit lock expires after 30 minutes)." ("Replace video" when the version has one.) Save, Mark ready, Re-align, Re-transcribe, Restore, Add/Replace video and the controls in the video sheet **stay enabled** (the lock may expire) but carry the tooltip "Someone else is editing this karaoke" and `aria-describedby` pointing at that status (Mark ready keeps "Save your changes first" as its tooltip while there are unsaved edits). Otherwise there is no lock text and no extra tooltip or description.
- An action that still runs into the lock gets 409 "Karaoke is being edited by someone else", shown as an alert in the pinned player.
- **The holder is never named** here, unlike the curator `LockBanner` of [ADR-032](./decisions/032-concurrent-edit-locking.md): the editor is open to any signed-in user (`requireUserId`), while the name-showing banner is curator-only UI, and the 409 already says "someone else". The holder's id or name never reaches the client. There is no force-unlock or lock-release notification in this editor.

## Keyboard and accessibility

Editor shortcuts (also listed in the **Shortcuts** sheet):

| Key                               | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Space`                           | Play / pause the audio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `←` / `→`                         | Select the previous / next word in reading order (across line boundaries) and seek to its start. With nothing selected: the first word whose end is after the playhead, else the first word. Stops at the first/last word.                                                                                                                                                                                                                                                                                                                  |
| `S`                               | Set the selected word's start to the playhead. Never before the previous word's start; the end is kept unless the new start passes it, then the word moves keeping its length; later words that would start earlier are pushed to the new start (keeping their length); the previous word's end is trimmed if it overlapped. When the word moves, its end may overlap the next word's start until that word is set too (overlap is valid data). In **tap mode**, also selects the next word without seeking (the last word stays selected). |
| `E`                               | Set the selected word's end to the playhead, clamped to [its start, the next word's start].                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `[` / `]`                         | Move the selected word's start 50 ms earlier / later (clamped like a drag).                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Shift+[` / `Shift+]` (`{` / `}`) | Move the selected word's end 50 ms earlier / later (clamped like a drag).                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `T`                               | Turn tap mode on/off (same as the **Tap mode** button).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `Ctrl/⌘+Z`                        | Undo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `Ctrl/⌘+Shift+Z`, `Ctrl+Y`        | Redo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `?`                               | Open the Keyboard shortcuts sheet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

- **Typing guard**: no shortcut runs when focus is in (or inside) an `input`, `textarea`, `select`, `contenteditable`, the `audio`/`video` element or a dialog; when any editor sheet or dialog is open; during IME composition; or while generating. Single-key shortcuts ignore Meta, and Ctrl without Alt (Ctrl+Alt is AltGr on some layouts); arrows ignore Alt and Ctrl, so **Alt+←** stays browser Back. Handled keys call `preventDefault()`; Space also does on keyup, so a focused button is not clicked.
- Space always plays/pauses, even when a button or word chip has focus; use **Enter** to activate a focused button or chip. Holding Space, S, T or `?` acts once (no auto-repeat); arrows, nudges and undo/redo repeat while held.
- Timing keys need a selected word; without one they do nothing. Every timing write keeps lines valid (starts non-decreasing, `end ≥ start`).
- The timeline zoom buttons, Hide/Show video and the Editing toolbar are ordinary tab stops in the pinned player; the timeline canvas and its horizontal scroller are not focusable (the scroller has `tabIndex={-1}`, so it is not a tab stop and arrow keys never scroll it); there is no keyboard dragging on the timeline. The Re-align, Versions, Add/Replace video and Keyboard shortcuts sheets trap focus while open and close on Escape.
- **Tab order**: the word list is a single tab stop (roving tabindex), and only the selected line's **Join** is a tab stop, so tab order no longer grows with the song. Buttons and inputs in Lines have a top scroll margin about the pinned player's height (`scroll-mt-80`), so a control focused with Shift+Tab or an arrow key scrolls into view below the player rather than under it.
- Kept on purpose: visible focus rings, labelled buttons and inputs, `aria-pressed` chips, `role="alert"`/`role="status"` messages (loading, lock and timeline texts are statuses, never alerts), usable native audio controls. Dialogs are Radix alert dialogs.
- Scope agreed with the product owner: practical keyboard use and visible focus; formal WCAG compliance is out of scope. Desktop is the main editing device; phone editing is a nice-to-have.

## Formats shown

All display formats live in `karaoke-format.ts`.

- Times (chip start time and the Start/End inputs): `mm:ss.cc`, rounded to the centisecond (`00:01.60`; never `00:60.00`).
- Version history dates: medium date + time with seconds in the viewer's locale and time zone (`Intl.DateTimeFormat`, `dateStyle: "medium"`, `timeStyle: "medium"`), so two versions saved in the same minute stay distinguishable. The sheet only renders on the client, so this never mismatches hydration.
- Status: **Draft** / **Ready** (a badge in the header); other values humanised.
- Language: the English name from `Intl.DisplayNames` (`en` → English, `de` → German); the raw code if Intl can't name it.
- Source: `paste` → Pasted lyrics, `track-lyrics` → Track lyrics, `whisper` → Transcription, `az-genius` → AZLyrics/Genius; other values humanised (`foo-bar` → Foo bar).
- Timeline colours come from CSS theme tokens in `:root` and `.dark` (`--timeline-peak`, `--timeline-word-a`, `--timeline-word-b`, `--timeline-word-label`, `--timeline-playhead`, plus `--foreground` for labels on tinted blocks). The canvas reads them on every draw (falling back to the old hard-coded colours when a token is unset, as in jsdom) and repaints when the `<html>` class changes, so a theme switch while paused repaints.
