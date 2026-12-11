---
title: "Music videos: video presence and the heard-source seam"
template: arch-epic
label: "Epic Technical Design"
version: 1.0.0
category: delivery
status: draft
created: 2026-12-11
updated: 2026-12-11
sources:
  - https://github.com/Seven74AI/music-library/issues/727
  - build-notes.md
  - ux-contract.md
  - https://github.com/Seven74AI/music-library/issues/727
  - https://github.com/Seven74AI/music-library/pull/728
  - ../../CONTEXT.md
  - ../../AUDIO_PLAYER_AND_QUEUE.md
  - ../../decisions/015-queue-spine-architecture.md
  - ../../decisions/039-unified-offline-middleware.md
  - ../../decisions/040-audio-player-provider-single-hook.md
  - ../../decisions/047-room-playback-anchor.md
  - ../../../app/components/audio-player.tsx
  - ../../../app/components/audio-player-provider.tsx
  - ../../../app/components/audio-player-context.tsx
  - ../../../app/components/audio-player-media-session.ts
  - ../../../app/components/audio-player-sleep-timer.ts
  - ../../../app/components/audio-player-play-events.ts
  - ../../../app/components/party-room/karaoke-overlay.tsx
  - ../../../app/features/queue/queue-playback.server.ts
  - ../../../app/features/queue/queue-hydration.ts
  - ../../../app/features/queue/queue-spine.ts
  - ../../../app/features/offline-storage/offline-track-summary.client.ts
  - ../../../app/routes/resources+/video.$trackId.tsx
---

# Music videos: video presence and the heard-source seam

> Where this document says "Needs the owner", lists an open question, or is marked draft, the **Owner decisions** in [README.md](README.md) are the answer and win.

