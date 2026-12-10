# Party Room (client)

Logged-in UX + speaker player integration for [ADR-030](../../../docs/decisions/030-party-room.md).

## Ownership

This package mixes:

- **UI client** (this PR): `api.client.ts`, `party-room-provider.tsx`, `player-suspend.ts`, `types.ts`, routes/components under `app/routes/rooms*` and `app/components/party-room/`
- **Overlapping domain helpers** (`constants.ts`, `capabilities.ts`, `code.ts`) that duplicate names from backend PR **#294**

**Merge order:** merge [#294](https://github.com/mnlamart/music-library/pull/294) first, then rebase this branch and delete duplicate domain helpers — re-export from the backend module instead.

## Backend contract (PR #294)

| Method | Path                              | Purpose                                                                                   |
| ------ | --------------------------------- | ----------------------------------------------------------------------------------------- |
| `POST` | `/api/rooms`                      | Create                                                                                    |
| `GET`  | `/api/rooms/:code`                | Snapshot                                                                                  |
| `POST` | `/api/rooms/:code/join`           | Smart join                                                                                |
| `POST` | `/api/rooms/:code/leave`          | Leave                                                                                     |
| `POST` | `/api/rooms/:code/end`            | Host end                                                                                  |
| `POST` | `/api/rooms/:code/heartbeat`      | Presence heartbeat for any seated participant                                             |
| `POST` | `/api/rooms/:code/position`       | Speaker playback anchor report (current speaker only; see Playback anchor)                |
| `POST` | `/api/rooms/:code/become-host`    | Takeover                                                                                  |
| `POST` | `/api/rooms/:code/reclaim-host`   | Reclaim host for `reclaimParticipantId`                                                   |
| `POST` | `/api/rooms/:code/settings`       | `defaultJoinRole`                                                                         |
| `POST` | `/api/rooms/:code/queue`          | Intent: `add_track`, `add_playlist`, `remove`, `reorder`, `play`, `pause`, `skip`, `jump` |
| `GET`  | `/api/rooms/:code/events`         | SSE                                                                                       |
| `POST` | `/api/rooms/:code/play-events`    | `room_play_started` / `room_play_completed`                                               |
| `GET`  | `/api/rooms/:code/qr`             | QR data URL                                                                               |
| `GET`  | `/api/rooms/:code/karaoke-tracks` | Singable tracks for the karaoke song picker (Host/DJ seats, karaoke rooms only)           |

`GET /api/rooms/current` returns this browser's open seat (signed-in user or `en_room_guest` cookie). `sessionStorage` (`party-room.active-code`) caches that code after a successful response. A missing cache is not "no room." Guests also return through that cookie on document GETs.

## Playback anchor

Where the speaker is in the current song (ADR-047). Ephemeral: an in-memory map per room (`playback-anchor.server.ts`), never in the database, never bumps `roomVersion`.

- **Report.** The speaker device POSTs `{ trackId, positionMs, playbackRate, isPlaying }` on `playing`, `pause`, `seeked`, `ratechange` and with each speaker progress heartbeat (`audio-player-room-speaker.ts`; no extra timer). Not the speaker: 403. `trackId` not the current item's track: 409. Bad body: 400. Over 120 a minute: 429.
- **Stamp and fan-out.** The server stamps `serverTimeMs`, sets `queueItemId` from the row at `currentIndex`, and publishes SSE `{ type: "position", anchor, serverNowMs }`. A new SSE connection gets it right after `room_snapshot` (`anchor: null` when there is none).
- **Clearing.** Each snapshot emit drops the anchor when the current item, the speaker seat or the room status no longer match; ending the room clears it. A drop publishes `{ type: "position", anchor: null }`. A report re-checks the speaker and current row right before it stores and is refused if a snapshot moved them meanwhile, so an in-flight report cannot restore a dropped anchor.
- **Client.** The heartbeat response carries `serverTimeMs`. `PartyRoomProvider` estimates the server clock (lowest-RTT heartbeat of the last 16, never below SSE one-way bounds) and exposes `useRoomPlaybackPosition({ tickMs, animationFrame })`: the extrapolated position in ms (re-read every `tickMs`, or every animation frame with `animationFrame: true`), or null without an anchor for the current item. The provider drops its anchor on any change of room, speaker or current item, and ignores one for another item. It reads its own context, so anchors do not re-render `usePartyRoom` consumers.

## UI surfaces

- `/rooms`, `/rooms/:code`
- Home **Got a code?**
- In-room chip, Add to room queue, Become/Reclaim host
- Speaker suspend/restore + room play events (no personal `UsageEvent`)

## Karaoke room (host)

On the host's device, a song with ready karaoke shows the lyrics overlay (`app/components/party-room/karaoke-overlay.tsx`): the muted karaoke video with word-highlighted lyrics, timed by the `<audio>` element (the overlay never controls audio). It is mounted app-wide by `RoomSpeakerBridge` so the lyrics are fetched once per track start, but it is only on screen on the room page (`/rooms` or `/rooms/<code>`) and while the host has not hidden it.

- **Hide and show.** Hide lyrics (or Escape) hides the overlay for the current song; focus moves to the main content. The player bar then shows **Show lyrics**, which brings the overlay back without refetching. On any other page, Show lyrics opens the room page with lyrics up. A new song always starts with lyrics shown. The shared state lives in `karaoke-lyrics-store.ts` (host-device UI only, not room state).
- **Before play.** While the audio is paused at the start, the overlay shows the title, the artist and "Press play to start." instead of lyric lines.
- **Lead-in.** Three dots count down over the last 3 s before the first lyric line, and before any line that follows more than 5 s of silence (`selectKaraokeLeadIn`). Under reduced motion all three dots show, static.
- **Fallback.** A blurred cover sits behind the video (a neutral dark backdrop without a cover); if the video fails to load, it is hidden and the cover shows through.
- **Invite.** The room code and a small join QR code sit in the top-left corner so guests can join from the screen; without a QR code, only the code shows.
- **Colours.** The sung word and the lead-in dots use the `--karaoke-highlight` token; the Karaoke badge is a neutral slate pill (`secondary`).

## Karaoke room (guests)

Every other seat (not the current speaker) reads the lyrics on its own phone, following the speaker. No video and no audio on guest devices.

- **Panel.** `app/components/party-room/guest-karaoke-lyrics-panel.tsx` sits on the room page (`RoomsHub` and the logged-out guest Room tab) above the song picker and queue, in normal page flow, so the queue and Add a karaoke song stay usable. It is a dark card (`role="region"`, "Karaoke lyrics", `id="karaoke-lyrics"`) with the track title and artist, then the current line and the next sung line (instrumental gaps are skipped) with the sung word highlighted.
- **Clock.** Position comes only from the room playback anchor: `useRoomPlaybackPosition({ animationFrame: true })` re-reads the extrapolated position every animation frame while the speaker plays and freezes on pause. A seek jumps; a skip drops the old lines and fetches the new item's. Without an anchor yet, the opening lines show with nothing highlighted. The lyrics re-render only when the line or word changes.
- **Lyrics.** One fetch of `GET /resources/rooms/karaoke/:trackId` per queue item and karaoke version. The panel is absent when the current song cannot be sung (`karaoke.hasReady` false), when the fetch fails, and on the speaker's device (the host overlay shows there).
- **Grant.** The lyrics endpoint uses the participant grant (`assertRoomParticipantTrackAccess`): any seated participant (not left) of an open room that has the track queued. Not seated, left, another room or an ended room: 403. Room audio and video keep the speaker grant.
- **Player bar.** A guest's now-playing bar is two links: the bar opens the room, and **Karaoke — sing along!** (only when the song can be sung, 44 px target) opens `/rooms/<code>#karaoke-lyrics`, which scrolls to the panel and focuses it once it shows.
- **One view.** Host overlay and guest panel both render `KaraokeLyricsView` (`karaoke-lyrics-view.tsx`) with the `--karaoke-highlight` token.

### Add a karaoke song

On the room page of a karaoke room, a Host or DJ (`canAddTracks`) sees **Add a karaoke song** (`app/components/party-room/karaoke-song-picker.tsx`). It is not shown in party rooms or to listeners. It opens a dialog on desktop and a bottom sheet below 768 px.

- **List.** `GET /api/rooms/:code/karaoke-tracks` returns `{ tracks: [{ id, title, artist, coverObjectKey }] }` sorted by title (`listSingableTracks` in `karaoke-tracks.server.ts`, capped at 500): tracks whose current karaoke version is Ready with a video (`hasReadyKaraokeVersion`) and that have an audio file. No seat: 401. Listener: 403 `forbidden`. Not a karaoke room: 400 `not_karaoke_room`. The list is fetched each time the picker opens.
- **Search.** The search box filters titles and artists in the browser, ignoring case; no match reads "No songs match."
- **Add.** Each row (cover, title, artist; at least 52 px tall) is one button. Choosing it appends the track through the `add_track` queue intent, shows "Added to the queue." and keeps the picker open with the search kept. A failed add shows "Couldn't add it. Try again." with Retry.
- **Empty and errors.** No singable track reads "No karaoke ready to sing." with **Open the karaoke list** (`/karaoke`); guests, who cannot open that page, get the line only. A failed load reads "Couldn't load the songs." with Try again.
- The guest shell (`guest-room-live-panel.tsx`) shows the same picker to guest DJs and Hosts; it adds through `addTrackToRoomQueue` and then refreshes the room.
