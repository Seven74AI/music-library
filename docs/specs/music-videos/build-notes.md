# Build notes: music videos on tracks

> Where this document says "Needs the owner", lists an open question, or is marked draft, the **Owner decisions** in [README.md](README.md) are the answer and win.

Companion to [epic-music-videos.md](https://github.com/Seven74AI/music-library/issues/727). It keeps the how from issue #727 and the failures found on the closed PR #728, so the epic can say only what. Line numbers are from the issue's code check on 2026-12-11; confirm them before relying on one.

## What exists today

- `TrackVideoFile` (`prisma/schema.prisma`): one row per track (`trackId @unique`). Its doc comment still says "(karaoke)"; update it.
- Ingest `app/features/track-video/ingest-video.server.ts`: probe, transcode if needed, upload, upsert the single row. Works for any track. Size cap `VIDEO_UPLOAD_MAX_BYTES`, default 500 MB.
- Upload route `app/routes/api+/upload-video.tsx` and YouTube route `app/routes/resources+/karaoke+/attach-youtube.tsx`: both `requireUserId` only; `requireVideoAttachable` runs only when a `versionId` is sent. The YouTube route also holds a per-user in-flight lock.
- Serving `app/routes/resources+/video.$trackId.tsx`: any signed-in user, Range-capable, `private, no-store`. Leave access as it is. Do not touch `resources+/rooms+/video.$trackId.tsx`.
- `Track.serviceUrl` holds `https://youtube.com/watch?v=<id>` for YouTube tracks; the import path stores `""`, not `null` (`app/types/transformations.ts`). `isAllowedArchiveDownloadUrl` accepts `youtube.com` and `www.youtube.com`.
- `TrackKaraokeVersion.videoFileId` points at the track's video with `onDelete: SetNull`: deleting the row leaves every version of that track with no video.
- No route deletes a `TrackVideoFile` today. `deleteUnreferencedVideoObjectKeys` (`app/features/track-video/video-cleanup.server.ts`) deletes only keys no row still uses.

## Curator side (R1–R6, R17, R18)

- Track editor `app/components/track-details-dialog.tsx`: tabs `basic`, `extended`, `history`, `notes` inside the `isCurator` branch. A fifth tab needs the `initialTab` union and the grid columns changed.
- The editor's payload (`TrackDetails` and the `/resources/track-details` loader) carries no video today; it must, for R1. After any attach, replace or remove, story 3 invalidates the video presence (AD-1) so listeners' entries update.
- Gate only the track editor's own attach, replace and remove paths with the existing `requireCuratorOrAdmin` (`app/utils/permissions.server.ts`); no new role check. Do not gate `/api/upload-video` or `/resources/karaoke/attach-youtube`: karaoke uses them and stays as it is (user decision, 2026-12-11). The track editor therefore needs its own curator-only upload path, not the karaoke one.
- Give the track editor a YouTube attach path outside the karaoke namespace that shares one handler with the karaoke route (`fetchYoutubeVideo` then `ingestTrackVideoFromPath`).
- Remove: delete the row, then pass the row's stored `objectKey` to `deleteUnreferencedVideoObjectKeys`. The key is built from the content hash, not the track id; never rebuild it from the track id.
- Every new route that exports `action` must export a `clientAction` that proxies to the server, or `client-action-audit.test.ts` fails.
- The new YouTube path keeps the same link check (`isAllowedArchiveDownloadUrl`) the karaoke route runs before downloading.
- Story 3 owns the `TrackVideoFile` schema comment.
- Karaoke edit lock: check it (`requireKaraokeEditLock` in `app/features/karaoke-generation/versions.server.ts` takes or extends it today; the track editor must only check). The curator edit lock is ADR-032.
- History (R18): today's track edit history is a snapshot of track fields with no video field; how a video change is recorded without a data-model change (C4) is not settled.
- yt-dlp is off in mocks mode (`MOCKS=true`), so the YouTube paths cannot be exercised end to end in dev or E2E; test them with the download mocked.

## Listener side (R7–R16)

- Now playing's track type is `FullTrack` (`app/types/frontend/shared.ts`). Leave it and its producers unchanged: video presence is fetched on demand (arch-epic AD-1). Track detail's loader (`app/routes/library.$trackId.tsx`) carries its own presence.
- Player chrome renders artwork through `TrackThumbnail` (mini bar, now-playing sheet, desktop bar in `app/components/player-chrome.tsx`), not `CoverArt` directly.
- Track sound reuses the karaoke overlay's model (`app/components/party-room/karaoke-overlay.tsx`, `syncVideo`): muted video, `currentTime` corrected only when drift passes a threshold, paused and played with the audio.
- Player seam (C3): no seek is added to the context. On track sound the video only follows; on video sound the player takes the video as its heard source (arch-epic AD-3, AD-4). ADR-040 keeps `AudioPlayerProvider` one hook; add to it, do not split it.
- `playTrack()` restarts the track; it is not "play from here". Use `resumeTrack()` to carry on from a position.
- Story 1 builds presence, the single watch session and the video view (AD-1 to AD-3); story 2 builds the heard-source seam (AD-4 to AD-9).
- One `<video>` element and one host for all surfaces (AD-2); a video per surface reproduces the closed PR's failures.
- No Fullscreen API call exists in the repo today.

## Failures the closed PR #728 hit (each needs a test)

1. Opening fullscreen with video sound on dropped back to track sound and resumed the song, because the covered or unmounted player treated it as "the video went away" (R13).
2. Fullscreen closed when the track became the current track, because two hosts mounted it and one's cleanup dismissed it (R9, story 1). Becoming the current track never closes it (MV-14).
3. With video sound, each video position update seeked the paused audio; reaching the audio's end fired `ended`, the queue advanced, and a watch past halfway recorded `play_completed` (R14).
4. Fullscreen with track sound had no pause, seek or skip: the dialog made the page inert and the video had no controls (R9).
5. A room speaker could start a non-current track's video unmuted over the room (C2, story 1).
6. A newly mounted video threw on `currentTime` before `loadedmetadata`, stayed at 0, then dragged the track to 0 (R13). jsdom allows the assignment, so the test must make it throw until `loadedmetadata`. The same applies when the listener switches to video sound before metadata has loaded.
7. Handing back to track sound is right when the video fails or the listener leaves it, not when another view of the same track takes over (R15, R13).

## Testing rules

- Do not re-test ingest; `upload-video.test.ts` and `attach-youtube.test.ts` cover it. The 403 tests belong to the new track-editor routes; the karaoke routes keep accepting any signed-in user.
- Model the clock with a fake position source; no real media, no new `ffmpeg` or `ffprobe` spawns. Any test that does spawn them is gated with `describe.skipIf(!hasFfmpeg())`.
- Hold the arch-epic's invariants I-1 to I-12 in tests; the audio ref mock throws if it is written.
- Test the seam in `audio-player-provider.test.tsx`: `heardSource` and `claimExternalMaster` are in the memoized context values and `seekToTime` is not (I-8).
- Read `testingprinciples.md` first.
- Docs to update in the same change: `docs/AUDIO_PLAYER_AND_QUEUE.md`, `docs/karaoke-editor.md`, `docs/curator-guide.md`, `docs/design/EXPERIENCE.md`, `docs/CONTEXT.md` (new terms: music video, track sound, video sound), a new `docs/music-videos.md`, and a new ADR-048 (heard source), written by story 2.
