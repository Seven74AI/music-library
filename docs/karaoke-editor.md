# Karaoke Editor

How the karaoke editor behaves **today**. This is the source of truth for agents and humans working on the editor: tickets describe a change, this doc describes the result.

> **Keeping this doc current.** Any change that alters a behaviour described here updates this doc in the same pull request. Tickets point at sections of this doc instead of restating behaviour, so a ticket written before your change never overrides what this doc says. If code and doc disagree, treat it as a bug in one of them and say which.

Related: product requirements in [PRD: Karaoke (#482)](https://github.com/Seven74AI/music-library/issues/482), user stories 14–19 and "Editors". Domain terms follow [`CONTEXT.md`](./CONTEXT.md).

---

## Scope

- Page: `/library/:trackId/karaoke/:versionId` (route `app/routes/library.$trackId_.karaoke.$versionId.tsx`).
- Not covered here: the create-karaoke form (`/library/:trackId/karaoke/new`), karaoke rooms and the overlay player, the generation pipeline.

## Data model in one paragraph

A track's karaoke is a list of **immutable versions** (`TrackKaraokeVersion`: language, source, `lyricsText`, `lines`, status `draft | ready`). A pointer row (`TrackKaraoke.currentVersionId`) names the version rooms play. Every edit is **copy-on-write**: saving creates a new version; old versions are never changed. `lines` is an array of lines, each an array of words `{ word, start, end }` in seconds.

## Code map

| Concern                                                 | File                                                                                                                       |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Route, loader, polling while generating                 | `app/routes/library.$trackId_.karaoke.$versionId.tsx`                                                                      |
| Editor shell: preview, actions, unsaved-edit protection | `app/components/karaoke/karaoke-editor.tsx`                                                                                |
| Waveform timeline (canvas, zoom, scroll, drag)          | `app/components/karaoke/karaoke-waveform.tsx`                                                                              |
| Lines list and selected-word controls                   | `app/components/karaoke/karaoke-line-list.tsx`                                                                             |
| Pure edit operations on `lines`                         | `app/features/track-video/karaoke-edit.ts`                                                                                 |
| `lines` schema and limits                               | `app/features/track-video/karaoke-lines.ts`                                                                                |
| Active line/word for the preview                        | `app/features/track-video/karaoke-active.ts`                                                                               |
| Server actions                                          | `app/routes/resources+/karaoke+/{save-edit,mark-ready,re-align,restore}.tsx`                                               |
| Edit lock, publish/repoint                              | `app/features/karaoke-generation/versions.server.ts`                                                                       |
| Tests                                                   | `app/components/karaoke/karaoke-editor.test.tsx`, `karaoke-waveform.test.ts`, `app/features/track-video/karaoke-*.test.ts` |

The route renders the editor with `key={version.id + ":" + version.jobStatus}`, so the editor **remounts** whenever the version or its generation status changes. That remount is how a finished generation job shows its new lines.

## Page layout

Top to bottom, in one column; the page scrolls on `window`:

1. **Header row**: "Version `<id>` · `<status>` · `<language>` · `<source>`", then **Save**, **Mark ready**, **Re-align…** and **Versions**.
2. **Player** (pinned): a compact panel that sticks to the top of the viewport (`sticky top-0`) while the lines scroll under it. At its top are the **messages** — error (`role="alert"`), notice (`role="status"`), generating and generation-failed statuses — so an outcome is always in view, however far down the page you are. Below them it holds the small preview video (only once it has loaded), the current line plus the next two with the active word highlighted, the native `<audio controls>` player with a **Hide video / Show video** toggle, and (except while generating) the timeline with its zoom buttons.
3. **Lines** (hidden while generating): one box per line with word chips, in normal page flow below the player.

**Re-align** and **Version history** are not on the page itself: **Re-align…** and **Versions** each open a right-side sheet (Radix dialog) in one click. Both buttons stay enabled while generating; the actions inside follow the rules below.

## Audio and preview

- The audio source comes from `resolveTrackPlaybackSource(trackId)` (offline copy or stream). If it can't be resolved, an alert says so and the timeline stays blank.
- The video (`/resources/video/:trackId`) is muted, small (at most 12 rem wide, 7 rem high) and takes **no space until it has loaded** (metadata or first frame). If it fails to load it is removed. Once loaded, **Hide video** hides it (it keeps following the audio) and **Show video** brings it back.
- The video follows the audio clock (resynced when drift exceeds 0.3 s; holds its last frame if shorter than the audio).
- The preview shows nothing until the playhead has a value (after the first play, seek or selection).

## Timeline

- A canvas 120 px high showing waveform peaks (decoded client-side; a flat line on failure) and one block per word. The canvas is only as wide as the view; a spacer of the full song width makes the view **scroll horizontally**, and only the visible window is drawn.
- **Zoom**: buttons **Song**, **30 s** and **10 s** (`aria-pressed` on the active one) above the canvas. The default is **10 s**: the view shows a 10 s window (about 99 px per second on a ~990 px track). **Song** fits the whole song in the width (no scroll). A song shorter than the window always fits; zoom never shrinks it below the width. Changing zoom centres the playhead in the new window. There is no pinch or wheel zoom.
- **Follow**: while the audio is playing (and no drag is in progress), when the playhead leaves the view or comes within 24 px of its right edge, the view scrolls so the playhead sits about 10 % from the left. While paused the view never moves on its own, so you can scroll freely.
- **Reveal**: when the selected word changes (chip, canvas click or post-Save restore), the view scrolls to centre it unless it is already fully visible.
- Word blocks alternate blue/pink by line; the selected word is drawn solid. Every word gets a label: inside its block in white, running on into any gap before the next word's start in the block's colour. When the next word starts right at this word's end there is no gap, and the label is clipped to the block, so a short word may show only its first letters.
- Click a word to select it and seek to its start; click empty space to seek.
- Drag a word's **start edge**, **end edge** (8 px hit zone) or **middle** to change its timing. Pointer positions are measured from the start of the song (pointer x plus the horizontal scroll), so drags work at any zoom and scroll position. Drags are clamped so starts never decrease across words and `end ≥ start`. Dragging needs the audio duration, so it does nothing until metadata has loaded.
- The canvas is not focusable (`role="img"`, no keyboard).

## Selecting and editing words

- Each word is a chip (`aria-pressed` when selected). Clicking a chip selects the word and seeks the audio to its start; the start time shows under the chip as `mm:ss.cc`.
- The selected word opens one **selected-word editor** under its line:
  - **Word** text input (changes apply as you type; editing text never re-aligns).
  - **Start** and **End** number inputs in raw seconds; they commit on blur or Enter and revert invalid text.
  - **◂ / ▸** nudge start or end by 50 ms.
  - **+← / +→** add a word before/after. A new word is a zero-length placeholder named "word" at the neighbour's time.
  - **Merge** joins the word with the next one in the line (disabled on the last word).
  - **Del** deletes the word.
  - **⏎** breaks the line before this word (disabled on the first word).
  - **↑** moves the line's first word to the end of the previous line; **↓** moves the line's last word to the start of the next line. Only edge words can move.
  - All controls are small outline buttons with their meaning in `aria-label`/`title` only.
- After an edit that changes the shape of the lines, the selection is kept only if the same slot still holds a word with the same start; otherwise it clears.

## Editing lines

- Each line box has **+** (add an empty line after it). An empty line shows **×** to remove it.
- Empty lines are valid data (instrumental breaks) and are saved as `[]`.
- An empty line has no chips, so nothing can be selected in it; words only arrive via ↓ from the line above.
- With zero lines the list says "No lines yet." and offers no way to add a first word; only Re-align creates lines.

## Validation

- Before Save, `lines` is validated client-side with the same zod schema the server uses (`karaoke-lines.ts`): non-empty words up to 100 characters, non-negative times, non-decreasing starts, `end ≥ start`, at most 500 lines and 200 words per line.
- Only the **first** issue is shown, as an alert at the top of the pinned player ("Line 2, word 1: …"). Nothing is selected or scrolled.

## Save and versions

- **Save** posts `versionId`, `text` (derived from the lines) and `lines` to `/resources/karaoke/save-edit`, which creates a **new draft version** (copy-on-write) and returns its id. The editor then navigates to the new version.
- **Keeping your place across Save**: just before that navigation the editor records the audio time, the selected word and the page scroll, and navigates with `preventScrollReset`. The new version's editor restores them once on mount: the audio seeks when its metadata loads, the selection returns only if that line/word slot exists, and the page scrolls back. The record is cleared on the next editor mount, so a later reload or visit starts fresh. Playback does not auto-resume.
- **Mark ready** (disabled while generating, with unsaved edits, or with no lines) posts to `/resources/karaoke/mark-ready`, which marks the version ready and repoints the track to it.
- **Versions** opens the version history sheet: one row per version (UTC date link, status · language · source), "Current" on the pointed version, **Restore** on the others. Following a version link closes the sheet first.
- **Restore** closes the sheet, posts the chosen version to `/resources/karaoke/restore` (same publish semantics as Mark ready) and reloads the current page; the "Restored" notice or the error shows on the page.

## Unsaved edits

"Unsaved edits" means the editor's `lines` differ from the loaded version's `lines`.

- **Leaving the page in-app** (any link or navigation to a different path) while there are unsaved edits opens a **"Leave without saving?"** dialog: **Stay** (or Escape) keeps the edits, **Leave** continues.
- **Closing or reloading the tab** with unsaved edits triggers the browser's own leave prompt.
- No prompt for: navigations to the same URL (Mark ready, Restore), and the editor's own navigations after a successful Save, Re-align or Re-transcribe.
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

- One karaoke edit lock per **track** (`EditLock` with `entityType = "karaoke_version"`, `entityId = trackId`). Save, Re-align and Re-transcribe take or extend it; publish re-checks it.
- The lock is only discovered when an action runs: the action returns 409 "Karaoke is being edited by someone else", shown as an alert. Nothing is shown on page open.

## Keyboard and accessibility

- There are **no editor shortcuts** (Space does not play/pause; no keys for words or timing). The native audio controls and the time inputs (Enter commits) are the only keyboard handling.
- The timeline zoom buttons and Hide/Show video are ordinary tab stops in the pinned player; the timeline canvas and its horizontal scroller are not focusable (the scroller has `tabIndex={-1}`, so it is not a tab stop and arrow keys never scroll it); there is no keyboard control of the timeline. The Re-align and Versions sheets trap focus while open and close on Escape.
- Every chip and every line's **+** is a tab stop, so tab order grows with the song. Buttons and inputs in Lines have a top scroll margin about the pinned player's height (`scroll-mt-80`), so a control focused with Shift+Tab scrolls into view below the player rather than under it.
- Kept on purpose: visible focus rings, labelled icon buttons and inputs, `aria-pressed` chips, `role="alert"`/`role="status"` messages. Dialogs are Radix alert dialogs.
- Scope agreed with the product owner: practical keyboard use and visible focus; formal WCAG compliance is out of scope. Desktop is the main editing device; phone editing is a nice-to-have.

## Formats shown

- Chip start time: `mm:ss.cc`. Time inputs: raw seconds (e.g. `17.4`). Version history dates: UTC `YYYY-MM-DD HH:mm`. Status, language and source appear as raw codes (`draft`, `en`, `whisper`).
- Timeline colours are hard-coded RGBA, not theme tokens.
