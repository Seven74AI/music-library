# Audio Player & Queue System - Product Documentation

## Overview

The Music Library application features a sophisticated audio player with a context-aware queue system that provides a seamless music listening experience. The system intelligently manages playback, queue loading, and user interactions across different contexts (library, playlists) while maintaining optimal performance even with large music collections (5,000+ tracks).

---

## Audio Player

### What It Is

The audio player is a persistent, bottom-fixed control bar that appears when a user starts playing music. It provides all essential playback controls and track information in a compact, always-accessible interface.

### Key Features

#### 1. **Persistent Playback Control**

- **Fixed Position**: The player stays at the bottom of the screen, visible across all pages
- **Always Accessible**: Users can control playback from anywhere in the application
- **Auto-Play**: When a track is selected, playback begins automatically (respecting browser autoplay policies)

#### 2. **Playback Controls**

- **Play/Pause Button**: Large, prominent button in the center for easy access
- **Previous/Next Track**: Navigate through the queue with arrow buttons
- **Seek Bar**: Interactive progress bar showing current position and total duration
  - Users can click or drag to jump to any point in the track
  - Displays current time and total duration in MM:SS format
- **Close Player**: Pauses playback and hides the player. The current track, the queue after it, the play context and the position in the track are kept, so the saved player state is not emptied. On desktop it is the X in the bottom bar; on mobile it is the X at the end of the mini player card (after the queue button, inside its `data-swipe-ignore` group, so tapping it neither starts a swipe nor opens the full player). The queue sheet has no close control. Closing is ignored while this device is a room speaker.
- **Reopening offers the same track**: after Close Player, adding a track to Up Next, the queue, or Play next shows the player again on the same track, paused at the same position, with the same tracks after it (the new track goes where it always would). Pressing play on that same track anywhere (its row, its card on the home page) resumes it and shows the player again, as it does for any paused current track. Starting a different track from a list replaces the queue as usual. After a page reload, or opening the app again, the saved player state restores that track with its queue, paused: a restored player never starts on its own (`holdPausedRef` in `audio-player-provider.tsx`, honoured by the track-load effect in `audio-player.tsx`). Leaving room speaker mode brings a closed player's queue back still closed.

##### Mobile mini player (< 768 px)

On a phone the player is a floating card (`PlayerMiniBar` in `app/components/player-chrome.tsx`), not a full-width bar. Desktop (>= 768 px) keeps the full-width bottom bar (`PlayerDesktopBar`) with no swipe handling.

- **Look**: `#0F172A` card (`#1E293B` in the dark theme), white text, 16px radius, one soft shadow, inset 10px from the screen edges and sitting above the 64px bottom nav. It holds a 40px cover, the title and artist, now-playing bars, a 44px indigo play/pause button, the queue button and a 44px close (X) button. Inside the card the bars, progress fill and focus ring use the light indigo `#818cf8` (the page indigo is about 2.5:1 on the dark card); muted text is `#94A3B8` (at least 4.5:1).
- **Rise**: when a queue starts the card rises `translateY(100%)` to 0 over 350 ms (`.mini-player-rise` in `app/styles/tailwind.css`). Track changes do not replay it. With `prefers-reduced-motion: reduce` it appears at once.
- **Tap**: tapping anywhere on the card except its buttons (play, Show lyrics, queue, close) opens the full player sheet. The play button only toggles playback.
- **Swipe to skip** (`app/hooks/use-swipe-skip.ts`): the card follows the finger horizontally (`touch-action: pan-y`, so vertical drags scroll the page). Releasing past 30% of the card width, or with a fast flick (over 0.5 px/ms after at least 24px), skips next (drag left) or previous (drag right): the card exits in the swipe direction, the skip fires once, and the next track enters from the other side (320 ms in total: 150 ms exit, 154 ms enter). A shorter release, a cancelled gesture (for example the system back gesture), or a swipe toward a side with no track snaps back and skips nothing. A swipe never opens the full player. With reduced motion the swap is instant and the gesture still works.
- **Next/previous without swiping**: the full player sheet and the desktop bar have Next and Previous buttons; Next is disabled at the end of the queue.
- **Accessibility**: the card is a region labelled "Now playing"; the play button is labelled "Play {title}" or "Pause {title}".
- **Content is never hidden**: `AudioPlayer` measures the real height of the player chrome with a `ResizeObserver` and publishes it as `--mini-player-height`. `ShellLayout` in `app/root.tsx` sets `--bottom-nav-height` (64px) and `--bottom-bar-height` (nav plus player). `html` uses these for `scroll-padding-bottom`, and toasts, the install banner and the search page read `--bottom-bar-height`, so the last row and focused elements clear the card and the nav.
- **Queue-only bar**: `QueueOnlyPlayerBar` (queue loaded, nothing playing) keeps its previous full-width look.

