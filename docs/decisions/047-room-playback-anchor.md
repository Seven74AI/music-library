# ADR-047: Room Playback Anchor

## Status

Accepted

**Tracking:** [#679](https://github.com/Seven74AI/music-library/issues/679) (epic [#671](https://github.com/Seven74AI/music-library/issues/671))

**Date:** 2026-12-07

**Amends:** [ADR-030](./030-party-room.md) — adds a position channel to the room's realtime stream. It does not reverse ADR-030's rejection of listen-together clock sync; see [Relation to ADR-030](#relation-to-adr-030).

## Context

A Party Room shares play/pause, the queue pointer (`currentIndex`) and the current track id through the database and the SSE room channel. It does not share where the speaker is inside the song. Guest devices in a karaoke room need that to show lyrics in time with the music, without playing audio themselves. The next story of epic #671 builds those lyrics; this decision fixes the channel they read from.

## Decision

### The anchor

The room shares one **playback anchor**: the speaker's last known position, stamped with the server clock.

```ts
type RoomPlaybackAnchor = {
  trackId: string;
  queueItemId: string;
  positionMs: number;
  playbackRate: number;
  isPlaying: boolean;
  serverTimeMs: number;
};
```

Any device computes the speaker's position from it:

- playing: `positionMs + (serverNow − serverTimeMs) × playbackRate`
- paused: `positionMs`

`roomPlaybackPositionMs` in `app/features/party-room/playback-anchor.ts` is the only implementation. The name is generic on purpose: lyrics are one consumer, not the concept.

### Who reports, and when

- Only the **speaker** reports: the participant whose id is `room.currentHostParticipantId`. Anyone else gets 403 `forbidden`.
- The speaker POSTs `{ trackId, positionMs, playbackRate, isPlaying }` to `POST /api/rooms/:code/position` on `playing`, `pause`, `seeked`, `ratechange` and `waiting`, and from the existing speaker progress heartbeat while the playhead moves. There is no new timer.
- `isPlaying` is true only while the playhead actually moves (`!paused && !seeking && readyState >= HAVE_FUTURE_DATA`). Buffering freezes followers instead of letting them run ahead.
- The server derives `queueItemId` from `currentIndex`. A report whose `trackId` is not the current item's track (a late report from the previous song, or an empty queue) gets 409 `conflict` and is neither stored nor sent.
- Reports are rate-limited per participant (`PLAYBACK_POSITION_RATE_PER_MIN`, 120/min) like other room calls (429 `rate_limited`). Bad bodies get 400.

### Server-stamped, ephemeral, SSE

- The server sets `serverTimeMs` to its own receive time. Clients never send a timestamp the server trusts.
- The anchor lives in process memory (one per room). It never writes the database, never bumps `roomVersion`, and does not survive a restart.
- Each accepted report is sent to the room as an SSE event `{ type: "position", anchor, serverTimeMs }`; the envelope `serverTimeMs` is the send time. A device that opens the stream later receives the stored anchor right after `room_snapshot`, unless it is stale.
- A report whose receive stamp is older than the stored anchor's (an earlier request that finished later) is dropped, so a late heartbeat cannot undo a pause.
- The server clears the anchor when the current item changes (skip, jump, removal), when the speaker changes (Become host, Reclaim host, leave, kick) and when the room ends. The check runs in the two snapshot emitters, so every path that changes the current item or the Host is covered.
- Clients ignore an anchor whose `queueItemId` is not the current item, or that arrived from a speaker who is no longer Host. Older clients ignore the unknown `position` event.

### Client clock

- Heartbeat responses carry an additive `serverTimeMs`. The client estimates `offset = serverTimeMs − (sentAt + receivedAt) / 2` and keeps the sample with the smallest round trip among the last 8 (`ServerClock`). Before any round trip, one-way SSE samples (envelope `serverTimeMs − receivedAt`) are the fallback; the anchor's own stamp is never used, since a replayed anchor can be seconds old. The local clock is `Date.now()`, which keeps running while a phone sleeps.
- `useRoomPlaybackPosition()` exposes the live anchor and a `getPositionMs()` that extrapolates with that clock. It sits in its own context so position events do not re-render `usePartyRoom` consumers.

### Accepted lag

The stamp is the server's receive time, so followers trail the speaker by the upload latency of the report (about half a round trip). The integration test (`playback-anchor.integration.test.ts`) asserts followers stay within 300 ms during play and catch up within 1 s after a seek, pause or skip.

## Relation to ADR-030

ADR-030 rejected **listen-together clock sync** for v1: several devices each playing audio in lockstep. That stays rejected. This anchor is position only:

- No guest device plays room audio. There is still exactly one speaker.
- No sample-accurate sync: a few hundred milliseconds are fine for following lyrics.
- `roomVersion`, the database as source of truth for room state, roles and capabilities are unchanged.

ADR-030 also accepts a process-local SSE connection map on a single Fly machine. The anchor store has the same limit: with several machines, a report and a follower may land on different processes. Multi-machine fan-out is out of scope, as it is for the rest of the room channel.

## Alternatives considered

- **Persist the position on `Room`** — Rejected. Position changes every few seconds; writing it would churn the database and `roomVersion` for state that is worthless after a restart.
- **Client-stamped anchors** — Rejected. Device clocks drift and can be wrong by minutes; the server clock is the one reference every device can estimate.
- **A dedicated position timer on the speaker** — Rejected. The progress heartbeat already runs while audio advances, including on a locked phone; events cover every discontinuity.
- **Put the anchor in `room_snapshot`** — Rejected. Snapshots are versioned room state; a position stream would force a snapshot every few seconds and re-render every room consumer.

## Non-goals

- Audio on guest devices.
- Lyrics UI (next story of epic #671).
- Persistence across restarts and multi-machine fan-out.
