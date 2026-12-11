---
name: 7D Music — music videos
status: final
created: 2026-12-11
updated: 2026-12-11
sources:
  - https://github.com/Seven74AI/music-library/issues/727
  - build-notes.md
  - ../../design/DESIGN.md
  - ../../design/EXPERIENCE.md
  - ../../karaoke-editor.md
  - ../../AUDIO_PLAYER_AND_QUEUE.md
---

# Music videos — experience contract

> Where this document says "Needs the owner", lists an open question, or is marked draft, the **Owner decisions** in [README.md](README.md) are the answer and win.

Epic-level rules for [the music videos epic](https://github.com/Seven74AI/music-library/issues/727). The system spines ([DESIGN.md](../../design/DESIGN.md), [EXPERIENCE.md](../../design/EXPERIENCE.md)) are inherited and win on any conflict. No new tokens. Wireframes: [music-videos-wireframes.html](wireframes.html); this file wins over the wireframes.

Decisions carry ids (`MV-n`) so stories can cite them. Items marked **Needs the owner** are not decided here; see [Needs the owner](#needs-the-owner).

## Terms

| Term            | Meaning                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Video frame** | The 16:9 box a video plays in, on every surface. Black background, picture fitted inside (`object-contain`), never cropped.                            |
| **Poster**      | The video frame before or without a picture: the track's cover (real or generated) centred at full frame height over a blurred, dimmed copy of itself. |
| **Watching**    | The listener asked to see the current track's video. Held in memory only.                                                                              |
| **Video view**  | The full-window video surface ("fullscreen" in the epic).                                                                                              |
| **Track sound** | The track's audio is heard; the video is silent and follows it. The default.                                                                           |
| **Video sound** | The video's own sound is heard; the track audio is stopped.                                                                                            |

## Surfaces

| Surface                          | Reached from                                                                               | What it shows                                                         | Covers  |
| -------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ------- |
| Track detail › **Video** section | `/library/:trackId`, only when the track has a video                                       | Poster with Watch video; then the video, in place                     | R7, R10 |
| Full player sheet (mobile)       | Mini player                                                                                | Watch video button on the cover; then the video in place of the cover | R8, R10 |
| Mini player (mobile)             | —                                                                                          | Never a video. Unchanged.                                             | R8      |
| Desktop bar                      | —                                                                                          | Never a video; one **Watch video** button that opens the video view   | R8, R9  |
| **Video view**                   | Fullscreen button on any video frame; Watch video on the desktop bar                       | The current track's video, full window, with its own controls         | R9      |
| **Sound switch**                 | Under the video on Track detail and in the full player sheet; in the video view's controls | Track / Video                                                         | R11–R15 |
| Track editor › **Video** tab     | Track editor dialog, curators and admins only                                              | Video state, attach, replace, remove                                  | R1–R6   |

A track with no video looks exactly as today on every surface: no section, no button, no placeholder.

## Watching and loading

- **MV-1 — Nothing loads until asked.** No video byte (not even metadata) is fetched until the listener presses **Watch video** or the poster's play button. The video element is not mounted before that. _Reason: videos run to 500 MB and the app is a phone PWA; a cover costs nothing._
- **MV-2 — Watching follows the open view.** Watching starts with that press. It carries to the next track only when a video is on screen at the moment the track changes (full player sheet open on the video, or the video view open). Otherwise it ends at the track change. **Show cover** / **Close video** ends it at once. It is never stored. _Reason: an open video view is a standing request; a closed one is not._
- **MV-3 — One picture at a time.** Only the top-most visible video surface plays the picture; a surface that is covered or closed unmounts its video and stops downloading. Moving between surfaces for the same track keeps the position and the sound choice (R13).
- **MV-4 — The audio never waits for the picture.** On track sound, play, pause, seek and skip respond as for a track with no video, whatever the video is doing.
- No picture-in-picture, no native video controls, no AirPlay/cast button on the video element: every control is ours and acts through the player.

## Track detail

- **MV-5 — A Video section, not the cover.** The header cover stays the track's cover. The video gets its own section, headed "Video" (`heading-section`), holding one video frame at the section's full width with `{rounded.cover-lg}` corners. _Reason: the cover is the track's identity and is square; a 16:9 video cropped into it loses the picture, and the page must not change for tracks with no video._
- **Position.** Below 768 px: directly under the header's action row, before Your history. From 768 px: first in the main column, above Lyrics; the fact rail is unchanged. The section counts as main-column content (the rail no longer spans the full width when Video is the only main content). Rendered once, not twice. No "Available as" Video badge.
- **MV-6 — Starts from a poster.** The frame shows the poster with a centred 64 px round play button (`{components.play-button}`) and the visible label "Watch video" under it. The whole frame is one button named "Watch the video for {title}".
- **MV-7 — Pressing it plays the track.** It does exactly what the page's Play does, then shows the video:

| The track is…         | Pressing the poster                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Not the current track | Plays the track from the start with the page's Play context (replacing the queue as Play does); the video follows from 0. |
| Current and playing   | Playback carries on untouched; the video joins at the current position.                                                   |
| Current and paused    | Resumes from the current position (never restarts); the video joins there.                                                |

_Reason: with track sound the track's audio is the only clock (C1); a silent picture with no song, or a second kind of playback, would be a new mode nobody asked for._ On a device that is a room's speaker this is the same room-routed Play, so nothing extra is heard.

- **Watching, in place.** The picture replaces the poster in the same frame. Tapping the picture pauses or resumes (button named "Pause {title}" / "Play {title}"). Two 44 px buttons sit on the frame over a dark scrim: **Close video** (top right, ×; back to the poster, download stops) and **Full screen** (bottom right). The [sound switch](#sound-switch) sits under the frame, left-aligned. No seek bar here: seeking is in the player and the video view.
- When another track becomes the current track, this page's frame returns to the poster.
- **Play disabled** (no audio, or the listener cannot play the track): **Needs the owner** (O-5). Until decided, the story must not build this case.
- **Loading skeleton.** The Track detail skeleton is unchanged (it has no video block); the section appears with the page.

## Now playing

- **MV-8 — Mini player: never.** 40 px is too small to watch and it would load video for everyone.
- **MV-9 — Full player sheet: the video takes the cover's place.** When the current track has a video, a pill button **Watch video** (video icon, 44 px tall, white text on `black/70`) sits on the cover's bottom-right corner. Pressing it swaps the square cover stage for a video frame at the sheet's content width; the record disc is hidden while the frame is shown. The picture fades in over the poster (the cover stays underneath, as artwork does over a generated cover). On the frame: **Show cover** (top right, ×) and **Full screen** (bottom right), both 44 px. The [sound switch](#sound-switch) sits centred under the frame, above the title. Swiping down on the frame still closes the sheet. _Reason: the sheet is the phone's now-playing surface and has the room; replacing keeps one focal object instead of a cover and a video competing._
- **MV-10 — Desktop bar: an entry, not a picture.** When the current track has a video, an icon button named "Watch video" (tooltip the same) appears in the bar's right-hand group, before the volume control. It opens the video view. The 56 px cover and its record disc never change. _Reason: 56 px is not a picture, and desktop has no expanded player; the video view is its watching surface._
- Closing the sheet to the mini player while watching keeps watching for that track (reopening shows the video again) but returns to track sound (MV-17).

## Video view

- **MV-11 — Opened from both.** The **Full screen** button on any video frame (Track detail, full player sheet) and **Watch video** on the desktop bar open the same view. It always shows the **current track**; from Track detail the button exists only once that track is the current track, which pressing the poster guarantees.
- **MV-12 — A full-window view, not the browser's fullscreen.** A modal dialog covering the window (`fixed inset-0`, black, above the full player sheet), named "Video: {title}", with a focus trap. _Reason: iPhone Safari has no element fullscreen, and native video fullscreen brings native controls that act on the silent video instead of the player (the failure PR #728 hit); installed as a PWA the window is already the screen._ It works in portrait and landscape; it does not lock orientation.
- **Layout.** The video frame fills the window, letterboxed. Top: title and artist (left), **Close** (top right, × plus the word, 44 px). Bottom, over a gradient scrim: the seek slider with elapsed and total time (the existing progress bar, `role="slider"`), then Previous, Play/Pause (64 px), Next, and the sound switch (right on wide windows; its own row above the seek bar on narrow ones). All white on dark; the play button stays indigo.
- **MV-13 — Controls.** Pause, resume, seek and skip act through the player, exactly as the full player's do. Next is disabled at the end of the queue. Controls hide after 3 s without input while playing; any tap, pointer move or key press shows them; they never hide while paused, while keyboard focus is inside them, or while the video is loading or failed. Tapping the picture shows or hides the controls (it does not pause). Initial focus is on Play/Pause, so Space works at once; hidden controls stay in the tab order and Tab reveals them.
- **MV-14 — Closing.** Close, Escape, or the system back gesture/button (stack-aware, like the full player). Focus returns to the control that opened it. Closing never pauses, restarts or skips. Becoming the current track, or the queue advancing, never closes it.
- **Across tracks.** The view stays open when the track changes. A next track with a video shows it (MV-2); one with no video shows its poster with no play button, the controls unchanged.

## Sound switch

- **MV-15 — Copy.** A two-segment switch with the visible label "Sound" and segments **Track** and **Video**. It is a `radiogroup` named "Sound" whose radios are named "Track sound" and "Video sound". _Reason: two short nouns the listener already sees on the page; "audio" and "soundtrack" are avoided._
- **Look.** The neutral segmented switch already used on Profile (This month / All time): `bg-muted` pill track, active segment `bg-background` with a small shadow, never indigo; on the video view the same shape in white on `black/70`. Segments are 44 px tall below 768 px and in the video view.
- **MV-16 — Where.** Wherever a picture is showing, and only there: under the frame on Track detail, under the frame in the full player sheet, in the video view's controls. Not in the mini player or the desktop bar.
- **States.**

| State                     | Treatment                                                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default                   | Track selected. Every track starts here (R10).                                                                                                      |
| Video not ready or failed | The switch is disabled while the video loads (reason, as its description: "The video is still loading."); it is not rendered when the video failed. |
| Video selected            | The selection moves at once; the track stops, the video is heard from the same position. Announced: "Playing video sound."                          |
| Back to Track             | The track resumes at the position the video reached. Announced: "Playing track sound."                                                              |
| Past the video's end      | Video is disabled, described by "The video has ended."                                                                                              |
| In a Party Room           | **Needs the owner** (O-2).                                                                                                                          |

- **MV-17 — Video sound never plays unseen.** Video sound lasts only while that track's picture is on screen. When the last surface showing it goes away (Close video, Show cover, the sheet closed to the mini player, the video view closed from the desktop bar, leaving the Track detail page), the track's sound resumes at the position reached and the choice is not restored when the video is reopened. Moving between two surfaces of the same track is not leaving (R13). _Reason: the listener can always see what they hear and the switch that changes it._
- On video sound, play/pause, the seek bars, and the desktop bar's volume and mute act on the video's sound. What the seek bar's total shows when the lengths differ: **Needs the owner** (O-1).

## Video shorter than the track

- **MV-18 — The cover comes back.** On track sound, when the video reaches its end and the track goes on, the frame cross-fades (200 ms; instant under reduced motion) to the poster, with no play button and no message. The track is untouched. Seeking back inside the video's length brings the picture back. The frame keeps its size: no layout jump, on every surface. _Reason: a frozen last frame, often black or an end card, looks broken; the cover is what the app shows whenever there is no picture._
- On video sound, when the video ends before the track: the track's sound takes over from that position, the switch moves to Track, and a toast reads "The video ended. Back to track sound." Then as above.
- Video longer than the track: **Needs the owner** (O-1).

## States

| State                          | Track detail › Video                                                                                                                                                                                                                 | Full player sheet                  | Video view                                                | Desktop bar                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | --------------------------------------------------------- | ---------------------------------------- |
| No video                       | No section                                                                                                                                                                                                                           | Cover and disc as today, no button | Poster, no play button (only reachable by a track change) | No button                                |
| Has video, not watching        | Poster + play button                                                                                                                                                                                                                 | Cover + Watch video pill           | —                                                         | Watch video button                       |
| Loading                        | Poster stays; the play button becomes the small ring spinner; hidden text "Loading video…" (`role="status"`)                                                                                                                         | Same, in the frame                 | Same; controls stay visible                               | —                                        |
| Stalled mid-play (track sound) | The picture holds its frame under the ring spinner and catches up; the song never stops                                                                                                                                              | Same                               | Same                                                      | —                                        |
| Stalled (video sound)          | What is heard stalls: the play button shows the buffering ring, as for audio                                                                                                                                                         | Same                               | Same                                                      | Same                                     |
| Failed to load                 | Poster with, on a dark scrim, "Couldn't load the video." and **Try again** (44 px). The song is untouched. On video sound: track sound resumes at the position reached and the toast "Couldn't play the video. Back to track sound." | Same, in the frame                 | Same; controls stay visible                               | Button stays; the view shows the failure |
| Video ended, track goes on     | Poster, no button (MV-18)                                                                                                                                                                                                            | Same                               | Same                                                      | —                                        |
| Removed while watching         | See [Removed or replaced](#removed-or-replaced-while-watching)                                                                                                                                                                       | ←                                  | ←                                                         | Button disappears                        |
| Autoplay blocked               | The existing "Tap play to start." rule; the video waits with the track                                                                                                                                                               | ←                                  | ←                                                         | ←                                        |
| Offline                        | **Needs the owner** (O-4)                                                                                                                                                                                                            | ←                                  | ←                                                         | ←                                        |
| Paused                         | Picture holds its frame                                                                                                                                                                                                              | ←                                  | Controls stay visible                                     | —                                        |

**Try again** reloads the video at the current position. There is no automatic retry loop.

**Reduced motion.** The video itself plays (the listener started it and can pause it). The picture/poster cross-fades become instant swaps, the video view's controls appear and disappear without a fade, and the view opens with the 150 ms cross-fade the full player uses. The ring spinner follows the existing Buffering rule.

## Accessible names and targets

| Control                          | Name                                                                                           | Notes                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Poster button (Track detail)     | "Watch the video for {title}"                                                                  | Visible label "Watch video"                                       |
| Watch video pill (sheet)         | "Watch video"                                                                                  | 44 px tall                                                        |
| Watch video (desktop bar)        | "Watch video"                                                                                  | Icon button with tooltip                                          |
| Picture (Track detail)           | "Pause {title}" / "Play {title}"                                                               | Same names as the play button                                     |
| Close video / Show cover         | "Close video" / "Show cover"                                                                   | 44 px                                                             |
| Full screen                      | "Full screen"                                                                                  | 44 px                                                             |
| Video view                       | Dialog "Video: {title}"                                                                        | Focus trap; focus returns on close                                |
| Close (video view)               | "Close video"                                                                                  | Visible "Close"                                                   |
| Previous, Play/Pause, Next, seek | As in the full player ("Previous track", "Pause {title}", "Next track", slider "1:04 of 2:48") | Reuse, do not rename                                              |
| Sound switch                     | radiogroup "Sound"; "Track sound", "Video sound"                                               | Arrow keys move the selection, as radios do                       |
| Video frame                      | group "Music video for {title}"                                                                | The `<video>` itself is not a tab stop and has no native controls |
| Try again                        | "Try again"                                                                                    | Described by the failure line                                     |

Every control above is at least 44 px on touch. The 2 px focus ring is used on all of them; on the dark video view it is offset against black (`ring-offset-black`), as on the karaoke overlay's close button. White text and icons sit on `black/70` or darker, never directly on the picture. Sound changes and failures are announced through `role="status"` (toasts already are). Music videos carry no captions; the Lyrics section remains the text version of the song.

## Track editor — Video tab

A fifth tab, **Video**, in the curator tabs, in the order Basic, Extended, Video, History, Notes. Tab labels never wrap or clip at 320 px; the tab list may scroll sideways. Listeners never see it (R6).

**Layout**, top to bottom:

1. **State.**
   - None: "No video yet."
   - Attached: "Video attached" with the facts on one muted line, "{FORMAT} · {size}" (for example "MP4 · 48.2 MB"; GB above 1024 MB), and a destructive-outline **Remove video** button at the end of the row.
2. **Heading** "Add a video" (none) or "Replace video" (attached), with one muted line when attached: "The current video stays until the new one is ready."
3. **The three ways**, as three bordered rows in this order, all outline buttons (the dialog keeps its single indigo action):
   1. **Use this track's YouTube video**: one button. Present only when the track has a usable YouTube link (R4); otherwise the row is absent.
   2. **Upload a file**: a "Choose file" button (`video/*`) with the hint "Up to 500 MB." (the configured limit).
   3. **YouTube link**: a labelled text field and an **Attach** button, disabled while the field is empty.
4. **Progress and messages** appear inside the row that was used.

- **MV-19 — Replace needs no confirmation.** The heading already says Replace and a failed replace leaves the old video in place. (A warning about karaoke versions may be added: O-6.)
- **Progress.** Upload: a determinate bar with "Uploading… {n}%" and **Cancel**; then "Processing video…" (`role="status"`, indeterminate, no cancel). YouTube: "Getting the video from YouTube…", then "Processing video…". While one runs, the other two rows and Remove video are disabled; the other tabs stay usable and the attach keeps running.
- **Closing during an upload** opens an alert dialog: "Stop uploading?" / "The video won't be attached." with **Keep uploading** (focus) and **Stop upload**. A YouTube attach runs on the server and is not stopped by closing; the state shows the result the next time the tab opens.
- **Success.** The state block updates in place and a toast reads "Video attached.", "Video replaced." or "Video removed." No toast title.
- **Failures** show as an inline alert (`role="alert"`) in the row used, and the row is usable again. The video is unchanged in every case.

| Case                                                                    | Message                                                                       |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| File over the limit (checked before uploading, and again by the server) | "That file is over 500 MB. Choose a smaller one."                             |
| Not a usable video                                                      | "That file isn't a video we can read. Try another file."                      |
| Not a YouTube link                                                      | "Enter a YouTube link, like https://www.youtube.com/watch?v=…" (on the field) |
| YouTube video unavailable, private or blocked                           | "That YouTube video isn't available. Try another link."                       |
| Any other YouTube failure                                               | "Couldn't get the video from YouTube. Try again."                             |
| An attach is already running                                            | "A video is already being attached. Wait for it to finish, then try again."   |
| Network or server error                                                 | "Couldn't attach the video. Try again."                                       |
| Not a curator any more (403)                                            | "You need the curator role to change this video."                             |
| Remove failed                                                           | "Couldn't remove the video. Try again."                                       |

- **MV-20 — Remove asks first.** Remove video opens an alert dialog (a dialog from a dialog is allowed for a destructive confirmation): title "Remove this video?", body "“{title}” will have no video. This can't be undone.", buttons **Cancel** (focus starts here) and **Remove video** (destructive). Escape and Cancel do nothing. While it removes, the button reads "Removing…". _Reason: the file is deleted and cannot be brought back._ An extra sentence about karaoke versions depends on O-6.
- **Edit lock and running karaoke jobs:** **Needs the owner** (O-7).
- **Loading the tab.** The state block shows a skeleton line until the video state arrives; if it cannot load: "Couldn't load the video details." with **Try again**.

## Removed or replaced while watching

- **MV-21 — Removed.** There is no live push. The watcher's picture carries on with what it has buffered; when the video next fails to load, the player checks once whether the track still has a video. It does not: the frame returns to the cover (Track detail: the Video section goes away; sheet: cover and disc as today; video view: stays open on the poster with no play button), the Watch video entries disappear, and a toast reads "This track's video was removed." On video sound, track sound resumes at the position reached (R15). The song never stops.
- **MV-22 — Replaced.** The watcher keeps the old picture until it next has to load. If that load fails, the normal failed state shows ("Couldn't load the video." with Try again); Try again plays the new video at the current position. No "a new video is available" notice. _Reason: honest and quiet; a personal app does not need a realtime channel for a rare event._

## Key flows

### Flow A — Watch from Track detail (a listener on a phone)

1. They open a track with a video. Under the action row sits the Video section: the poster with a play button and "Watch video".
2. They press it. The track starts (the mini player rises) and the picture fades in over the poster, in time with the song.
3. They press Full screen. The video view opens; they turn the phone sideways, seek, skip back.
4. **Climax:** the picture and the song stay together through every control, as one thing.
5. They press Close. The song carries on; they are back on the page.

Failure: the video cannot load: the poster says "Couldn't load the video." with Try again, and the song plays on.

### Flow B — Switch sound (same listener, in the full player)

1. With the video showing in the full player sheet, they choose Video under the frame.
2. The song stops and the video's own sound is heard from the same moment.
3. They seek; they open the video view and come back: still video sound, same position.
4. They choose Track. The song resumes where the video was.

Failure: the video breaks on video sound: the track's sound takes over at that position and a toast says "Couldn't play the video. Back to track sound."

### Flow C — Curate (a curator on desktop)

1. In the track editor they open Video: "No video yet."
2. They press Use this track's YouTube video. "Getting the video from YouTube…", then "Processing video…".
3. The state reads "Video attached · MP4 · 48.2 MB" and a toast confirms.
4. Later they press Remove video, read "Remove this video?" and confirm. The state returns to "No video yet."

Failure: the file is too big: "That file is over 500 MB. Choose a smaller one." Nothing uploads.

## Needs the owner

Not decided here. Each lists the options seen; the UX above has a marked slot for the answer.

| Id  | Question                                                                                                                              | Options                                                                                                                                                                                                                                                                        | Blocks       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| O-1 | Video longer than the track: what happens at the track's end and at the video's end, and what total the seek bar shows on video sound | (a) Track sound: the track ends and the queue advances as usual, cutting the video. Video sound: the video plays to its own end, then the queue advances. (b) Both sounds stop at the track's length. (c) On video sound the video plays on and the listener advances by hand. | Stories 1, 2 |
| O-2 | Is video sound offered in a Party Room                                                                                                | (a) Never: the switch is not shown on a room's speaker or to a guest. (b) Shown but disabled with a reason. (c) Offered to guests on their own device only.                                                                                                                    | Story 2      |
| O-3 | On video sound: does watching count as a play; loop; sleep timer; lock-screen controls and a hidden page                              | Plays: (a) count as for the track, (b) never. Loop: (a) loops the video, (b) switches back to track sound and loops the track. Sleep timer: (a) stops whatever is heard, (b) ignored. Page hidden or phone locked: (a) hand back to track sound, (b) leave it to the browser.  | Story 2      |
| O-4 | Does a downloaded track show its video offline                                                                                        | (a) No: offline looks like a track with no video. (b) Entries stay and the frame shows "Not available offline." (c) Videos are downloaded too (new scope).                                                                                                                     | Story 1      |
| O-5 | A track the listener cannot play, or with no audio: does it show its video                                                            | (a) No Video section until Play works. (b) Poster shown, play disabled, pointing at the existing disabled-Play line. (c) The video plays alone with its own sound (a new mode).                                                                                                | Story 1      |
| O-6 | Removing or replacing a video that karaoke versions use                                                                               | (a) Allowed silently. (b) Allowed with a warning line in the confirmation ("Its karaoke versions will show “No video” and can't be sung until a video is added again."); replace then needs a confirmation too. (c) Refused while a version uses it.                           | Story 3      |
| O-7 | Does the track editor respect the karaoke edit lock and a running karaoke generation job                                              | (a) Yes: refused with "Someone is editing this track's karaoke. Try again later." (b) No: the track editor ignores both. (c) Lock ignored, running job respected.                                                                                                              | Story 3      |
| O-8 | May the now-playing track payload carry video presence (architecture; CONTEXT.md settled decision 61)                                 | (a) Add a presence flag to the payload. (b) Keep the payload as is and fetch presence on demand. Either way MV-9 and MV-10 need to know presence before the listener asks.                                                                                                     | Stories 1, 2 |

## Assumptions

- The video and the track line up at 0:00; there is no offset control.
- The video's format label and size come from the stored video row; no thumbnail image exists, which is why the poster uses the cover.
- "Up to 500 MB" reads the configured upload limit; the copy follows the setting.
- The screen stays awake while a picture is playing in the video view; the build confirms this on a real phone.
- YouTube failure wording maps the existing download error categories (unavailable, private, geo-blocked) to the "isn't available" line and everything else to the generic line.
