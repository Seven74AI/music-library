---
name: 7D Music
status: final
updated: 2026-12-17
sources:
  - https://claude.ai/artifact/6yvdDjgeU11ThRM3xUTiAk
  - https://claude.ai/artifact/HF8upp7Tg9G96DAi7BqjJc
  - ./DESIGN.md
  - ../decisions/013-pwa.md
---

# 7D Music — Experience Spine

## Foundation

7D Music is a mobile-first PWA that also runs on desktop. The UI system is shadcn/ui, and the layout and navigation stay as shipped. [`DESIGN.md`](DESIGN.md) is the visual reference; this file covers behaviour, motion and accessibility. Light and dark themes both exist; the user picks one with the theme switch. The target is **WCAG 2.2 AA**.

This spine covers the identity refresh: theme, logo, covers and motion. Screen-level details live here for Track detail, the Track editor and Profile (see [Track detail](#track-detail), [Track editor](#track-editor) and [Profile](#profile)); for every other screen they belong to that feature's ticket.

## Information Architecture

No new surfaces. The existing structure is inherited from `app/components/app-navigation.ts`:

| Layer             | Mobile (< 768 px)                                                                             | Desktop (≥ 768 px)                                |
| ----------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Main navigation   | Bottom nav (Home, Discover, Search, My Library, My Playlists, Karaoke, History as configured) | Top nav bar with the same items                   |
| Player, collapsed | Floating mini player card above the bottom nav                                                | Full-width bottom bar                             |
| Player, expanded  | Full player sheet rising from the bottom, sized to its content (at most 85% of the screen)    | Not applicable; the bottom bar holds all controls |
| Track actions     | Bottom sheet                                                                                  | Dropdown menu or dialog                           |
| Toasts            | Above the mini player                                                                         | Bottom corner                                     |

Stacking rule: at most one sheet at a time, and it sits above the full player. A dialog may open from a sheet only to confirm a destructive action.

## Voice and Tone

UI microcopy only. [ASSUMPTION: wording proposed by Sally]

| Do                                                | Don't                                            |
| ------------------------------------------------- | ------------------------------------------------ |
| “Added to “{playlist}”.”                          | “Track successfully added to playlist!”          |
| “Already in “{playlist}”.”                        | Failing silently                                 |
| “Couldn't add it. Try again.” plus a Retry action | “Error 500”                                      |
| “Tap play to start.” (autoplay blocked)           | “Autoplay was prevented by your browser.” in red |
| “Nothing here yet.” plus one action               | Empty grey boxes                                 |
| Short sentences, no exclamation marks             | Emoji in UI text                                 |

## Component Patterns

Behavioural rules. Visual specs are in [`DESIGN.md` › Components](DESIGN.md#components).

| Component                | Behavioural rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Logo**                 | Links to Home. It is static: it never animates. The lockup is decorative next to the link's accessible name “7D Music, home”.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Generated cover**      | Deterministic from title, plus artist for tracks. It is swapped for real artwork the moment that artwork loads, with no flash: render the generated cover underneath and fade the image in (see the motion table). It has no interaction of its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Track row**            | Tapping the row plays the track. The ⋯ button opens track actions. The current track shows brand-ink title and now-playing bars; the bars freeze when paused. No audio and no completed ArchiveJob (none, pending or processing): an "Archiving" chip, titled "Audio is being downloaded" only while the job is pending or processing; no play. No audio and a failed ArchiveJob: an "Audio unavailable" chip in destructive red instead (the word carries the meaning, not the colour); no play and no retry in the row (retry is on the track page). While the job is pending or processing, or failed, the play button (on hover) and Play next / Add to up next / Add to queue show disabled with the reason ("Audio is still being processed" / "Audio unavailable") instead of being hidden (gh-841). |
| **Mini player (mobile)** | Tapping it opens the full player, except on the play, Show lyrics, queue and close controls. A horizontal swipe skips (see Interaction Primitives). The play button toggles playback. It appears when a queue starts and is dismissed with the X ("Close player") on the card.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Full player sheet**    | Close it by swiping down on the handle or cover, tapping the handle, or using the system back gesture or button. It holds previous, play/pause and next, a seekable progress bar, and the record peek.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Progress bar**         | Seek by dragging the thumb, tapping a point on the track, or using arrow keys (±5 s; Page Up/Down ±30 s) [ASSUMPTION: step sizes]. Elapsed and total time are shown under it on mobile.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Add to playlist**      | On mobile it opens a bottom sheet listing playlists by most recently changed. Tapping one adds the track, closes the sheet and shows the toast. The existing loading indicator rule ([ADR 019](../decisions/019-add-to-playlist-loading-indicator.md)) still applies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Bottom sheet**         | Opens over a dimmed backdrop. It closes by tapping the backdrop, swiping down, Escape, or back. Focus moves into it and returns to the trigger on close.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Toast**                | Uses the existing toaster. It stays at least 4 s and pauses while focused or hovered. Toasts with actions (Retry, Undo) stay until dismissed or for 8 s. [ASSUMPTION: timings]                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## State Patterns

| State                | Where                                                          | Treatment                                                                                                                                 |
| -------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Loading list or grid | Library, playlists, Discover, Home rows, Track detail, Profile | Skeleton shimmer shaped like the covers and lines. No spinner unless loading takes over 10 s; Track detail and Profile never show one.    |
| Loading artwork      | Any cover                                                      | Generated cover first, then real artwork fades in.                                                                                        |
| Empty                | Library, playlists, history, Profile                           | One line of microcopy plus one primary action (Profile: owner only; visitors see the line alone). No illustration.                        |
| Playing              | Current row, mini player, full player                          | Now-playing bars move; the record is out and spins in the full player and on the desktop bar.                                             |
| Paused               | Same                                                           | Bars freeze in place; the record stops where it is and slides back behind the cover.                                                      |
| Buffering            | Player                                                         | The play button shows a small ring spinner. The bars freeze. [ASSUMPTION]                                                                 |
| Autoplay blocked     | Player                                                         | Neutral line “Tap play to start.” above the controls, and a 1-shot pulse on the play button. Not red.                                     |
| Offline              | App-wide (PWA)                                                 | Cached and downloaded tracks play normally. Unavailable rows are dimmed to 50% and say “Not available offline.” when tapped. [ASSUMPTION] |
| Error loading a page | Any surface                                                    | Inline message with Retry, keeping navigation and the player usable.                                                                      |
| Focus                | Everywhere                                                     | 2 px indigo focus ring with a 2 px offset on keyboard focus (`:focus-visible`). Never removed.                                            |

## Interaction Primitives

- **Tap to act.** Nothing depends on hover. Hover may add a preview on desktop, but every action works by tap, click or keyboard.
- **Press feedback.** Every tappable row, card and button scales to 0.97 within 100 ms of pointer-down and springs back on release or cancel.
- **Swipe to skip** (mini player only).
  - The card follows the finger horizontally.
  - [ASSUMPTION: threshold] Releasing past 30% of the card width, or after a fast flick, skips to next (swipe left) or previous (swipe right). Otherwise the card snaps back.
  - Next and previous buttons in the full player and on desktop are the always-available alternative.
- **Swipe down to close** the full player and bottom sheets. The handle is also tappable.
- **Long-press.** Reserved for system text selection. No hidden long-press actions.
- **Banned.**
  - Hover-only affordances, including the cover hover lift.
  - Carousels that auto-advance.
  - A logo that animates.
  - Colour-flood page transitions, pull-to-refresh bars, and burst or confetti effects.
  - Decorative loops that run when nothing is playing.

## Motion

Rules for every effect:

- Animate `transform` and `opacity` only.
- Durations are 150–350 ms with ease-out `cubic-bezier(.2,.8,.2,1)`, unless the table says otherwise.
- Looping effects run only while audio plays, and pause when the page is hidden (`visibilitychange`).
- Use `tw-animate-css` and CSS keyframes in `app/styles/tailwind.css`. No new animation library.

| Effect                        | Trigger                                          | Spec                                                                                                                                                                                                                   | Reduce motion                                      |
| ----------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **Press feedback**            | Pointer down on anything tappable                | scale 1 → 0.97 in 100 ms; release returns in 150 ms                                                                                                                                                                    | Off: no scale, use the existing colour change only |
| **Now-playing bars**          | Track is playing                                 | 3 bars, `scaleY` 0.3 ↔ 1 from the bottom, 900 ms loop, offsets 0 / −300 / −600 ms                                                                                                                                      | Static bars at mixed heights                       |
| **Staggered list reveal**     | First render of a list or grid page              | Each row fades in and rises 12 px over 400 ms with an 80 ms step. At most the first 12 rows are staggered [ASSUMPTION]; the rest appear with the last batch. Not replayed on back navigation or infinite-scroll pages. | Rows appear at once                                |
| **Skeleton shimmer**          | Content loading                                  | Highlight sweeps left to right, 1.3 s linear loop                                                                                                                                                                      | Static skeleton, no sweep                          |
| **Artwork fade-in**           | Real artwork loaded over a generated cover       | opacity 0 → 1, 200 ms                                                                                                                                                                                                  | Instant swap                                       |
| **Mini player rise**          | A queue starts and the mini player appears       | translateY(100%) → 0, 350 ms                                                                                                                                                                                           | Appears at once                                    |
| **Mini player → full player** | Tap the mini player                              | The sheet slides up from the bottom, 380 ms; closing reverses it, or follows the finger when swiped                                                                                                                    | Cross-fade 150 ms                                  |
| **Record peek**               | Play or pause, in the full player or desktop bar | While playing, the disc slides out from behind the cover by about 35% of the cover width over 450 ms and spins (360° per 2.6 s, linear). Pause stops the spin where it is and slides the disc back over 450 ms.        | Disc moves without sliding, no spin                |
| **Play/pause morph**          | Play or pause pressed                            | New icon scales 0.5 → 1 with a slight overshoot over 280 ms; one indigo ring pulses outward (scale 1 → 1.8, fading out over 600 ms)                                                                                    | Instant icon swap, no ring                         |
| **Swipe skip**                | Mini player swipe released past the threshold    | The card exits in the swipe direction while the next track enters from the opposite side, 320 ms                                                                                                                       | Instant content swap                               |
| **Bottom sheet**              | Open or close                                    | Sheet translateY(105%) → 0 in 380 ms; backdrop fades 0 → 35% black in 300 ms                                                                                                                                           | Instant                                            |
| **Add confirmation**          | Track added to a playlist                        | Check icon pops (scale 0.5 → 1, 280 ms) in the toast; toast rises 20 px and fades in, 250 ms                                                                                                                           | Toast appears at once, no pop                      |

## Track detail

The track page (`/library/:trackId`). Sections only appear when they have content: no empty headings, boxes or placeholders.

**Disabled Play.** When Play is disabled, one muted line under the action area says why, with one action beside it; Play points at the line with `aria-describedby` (none when Play works). The track has no audio file and nothing is fetching one: "No audio for this track yet." with Report issue. The track has no audio file yet but its ArchiveJob is pending or processing: instead of that line, a muted status line (`role="status"`, clock icon) under the meta line, above the Available-as badges and the action area, reads "Audio is processing. This track will be playable when the download finishes.", with no action; Play points at it. It shows only to a listener who can play the track (in their library or one of their playlists); anyone else sees "No audio for this track yet.". While it shows, the page checks the audio status every 15 s while the page is visible, and once as soon as the page becomes visible again; a failed check changes nothing and the next one tries again. When the file lands, the page reloads its data: the line goes, Play works with no reload, and a polite "Audio ready." is announced once (visually hidden) and cleared after about 5 s. The track has no audio file and its ArchiveJob failed: in the same place, an alert line (`role="alert"`, speaker-x-mark icon, destructive text) reads "Audio unavailable.", and Play points at it. It shows to a listener who can play the track; anyone else sees "No audio for this track yet.". A listener who has the track in their library also gets an outline "Retry download" button beside it (playlist-only listeners do not), but only while a retry would be accepted: not within an hour of the listener's last retry (a download that has just failed offers it at once; the hour starts only when a listener retries), not when the last error was a YouTube sign-in or cookie failure (those are retried automatically when an admin uploads new cookies), and not while downloads are switched off; otherwise the line shows alone. The button reads "Retrying…" and is disabled while the retry is sent, then the page reloads its data and the processing line takes over. A refused or failed retry puts the button back with "Couldn't retry. Try again." inside the line. A retry puts the download back in the queue at its old priority; it never removes the track or the library entry. The track has audio but the listener cannot play it (it is not in their library or one of their playlists): "Add it to your library to play it." with Add to library, which reads "Adding…" while it saves and goes away once the track is saved. The action's touch target is 44 px on mobile. A failed add shows the toast "Couldn't add it. Try again." with Retry, no title, and Add to library is offered again.

**Loading.** Following a link to a track from another page or track shows a skeleton in place of the page until the track loads: the cover block (centred below 768 px, left from 768 px), lines for the label, title and two meta lines, an action-area placeholder (Play, then the secondary row), then card blocks for Your history, Release and Credits & tags (in the 340 px rail from 768 px, stacked under the header below). It uses the skeleton shimmer (static under reduced motion), has no spinner and no "Still loading" line, is announced as "Loading track" (`role="status"`, `aria-busy`) and holds nothing focusable. Navigation and the player stay usable. The skeleton is laid over the previous page where the listener is looking and never scrolls the window, so going back or elsewhere before the track opens keeps that page's scroll position. The first server-rendered load, form submissions and reloads of the same track keep the page as it is. A missing track ends on the not-found page.

**Not found.** An unknown or removed track id still answers 404 but keeps the app frame and breadcrumbs: "This track isn't in the library any more." with links to My Library and Search. Other errors show the inline page error with Retry.

Header artwork is `alt=""`: the title sits beside it as the `<h1>`. Queue confirmations are plain sentences ("“{title}” will play next."), with no "Success" title. Curators see "Nothing here yet." when a track has no curator notes.

**Header.** Cover, title, meta line and the action row. The meta line has two lines: artist · album (both links), then duration · year · main genre (the first genre alphabetically). Each part shows only when it exists, the second line is left out when empty, and it never reads "Unknown duration" or shows the file format. Below 768 px the cover and text are centred on the track page only; album, artist and playlist headers keep their left-aligned layout. From 768 px the cover sits on the left, with the Available-as badges and the action row under the title.

**Available as.** A row of neutral slate pills, a list named "Available as", each badge only when true, in this order: **Karaoke** (only when the track has a current karaoke version, not just versions with none set as current), **Lyrics** (when the track has lyrics; scrolls to the Lyrics section and moves focus to it) and **From {service}** ("Source" when the service has no name; opens the source in a new tab). When the track can be sung (its current version is Ready and has a video), the Karaoke badge is a button named "Sing {title}" that does what ⋯ › Sing does (below); it is disabled while the room starts. When the current version cannot be sung yet (no video), the badge is a link to the editor named "Edit karaoke for {title}". The other names are "Go to lyrics" and "Open on {service}" (or "Open source"); icons are decorative (Karaoke uses the microphone, as in the main navigation) and each badge has a 44 px hit area on touch. With no badge there is no row and no label. There is no Video badge. The source link lives only here: ⋯ no longer has "Open on {service}". The row renders twice, in the header from 768 px and after Your history below 768 px.

**Action row.** Two tiers. First, Play on its own: the primary indigo button, taller than the rest (48 px) and full width on mobile, wide on desktop. Below it, a lighter secondary row of outline buttons that never wraps. Mobile: Add to playlist (icon and label, filling the row) and ⋯ (More actions), each 44 px tall; both open bottom sheets. Desktop: Add to playlist, Download and ⋯, each 36 px tall; both open dropdown menus. The disabled-Play line (above) sits under both tiers. ⋯ groups its actions as Queue, Save, Karaoke and Help on both sizes, and hides a group with no actions. The Karaoke group (signed-in listeners) reads, in order: **Sing** (microphone icon) when the track can be sung, or instead one muted, non-interactive line "Can't sing yet: {reason}" ("Draft" or "No video", taken from the version Edit karaoke opens) when it has versions but none can be sung; **Edit karaoke** (opens the current version, else the newest one) when it has a version; **New karaoke version** (plus icon). With no karaoke versions it holds only New karaoke version. **Sing** starts a karaoke room with the track queued and goes to `/rooms/{code}`; it reads "Starting…" and is disabled while the room starts. If the room cannot start, a destructive toast gives the reason ("Couldn't start the karaoke room. Try again." when there is none), the listener stays on the page and Sing works again. Curator actions (Edit track, Flag for review) sit in the curator block, not in the row.

**Mobile (< 768 px)**, one column, in this order:

1. Action row (in the header)
2. Your history
3. Video (only when the track has a music video)
4. Available-as badges
5. Lyrics
6. Release, then Credits & tags
7. More from {album or artist}
8. In your playlists
9. File info
10. Curator block (curators only), always last

**Desktop (≥ 768 px)**, two columns below the header (`md:grid-cols-[1fr_340px]`):

| Main column (flexible)        | Fact rail (340 px)           |
| ----------------------------- | ---------------------------- |
| Video (when there is one)     | Your history                 |
| Lyrics                        | Release, then Credits & tags |
| More from {album or artist}   | In your playlists            |
| Curator block (curators only) | File info                    |

The rail is not rendered when it has no sections. Keyboard focus covers the whole main column, then the whole rail, never alternating. On mobile it follows the stacked order. The rail sections render twice (main column below 768 px, rail from 768 px) with the hidden copy removed by `display: none`; never reorder focusable content with CSS `order`, and never pick the column or section layout with JavaScript viewport checks.

**Your history.** The signed-in listener's own history with the track, never anyone else's, as one sentence of the facts that exist joined with " · ", e.g. "Added to your library Jan 2, 2024 · Played 3 times · Last played 3h ago". "Added to your library {date}" (library entry date) shows only while the track is in the library. Plays counts completed plays (`play_completed`, [ADR-043](../decisions/043-profile-stats-privacy.md)) and reads "Played {n} times", "Played once" or "Not played yet", never "0 plays". "Last played {time}" (relative time within a week, else the date) shows only after a play. A track never added and never played reads "Not in your library yet · Not played yet". There is no playlist count: "In your playlists" lists them. Neutral text, no indigo. It is the first rail section on desktop and the first section under the header on mobile.

**In your playlists.** Only when one of the listener's own playlists holds the track. Each playlist is a list-variant playlist card: a cover mosaic from the covers of its first four tracks (the generated cover when none has one), the title, "{n} tracks · Updated {date}", the description when there is one, and the play overlay, which plays that playlist. No visibility badge. The card links to `/playlists/{id}`. The heading stays "In your playlists". Ordered by title.

**Video.** Only when the track has a music video and the device is online, and, for a track with no playable audio (no audio, or the listener cannot play it), only outside a Party Room; otherwise there is no section and the page looks as it always has. Headed "Video", it holds one 16:9 video frame at the section's full width with `{rounded.cover-lg}` corners. It is main-column content (rendered once) and the header cover stays the track's cover. The frame starts on the poster (the cover at full height over a blurred, dimmed copy) with a 64 px play button and the visible label "Watch video"; the whole frame is one button, "Watch the video for {title}". Pressing it does what Play does when the track is not current (plays it from the start with this page's context), resumes a paused current track, and leaves a playing one alone; the picture then joins at the track's position in the same frame. While watching, tapping the picture pauses or resumes ("Pause {title}" / "Play {title}"), **Close video** (×, top right) goes back to the poster and **Full screen** (bottom right, only once the track is current) opens the video view. While loading the poster stays under a ring spinner ("Loading video…" for screen readers); a failure reads "Couldn't load the video." with Try again, and the song plays on. When another track becomes current, the frame returns to the poster. The loading skeleton has no video block. While the picture shows, the **sound switch** sits under the frame, left-aligned (below). A track with no playable audio keeps its page Play disabled; pressing the poster plays the video on its own on video sound (Track is disabled in the switch), the queue stays paused where it was, the player bar shows the watched track and the play is recorded. See [music-videos.md](../music-videos.md).

**Sound switch (Track detail, full player sheet, video view).** Wherever a picture is showing, and only there: under the frame on Track detail (left-aligned), under the frame in the full player sheet (centred, above the title), and in the video view's controls (right of the transport on wide windows, its own row above the seek bar on narrow ones). Never in the mini player or the desktop bar, and never for anyone seated in a Party Room. Visible label "Sound" and two segments, **Track** and **Video**; a `radiogroup` "Sound" with native radios "Track sound" / "Video sound" (arrow keys move the selection). The neutral look of Profile's This month / All time switch: `bg-muted` pill track, active segment `bg-background` with a small shadow, never indigo; in the video view white on `black/70`. Segments are 44 px tall below 768 px and in the video view. Every track starts on Track. Disabled while the video loads (described "The video is still loading."); not shown when the video failed; Video disabled once the video has ended on track sound ("The video has ended."). Choosing Video stops the song and the video is heard from the same moment ("Playing video sound."); choosing Track resumes the song where the video was ("Playing track sound."); both announced politely. On video sound every control, seek bar and the lock screen act on the video, and its end advances the queue. Closing the last surface showing the picture (Close video, Show cover, the sheet closed, the video view closed from the desktop bar, leaving the page) returns to track sound at the position reached. If the video fails on video sound, track sound resumes there and a toast reads "Couldn't play the video. Back to track sound."

**Lyrics.** Lyrics of six lines or fewer show in full. Longer lyrics show their first six lines with a decorative fade over the last one, then a real `<button>` "Show all lyrics" (`aria-expanded`, `aria-controls` naming the lyrics text) that shows the full text in place; it then reads "Show less" and collapses them again. Line breaks are kept. Nothing in the section scrolls by itself: the page scroll is the only way the lyrics move. Expanding is instant, never a height animation. No lyrics, no section.

**Release.** The album with its cover (decorative, `alt=""`) and a link to the album, "Track {n} of {total}" (or "Track {n}"), "Released {year}" with "(original {year})" only when the original year differs, and the label. Each line shows only when it exists; with none, there is no card.

**Credits & tags.** All genres as neutral slate chips, BPM, and the album artist when it differs from the track artist. The ISRC sits in a "More details" disclosure (`<details>`, closed by default, 44 px summary). With none of these, there is no card.

**File info.** A collapsed disclosure (`<details>`) at the end of the facts, closed by default, holding format, bitrate, sample rate and size for each audio file. Its summary is at least 44 px tall and its chevron rotates with `transform` (no animation under reduced motion). No File info without audio.

**Badges and genre chips** are neutral slate pills, never indigo: indigo means you can act here or this is playing.

## Track editor

How curators edit one track's metadata (today `app/components/track-details-dialog.tsx`). Mockups: [Track edit panel canvas](https://claude.ai/artifact/HF8upp7Tg9G96DAi7BqjJc), direction A (desktop) and the "Direction A on mobile" row. Listeners without the curator role keep today's read-only track info; this section changes only what curators see. Bulk edit, locking ([ADR-032](../decisions/032-concurrent-edit-locking.md)), live sync ([ADR-033](../decisions/033-real-time-curator-sync.md)) and the edit API stay as they are.

**Shape.** Desktop (≥ 768 px): a centred dialog, 760 px wide, at most 90% of the window tall, with the header and tabs at the top, the save bar at the bottom and only the form between them scrolling. Mobile (< 768 px): a bottom sheet at full height minus 24 px, `{rounded.sheet}` corners, the same parts in the same order. It follows the Bottom sheet rules (backdrop, swipe down, Escape, back), except that closing with unsaved changes asks first (below). Swipe down works on the grab handle and the header; the handle itself is decorative (Close, Escape, the backdrop and back are the alternatives). A refused swipe snaps the sheet back. The sheet slides up in 380 ms over a backdrop fading to 35% black in 300 ms; both are instant under reduced motion. The breakpoint is `width < 48rem` for both the layout and the behaviour (back, swipe, keyboard inset), so they agree at any text size. The loading skeleton and "Couldn't load this track." sit in the sheet; the read-only listener panel and the offline fallback stay today's centred dialog.

**Header.** The track's cover (48 px; decorative), the title as the dialog's heading (`heading-card` type, 20–22 px), "{artist} · {album}" under it, the Curator pill (desktop only) and Close (×, 44 px on mobile). On mobile, once the form scrolls, the header shrinks to the title and Close. As shipped (gh-859), desktop keeps today's 48 px cover, small Close and artist-only subtitle (the album shows on mobile only); the 64 px cover and a 44 px desktop Close are not done.

**Tabs.** Five: **Details**, **Video**, **Cover**, **History**, **Notes** (with the note count). Details holds the whole edit form; Video, Cover, History and Notes keep their own content and behaviour. They fit at 320 px with no sideways scroll. "Basic" and "Extended" are gone.

**Sections.** Details is one form in four sections, named as on [Track detail](#track-detail):

| Section        | Fields, in order                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Essentials     | Title (required), Artist (required, autocomplete, can create), Album (autocomplete; clear to remove), Genres (multi, can create) |
| Release        | Year, Release date, Track `{n}` of `{total}` (two fields on one line), Discs (total), Label; then "+ First released earlier"     |
| Credits & tags | Album artist, BPM, ISRC                                                                                                          |
| Lyrics         | Lyrics (plain text, line breaks kept)                                                                                            |

"+ First released earlier (original date)" is a button that reveals Original date and Original year under it; they show already open when either has a value. The mockup's "Disc 1 of 1" needs a disc number, which tracks don't store; until they do, the field is Discs (total) alone. Year and Release date stay independent fields: one never fills the other. Lyrics is a textarea that grows with its text, starts at 8 rows, and has the hint "Karaoke timing is edited in the karaoke editor." Desktop lays fields out in a grid (two or three per row, as in the mockup); mobile puts one field per row except the "of" pairs (a date field needs the full row on a phone).

**Section navigation.** Desktop: a 168 px list of the four sections on the left of the form. Mobile: a row of chips pinned under the tabs that scrolls sideways. Both are links that scroll the form to the section and move focus to its heading. The item for the section in view is highlighted (brand tint, brand ink), and follows the scroll. An item shows a dot when its section has unsaved changes. It is a `nav` named "Sections"; the highlighted item has `aria-current="true"`.

**Changes.** A field whose value differs from the saved one gets a 7 px indigo dot after its label (visually hidden text "changed") and an indigo-tinted border. Changing a field back to its saved value removes both. The form holds one set of changes for all four sections; switching tabs or scrolling never drops them.

**Save bar.** Always visible at the bottom, above the on-screen keyboard on mobile. With no changes it reads "No changes" and Save is disabled. With changes: a dot, "{n} unsaved change(s)", the changed fields' names after it ("Title, Year"; more than three: the first three and "+{n} more"), **Discard** (desktop only; on mobile it lives in the close prompt) and **Save changes** ("Save" on mobile), primary indigo, 40 px desktop, 44 px mobile. The count is a polite live region. Save sends every changed field in one request. While saving, the button reads "Saving…" and the form is read-only. On success the editor stays open, the dots clear, and today's undo toast appears. The optional history comment is no longer its own dialog: while there are changes, an "Add a note" link on the save bar opens a one-line field above it ("Why this change? (optional)"), sent with the save as the edit's comment, because the stacking rule allows no second dialog over a sheet unless something is being deleted. A blank note sends no comment; the note clears after a successful save. Restoring a version from History keeps its required comment.

**Validation.** Checked on Save and when a field loses focus, never on each keystroke. Title empty: "Add a title." Artist empty: "Choose an artist." Year and original year outside 1900 to next year: "Use a year between 1900 and {next year}." BPM outside 1–300: "Use a BPM between 1 and 300." Track number above the total: "Track number is higher than the total." Messages are 13 px destructive text directly under the field, linked with `aria-describedby`, and the field has `aria-invalid`. On a failed Save, the form scrolls to the first invalid field and focuses it; its section item shows the dot. A server error keeps the edits and shows "Couldn't save. Try again." in the save bar with Retry. Retry checks the fields again and resends the current changes with the note currently on the save bar.

**Closing with unsaved changes.** Close, Escape, the backdrop, swiping down or back opens a confirmation: heading "Save your changes?", body "You changed the {fields} of “{title}”. They aren't saved yet.", then **Save changes** (primary), **Discard changes** (destructive outline) and **Keep editing**; focus starts on Keep editing. Mobile: the same alert dialog laid out as a bottom sheet with full-width 48 px buttons; desktop: a centred alert dialog. {fields} are the changed fields' names in lower case (BPM and ISRC kept), joined "a, b and c". Save changes runs the save bar's checks and sends the save with the note; the editor closes once the save lands, and a failed check (focus on the first invalid field) or a failed save (Retry) keeps it open. Discard changes drops the edits and their session-recovery draft and closes. Keep editing closes only the prompt. With no changes, the editor closes at once. A video upload in progress keeps today's "Stop uploading?" prompt, which comes first; after Stop upload the unsaved-changes check still applies.

**Drafts.** Unsaved changes to every field (not only Essentials, as today) are kept by session recovery ([ADR-036](../decisions/036-curator-session-recovery.md)) and restored with the dots showing when the editor reopens on the same track.

**Locked by someone else.** The lock banner sits between the tabs and the form. Every field, the section links excepted, is read-only, and the save bar reads "{name} is editing this track." with no Save.

**Loading and errors.** Loading shows a skeleton of the header, tabs and two sections (no spinner), announced "Loading track". A failed load shows "Couldn't load this track." with Retry inside the editor.

## Profile

The public profile (`/users/:username`). It uses the same entity header and two-column frame as Track detail.

**Header.** The shared entity header, centred below 768 px and left-aligned from 768 px: the round photo (112 px below 768 px, 192 px from 768 px; with no photo, or when the photo fails to load, the generated cover seeded from the username fills the circle, never a default silhouette), the label "Listener" ("Listener · Curator" when the listener holds the curator role), the name as the page's only `<h1>`, a meta line "@{username} · Joined {Month YYYY}" (en-US, UTC) and the bio when there is one. The photo is `alt=""`: the name sits beside it. The action row under the text holds Edit profile and View as visitor (owner only; Edit profile links to profile settings) and Copy profile link (everyone). Copy profile link shows the toast "Link copied.", or the destructive toast "Couldn't copy the link. Try again." when the copy fails; no title. All three buttons are 44 px tall on mobile. Logout lives in the avatar menu only, never on the profile.

**Columns.** From 768 px the blocks (Most played, Top artists, Recently played, Playlists) sit as plain sections, each with a section heading and no tinted panel, in a main column beside a 340 px rail (`md:grid-cols-[minmax(0,1fr)_340px]`). The rail is a region named "Listener details" holding, in this order, This week (owner only), Listening, Top genres and Curator. Listening is a two-column `<dl>`: Completed plays, Listening time ("15 h 48 min", or "48 min" under an hour), Library ("14 tracks", "1 track") and Listening since (Month YYYY). When the rail has nothing, it is not rendered and the main column takes the full width. When the rail has content but the main column is empty, the rail spans the full width, as on Track detail. Below 768 px the rail's Listening section is hidden (the phone totals row carries the totals) and Top genres and Curator follow Playlists, in that order.

**Top genres.** Up to five of the listener's genres, most played first: each track they completed counts its completed plays toward each of its genres. Neutral slate pills (`bg-secondary text-secondary-foreground rounded-full`), never indigo and never links. It belongs to Most played: when the owner hides Most played, Top genres are not computed or shown for visitors (or in the owner's visitor preview); the owner still sees them, dimmed with Most played, and they have no switch of their own. Absent when no played track has a genre.

**Curator.** Curators only: the curator badges the listener has earned, as the same neutral slate pills, in badge order. Absent for a curator without badges and for anyone without the curator role.

**Most played.** The first section of the main column: the heading "Most played" with a segmented This month / All time switch beside it (wrapping under it when narrow). The switch is two links, `?period=month` and `?period=all`, that keep the scroll position; the active one has `aria-current="true"`. It is neutral: a `bg-muted` pill track, the active item `bg-background` with a small shadow, the other muted; items are 44 px tall below 768 px. With no `?period` it shows this month, or all time when the month is empty. An explicit This month with no plays keeps the switch and says "No plays this month." Under it is a numbered list of up to ten track rows, at least 56 px tall: rank, a 40 px cover (`alt=""`), title and artist each truncated on one line, and "N plays" ("1 play") that never wraps. Five rows show first; "Show all {n}" (only above five) reveals the rest and becomes "Show fewer", with `aria-expanded` and focus staying on the button; switching period collapses it again. A row the viewer may play (signed in, the audio route would serve the track to them, and it has audio) is a button that plays the list's playable tracks from that row, and pauses or resumes when it is the current track; the current row shows the brand-ink title, now-playing bars and a screen-reader "Now playing". Every other row, and every row for a signed-out visitor, is a link to the track page, which asks a signed-out visitor to sign in first. Rows have no ⋯ menu. The section is absent when the listener has no plays.

**Strips.** Top artists, Recently played and Playlists follow Most played, in that order, each as a horizontal strip under its section heading. A strip scrolls sideways, never auto-advances, and keeps bottom padding so a scrollbar never covers content; the page itself never scrolls sideways. Every item is a link or a button, so Tab scrolls it into view. A section is absent when it has no items.

**Top artists.** Up to ten artists by completed plays. Each is a link to the artist page: a round cover (96 px below 768 px, 112 px from 768 px; the artist's image, or the generated cover when there is none), the name on at most two lines and "N plays" ("1 play").

**Recently played.** Up to ten distinct tracks the listener finished, newest first. Each card is a square cover (`rounded-[10px]`), the title on at most two lines and "{artist} · {when}": "Just now", "{m} min ago", "{h} h ago", "Yesterday", "{d} days ago", then "Mon D" (en-US, UTC). A card the viewer may play (same rule as Most played) is a button with an always-visible round play badge on the cover; it plays the strip's playable tracks from that card, and pauses or resumes when it is the current track, which shows now-playing bars on a chip and a brand-ink title. Every other card, and every card for a signed-out visitor, is a link to the track page with no play control. On their own profile, the owner sees a neutral slate "Archiving" pill on a track that has no audio yet; visitors and the visitor preview never see it. The owner also gets "View history" beside the heading, linking to `/history` (not in the visitor preview).

**Playlists.** The listener's PUBLIC playlists only (never unlisted or private ones, even for the owner), most recently updated first, as grid playlist cards: cover, title, and the track count with the last update date. Each card links to the playlist and has no play button.

**Phone totals row.** Below 768 px the rail's Listening section is hidden and a three-column row sits between the header and the first section, with a border above and below: Plays, Listening and Library. Both copies of the totals are always rendered, one hidden with `display: none`; never a JavaScript viewport check. The totals show only when they are public (or on the owner's own view) and any of them is above zero.

**Hidden sections.** Visitors see nothing for a section the owner has hidden: no heading, no gap. The loader decides who is looking from the session only: the owner, the owner's visitor preview (`?as=visitor`), or a visitor (anyone else, signed in or not; `?as=visitor` changes nothing for them).

**Owner view.** On their own profile the owner sees every section with its data, including the ones hidden from visitors. Under the header a muted hint reads "This is your profile. Switch a section off to hide it from visitors; you still see it here." and "{n} of 5 sections visible". Each of the five sections (Most played, Top artists, Recently played, Playlists, Listening) carries its privacy switch beside its heading: a Radix `role="switch"` named "Show {section} to visitors" in lower case, such as "Show most played to visitors" (Listening's is "Show listening totals to visitors"), with "Visible to visitors" or "Hidden from visitors" as text beside it and a 44 px touch area. Listening's switch sits on both copies (the phone row and the rail). A hidden section stays in place with its heading and content at `opacity-50`; the switch is never dimmed. A change saves at once through the settings `privacy-update` intent, the same record the settings switches edit: the switch moves immediately, then a toast reads "Hidden from visitors." or "Visible to visitors.". When the save fails (offline, rate limited, server error) the switch returns to its saved state and the error toast "Couldn't save. Try again." offers Retry. No toast titles. A section with no items shows nothing, as for visitors.

**This week.** Owner only, never in the visitor preview or for a visitor: a bordered card headed "This week" and marked "Only you see this", with Finishes, Tracks and Day streak (only above one day) for the current UTC week, and "View history" linking to `/history`. It is the first section of the rail from 768 px, and sits under the phone totals row below 768 px. Absent when the week has no completed plays.

**Visitor preview.** View as visitor opens `?as=visitor`: the page renders exactly what a visitor gets (the owner's playback rule is unchanged), under a slim bar at the top, a bottom border and no tint, reading "This is how visitors see your profile." with a "Back to your view" link. No switches, hint, This week, Edit profile, View as visitor, View history or Archiving pills. The period links keep `?as=visitor`.

**States.** _Empty_: when nothing would show under the header (no section, no completed plays, no top genres, no This week; tracks in the library alone do not count, and the Listening totals are not shown), the owner reads "Nothing here yet." with a primary "Go to My Library" button (`/library`) and no hint or "{n} of 5 sections visible"; a visitor, and the owner's visitor preview, read "{name} hasn't played anything yet." with no button. It is decided from what the page received, so a visitor sees the same line whether the listener has no plays or has hidden every section: hiding is never disclosed. Curator badges are not listening content and can show beside the empty line. _Not found_: an unknown username answers 404 and, inside the app frame, reads "No listener called “{username}”." with "Find people" (`/users`, primary) and "Home" (`/`, outline); any other failure shows the inline page error with Retry. _Loading_: a client navigation to a different profile shows a skeleton of the header (round photo, label, name, meta line), three sections and the rail (from 768 px), announced as "Loading profile" (`role="status"`, `aria-busy`), with nothing focusable and the shimmer static under reduced motion; `?as=` and `?period=` changes on the same profile keep the page. _No photo_: see Header. The page title is "{name} | 7D Music", "Listener not found | 7D Music" for an unknown username, or "Profile | 7D Music" for any other failure.

**Settings.** Profile settings (`/settings/profile`) sit on the white page under the shared breadcrumbs "{name} › Settings" (the name links to the profile; a sub-page adds its own crumb, such as "› Password") and the page's only `<h1>`, "Settings". From 768 px a 200 px section list named "Settings sections" (Profile, Privacy, Security, Your data; links to the cards' anchors, 44 px tall, the current one a brand-tint pill with `aria-current="true"`) sits beside a content column of at most 720 px; below 768 px there is no list. The index is four white bordered cards, never a `bg-muted` panel, each with a section heading and one muted line. **Profile**: a 96 px photo with an outline "Change photo", Name, Username and About you, and "Save profile", the page's only indigo button. **Privacy**: one row per section (Most played, Top artists, Recently played, Playlists, Listening totals) with a one-line description and a switch named by the row title; a switch saves at once with the same request and toasts as the profile's section switches (story 6), and the card ends with "Changes save as you switch." and "See your profile as a visitor". **Security**: rows at least 56 px tall, each with its state and one outline action whose accessible name starts with its visible text: Email ("Change email"), Password ("Change password", or "Create a password"), Two-step sign-in ("Off" / "Turn on", or "On" / "Manage"), Passkeys ("None yet" / "Add a passkey", or "{n} passkeys" ("1 passkey") / "Manage") and Other sessions ("This is your only session" with no action, or "Signed in on {n} other devices" ("1 other device") with "Sign out other devices", which asks "Are you sure?" before it acts). **Your data**: outline "Download your data" and a red-outlined "Delete account…" that opens an alert dialog, "Delete your account?", explaining what is deleted and that it can't be undone; focus starts on Cancel, only the dialog's "Delete account" submits, and closing returns focus to the trigger. No button label wraps. Offline, and on every sub-page, the same frame and breadcrumbs stay; a sub-page sits in one white bordered card.

## Accessibility Floor

Target: **WCAG 2.2 AA**. Visual contrast values are in [`DESIGN.md` › Colors](DESIGN.md#colors).

- **Contrast (1.4.3, 1.4.11).** Text is at least 4.5:1, large text (24 px, or 19 px bold) at least 3:1. Focus rings, the progress fill and thumb, now-playing bars and control borders are at least 3:1 against their background. Check new colour pairs before merge.
- **Focus (2.4.7, 2.4.11).** A visible 2 px indigo `:focus-visible` ring on every interactive element, never hidden by the mini player, bottom nav or sticky headers: add scroll padding equal to their height.
- **Target size (2.5.8).** AA requires 24 px; we keep 44 px for touch targets. Dense desktop tables may drop to 32 px, never below 24 px. [ASSUMPTION]
- **Pointer gestures and dragging (2.5.1, 2.5.7).** Swipe to skip has button alternatives (next and previous). Dragging the progress bar has tap-to-seek and keyboard alternatives. Swiping a sheet down has the handle tap, Escape and back.
- **Motion (2.2.2, 2.3.3).** Moving content (bars, spin, shimmer) is tied to playback or loading: pausing playback stops it, and none runs over 5 s without a user-started reason. With `prefers-reduced-motion: reduce`, every effect falls back as listed in the Motion table.
- **Screen readers (4.1.2, 4.1.3).**
  - The play button is a real `<button>` with `aria-label` “Play {title}” or “Pause {title}”.
  - The mini player is a labelled region, “Now playing”.
  - Now-playing bars are `aria-hidden`; the row exposes “Now playing” in text for screen readers.
  - Toasts announce through `role="status"`.
  - Bottom sheets and the full player are modal dialogs with a focus trap, an accessible name, and focus returned on close.
  - The progress bar is a `slider` with value text “1:04 of 2:48”.
- **Generated covers** are decorative (`alt=""`), because the title is always shown beside them. Real artwork that adds no information is also `alt=""`.
- **Reflow and zoom (1.4.10, 1.4.4).** It works at 320 px wide and at 200% text zoom, with no clipped controls in the mini player or sheets.
  - Page zoom is off on phones by design (#843): pinch and double-tap zoom broke the fixed overlays (search overlay, now-playing bar, dialogs). The viewport sets `maximum-scale=1,user-scalable=no`, `html` has `touch-action: manipulation`, and a `gesturestart` guard covers iOS Safari, which ignores `user-scalable=no`. Text zoom comes from the browser or OS text size setting, which still applies.

## Inspiration & Anti-patterns

- **Kept from the existing app:** the calm shadcn layout, slate neutrals and system font. The refresh adds identity, not a new app.
- **Chosen on the canvas:** the seven-bars logo (B), Evolved theme touches, the mobile-first motion set, and record peek driven by play, not hover.
- **Rejected:**
  - The cover hover lift: hover-only, and generic.
  - The creative extras: living logo, pull-to-refresh bars, colour flood, bar burst, seven-day Weekly Wrap animation.
  - All Round 1 and Round 2 directions: full re-skins that lose what works.

## Key Flows

### Flow 1 — Play from the library (a listener on a phone, commuting)

1. The listener opens My Library. A skeleton shimmer shows, then rows fade up in a short stagger, with generated covers where artwork is missing.
2. They tap a track row. It presses in, the title turns brand-ink, and now-playing bars appear.
3. The mini player rises above the bottom nav and playback starts.
4. **Climax:** bars moving on the row and in the mini player confirm, at a glance, that their music is playing.

Failure:

- Autoplay is blocked: the player shows “Tap play to start.” and the play button pulses once. One tap starts playback.
- The track is unavailable offline: the row is dimmed and says “Not available offline.” Nothing starts.

### Flow 2 — Skip and open the full player (same listener, mid-queue)

1. The listener swipes the mini player left. The card follows the finger, passes the threshold and the next track slides in.
2. They tap the mini player. The full player sheet slides up.
3. The record slides out from behind the cover and starts spinning.
4. They pause. The spin stops and the play/pause icon morphs with a ring pulse.
5. **Climax:** the full player feels like handling a record they own.
6. They swipe down on the handle and the sheet returns to the mini player.

Failure:

- A swipe below the threshold snaps back with no skip.
- The end of the queue: a swipe left snaps back and the next button is disabled.

### Flow 3 — Add to a playlist (listener, after a good track)

1. On the track row or in the full player, they tap ⋯ and then “Add to playlist”. A bottom sheet slides up over a dimmed backdrop.
2. They tap a playlist. The sheet closes and the toast rises: check pop, then “Added to “{playlist}”.”
3. **Climax:** instant, clear confirmation without leaving the music.

Failure:

- The track is already in the playlist: “Already in “{playlist}”.” with no duplicate.
- A network error: “Couldn't add it. Try again.” with Retry; the sheet stays closed.
