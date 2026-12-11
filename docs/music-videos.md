# Music videos

How a track's music video behaves. Source of truth for agents and humans: tickets describe a change, this doc describes the result. Any change that alters a behaviour described here updates this doc in the same pull request.

Related: [GitHub issue #727](https://github.com/Seven74AI/music-library/issues/727). Karaoke uses the same video; see [karaoke-editor.md](./karaoke-editor.md).

---

## Data

- A track has **at most one video** (`TrackVideoFile`, one row per track, H.264 + AAC MP4). No schema of its own for "music video": it is the same row karaoke versions point at (`TrackKaraokeVersion.videoFileId`).
- It is served by `/resources/video/:trackId` (any signed-in user; Range requests). The room-gated `/resources/rooms/video/:trackId` is for karaoke rooms only.
- Videos are not cached offline.

## Who can change it

Only **curators and admins** (`requireCuratorOrAdmin`). Signed out → login redirect; a signed-in non-curator → 403 before anything is parsed, downloaded or stored. This applies to every route below and to the karaoke editor's Add/Replace video.

| Action                               | Route                                                                             | Notes                                                                                                                                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upload a file                        | `POST /api/upload-video` (`trackId`, `videoFile`, optional `versionId`)           | Streamed to a temp file under `VIDEO_UPLOAD_MAX_BYTES`, transcoded only if non-compliant. 400 bad input, 404 unknown track, 413 too large.                                                                           |
| Attach from YouTube (track editor)   | `POST /resources/tracks/:trackId/attach-video-youtube` (`url`)                    | Canonical `https://www.youtube.com/watch?v=…` only (same SSRF check as the audio archive). 400 bad URL, 404 unknown track, 429 one attach at a time per user, 502 fetch failed ("upload the file instead").          |
| Attach from YouTube (karaoke editor) | `POST /resources/karaoke/attach-youtube` (`trackId`, `url`, optional `versionId`) | Same handler (`app/features/track-video/attach-youtube.server.ts`); `versionId` adds the karaoke version gate.                                                                                                       |
| Remove                               | `POST /resources/tracks/:trackId/remove-video`                                    | Deletes the row, then the stored object by the row's own `objectKey` once nothing references it. 404 when the track has no video. Karaoke versions that pointed at it lose their video (they can no longer be sung). |

Replacing a video keeps the row's id, so every karaoke version pointing at it plays the new one.

## Track editor: Video tab

The curator track editor (`TrackDetailsDialog`) has a fifth tab, **Video** (`app/components/track-details-dialog/video-tab.tsx`):

- State: "No video", or "Video attached · MP4 · 12.3 MB" with the file name under it when there is one.
- **Upload video** (`video/*` file input; "Replace with a file" when one is attached): uploads straight away with a progress bar ("Uploading video… 40%").
- **YouTube URL** + **Attach**.
- **Use this track's YouTube video**: only when the track's own `serviceUrl` is a canonical YouTube watch URL. The track-details loader checks it on the server and sends `youtubeVideoUrl` (an empty or non-YouTube `serviceUrl` gives none).
- **Remove video**: only when one is attached.
- While working, a status (`role="status"`) says what is happening and every control is disabled; a failure shows as an alert (`role="alert"`). On success the tab says so and the track details reload.

## Watching

`TrackVideoPlayer` (`app/components/track-video-player.tsx`) is the one player, used in three places:

- **Track page** (`/library/:trackId`): a "Music video" section between the header and the columns, only when the track has a video. Without one the page is unchanged.
- **Now-playing sheet** (mobile): the video replaces the cover and record when the current track has one.
- **Desktop player bar**: **Watch video** (only when the current track has one) opens the fullscreen view.

Whether the current track has a video: the playback batch (`/api/tracks/playback`) selects `videoFile`; producers that do not select it leave it `undefined`, and `useTrackVideoPresence` then looks it up once per track id. Queue stubs and offline tracks say "no video".

### Synced to the player (current track)

- **Track audio** (default on every track load): the video is muted and follows the player's audio clock (resynced past 0.3 s drift, holds its last frame when shorter than the song, mirrors play/pause).
- **Video sound** (toggle, `aria-pressed`): pauses the track, starts the video at the track's position with its own sound and native controls. While it plays, the video's position moves the track's position (`seekToTime`), never closer than 0.25 s to the track's end: a video longer than the song (or scrubbed to its end) never ends the track or advances the queue. Pressing it again hands back at the video's position and resumes the track if the video was playing. Pressing play in the player bar also goes back to track audio.
- The toggle is in memory only, resets when the current track changes, and is disabled while this device is a room speaker (the room host controls playback).
- Only the instance whose toggle was pressed plays sound; other mounted instances stay muted.
- The player never writes to the audio element: it reads `currentTime`/`paused` and changes playback only through the player context (`seekToTime`, `pauseTrack`, `resumeTrack`).

### Not the current track (track page)

A plain video with native controls. Playing it pauses the current track so two sounds never overlap. While this device is a room speaker it stays muted (unmuting from its controls is undone) and the room keeps playing.

### Fullscreen

**Fullscreen** under a video (or **Watch video**) opens a full-window view (black, title and artist, **Close**; Escape closes; focus moves to Close and returns on close). While it is open, other instances of that track's video show the cover. From the now-playing sheet the sheet closes first. In track-audio mode the view has its own transport (the modal makes the player bar unreachable): **Play**/**Pause**, a **Seek** slider with the time, and **Previous track**/**Next track**, all through the player context; skipping is disabled while this device is a room speaker. With **Video sound** on, the video's native controls replace it, and the sound moves to the fullscreen player at the same position (the track stays paused); closing fullscreen hands it back to the track, as the toggle does. The view for the current track is hosted by the player (`PlayerVideoFullscreen` in `player-chrome.tsx`); the track page hosts it for a track that is not current. An open view stays open when its track becomes the current one (the player takes it over); leaving the track page closes a view the page hosts.

### Errors

A video that fails to load falls back to the track's cover.