##### Full player sheet (mobile)

Tapping the mini player opens the full player (`FullPlayerSheet` in `app/components/full-player-sheet.tsx`, body in `PlayerNowPlayingSheet`, `app/components/player-chrome.tsx`). It is a modal dialog named "Now playing" with a focus trap, anchored to the bottom with a 22px top radius and sized to its content, capped at 85dvh (it scrolls past that).

- **Open and close**: slides up over 380 ms (reduced motion: 150 ms cross-fade). It closes by swiping down on the grab handle or the cover (the sheet follows the finger; release past 96px or with a fast flick, `app/hooks/use-sheet-swipe-down.ts`), tapping the handle, Escape, or the system back gesture/button (`useBackToClose`, stack-aware: a track-actions sheet opened from the player closes first). Focus returns to the mini player's "Open full player" button. A sheet opened from here (track actions, add to playlist, queue) sits above it; only one is open at a time.
- **Contents**: handle, "Now playing" title with the playback source indicator (admins only; tapping it shows what the icon means, the same text as its hover title), the cover (16px radius) with the record disc behind it, the title in Bricolage 24px/800, the artist, the progress bar, then previous, a 64px indigo play/pause button and next, with the queue button at the right. Loop, shuffle, add to playlist, sleep timer and more actions sit below.
- **Record peek** (`RecordStage` in `record-disc.tsx`): the vinyl disc (`#111111`, grooves `#2A2A2A`, indigo label) is out and spins 360 deg per 2.6 s while playing: it slides out to the right by 35% of the cover width over 450 ms (a CSS transition, also when it mounts during playback). Pausing stops the spin where it is and slides the disc back behind the cover; the page being hidden also stops the spin (`usePageVisible`). It spins only when playing and visible. The desktop bar cover has the same disc. Room for the peek follows the disc: paused, the full-player cover is centred and the desktop title sits next to the cover; while the disc is out the full-player cover shifts left by half the peek (so cover and disc stay centred) and the desktop stage gains a right margin. Reduced motion has no slide transition and no spin.
- **Play/pause morph** (`PlayPauseMorphButton`): when playback flips, the new icon scales 0.5 to 1 with a slight overshoot (280 ms) and one indigo ring pulses outward (scale 1 to 1.8, fading over 600 ms). Nothing animates on first render; reduced motion swaps the icon at once with no ring.
- **Progress bar** (`PlayerSeekSlider`, a `role="slider"`, value text "1:04 of 2:48"): drag the thumb (the seek is committed on release), tap a point on the track, or use the keys: arrows +-5 s, Page Up/Down +-30 s, Home/End. The track is 6 px on mobile (4 px at `md`), with an indigo fill, an always-visible 18px thumb on mobile (desktop: hover, focus or drag), a 44px-tall hit area, and elapsed and total time under it. Seeking goes through `seekToTime` in `audio-player.tsx`, the same guarded path as the desktop bar's native range input. Fill and thumb are at least 3:1 against `--progress-track` in both themes.

##### Music videos: presence and watching

