# Music videos

A track can hold one music video (`TrackVideoFile`, the same video karaoke uses). A listener can watch it in time with the track (**track sound**, story 1 of [epic #727](https://github.com/Seven74AI/music-library/issues/727), [#735](https://github.com/Seven74AI/music-library/issues/735)) and switch to hearing the video's own sound (**video sound**, story 2, [#736](https://github.com/Seven74AI/music-library/issues/736)). The design record is in [`docs/specs/music-videos/`](specs/music-videos/README.md): the UX contract (`MV-n`) and the architecture (`AD-n`, invariants `I-n`).

## What a listener sees

A track with no video looks exactly as it always has: no section, no button, no placeholder. Offline, every track looks as if it has no video.

| Surface                  | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Track detail › **Video** | A 16:9 frame with the poster and a play button, "Watch the video for {title}". Pressing it does what the page's Play does (plays the track from the start when it is not current, resumes it when paused, leaves it alone when playing), then the picture joins in place. While watching: tap the picture to pause or resume, **Close video** (top right), **Full screen** (bottom right, once the track is current). Phone: after Your history. From 768 px: first in the main column, above Lyrics. A track the listener cannot play (no audio, or no access) shows it too, outside a Party Room, and is watched on video sound only. |
| Full player sheet        | A **Watch video** pill on the cover's bottom-right corner. Pressing it swaps the cover (and its record disc) for the video frame, with **Show cover** and **Full screen**. Closing the sheet keeps watching for that track: reopening shows the video again.                                                                                                                                                                                                                                                                                                                                                                            |
| Mini player              | Never a video.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Desktop bar              | A **Watch video** icon button before the volume control; it opens the video view.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Video view**           | A full-window dialog "Video: {title}" over everything, showing the current track's video letterboxed, with title and artist, **Close**, the seek slider, Previous, Play/Pause and Next. Controls hide after 3 s without input while playing (never while paused, loading, failed or while keyboard focus is inside them); tapping the picture shows or hides them. Close, Escape or back close it and focus returns to the control that opened it.                                                                                                                                                                                      |

**The poster** is the track's cover at full frame height over a blurred, dimmed copy of itself. It shows before the picture loads, on a surface covered by another one, when the video is shorter than the track and has ended (no button, no message; seeking back brings the picture back), and in the video view for a track with no video.

**Loading and failure.** While loading, the poster stays under a ring spinner ("Loading video…" for screen readers); transport responds at once. If the video cannot load the frame says "Couldn't load the video." with **Try again** (reloads and joins at the track's position) and the song plays on.

**Across tracks.** Watching carries to the next track only while a video is on screen: the sheet showing it (when the next track has a video) or the video view (always; a next track with no video shows its poster with no play button). Otherwise it ends at the track change and nothing of the next video loads. Track detail's frame returns to the poster when another track becomes current.

## Track sound rules

- The track's `<audio>` is the only clock. The video is always muted, inline, with no native controls, picture-in-picture or remote playback, and is not a tab stop.
- The video follows the clock read-only: it is corrected only past 0.3 s of drift, paused and played with the audio (`followAudioClock`). A seek before the video's metadata has loaded is applied on `loadedmetadata`, so a picture never starts at 0.
- Video code never writes to the `<audio>` and calls only `playTrack`, `pauseTrack` and `resumeTrack`. The video view's controls are the player's own handlers. Play events, the lock screen, the sleep timer and queue advance behave as for a track with no video.
- A Party Room speaker watches the same way: the poster's press is the same room-routed Play, and the video is silent.

## Video sound

The **sound switch** ("Sound": **Track** / **Video**, a radiogroup with "Track sound" and "Video sound") shows under the frame on Track detail, under the frame in the full player sheet (above the title) and in the video view's controls, only while that surface shows the picture. Never in the mini player or the desktop bar, never in a Party Room (seated as speaker or guest). Every track starts on Track; the choice is never stored.

- **Choosing Video** hands the one `<video>` to the player as its heard source ([ADR-048](decisions/048-heard-source-external-master.md)): inside the tap, the host aligns the picture to the song if they drifted, then calls `claimExternalMaster`. The player pauses the audio, unmutes the video and plays it if the song was playing. Announced "Playing video sound." The follower stops; the element's events are forwarded to the player.
- **On video sound** play, pause, the seek bars, volume and mute, the lock screen, the sleep timer and repeat one act on the video, and every seek bar shows the video's length and position. The video's end advances the queue (a video longer than the track plays to its own end; a shorter one ends the track early). If the phone pauses the video, the pause is accepted.
- **Back to Track**: the song resumes where the video was ("Playing track sound."). The host hands back the same way when the last surface showing the picture goes away (Close video, Show cover, the sheet closed, the video view closed, leaving Track detail) and when the video fails (toast "Couldn't play the video. Back to track sound."). A hand-back at or past the track's end counts as the track ending. Moving between surfaces is not leaving: same element, still video sound.
- **States**: disabled while the video loads ("The video is still loading."); not shown when it failed; Video disabled once the video has ended on track sound ("The video has ended.").
- **No playable audio** (Track detail, outside a Party Room): the page's Play stays disabled. The poster's press creates and plays the video in the tap and claims it as a standalone master: Track is disabled in the switch, the queue stays paused where it was and is not added to, the player bar shows the watched track (Previous and Next disabled), and the play is recorded against it. Closing it, its end or a failure stops it; nothing else plays. Any new playback ends it.
- **Seeks before metadata**: a seek the player asks for before the video's metadata has loaded is queued and applied on `loadedmetadata`; the handle reports the queued position meanwhile, never 0.

## Presence

`GET /resources/track-video-presence?trackId=…` (signed in, `Cache-Control: private, no-store`) answers `{ hasVideo }`; an unknown track has none. The player chrome asks it for the current track only, through `useTrackVideoPresence` (memoized per track for the session, one request in flight, failures not remembered, nothing offline). `invalidateTrackVideoPresence(trackId)` forgets a track's answer after a curator changes its video. Track detail takes `hasVideo` from its own loader. `FullTrack` is not enriched ([CONTEXT](CONTEXT.md) decisions 61 and 70).

## One element

There is one watch session and one `<video>` for every surface (`TrackVideoProvider`, mounted once inside `AudioPlayerProvider`). The element is created on the first Watch press (no `<video>` and no request for the file before that), placed in the top-most open surface's slot, moved between surfaces without being recreated, and dropped with its source cleared when the last surface closes. "The listener left the video" means exactly that the watch session reducer returned no session; it is never inferred from a component unmounting.

## Files

| File                                                     | Role                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| `app/routes/resources+/track-video-presence.tsx`         | Presence route (loader only)                                 |
| `app/features/track-video/video-presence.ts`             | `useTrackVideoPresence`, `invalidateTrackVideoPresence`      |
| `app/features/track-video/watch-session.ts`              | `watchReducer`: surfaces, status, track changes              |
| `app/features/track-video/follow-audio.ts`               | `followAudioClock`: the read-only follower                   |
| `app/components/track-video/track-video-provider.tsx`    | The host: session, the one element, slots, the follower loop |
| `app/components/track-video/video-frame.tsx`             | The 16:9 frame: poster, slot, spinner, failure               |
| `app/components/track-video/track-video-section.tsx`     | Track detail › Video                                         |
| `app/components/track-video/track-video-view.tsx`        | The video view, rendered by `AudioPlayer`                    |
| `app/components/track-video/sound-switch.tsx`            | The sound switch                                             |
| `app/components/track-video/track-video-room-bridge.tsx` | Tells the host the device is seated in a Party Room          |
| `app/components/audio-player-heard-source.ts`            | Heard-source seam types and hand-back rule                   |
| `app/components/audio-player-external-master.ts`         | The external master inside the player                        |
| `app/components/player-chrome.tsx`                       | Sheet pill and frame, desktop bar button                     |
| `app/routes/resources+/video.$trackId.tsx`               | Serves the file (Range)                                      |

Not yet: curators attaching, replacing and removing videos in the track editor (story 3, [#737](https://github.com/Seven74AI/music-library/issues/737)).
