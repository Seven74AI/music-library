---
title: "UX audit — Karaoke editor, second pass"
template: ux-audit
status: draft
created: "2026-12-07"
updated: "2026-12-07"
sources:
  - docs/karaoke-editor.md
  - docs/design/DESIGN.md
  - docs/design/EXPERIENCE.md
  - docs/design/audits/2026-12-05-track-detail.md
  - https://github.com/Seven74AI/music-library/issues/551
  - app/routes/library.$trackId_.karaoke.$versionId.tsx
  - app/components/karaoke/karaoke-editor.tsx
  - app/components/karaoke/karaoke-line-list.tsx
  - app/components/karaoke/karaoke-waveform.tsx
  - app/features/track-video/karaoke-edit.ts
---

# UX audit — Karaoke editor, second pass

Audit of `/library/:trackId/karaoke/:versionId` of 7 Dec 2026, by Sally (UX), after the first pass ([epic #551](https://github.com/Seven74AI/music-library/issues/551), stories #554–#557) shipped. Baseline: [karaoke-editor.md](../../karaoke-editor.md) (current behaviour), [DESIGN.md](../DESIGN.md) and [EXPERIENCE.md](../EXPERIENCE.md).

Evidence: the running app on a 34-line draft (168 s track, three versions), captured at 1440×900 and on an iPhone 13 viewport (390×664), light and dark. Screenshots are in [2026-12-07-karaoke-editor/](2026-12-07-karaoke-editor/). Line numbers cite the files as they were on 7 Dec 2026.

Finding ids (U-1, V-2, …) and slice ids (K1–K8) are new to this audit. They do not continue the first audit's R1–R9.

## Table of Contents

- [Executive scorecard](#executive-scorecard): verdict, scores, top three, first slice
- [Audit scope and baseline](#audit-scope-and-baseline): what was inspected, what the first pass fixed
- [Usability and task clarity](#usability-and-task-clarity): listening, saving, auditioning, bulk timing
- [Visual hierarchy and craft](#visual-hierarchy-and-craft): colours for "selected" and "playing", density, timeline
- [State and edge coverage](#state-and-edge-coverage): state matrix
- [Accessibility and keyboard](#accessibility-and-keyboard): target sizes, shortcuts
- [Responsive and consistency](#responsive-and-consistency): phone layout, drift from the design contracts
- [Remediation backlog](#remediation-backlog): slices K1–K8
- [Open questions](#open-questions): decisions for the owner

## Executive scorecard

**Verdict: Adequate on desktop, with friction left in the listening loop. Broken on a phone.**

The first pass made every single edit possible and safe: keyboard timing, undo, pinned player, plain words. What is still hard is the loop around the edits. You listen to find mistakes, but the word list does not show where the song is. You fix a word, but you cannot replay just that line. You save, but the page never says whether you have anything to save.

| Dimension                  | Score    | Findings              |
| -------------------------- | -------- | --------------------- |
| Usability and task clarity | Friction | U-1 to U-9            |
| Visual hierarchy and craft | Friction | V-1 to V-5            |
| State and edge coverage    | Adequate | S-1 to S-4            |
| Accessibility and keyboard | Adequate | A-1 to A-3            |
| Responsive and consistency | Broken   | R-1 to R-5 (on phone) |

Responsive is scored on the phone, which epic #551 left as a nice-to-have. On desktop alone it would be Adequate.

### Top three blockers

1. **The word list does not follow the song** (U-1, U-2). While audio plays, nothing in Lines shows the word being sung and the list does not scroll. You cannot replay one line. Finding mistakes by ear means reading the three-line preview, then hunting for the same word in the list.
2. **Save gives no sign of state** (U-3, U-4, S-1). There is no "unsaved edits" indicator, Save is enabled with nothing to save and then creates an identical version, there is no Ctrl/⌘+S, and Save scrolls out of view while the player stays pinned.
3. **A phone cannot edit** (R-1 to R-4). The pinned player takes 353 px of a 664 px screen, the selected-word editor is 376 px tall, tap mode needs a physical keyboard, and controls are 24–28 px.

### First slice to build

**K1 — Lines follow the song.** It is the smallest change that improves every editing session, and it touches only the line list and the editor shell.

## Audit scope and baseline

**Surface.** The editor page only: route `app/routes/library.$trackId_.karaoke.$versionId.tsx`, components in `app/components/karaoke/` (`karaoke-editor.tsx`, `karaoke-line-list.tsx`, `karaoke-waveform.tsx`), edit operations in `app/features/track-video/karaoke-edit.ts`. The Re-align, Versions and Shortcuts sheets are included. The create-karaoke form, the `/karaoke` list, rooms and the overlay player were not audited.

**Tasks evaluated.**

1. Listen through a draft and spot wrong words or timings.
2. Fix one word's timing or text and check the fix by ear.
3. Fix a whole song whose timings are all early or late.
4. Save, and mark the version ready.
5. Do any of the above on a phone.

**What the first pass settled** and this audit does not reopen: keyboard timing and tap mode, undo/redo, the pinned player, zoom levels, line and word tools, messages in the pinned player, plain-word labels, theme-token timeline colours.

**Accessibility scope.** EXPERIENCE.md targets WCAG 2.2 AA app-wide; epic #551 set the editor's scope to practical keyboard use and visible focus. This audit keeps the editor's narrower scope and checks only target sizes and keyboard reach. [ASSUMPTION: the owner still wants the narrower scope for the editor.]

## Usability and task clarity

**Score: Friction.**

| Id  | Finding                                                                                                                                                                                                            | Evidence                                                                                                                                                              | Severity |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| U-1 | **Lines does not show the playing word.** Chips have two looks only, selected or not. While audio plays nothing in the list moves, and the list never scrolls to the current line.                                 | `karaoke-line-list.tsx:462-482` (chip classes depend on `isSel` only). [desk-playing-line20.png](2026-12-07-karaoke-editor/desk-playing-line20.png): playing at 1:16. | High     |
| U-2 | **No way to replay one line or one word.** After a fix you seek by clicking a chip, press Space, and stop by hand. There is no "play this line", no loop.                                                          | Shortcut list, `karaoke-editor.tsx:71` onward; no loop or range playback in the file.                                                                                 | High     |
| U-3 | **Save does not show whether there is anything to save.** No unsaved-edits indicator anywhere. Save is enabled on a clean version and creates a new identical version.                                             | `karaoke-editor.tsx:660-662`: `disabled={busy \|\| generating}`; `save()` at `:577` has no dirty check.                                                               | High     |
| U-4 | **Save and Mark ready scroll away.** The player is pinned but the header row with Save is not. At line 20 neither is on screen, and there is no Ctrl/⌘+S.                                                          | `karaoke-editor.tsx:653-690` (header outside the sticky section at `:693`). [desk-playing-line20.png](2026-12-07-karaoke-editor/desk-playing-line20.png).             | High     |
| U-5 | **No bulk timing.** A draft that is 200 ms late everywhere must be fixed word by word. There is no "shift this line", "shift everything from here" or "shift the whole song".                                      | `karaoke-edit.ts` exports (`:33-326`): every timing operation takes one word.                                                                                         | High     |
| U-6 | **The transport is the browser's default audio bar.** No slower playback in reach (it is hidden in the browser's ⋮ menu), no jump back 2 s, time shown as `0:14` while every other time on the page is `mm:ss.cc`. | `karaoke-editor.tsx:769-791` (`<audio controls>`).                                                                                                                    | Medium   |
| U-7 | **Tap mode explains itself only in a tooltip.** When on, the button changes shade and nothing else says "press S on each word". This breaks the first pass's own rule that no control relies on hover.             | `karaoke-editor.tsx:830-840` (`title` only).                                                                                                                          | Medium   |
| U-8 | **Version history does not show which version is open.** The open version looks like any other row and offers Restore. Rows have no author and no hint of what changed.                                            | [desk-versions.png](2026-12-07-karaoke-editor/desk-versions.png): the open draft (3:15:25 PM) has a Restore button. `karaoke-editor.tsx:966-1010`.                    | Medium   |
| U-9 | **Mark ready is disabled without a visible reason.** "Save your changes first" is a tooltip on a disabled button, which touch users never see and many browsers do not show.                                       | `karaoke-editor.tsx:666-669`.                                                                                                                                         | Low      |

## Visual hierarchy and craft

**Score: Friction.**

| Id  | Finding                                                                                                                                                                                                             | Evidence                                                                                                                                              | Severity |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| V-1 | **One colour means two things, and one thing has three colours.** Indigo marks the _playing_ word in the preview and the _selected_ word in Lines. The selected word on the timeline is solid pink or blue instead. | Preview `karaoke-editor.tsx:755-758`; chip `karaoke-line-list.tsx:471`; [desk-playing-line20.png](2026-12-07-karaoke-editor/desk-playing-line20.png). | High     |
| V-2 | **The timeline spends its height on the waveform, not the words.** Of 120 px, word blocks get a strip about 24 px tall at the bottom. That strip is the only thing you drag.                                        | [desk-load.png](2026-12-07-karaoke-editor/desk-load.png).                                                                                             | Medium   |
| V-3 | **Song zoom is unreadable.** At whole-song zoom the word strip is a row of 1–2 px slivers with single-letter labels. It gives no overview of lines or gaps. There is no time ruler at any zoom.                     | [desk-zoom-song.png](2026-12-07-karaoke-editor/desk-zoom-song.png).                                                                                   | Medium   |
| V-4 | **The first screen is mostly chrome.** At 1440×900 the first lyric line starts at y ≈ 317 and the first editable line at y ≈ 712. App nav, breadcrumb, back link, a long page title and the action row come first.  | [desk-load.png](2026-12-07-karaoke-editor/desk-load.png). Title: route file `:83-85` ("Karaoke editor — {title} · {artist}").                         | Medium   |
| V-5 | **Lines is a stack of 34 identical bordered boxes.** Every line carries a 112 px label column and a Join button. The eye gets no rhythm (verses, gaps), and the Join buttons draw more attention than the words.    | `karaoke-line-list.tsx:429-431` (`w-28` gutter, border per line). [desk-playing-line20.png](2026-12-07-karaoke-editor/desk-playing-line20.png).       | Low      |

Dark mode holds up: tokens apply to the canvas and contrast is fine ([desk-dark-30s.png](2026-12-07-karaoke-editor/desk-dark-30s.png)).

## State and edge coverage

**Score: Adequate.** The first pass covered loading, lock, generation and validation well.

| State                      | Treatment today                                                                             | Gap                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cold load                  | Lines render at once; timeline shows "Loading audio…" then "Loading waveform…".             | None.                                                                                                                                                                     |
| Preview before first play  | Empty: nothing above the audio bar until the playhead has a value.                          | **S-2 (Low):** the panel jumps by about 80 px on first play or first click. Reserve the three lines' height.                                                              |
| Clean (nothing to save)    | Looks the same as dirty.                                                                    | **S-1 (High):** see U-3. Saving here adds a duplicate version to history.                                                                                                 |
| Unsaved edits              | Leave dialog and browser prompt work. Mark ready disabled.                                  | No visible indicator (U-3).                                                                                                                                               |
| Validation error           | Shown in the line, word selected and scrolled to.                                           | None.                                                                                                                                                                     |
| Generating                 | Status text, Lines hidden, polls every 5 s.                                                 | **S-3 (Low):** no sign of elapsed time or progress; a long job looks the same as a stuck one.                                                                             |
| Generation failed          | Status with next steps.                                                                     | None.                                                                                                                                                                     |
| Locked by someone else     | Status in the pinned player; actions explain on hover.                                      | None new.                                                                                                                                                                 |
| Audio missing or failed    | Alert, "Timeline unavailable".                                                              | None.                                                                                                                                                                     |
| App player already playing | The editor's audio is separate from the app's player (`karaoke-editor.tsx` never calls it). | **S-4 (Medium):** [ASSUMPTION: not tested] if music is playing in the app's player and you press play in the editor, both play. The editor should pause the app's player. |
| Track or version not found | Root error boundary.                                                                        | None.                                                                                                                                                                     |
| Offline                    | Not handled by the editor.                                                                  | Out of scope: editing needs the server.                                                                                                                                   |

## Accessibility and keyboard

**Score: Adequate** against the editor's agreed scope (practical keyboard use, visible focus).

| Id  | Finding                                                                                                                                                                                        | Evidence                                                                                                                    | Severity |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------- |
| A-1 | **Controls outside the selected-word editor miss the size floor.** Measured: word chips 24 px, Join 28 px, Undo/Redo/Tap mode/Shortcuts 28 px, zoom buttons 28 px, on desktop and phone alike. | Measured in the browser. `h-7` at `karaoke-editor.tsx:813` onward, `karaoke-waveform.tsx:370`, `karaoke-line-list.tsx:438`. | Medium   |
| A-2 | **No shortcut for Save, replay line, or line-to-line movement.** ←/→ walk word by word; reaching line 30 takes about 150 presses. ↑/↓ are free.                                                | Shortcut table in karaoke-editor.md, "Keyboard and accessibility".                                                          | Medium   |
| A-3 | **Playing word is shown by colour only in the preview.** It is fine today, but once Lines also shows the playing word (K1) it needs a second cue (underline or weight), not a third colour.    | `karaoke-editor.tsx:755-758`.                                                                                               | Low      |

The floor in EXPERIENCE.md is 44 px on touch and 32 px in dense desktop UI. The first pass applied it to the selected-word editor only (`h-11 sm:h-8 pointer-coarse:h-11`).

## Responsive and consistency

**Score: Broken on a phone; Adequate on desktop.**

| Id  | Finding                                                                                                                                                                                                                                  | Evidence                                                                                                                                    | Severity         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| R-1 | **The pinned player leaves a third of the phone screen.** 353 px pinned + 65 px bottom nav leaves about 246 px of a 664 px screen for Lines.                                                                                             | Measured. [mob-line20.png](2026-12-07-karaoke-editor/mob-line20.png).                                                                       | Critical (phone) |
| R-2 | **The selected-word editor does not fit.** It is 376 px tall in a 246 px window, so you cannot see the word you selected and its Timing, Word and Line controls together.                                                                | Measured (`selected-word-editor` 324×376). [mob-line20.png](2026-12-07-karaoke-editor/mob-line20.png).                                      | Critical (phone) |
| R-3 | **Tap mode and all timing shortcuts need a keyboard.** There is no on-screen "set start here" or "tap" button, so the fastest way to time a line does not exist on touch.                                                                | `karaoke-editor.tsx:440-520` (key handlers only).                                                                                           | High (phone)     |
| R-4 | **The timeline is too dense and may not scroll by touch.** At 10 s zoom a 324 px timeline shows about 32 px per second: labels clip to "ar", "kee". The canvas has `touch-action: none`. [ASSUMPTION: not tested on a real touch device] | [mob-load.png](2026-12-07-karaoke-editor/mob-load.png). `karaoke-waveform.tsx:406`.                                                         | High (phone)     |
| R-5 | **Drift from the design contracts.** Native audio bar instead of the app's indigo progress bar (DESIGN.md, Progress bar). Sheets open from the right on a phone where EXPERIENCE.md specifies bottom sheets.                             | DESIGN.md "Components"; EXPERIENCE.md "Information Architecture". `SheetContent side="right"` at `karaoke-editor.tsx:911`, `:955`, `:1016`. | Medium           |

On desktop the page is capped at `max-w-5xl` (about 990 px of timeline on a 1440 px screen). A wider timeline would show more words per screen; this is a preference, not a defect.

## Remediation backlog

Ordered by user impact. K1–K5 are desktop work that every session benefits from. K6 is the phone, and depends on the owner reopening that scope. K7–K8 are polish.

| Slice  | What changes                              | Covers                         | Size |
| ------ | ----------------------------------------- | ------------------------------ | ---- |
| **K1** | Lines follow the song                     | U-1, U-2, A-2 (part), A-3      | M    |
| **K2** | Save you can trust                        | U-3, U-4, U-9, S-1, A-2 (part) | S    |
| **K3** | One colour per meaning                    | V-1                            | S    |
| **K4** | Shift timings in bulk                     | U-5                            | M    |
| **K5** | A transport built for timing              | U-6, U-7, S-2, S-4, R-5 (part) | M    |
| **K6** | Phone editing                             | R-1 to R-4, A-1, R-5 (part)    | L    |
| **K7** | A timeline that shows the song            | V-2, V-3                       | M    |
| **K8** | Less chrome, calmer list, clearer history | V-4, V-5, U-8, S-3             | S    |

### K1 — Lines follow the song

- **Target:** `karaoke-line-list.tsx`, `karaoke-editor.tsx`, `karaoke-active.ts`, `docs/karaoke-editor.md`.
- **Fix:**
  - The chip of the word being sung gets a "playing" look in Lines (see K3 for the colour), and its line gets a marker in the label column.
  - While playing, Lines scrolls to keep the playing line in view below the pinned player. Scrolling by hand pauses following until the next play. [ASSUMPTION: same rule as the timeline's follow]
  - Each line's label becomes a **play line** button: plays from the line's first word start to its last word end, then pauses. `L` replays the selected word's line; `Shift+L` loops it until paused.
  - `↑`/`↓` select the first word of the previous/next line.
- **Verify:** play from 0:00 on the 34-line draft and watch without touching anything: the playing word is marked in Lines and line 20 scrolls into view when sung. Press `L` on a word in line 20: playback covers that line only and stops.

### K2 — Save you can trust

- **Target:** `karaoke-editor.tsx`, `docs/karaoke-editor.md`.
- **Fix:**
  - Move Save and Mark ready into the pinned player's top row, with the status badge.
  - Show "Unsaved edits" next to Save when dirty and "Saved" when clean. Disable Save when clean.
  - `Ctrl/⌘+S` saves (also while typing in a field).
  - When Mark ready is disabled, show the reason as text beside it ("Save first").
- **Verify:** open a version: Save is disabled and reads as saved. Nudge a word: "Unsaved edits" appears. Scroll to line 30 and press Ctrl+S: a new version opens at the same place, and version history has one new row, not two.

### K3 — One colour per meaning

- **Target:** `karaoke-line-list.tsx`, `karaoke-editor.tsx` (preview), `karaoke-waveform.tsx`, `app/styles/tailwind.css` (`--timeline-*`).
- **Fix:** indigo fill means **selected** everywhere (chip, timeline block). **Playing** is the indigo tint and ink pair from DESIGN.md (`brand-tint` + `brand-ink`) plus an underline, in the preview, in Lines and on the timeline. This follows DESIGN.md: indigo means "you can act here" or "this is playing".
- **Verify:** select one word and play another: the two are told apart at a glance in the preview, Lines and the timeline, in light and dark, and with colour removed (underline).

### K4 — Shift timings in bulk

- **Target:** `karaoke-edit.ts` (new pure operations with tests), `karaoke-line-list.tsx` (Line group), `docs/karaoke-editor.md`.
- **Fix:** in the selected-word editor's **Line** group add **Shift line** and **Shift from here to the end**, each `− 50 ms` / `+ 50 ms`, clamped so starts never go negative or pass a neighbour that is not moving. With the first word selected, "from here to the end" is the whole song. Each press is one undo step.
- **Verify:** select the first word, press "from here" `+ 50 ms` four times: every word in the song starts 200 ms later, validation passes, four undos restore the original.

### K5 — A transport built for timing

- **Target:** `karaoke-editor.tsx` (replace `<audio controls>` with the app's own controls over a hidden audio element), `docs/karaoke-editor.md`.
- **Fix:**
  - Play/pause, **back 2 s**, the app's indigo progress bar (DESIGN.md "Progress bar"), time as `mm:ss.cc`, and a speed control (0.5×, 0.75×, 1×).
  - Reserve the preview's three lines of height before first play.
  - When Tap mode is on, show one line of help in the player ("Tap mode: press S as each word starts").
  - Starting editor playback pauses the app's player.
- **Verify:** at 0.5× the preview, timeline and Lines stay in sync with the audio. First play causes no layout jump. With a track playing in the app's player, pressing play in the editor leaves one audio source.

### K6 — Phone editing

Needs the owner to reopen phone scope (see [Open questions](#open-questions)).

- **Target:** `karaoke-editor.tsx`, `karaoke-line-list.tsx`, `karaoke-waveform.tsx`, E2E `tests/e2e/karaoke-editor.test.ts`.
- **Fix:**
  - Below 768 px the pinned player is compact: one preview line, transport, and the timeline behind a show/hide toggle (hidden by default). Target at most 180 px pinned.
  - The selected-word editor opens as a bottom sheet (EXPERIENCE.md "Bottom sheet"), not inline.
  - Tap mode gets a large on-screen **Tap** button; Timing gets "Set start to playhead" and "Set end to playhead" buttons.
  - Every control is at least 44 px on touch: chips, Join, toolbar, zoom.
  - Re-align, Versions and Shortcuts open as bottom sheets on a phone.
  - The timeline scrolls with a finger when the touch starts outside a word block.
- **Verify:** on an iPhone 13 viewport, select a word in line 20: the word and all its controls are visible together. Time a whole line with the Tap button. The existing 44 px E2E check covers every button on the page, not only the selected-word editor.

### K7 — A timeline that shows the song

- **Target:** `karaoke-waveform.tsx`, `karaoke-waveform.test.ts`.
- **Fix:** give word blocks about half the canvas height, drawn over a dimmed waveform. Add a time ruler (seconds). At Song zoom draw one block per **line** instead of per word, so verses and gaps are visible; clicking a line block seeks and zooms to it. Add Ctrl/⌘+wheel zoom between the three levels.
- **Verify:** at Song zoom on the 34-line draft, 34 line blocks are distinguishable and gaps between verses are visible. At 10 s zoom a word's edge can be grabbed anywhere along a block at least 48 px tall.

### K8 — Less chrome, calmer list, clearer history

- **Target:** route file, `karaoke-editor.tsx`, `karaoke-line-list.tsx`.
- **Fix:**
  - Page title becomes the track title with the artist on a caption line; "Karaoke editor" moves to the back link ("← Inanimée" stays).
  - Lines lose their individual borders in favour of a divider; line number moves into a narrow gutter; Join shows on the selected or hovered line and as a keyboard action, with extra space before a line that starts more than 2 s after the previous one ends. [ASSUMPTION: 2 s gap threshold]
  - Version history marks the open version "Viewing" (no Restore on it) and shows who saved each version, for the viewer's own versions as "You". [ASSUMPTION: showing other users' names needs an owner decision; the edit lock deliberately hides them]
  - While generating, show how long the job has been running.
- **Verify:** at 1440×900 the first editable line is above y = 600. In Version history the open version cannot be restored onto itself.

## Open questions

1. **Phone editing: reopen it?** Epic #551 set it as a nice-to-have. K6 is the largest slice here. Without it the editor stays a desktop tool, and the audit's "Broken" score stands as accepted. Owner: product owner. Revisit: before slicing an epic from this audit.
2. **Scope of this second pass.** Is "push it further" about the editor only, or also the `/karaoke` list and the create-karaoke form (both out of scope for #551 and not audited here)? The `/karaoke` list is a bare list with two native selects and has had no design pass.
3. **Names in version history** (K8): show who saved a version, or keep users anonymous as the edit lock does?
4. **Wider desktop layout:** keep `max-w-5xl`, or let the editor use the full width on large screens?