A track can hold one music video ([music-videos.md](music-videos.md)). On track sound the player plays the track's audio and the video is a muted picture that follows it; on video sound the video is the player's heard source (below).

- **Presence**: the full player sheet and the desktop bar ask `GET /resources/track-video-presence?trackId=…` for the current track (`useTrackVideoPresence`, `app/features/track-video/video-presence.ts`): one small request per track, memoized for the session, never for lookahead tracks, never persisted. Offline there is no request and no Watch entry. `FullTrack` and the hydration payload carry no video flag (CONTEXT decision 70). Track detail reads `hasVideo` from its own loader.
- **Watch entries**: a "Watch video" pill on the sheet's cover puts the video in the cover's place (the record disc is hidden; "Show cover" brings it back); the desktop bar has a "Watch video" icon button that opens the video view. The mini player never shows a video.
- **Watching**: one watch session and one `<video>` element (`TrackVideoProvider`, mounted inside `AudioPlayerProvider`) for every surface. The element is created on the first Watch press and moved, not recreated, between Track detail, the sheet and the video view. It reads `audioElementRef` only and never controls the audio; the video code calls only `playTrack`, `pauseTrack` and `resumeTrack`. No seek is added to the context.
- **Video view**: a full-window dialog rendered by `AudioPlayer` with the chrome's own seek slider, Previous, Play/Pause and Next (`PlayerChromeProps`), so a seek from it takes the same path as the slider, also on a room speaker. Closing it never pauses, restarts or skips.

##### Heard source

What the listener hears is the player's **heard source** ([ADR-048](decisions/048-heard-source-external-master.md)): `heardSource` in the context is `"track"` (the `<audio>`) or `"video"` (a claimed video, the _external master_). Every track starts on `"track"`; the choice is never stored.

- **Claiming.** The video host calls `claimExternalMaster({ kind: "current", trackId, handle })` inside the listener's tap on the sound switch. The player (`useAudioPlayerExternalMaster`, `app/components/audio-player-external-master.ts`) pauses the audio, unmutes the handle and plays it only if the audio was playing. Refused (`null`, no handle method touched) on a room speaker or while room audio is still active, and for a track that is not the current one.
- **On video sound** play, pause, seek, volume and mute (chrome, keyboard, `pauseTrack` / `resumeTrack`), Media Session, the sleep timer and repeat one act on the handle; every seek bar and the lock screen show the handle's position and length. The audio is paused and untouched: no `currentTime`, `volume` or `play()` write, and its own events change nothing.
- **One completion path.** `completeTrack()` runs on audio `ended` and on the video's `ended`: `play_completed` if the pass has none, then Next once or stop at the end of the queue. The 50% rule reads the heard position over the heard length. Switching sound never starts a play; repeat one restarts the video with a new play id.
- **Hand-back.** `release(position)` silences the video, then makes one audio seek and resumes only if the video was playing. A position at or past the track's end (within 0.25 s) is not applied: it counts as the track ending. The host hands back when the listener chooses Track, when the last surface showing the picture goes away, and when the video fails.
- **Revoked by the player** on track change, close player, any new playback (playback-token bump) and before room-speaker playback.
- **Standalone.** A track with no playable audio is claimed with `kind: "standalone"` from Track detail: it never becomes the current track or enters the queue, the queue's track stays paused (track rows keep it paused), the bar and the lock screen show the watched track with Previous and Next disabled, the play is recorded against it, and its end, release or failure stops it without advancing.

#### 3. **Advanced Playback Modes**

**Loop Modes** (3 states, cycles through):

- **Off**: Normal playback, stops at end of queue
- **All**: Loops entire queue continuously
- **One**: Loops the current track indefinitely
  - Visual indicator: Button shows active state with "1" badge when looping one track

**Shuffle Mode**:

- Permutes spine play order using Fisher-Yates shuffle
- Visual indicator: Button highlights when active
- When toggled on mid-playback, reshuffles spine order from the current position onward (Up Next untouched)
- Works seamlessly with loop modes

