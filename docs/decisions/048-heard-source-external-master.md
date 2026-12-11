# ADR-048: The heard source — a video as the player's external master

## Status

Accepted

**Tracking:** [#736](https://github.com/Seven74AI/music-library/issues/736) (epic [#727](https://github.com/Seven74AI/music-library/issues/727))

**Date:** 2026-12-11

**Extends:** [ADR-040](./040-audio-player-provider-single-hook.md) — an external master is a source of the same state machine, not a second one.

**Design record:** [architecture](../specs/music-videos/architecture.md) decisions `AD-4` to `AD-8`, invariants `I-1` to `I-10`.

## Context

A track can have a music video. On **track sound** (story 1, [#735](https://github.com/Seven74AI/music-library/issues/735)) the video is a muted, read-only follower of the player's `<audio>` clock. Story 2 lets the listener hear the video's own sound instead (**video sound**), and lets a listener watch a track with no playable audio at all.

`AudioPlayer` already owns everything tied to what is heard: end of track and queue advance, `play_started` / `play_completed` and the 50% rule, Media Session, repeat one, the sleep timer, volume and mute. The closed PR #728 drove the video's sound from the outside by seeking the paused `<audio>` to follow the video; the paused audio became a shadow clock and fired `ended`, the 50% rule and Media Session from the silent side.

## Decision

- **The player has a heard source.** `heardSource` is `"track"` or `"video"` in `AudioPlayerContextType`. Every track starts on `"track"`; the choice is never stored (not in the watch session, not persisted). It is the one source of truth.
- **A video becomes master only through `claimExternalMaster(claim)`** (context). The claim carries a `HeardSourceHandle` (`play`, `pause`, `seek`, `setVolume`, `position`, `duration`, `paused`) that the video host builds over its one `<video>`. The call is synchronous, inside the listener's tap: the player pauses the audio, unmutes the handle, then plays it only if the audio was playing. It returns an `ExternalMasterSession` (`notify(event)`, `release(position)`) or `null` when refused.
- **While a claim is active the player drives the handle** for every transport command (chrome, keyboard, Media Session, `pauseTrack` / `resumeTrack`, sleep timer, volume, mute, repeat one) and reads position, duration, playing and buffering from it (`notify`). Nothing writes `audio.currentTime` or `audio.volume` or calls `audio.play()`, and the audio's own listeners change nothing (I-1).
- **One completion path.** `completeTrack()` in the player is reached from audio `ended` on track sound and from `notify("ended")` on video sound. It records `play_completed` if this pass has none, then calls `onNext` once or stops at the end of the queue. Switching sound never starts a play; repeat one on video sound restarts the handle with a new play id (AD-5).
- **Hand-back is one seek.** `release(t)` silences the handle (pause, mute), then makes one audio seek to `t` and resumes the audio only if the video was playing. A `t` at or past the track's end (`t >= duration - 0.25 s`, using the audio's duration or the catalog duration) is never applied: it runs the completion path (AD-6).
- **The player revokes** a claim itself on track change, close player, any new playback (playback-token bump) and before room-speaker playback starts. Revoking pauses and mutes the handle, calls the claim's `onRevoked`, and ignores later `notify` and `release` on that session.
- **A room never has an external master** (AD-7). `claimExternalMaster` returns `null`, touching no handle method, while this device is a room speaker or room audio is still active. The sound switch is not rendered for anyone seated in a room; the refusal is the backstop.
- **Standalone watching** (AD-8). A track with no playable audio is claimed with `kind: "standalone"`. It never becomes the current track and never enters the queue: the queue's track stays paused where it was (the provider keeps reporting it as paused), the player bar and Media Session show the watched track, Previous and Next are disabled, the play is recorded against that track, and the player never calls `onNext`. Its end, release or failure stops it; any new playback revokes it.
- **The provider adds only the bridge.** `claimExternalMasterRef` and `revokeExternalMasterRef` (filled by the player, as `pausePlaybackRef` is) and the two context members. The logic lives in the player as `useAudioPlayerExternalMaster` beside the media-session and sleep-timer hooks. No seek is added to the context.

## Rejected alternatives

| Option                                                        | Why not                                                                                                     |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Context `seekToTime`; the video seeks the paused audio (#728) | The paused audio becomes a shadow clock: `ended`, the 50% rule and Media Session fire from the silent side. |
| Context seek plus an "ignore `ended` while video sound" flag  | Patches one symptom; loop, sleep timer, lock screen and the no-audio track still have no owner.             |
| The video owns its own end, play events and Media Session     | Two implementations of each rule and two writers of `navigator.mediaSession`.                               |
| Swap the player's `<audio>` source for the video file         | Changes the offline blob, media-error recovery and room audio paths for every track.                        |
| One `<video>` per surface with a position handoff             | Reproduces PR #728's surface failures and downloads the file again on every surface change.                 |
| A second provider or hook for video sound                     | Splits ADR-040's state machine; end of track, play events and queue advance would have two owners.          |

## Consequences

- `AudioPlayer` stays the single owner of end-of-track, queue advance, play events, Media Session, loop, sleep timer and volume; only its source changes.
- The video host (`TrackVideoProvider`) never decides that a track ended; it only forwards element events and hands back when the last surface showing the picture closes or the video fails.
- With no claim ever made the player behaves exactly as before (I-7).
- Whether a phone pauses a `<video>` with sound when the screen locks is a browser matter: the pause is accepted, and lock-screen play resumes the video when the browser allows.