Scope: two questions handed over before stories are written. Status is **draft** only because three product calls are open ([Open questions](#open-questions)); `AD-1` to `AD-9` are stable and stories can cite them.

## Table of Contents

- [Context and inherited spine](#context-and-inherited-spine): epic, rules taken as settled, ADRs that bind
- [Codebase grounding](#codebase-grounding): what the live code does today, with the facts that decide both questions
- [Story seam contracts](#story-seam-contracts): names and signatures (presence, watch session, external master)
- [Component and state flows](#component-and-state-flows): who owns what on track sound and on video sound
- [Invariants and decisions](#invariants-and-decisions): `AD-1` to `AD-9`, test invariants `I-1` to `I-12`
- [Spine impact and deferred](#spine-impact-and-deferred): docs to change, new ADR, story mapping, order risks
- [Open questions](#open-questions): owner calls
- [Assumptions](#assumptions)

## Context and inherited spine

- Epic: [epic-music-videos.md](https://github.com/Seven74AI/music-library/issues/727). No parent spine, no numeric targets beyond "picture and sound within 0.3 s" (Done when). UX contract: [EXPERIENCE.md](ux-contract.md) (`MV-n`). Code facts: [build-notes](build-notes.md).
- Taken as settled (owner, 2026-12-11): track sound is the default and the track's audio is its only clock (C1); on video sound the video is the master and loop, sleep timer, lock screen, queue advance and the recorded play follow what is heard (R14); never video sound in a Party Room (C2); nothing writes to the player's `<audio>` from outside (C3); a track with no audio, or one the listener cannot play, is watchable on video sound only (R16); offline shows no video.
- Binding ADRs, read-only:
  - [ADR-040](../../decisions/040-audio-player-provider-single-hook.md), one provider hook: add to it, extract only pure helpers, never split the state machine.
  - [ADR-047](../../decisions/047-room-playback-anchor.md), room anchor: the speaker reports from the audio element's `playing`, `pause`, `seeked`, `ratechange` and the progress heartbeat. Untouched here.
  - [ADR-015](../../decisions/015-queue-spine-architecture.md), queue spine: hydration cache is `Map<id, FullTrack>`, current track plus four ahead.
  - [ADR-039](../../decisions/039-unified-offline-middleware.md), offline: one middleware, no per-route `clientLoader` for offline.
  - `docs/CONTEXT.md` settled decision 61: detail data is fetched on demand from its own route; `FullTrack` is not enriched.

## Codebase grounding

Read on `main` at `a9695fe9`.

**Question 1 facts**

- `FullTrack` (`app/types/frontend/shared.ts`) is `id, title, artist, duration, coverImage, audioFiles`. It is not only the `/api/tracks/playback` payload: some twenty list loaders (library, playlists, albums, artist, home, search, discover, recently played, on-repeat, room queue) select the same shape, and `playPlaylist` and `rememberTrack` in `audio-player-provider.tsx` write those rows straight into the hydration cache. `PlaybackHydrationCache.hydrateMissing` skips any id already cached. The build notes' "four places" is therefore incomplete: a flag added only to `PLAYBACK_TRACK_SELECT` would be missing for most tracks actually played.
- The cache has no invalidation. A flag cached at play time stays wrong after a curator attaches or removes a video (story 3), and `MV-21` already needs a live "does this track still have a video" check.
- Persisted queue state (`PlayerStateData`) holds ids only; offline summaries (`OfflineTrackSummary`) hold title, artist, duration, cover key, audio format. Neither carries per-track extras today.
- `GET /resources/video/:trackId` serves any signed-in user and returns 404 when the track has no video, so "has a video" is already observable to any signed-in user.

**Question 2 facts**

- `AudioPlayer` (`app/components/audio-player.tsx`) owns the `<audio>` element and everything tied to it: `seekToTime` (clamps to duration, assigns `audio.currentTime`), `handleEnded` (records `play_completed`, calls `onNext`), the 50% `play_completed` rule in `updateTime`, repeat-one via `audio.loop`, `useAudioPlayerMediaSession` and `useAudioPlayerSleepTimer` (both act on `audioRef` directly), volume and mute. `currentTime` and `duration` are local state passed to the chrome as `PlayerChromeProps` (`currentTime`, `duration`, `onSeekTo`, `onTogglePlayPause`, `onNext`, `onPrevious`); they are not in the context.
- The provider bridges context to player through refs: `pauseTrack` and `resumeTrack` call `pausePlaybackRef` and `resumePlaybackRef`, which the player fills and which route to `requestRoomTransport` on a room speaker.
- There is no room seek transport (`RoomTransportAction` is play, pause, skip, jump). A speaker's seek is a plain write inside the player; ADR-047's `seeked` listener reports it. The build notes' "route the seek through the room speaker path" has nothing to route to.
- On a room speaker the provider passes `loopMode="off"`, `hasNext=true`, `onNext=handleRoomSpeakerEnded`, and play events go to the room.
- The karaoke overlay follows the audio by reading `audioElementRef.current.currentTime` on rAF and correcting the muted video past 0.3 s drift (`syncVideo`). It never controls the audio.
- A track with no audio files, or one outside `buildUserTrackAccessWhere`, cannot become the current track: `isPlayableTrack` and the playback route filter it out.
- The provider builds its context value in two memoized objects (around lines 1909 and 1964); an addition must land in both.

## Story seam contracts

### Presence (story 1)

```ts
// app/routes/resources+/track-video-presence.tsx   loader only, requireUserId, Cache-Control: private, no-store
GET /resources/track-video-presence?trackId=<id>  ->  200 { hasVideo: boolean }   // unknown track: false

// app/features/track-video/video-presence.client.ts
export function useTrackVideoPresence(trackId: string | null): {
  hasVideo: boolean;              // false while unknown, offline, or on fetch failure
  recheck: () => Promise<boolean>; // MV-21: one live re-read
};
export function invalidateTrackVideoPresence(trackId: string): void; // story 3 calls it after attach, replace, remove
```

Track detail takes `hasVideo` from its own loader (`app/routes/library.$trackId.tsx`), not from the hook.

### Watch session (story 1)

```ts
// app/features/track-video/watch-session.ts   pure reducer, no React
export type VideoSurface = "track-detail" | "player-sheet" | "video-view";
export type WatchSession = {
  trackId: string;
  surfaces: VideoSurface[];                       // open surfaces, bottom to top; the last one shows the picture
  status: "loading" | "ready" | "failed" | "ended";
} | null;
export type WatchAction =
  | { type: "open"; trackId: string; surface: VideoSurface }
  | { type: "close"; surface: VideoSurface }
  | { type: "current-track-changed"; trackId: string | null; hasVideo: boolean }
  | { type: "status"; status: "loading" | "ready" | "failed" | "ended" };
export function watchReducer(state: WatchSession, action: WatchAction): WatchSession;

// app/components/track-video/  (React)
<TrackVideoHost />                      // mounted once under AudioPlayerProvider; owns the one <video>
<VideoFrameSlot surface={VideoSurface} trackId={string} />   // where a surface wants the picture
export function useWatchSession(): { session: WatchSession; dispatch: (a: WatchAction) => void };
```

### External master (story 2)

```ts
// app/components/audio-player-heard-source.ts   types and pure helpers
export type HeardSourceHandle = {
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void; // the host queues it until loadedmetadata
  setVolume(volume: number, muted: boolean): void;
  readonly position: number; // seconds; the queued seek target while a seek is pending
  readonly duration: number; // seconds; NaN until known
  readonly paused: boolean;
};
export type HeardSourceEvent =
  | "playing"
  | "pause"
  | "timeupdate"
  | "seeked"
  | "durationchange"
  | "waiting"
  | "ended";
export type ExternalMasterClaim =
  | { kind: "current"; trackId: string; handle: HeardSourceHandle }
  | {
      kind: "standalone";
      track: Pick<FullTrack, "id" | "title" | "artist" | "coverImage">;
      handle: HeardSourceHandle;
    };
export type ExternalMasterSession = {
  notify(event: HeardSourceEvent): void;
  release(resumeAtSeconds: number): void; // hand back to track sound at this position
};

// AudioPlayerContextType, two additions, both in both memoized values
heardSource: "track" | "video";
claimExternalMaster: (claim: ExternalMasterClaim) => ExternalMasterSession | null; // null = refused
```

No seek is added to the context (AD-3). `audioElementRef` stays read-only.

## Component and state flows

```mermaid
stateDiagram-v2
  [*] --> TrackSound
  TrackSound: Track sound (audio is the clock, video muted and following)
  VideoSound: Video sound (external master, audio paused and untouched)
  TrackSound --> VideoSound: claimExternalMaster accepted
  VideoSound --> TrackSound: release(position) on switch, last surface closed, video failed
  VideoSound --> TrackSound: revoked by the player on track change, close player, room speaker
  VideoSound --> [*]: external ended, the player completes the track and advances once
  TrackSound --> [*]: audio ended, same completion path
```

Who owns what:

| Concern                                                                           | Track sound                        | Video sound                                            |
| --------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------ |
| Clock, position and duration shown in every seek bar and on the lock screen       | `<audio>`                          | handle (`position`, `duration`), fed by `notify`       |
| Play, pause, seek from chrome, keyboard, lock screen, `pauseTrack`, `resumeTrack` | player writes `<audio>`            | player calls `handle.play`, `pause`, `seek`            |
| End of track, queue advance                                                       | audio `ended`                      | `notify("ended")`                                      |
| `play_started`, `play_completed`                                                  | player, audio position             | player, same play id, handle position                  |
| Repeat one                                                                        | `audio.loop`                       | player: `handle.seek(0)`, `handle.play()`, new play id |
| Sleep timer expiry                                                                | pauses `<audio>`                   | pauses the handle                                      |
| Volume, mute                                                                      | `<audio>`                          | `handle.setVolume`                                     |
| Video element                                                                     | follows the audio read-only, muted | is the handle                                          |
| Room speaker                                                                      | as today                           | never (claim refused)                                  |

The player stays the single owner in both columns; only its source changes. The video code never decides that a track ended.

## Invariants and decisions

### AD-1 — Video presence is fetched on demand; decision 61 stands

- **Binds:** stories 1, 2, 3; `FullTrack`, `PLAYBACK_TRACK_SELECT`, `fullTrackStubFromQueueTrack`, `offlineSummaryToFullTrack`.
- **Prevents:** a presence flag that is missing for tracks seeded from list pages, stale after a curator's change, and forced into about twenty loaders, the room stub and every exhaustive fixture.
- **Rule:** `FullTrack` and the four shapes above are not changed. The player chrome asks `useTrackVideoPresence(currentTrack.id)` for the current track only: one small request per track change, memoized per track for the session, never for lookahead tracks, never persisted. Offline or failed means `hasVideo: false` with no request. On a room speaker it is asked as for any track. Track detail reads `hasVideo` from its own loader. Story 3 calls `invalidateTrackVideoPresence` after every attach, replace and remove; `MV-21` uses `recheck`.
- **Why:** decision 61 protects the cached playback shape from carrying data only one surface needs. Presence is also mutable, and the cache cannot be invalidated. The on-demand route is the same pattern 61 chose, costs one unique-index lookup, and is needed for `MV-21` in any case.

### AD-2 — One watch session, one `<video>` element, one host

- **Binds:** stories 1 and 2; Track detail, full player sheet, video view.
- **Prevents:** PR #728 failures 1, 2, 6 and 7 (a covered or unmounted surface read as "the video went away"; two hosts closing each other's view; a fresh element at 0 dragging the track to 0), a second download of a file of up to 500 MB on every surface change, and losing the browser's permission to play with sound when a new element appears outside a tap.
- **Rule:** `TrackVideoHost`, mounted once under `AudioPlayerProvider`, owns the only `<video>` for a watch session. The element is created on the first `open` (`MV-1`) and dropped, with its source cleared, when `surfaces` is empty. Surfaces render a `VideoFrameSlot`; the host moves the same element into the top surface's slot and never recreates it for the same track. The video view is rendered by the player chrome only and always shows the current track. "The listener left the video" means exactly: `watchReducer` returned a session with no surfaces. It is never inferred from a component unmounting. Opening the video view from the sheet is one `open` action before the sheet's `close`, so the set is never empty in between.
- **Why:** with one element the handoffs that broke the closed PR do not exist, and story 2 inherits a stable handle.

### AD-3 — Track sound is a read-only follower; no seek is added to the context

- **Binds:** story 1. Overrides the build notes' "Story 1 builds the context seek".
- **Prevents:** a public seek that any caller can fire on every `timeupdate` (the PR #728 queue-advance bug).
- **Rule:** on track sound the host reads the audio clock through `audioElementRef` (read-only) and `isPlaying`, and corrects the muted video only past 0.3 s drift, as `syncVideo` does. Video code calls only `playTrack`, `pauseTrack` and `resumeTrack` on the context. The video view's seek bar, play, pause, previous and next are the existing `PlayerChromeProps` (`currentTime`, `duration`, `onSeekTo`, `onTogglePlayPause`, `onPrevious`, `onNext`), passed by the chrome that renders it. `karaoke-overlay.tsx` is not edited.
- **Why:** the only surface with a seek bar already sits inside the player's tree; Track detail has none (`MV` Track detail). C3 then holds by construction.

### AD-4 — Video sound is a first-class external master inside the player

- **Binds:** story 2; `audio-player.tsx`, its media-session and sleep-timer hooks, the provider's context value.
- **Prevents:** two owners of end-of-track; a paused `<audio>` being driven as a clock.
- **Rule:** the video becomes master only through `claimExternalMaster`. While a claim is active, `heardSource` is `"video"`, the player pauses the audio first, then drives the handle for every transport command and reads position, duration, playing and buffering from it. The logic lives in the player as one extracted hook beside the existing ones (`useAudioPlayerExternalMaster`), and the media-session and sleep-timer hooks act on the heard source instead of `audioRef`. The provider gains only the ref bridge and the two context members, as `pauseTrack` and `resumeTrack` have today. The watch session does not store the sound choice; `heardSource` is the one source of truth, so the choice survives surface changes because the claim and the element do (R13).
- **Why:** play events, Media Session, loop, sleep timer and queue advance already have exactly one owner. Changing that owner's source keeps one implementation of each; mirroring them in the video would create a second.

### AD-5 — One completion path, one play per pass

- **Binds:** story 2; R14.
- **Prevents:** a double or missing `play_completed`, a queue advance from the silent side.
- **Rule:** the end of a track runs through one function in the player, reached from audio `ended` on track sound and from `notify("ended")` on video sound. It records `play_completed` if this play id has none, then calls `onNext` once or stops at the end of the queue. The 50% rule reads the heard position over the heard duration. Switching sound never starts a new play id and never emits `play_started`; a repeat-one restart does, as the audio wrap does today. While a claim is active the audio element's `timeupdate`, `play`, `pause` and `ended` listeners change nothing.

### AD-6 — The audio is untouched while the video is master; hand-back is one seek

- **Binds:** story 2; R12, R15, C3.
- **Prevents:** PR #728 failure 3 (`ended` fired by seeking a paused audio).
- **Rule:** while a claim is active nothing writes `audio.currentTime` and nothing calls `audio.play()`. `release(resumeAtSeconds)` silences the handle, then does one internal seek and resumes the audio only if the heard source was playing. A hand-back position at or past the track's end is never applied as a seek to `duration`; it goes to the completion path of AD-5 (see [Open questions](#open-questions), Q1). The player revokes a claim itself on track change, close player and room-speaker start; it pauses the handle and later `notify` or `release` calls on that session are ignored.

### AD-7 — A room never has an external master

- **Binds:** story 2; C2, ADR-047.
- **Prevents:** a second soundtrack over a room; any change to anchor reports.
- **Rule:** `claimExternalMaster` returns `null`, and calls no handle method, whenever this device is a room speaker or room audio is still active (`roomSpeaker` or `roomPlayEventTargetRef` set). Becoming a speaker revokes an active claim before room playback starts. The sound switch is not rendered for anyone seated in a room; the refusal is the backstop. `audio-player-room-speaker.ts`, `audio-player-room-playback.ts` and `playback-anchor*.ts` are not edited. Track-sound watching on a speaker stays the muted follower of AD-3.

### AD-8 — A track with no playable audio is watched as a standalone master

- **Binds:** story 2 (see order risk 1); R16.
- **Prevents:** putting a track the queue cannot hydrate into the spine or the persisted queue (ADR-015).
- **Rule:** the track does not become the current track. Its video claims with `kind: "standalone"`: the player pauses the audio and clears autoplay intent, points Media Session metadata and handlers at that track, applies sleep timer, volume and repeat-one to the handle, records the play against that track id, and never calls `onNext`. Starting any other playback revokes it. `release` on a standalone claim leaves the queue's track paused where it was. What the queue does afterwards and what the player bar shows are owner calls (Q2).

### AD-9 — A new ADR is warranted

- **Binds:** story 2's documentation.
- **Rule:** story 2 adds `docs/decisions/048-heard-source-external-master.md` recording AD-4 to AD-8 and the rejected alternatives below, and extends ADR-040's "one hook" with one sentence: an external master is a source of the same state machine, not a second one. AD-1 needs no ADR; it applies decision 61.

### Rejected alternatives

| Option                                                          | Why not                                                                                                                          |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Q1 (a) presence flag on `FullTrack`                             | Incomplete unless about twenty loaders and the room stub change; stale after attach or remove; still needs `MV-21`'s live check. |
| Q1 presence via `HEAD /resources/video/:id`                     | No new route, but 404 as a normal answer is noise in logs and the storage path was not built for probes.                         |
| Q1 presence batched with hydration lookahead                    | Fetches for tracks that may never play; the cache still cannot be invalidated.                                                   |
| Q2 context `seekToTime`, video seeks the paused audio (PR #728) | The paused audio becomes a shadow clock: `ended`, 50% rule and Media Session fire from the silent side.                          |
| Q2 context seek plus "ignore `ended` while video sound" flag    | Patches one symptom; loop, sleep timer, lock screen and the no-audio track still have no owner.                                  |
| Q2 video owns its own end, play events and Media Session        | Two implementations of each rule, and two writers of `navigator.mediaSession`.                                                   |
| Q2 swap the player's `<audio>` source for the video file        | Changes the offline blob, media-error recovery and room audio paths for every track.                                             |
| Q2 one `<video>` per surface with a position handoff            | Reproduces failures 1, 6 and 7 and re-downloads the file.                                                                        |

### Invariants a test must hold

Use a fake handle and a fake clock; no real media. The audio mock throws on a `currentTime` write or `play()` while a claim is active.

- **I-1** With a claim active, no write to `audio.currentTime`, no `audio.play()`, and audio `ended`, `timeupdate`, `play`, `pause` change no state, emit no event, call no `onNext`.
- **I-2** A handle position at or past the audio duration never calls `onNext` and never resumes the audio.
- **I-3** One pass of a track emits exactly one `play_completed` and one `play_started` across any number of sound switches; `onNext` runs once per end.
- **I-4** `release(t)` performs exactly one audio seek, to `t`, and resumes only if the handle was playing; the handle is silent before the audio sounds, and the audio is paused before the handle sounds.
- **I-5** With `roomSpeaker` set, `claimExternalMaster` returns `null` and no handle method runs; becoming speaker revokes first. A speaker's seek from the video view produces the same single `seeked` report as the seek slider.
- **I-6** Media Session play, pause, seekto and position state act on and read the heard source; repeat-one and sleep-timer expiry act on the heard source.
- **I-7** With no claim ever made, the existing `audio-player.test.tsx` and `audio-player-provider.test.tsx` pass unmodified (C1).
- **I-8** `heardSource` and `claimExternalMaster` are in both memoized context values; `seekToTime` is not in the context.
- **I-9** `handle.seek` before `loadedmetadata` is applied after it, and `handle.position` reports the pending target, not 0. The test makes `currentTime` throw until `loadedmetadata`.
- **I-10** Moving between surfaces keeps the same element (identity check), the same `heardSource`, and calls neither `release` nor `resumeTrack`. Closing the last surface on video sound calls `release` once with the handle's position.
- **I-11** No request to `/resources/video/:id` and no `<video>` in the document before Watch is pressed. Offline: no presence request, no Watch entry.
- **I-12** `FullTrack` fixtures, `PLAYBACK_TRACK_SELECT`, the stub and the offline mapping are unchanged by this epic.

## Spine impact and deferred

**Docs to change (by the stories, not this run)**

- `docs/CONTEXT.md`: decision 61 is **not** amended. Add terms Music video, Watching, Track sound, Video sound, Heard source. Add one settled decision: "Music video presence is fetched on demand for the current track (`GET /resources/track-video-presence`); `FullTrack` is not enriched (decision 61)."
- `docs/AUDIO_PLAYER_AND_QUEUE.md`: a "Heard source" section (story 2); presence and watching (story 1).
- New `docs/decisions/048-…` (AD-9), new `docs/music-videos.md` (story 1).
- The build notes' lines "Video presence must reach it in four places" and "Add a context seek … Story 1 builds the context seek" are superseded by AD-1 and AD-3; Sofia updates them.
- If the owner rejects AD-1 and amends 61 instead, exactly this changes in `docs/CONTEXT.md`: decision 61's last sentence becomes "`FullTrack` carries playback fields and the `hasVideo` presence flag only; all other detail is fetched on demand", and the Hydration term's payload list becomes "audioFiles, cover, duration, hasVideo". Outside it: `docs/AUDIO_PLAYER_AND_QUEUE.md` lines 137 and 355, and every loader that produces the shape.

**Story mapping**

| Story                  | Builds                                                                                                                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Watch on track sound | AD-1 (route, hook, Track detail loader flag), AD-2 (reducer, host, single element, slots, video view in the chrome), AD-3; invariants I-7, I-8 (the negative half), I-9 for the follower, I-10 (element identity), I-11, I-12 |
| 2 Sound switch         | AD-4 to AD-9; invariants I-1 to I-6, I-8, I-9, I-10                                                                                                                                                                           |
| 3 Curators manage      | calls `invalidateTrackVideoPresence`; nothing else from this document                                                                                                                                                         |

**Risks the three-story order hides**

1. R16's "watched on video sound only" is listed under story 1, but it needs the external master (AD-8), which is story 2. Move that criterion to story 2; story 1 keeps "the Video section shows, play is disabled" and "offline shows no video".
2. Story 1 passes its own checks with one `<video>` per surface. Story 2 then inherits the closed PR's failures. Story 1's acceptance must include AD-2's single element (I-10).
3. Story 2 rewires end-of-track, Media Session and the sleep timer, which every track uses. I-7 (existing suites unmodified) is its gate; keep its `plan_checkpoint`.
4. Whether a phone keeps a `<video>` with sound playing when the screen locks is a browser matter no test here can settle. Check it on a real iPhone at the start of story 2 (Q3).
5. Story 3 can build before story 2 without conflict, but if it forgets `invalidateTrackVideoPresence` the Watch entries stay wrong until reload.

**Deferred to the build:** file layout inside `app/components/track-video/`, how the element is re-parented, the hand-back end guard value, toast and announcement wiring.

## Open questions

Owner calls. Options only; no pick on product matters.

| Id  | Question                                                                                                               | Options                                                                                                                                                                                                                                             | Blocks  |
| --- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Q1  | On video sound, the video is past the track's end and the listener switches to Track, or the last video surface closes | (a) Track is disabled past the track's end; a forced hand-back counts as the track ending and the queue advances once. (b) Any hand-back past the end counts as the track ending. (c) The track resumes a moment before its end and ends naturally. | Story 2 |
| Q2  | Standalone watch of a track with no playable audio: when it ends or is closed, and what the player bar shows           | Queue: (a) stays paused where it was, (b) resumes. Bar: (a) keeps showing the queue's track, (b) shows the watched track. Play recorded when the listener does not have the track: (a) yes, (b) no.                                                 | Story 2 |
| Q3  | If the phone pauses the video when the screen locks or the page is hidden on video sound                               | (a) Hand back to track sound so listening continues. (b) Accept the pause; the lock screen's play resumes the video when the browser allows it.                                                                                                     | Story 2 |

## Assumptions

- AD-2: moving a playing `<video>` to another parent in one step does not pause it, and a `<video>` that has played with sound after a tap may be played again without one. From memory of the HTML and Safari rules, not checked on a device in this run. If a move does pause it, the host calls `play()` again on the same element; the decision holds.
- AD-8: the play-event endpoint accepts a track id the listener has no audio access to. Not read in this run; Q2 covers the product side.
- AD-6: until Q1 is answered, the build treats a hand-back past the track's end as the track ending (option b), because it is the only option that needs no extra UI.
- AD-1: one presence request per track change is acceptable load for a personal app; no batching.