#### 4. **Track Information Display**

- **Thumbnail**: Album art or placeholder icon if no cover available
- **Track Title**: Prominently displayed
- **Artist Name**: Shown below title
- **Consistent Placeholders**: Standardized icon for tracks without album art across the entire application

#### 5. **Smart Audio File Selection**

- Automatically selects the best available audio format
- Priority order: FLAC → WAV → MP3 → M4A → OGG → AAC → WebM → first available
- Ensures highest quality playback when multiple formats are available

#### 6. **Audio URL loading (production & local dev)**

- The player fetches `/resources/audio/:trackId` and receives a JSON `{ url }` (presigned Tigris URL in production; local stream URL in dev)
- Auto-play only runs after the URL for the **current** track has loaded (avoids races when skipping tracks)
- Navigation (next, previous, click another track) updates the current track immediately and keeps playback going when possible

---

## Queue System

### What It Is

The queue is a **three-zone**, context-aware playback model that scales from small playlists to massive libraries (5,000–15,000+ tracks). Instead of loading full track payloads for every row up front, the system loads a lightweight **spine** in one request and **hydrates** full playback data only for tracks about to play.

```
[ Now playing ] → [ Up Next (manual) ] → [ Spine (library or playlist) ]
```

### Key Concepts

#### 1. **Context-Aware Spine**

The spine is the ordered list of playable tracks for the active play context:

**Library Context**:

- When a user clicks play from their music library (or **Play library** on home)
- Spine loads all **playable** tracks from the user's library (tracks with at least one archived audio file)
- Metadata-only library entries (no audio files) are excluded
- Maintains library order among playable tracks

**Playlist Context**:

- When a user clicks play from a specific playlist
- Spine loads all **playable** tracks from that playlist
- Metadata-only playlist entries are excluded
- Maintains the playlist's track order among playable tracks

**Key Behavior**: The spine resets when switching contexts (library ↔ playlist). Up Next is cleared on a fresh play from a new context.

**API**: `GET /api/queue-spine?context=library&hasAudio=1` or `GET /api/queue-spine?context=playlist&playlistId=…`. Returns `{ tracks: QueueTrack[], total: number }` where each `QueueTrack` has `id`, `title`, and an `artist` object (`{ id, name }`) only.

#### 2. **Up Next (Manual Zone)**

User-injected tracks live in **Up Next** — an in-memory zone between now playing and the spine:

- **Not persisted** across sessions
- Drained **before** the spine advances on **Next**
- Visible as its own section in the queue sheet
- Supports duplicate tracks (identified by position)

#### 3. **Hydration (Lazy Full-Track Load)**

Full playback payloads (`FullTrack`: audioFiles, coverImage, duration) are fetched on demand:

- **When**: Before playing a track and for a small **lookahead** (current + next four tracks)
- **API**: `GET /api/tracks/playback?ids=…` (batch, max ~20 IDs)
- **Cache**: In-memory `PlaybackHydrationCache` in the provider; stubs (`duration: null`, empty `audioFiles`) until hydrated
- **UI**: Queue sheet and player show title/artist immediately; cover and duration fill in as hydration completes

This replaces the previous paginated `fields=full` fetch of every track on play.

#### 4. **Queue Loading & Navigation**

**On play (warm start)**:

1. Selected track begins playing immediately (using already-known or stub data)
2. Spine loads in the background (single request)
3. Provider hydrates current track + lookahead
4. An epoch guard cancels stale spine fetches if the user switches context mid-load

**Playback order on Next**:

1. Drain **Up Next** front (most recent **Play next** first)
2. Advance **spine pointer** (linear index or shuffled order)
3. **Loop all** wraps to the start of the spine; **loop one** replays current

**Previous** walks backward through spine play order (not into Up Next).

**Virtual Scrolling** (queue sheet):

- **Up Next**: virtual list when 20+ items
- **From Library / From Playlist**: always virtualized for large spines
- Only visible tracks are rendered in the DOM

#### 5. **Queue Actions (Cold vs Warm)**

Three per-track and bulk actions. Behavior depends on whether the player is already active (**warm**) or nothing is playing (**cold**):

| Action             | Warm (player active)                                                                    | Cold (nothing playing)                                           |
| ------------------ | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Play next**      | Insert at **front** of Up Next (most recent first); does not interrupt current playback | Cue track as **current (paused)**; open player; **no auto-play** |
| **Add to up next** | Append to **end** of Up Next                                                            | Queue in Up Next; open player; **no auto-play**                  |
| **Add to queue**   | Append to **true end** (after entire spine)                                             | Queue at true end; open player; **no auto-play**                 |

- All three actions appear on library and user-playlist track row menus (playable tracks only)
- Bulk UI on the user-playlist page and the album page (`/albums/:albumId`) exposes all three behind a confirmation dialog; default / primary for "add whole playlist" or "add whole album" is **Add to up next**. Tracks without audio are skipped and counted in the toast
- Bulk **Play next** keeps the selection's order. Warm: the selection lands at the front of Up Next, in order. Cold: the first track is cued as current (paused) and the rest follow it in Up Next, in order (`playNextTracks` in the provider)
- Success toasts confirm the action; menu clicks do not trigger row click-to-play

#### 6. **Queue Management**

**View Queue**:

- Click the queue button (list icon) in the audio player
- Opens a bottom sheet with three sections (see [Queue Sheet UI](#queue-sheet-ui))
- Title summarizes counts, e.g. `Queue (2 up next · 14,832 from library)`
- Highlights the current track in the **Now playing** section

**Remove Tracks**:

- Each track in Up Next and the spine has a remove button
- Supports duplicate tracks (same track can appear multiple times)
- If the current track is removed, automatically plays the next available track

**Track Identification**:

- Tracks are identified by both ID and position within their zone
- Ensures accurate removal and navigation with duplicates

#### 7. **Queue Navigation**

**Next Track**:

- Drains Up Next first, then advances the spine
- Respects loop and shuffle modes
- If at end of spine:
  - Loop Off: Stops playback
  - Loop All: Wraps to first spine track
  - Loop One: Replays current track

**Previous Track**:

- Goes back one step in spine play order
- Respects loop modes
- If at beginning of spine:
  - Loop Off: Does nothing
  - Loop All: Wraps to last spine track
  - Loop One: Replays current track

**Shuffle Mode**:

- Builds a Fisher-Yates permutation of spine indices when enabled
- Next/previous walk the shuffled index list; hydrate full track before play
- Toggling shuffle **on** mid-playback reshuffles from the current position onward; Up Next is untouched
- Toggling shuffle **off** restores linear spine order while keeping the current track

**Loop Modes**:

- **Loop Off**: Normal sequential playback, stops at end
- **Loop All**: Continuous playback, wraps spine when reaching end
- **Loop One**: Repeats current track indefinitely

---

## User Flows

### Flow 1: Playing from Library

1. User browses their music library
2. User clicks "Play" on any track
3. **System Behavior**:
   - Audio player appears at bottom
   - Selected track begins playing immediately
   - Spine resets (if previously had different context)
   - Library spine loads in one request (`GET /api/queue-spine`)
   - Current track + lookahead hydrate via `GET /api/tracks/playback`
4. User can:
   - Navigate through the library using next/previous (Up Next drained first)
   - Open queue sheet to see Now playing, Up Next, and From Library sections
   - Remove tracks from Up Next or upcoming spine
   - Use shuffle/loop modes
   - **Play next**, **Add to up next**, or **Add to queue** from track menus

### Flow 2: Playing from Playlist

1. User opens a playlist
2. User clicks "Play" on any track in the playlist
3. **System Behavior**:
   - Audio player appears at bottom
   - Selected track begins playing immediately
   - Spine resets (if previously had different context)
   - Playlist spine loads in one request
   - Hydration runs for current + lookahead
4. User can:
   - Navigate through the playlist using next/previous
   - Open queue sheet (sections: Now playing, Up Next, From Playlist)
   - Remove tracks, use shuffle/loop modes
   - Bulk-add the playlist via Play next / Add to up next / Add to queue

### Flow 3: Switching Contexts

1. User is playing from library (spine has library tracks)
2. User opens a playlist and clicks "Play"
3. **System Behavior**:
   - Queue state resets (Up Next cleared, spine replaced)
   - New track begins playing immediately
   - New playlist spine loads in the background

### Flow 4: Cold Queue Action (Nothing Playing)

1. User opens library or playlist without active playback
2. User chooses **Add to up next** (or **Play next** / **Add to queue**) from a track menu
3. **System Behavior**:
   - Player opens
   - Track is queued in Up Next or at spine end (or cued as current for **Play next**)
   - **No auto-play** — user presses play when ready

### Flow 5: Warm Queue Action (Player Active)

1. User is listening to track A
2. User chooses **Play next** on track B from a track menu
3. **System Behavior**:
   - Track B inserts at the front of Up Next
   - Track A continues playing uninterrupted
   - On **Next**, track B plays before the spine resumes

### Flow 6: Queue Management

1. User has queue sheet open
2. User scrolls through Up Next or From Library / From Playlist (virtual scrolling)
3. User clicks remove on a track
4. **System Behavior**:
   - Track is removed from its zone
   - If removed track was current: automatically plays next track
   - If removed track was before current spine position: pointer adjusts
   - Queue updates immediately

---

## Visual Design & User Experience

### Audio Player UI

**Layout** (Left to Right):

1. **Left Section**: Track thumbnail + title/artist
2. **Center Section**: Playback controls + progress bar
3. **Right Section**: Queue button + loop + shuffle + download + close

**Visual States**:

- **Loop Button**:
  - Off: Muted gray, hover effect
  - All: Primary color with background highlight
  - One: Primary color with background highlight + "1" badge
- **Shuffle Button**:
  - Off: Muted gray, hover effect
  - On: Primary color with background highlight
- **Play/Pause Button**:
  - Large, prominent, always visible
  - Icon changes based on playback state

### PlayerNowPlayingSheet UI (Mobile)

On mobile, the expanded now-playing view is a bottom sheet sized to its content (at most 85dvh) (`PlayerNowPlayingSheet`, in `app/routes/audio-player.tsx`). It shares the same top/center layout as the desktop bar but replaces the single action row with a two-tier action system:

**Bottom Action Row** (5 buttons):

- **Loop** (3-state cycle: Off → All → One)
- **Shuffle** (toggle)
- **Add to Playlist** — opens `AddToPlaylistMenu`. The menu self-fetches the user's playlists from `GET /resources/playlists` when opened (no playlist data passed through the player component tree). Supports inline creation of a new playlist via `POST /resources/create-playlist-with-track` and adding to an existing playlist via `POST /resources/add-track-to-playlist`.
- **Sleep Timer** — sets a timer to stop playback (see [Sleep timer](#sleep-timer))
- **…** (overflow) — opens a secondary bottom sheet

**Overflow Sheet** (opened by the "…" button):

- **Download** — triggers browser download of the current track via `/resources/audio/:trackId?stream=1`
- **Play Next** — inserts at the front of Up Next (does not interrupt current playback)
- **Add to Up Next** — appends to the end of Up Next
- **Add to Queue** — appends to the true end of the queue (after the spine)
- **Track Details** — opens a `TrackDetailsDialog` modal. Track metadata (service name, source URL, added date, duration, genre, album) is fetched on-demand from `GET /resources/track-details?trackId=...` when the dialog opens. The `FullTrack` data model is not enriched — the dialog fetches its own data so the player stays lightweight.

The desktop bar keeps the one-row layout (its cover has the record disc behind it, as in the full player) with `TrackListItem` dropdown menus for playlist and queue actions.

### Sleep timer

`SleepTimerControl` (`app/components/sleep-timer-control.tsx`) is the same menu in the Now playing sheet and the desktop bar. Rules live in `app/utils/sleep-timer.ts`; the timer itself is component state in `useAudioPlayerSleepTimer` (no persistence, gone on reload).

- **Start**: presets 15, 30, 45 and 60 minutes, or a custom whole number of minutes from 1 to 720 typed in "Custom minutes" and confirmed with Start. An empty entry, or anything that is not a whole number in range (0, negatives, fractions, text, 721+), shows a message under the field and starts nothing. A toast confirms "Playback will stop in N minutes" ("1 minute" when singular). The menu stays open after starting.
- **Display**: the button shows time left as `m:ss`, or `h:mm:ss` once it is an hour or more (60 minutes reads `1:00:00`). While a timer runs, the open menu shows "{time} left · Stops at {local time}" and Cancel timer.
- **Expiry**: in a party room the speaker requests a room pause; on video sound the heard video is paused; otherwise the audio pauses. A "Sleep timer ended" toast follows.
- The menu is portaled at `z-[110]` (above the toast viewport) with inline `pointer-events: auto` so taps work while the Now playing sheet holds `pointer-events: none` on `body`.

### Queue Sheet UI

The queue opens as a bottom sheet (80% viewport height) with **three sections**:

1. **Now playing** — highlighted current track with remove action
2. **Up Next** — manual zone; plain list below 20 items, virtual list at 20+
3. **From Library** or **From Playlist** — upcoming spine tracks (virtual list); heading depends on play context

**Header title** summarizes zone counts, e.g.:

- `Queue (2 up next · 14,832 from library)`
- `Queue (500 from playlist)` when Up Next is empty

**Track Items** (all sections):

- Thumbnail (or placeholder icon; fills in after hydration)
- Title and artist (available immediately from spine)
- Remove button (trash icon)
- Current track in **Now playing**:
  - Background color highlight
  - Left border accent
  - Play icon badge on thumbnail

**Empty state**: "Queue is Empty" when no current track, Up Next, or spine.

**Performance**:

- Spine section virtualizes regardless of size
- Up Next virtualizes at 20+ items
- Smooth scrolling through thousands of spine tracks

---

## Technical Performance Features

### 1. **Spine + hydration (replaces paginated full fetch)**

- **Spine**: one `GET /api/queue-spine` response with minimal `QueueTrack[]` — no pagination
- **Hydration**: batch `GET /api/tracks/playback` for current + four-track lookahead
- Playlist/library fetch uses an epoch guard so stale responses are ignored after context switches
- See [ADR-015](./decisions/015-queue-spine-architecture.md) and `docs/specs/queue-spine-system.md`

### 2. **Presigned URL playback**

- Audio `src` is set only after the server returns the stream URL for the current track
- Prevents auto-play from firing on a previous track's URL during fast navigation (React `useEffect` cleanup / ignore-flag pattern)

### 3. **Virtual Scrolling**

- Spine section always virtualized; Up Next virtualizes at 20+ items
- Renders only visible items
- Handles unlimited spine counts
- Minimal DOM footprint

---

## Offline playback (PWA)

When the user has no network (`navigator.onLine === false`) or loader fetches fail, the player and queue use **device-local storage** (`app/features/offline-storage/`) instead of presigned Tigris URLs.

### Playback source selection

1. **Online** — `playTrack` / `playLibrary` / `playUserPlaylist` fetch playable tracks from the server, then set `src` from `/resources/audio/:trackId` (presigned stream).
2. **Offline** — Same entry points call `fetchOfflineTracks` / `listPinned()` and build blob URLs from OPFS bytes. Correct MIME types come from stored `audioFormat` metadata.

The unified `offlineClientMiddleware` (`app/middleware/offline-client.middleware.client.ts`) handles route data the same way: check offline first, then substitute stub data from `OFFLINE_ROUTE_POLICIES` when fetches fail.

### Queue auto-cache

While online and the player is visible, the provider caches the **current track and the next three** queue tracks via `storage.cacheQueueTrack()`. These are queue-cached (LRU-eligible), not pinned. Failures are logged and do not block playback.

### Download button

The player and track pages trigger downloads through `triggerBrowserDownload()` (`app/utils/download.ts`):

- Fetches same-origin `/resources/audio/:trackId?stream=1` as a blob
- Desktop/Android: programmatic `<a download>` click
- iOS: `navigator.share({ files })` when supported

Pinned downloads persist until removed; they appear in `/downloads` and offline `/library` (UI label: _Downloaded_). Queue-cached-only tracks appear on `/downloads` but not in offline `/library` (UI label: _Auto-cached_). The Downloads page can promote all auto-cached tracks to downloads in one action without re-fetching audio.

### Error UX

When offline playback fails (missing file, corrupt blob), the audio player shows an error bar with a short message instead of failing silently.

See [ADR-013](./decisions/013-pwa.md) and `docs/CONTEXT.md` (decisions #43–#58) for storage policy and route scope.

---

## Edge Cases & Special Behaviors

### Duplicate Tracks

- Same track can appear multiple times in queue
- Each instance is tracked by position
- Removal affects only the specific instance
- Navigation works correctly with duplicates

### Empty Queue

- Shows empty state message
- Disables navigation buttons
- Prevents playback errors

### Track Without Audio Files

- Player doesn't appear if no audio available
- Graceful handling of missing files
- User sees appropriate feedback

### Browser Autoplay Restrictions

- Respects browser autoplay policies (`play()` returns a Promise; may reject with `NotAllowedError`)
- Requires user interaction for initial play in many browsers
- Handles autoplay prevention gracefully (play button remains available)
- Play button works immediately after user interaction

### Large Library Performance

- Designed for 5,000–15,000+ track libraries
- Playback starts after one spine request + a small hydration batch (not N paginated full-track pages)
- Queue sheet scrolls smoothly via virtual lists
- No performance degradation from loading full `audioFiles` for every library track up front

---

## User Benefits

1. **Seamless Experience**: Play from anywhere; spine manages context automatically
2. **Fast start**: Playback begins on the selected track while the spine loads in one request
3. **Manual control**: Three queue actions (Play next, Add to up next, Add to queue) with clear cold/warm behavior
4. **Visual Clarity**: Three-zone queue sheet; clear indicators for current track, loop/shuffle states
5. **Scales to large libraries**: Spine + hydration avoids loading full payloads for tracks you never reach
6. **Flexible Playback**: Fisher-Yates shuffle with reshuffle-on-toggle, multiple loop modes, easy track removal

---

## Future Enhancement Opportunities

1. **Queue Persistence**: Save queue state (including Up Next) across sessions
2. **Spine Reordering**: Drag-and-drop to reorder spine tracks
3. **Queue History**: View recently played tracks
4. **Smart Queue**: AI-suggested next tracks
5. **Queue Sharing**: Share queue with other users
6. **Queue Export**: Export queue as playlist
7. **Cross-Device Sync**: Continue playback on different devices

---

## Summary

The audio player and queue system provide a modern, efficient music playback experience built on a **three-zone model** (Now playing → Up Next → Spine). A lightweight spine fetch plus lazy hydration keeps playback fast even for libraries with tens of thousands of tracks, while Up Next gives users explicit control over what plays next. The queue sheet surfaces all three zones clearly, and Fisher-Yates shuffle with reshuffle-on-toggle preserves predictable navigation. See `docs/CONTEXT.md` (glossary) and [ADR-015](./decisions/015-queue-spine-architecture.md) for architecture details.
