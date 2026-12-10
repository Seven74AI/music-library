# ADR-047: Room Playback Anchor — sharing where the speaker is in the song

## Status

Accepted

**Tracking:** [#679](https://github.com/Seven74AI/music-library/issues/679) (epic [#671](https://github.com/Seven74AI/music-library/issues/671))

**Date:** 2026-12-10

**Amends:** [ADR-030](./030-party-room.md) — adds an ephemeral, server-clocked position channel to the Party Room. It does not change roles, presence, `roomVersion` or the single-speaker model.

## Context

A Party Room shares play state, `currentIndex` and the current track id (ADR-030), but not the position inside the track. No other device can follow the speaker, and the next story of epic #671 needs guests to see what the speaker is playing right now. ADR-030 rejected listen-together clock sync and sample-accurate playback across devices. That stays rejected: guests do not play audio. They only need a position estimate within a few hundred milliseconds.

## Decision

- **Anchor.** A room has at most one `RoomPlaybackAnchor`: `{ queueItemId, trackId, positionMs, playbackRate, isPlaying, serverTimeMs }`. The server stamps `serverTimeMs` with its own clock when it accepts a report. The server is the only clock reference.
- **Who reports.** Only the current speaker (`currentHostParticipantId`) may report: `POST /api/rooms/:code/position` with `{ trackId, positionMs, playbackRate, isPlaying }`. Any other seat gets 403 `forbidden`. A `trackId` that is not the current item's track gets 409 `conflict`. A bad body (negative or non-finite position, rate ≤ 0 or > 16, non-boolean `isPlaying`) gets 400. More than `POSITION_REPORT_RATE_PER_MIN` (120) reports a minute per seat get 429 `rate_limited`.
- **When the speaker reports.** On `playing` (covers track start), `pause`, `seeked` and `ratechange`, and whenever the existing speaker progress heartbeat fires (~2.5 s while the playhead moves). No new timer. Fire-and-forget: a rejected report never touches playback.
- **Queue item from the server.** The server derives `queueItemId` from the row at `currentIndex`, so the speaker needs no queue knowledge. A duplicate track queued twice in a row can briefly carry an anchor over; the anchor is cleared by item id, not track id.
- **Ephemeral.** Anchors live in a process-memory map (`remember`). They are never written to the database, never bump `roomVersion`, are lost on restart and fan out only on this machine (same limit as the SSE connection map).
- **Clearing.** Every snapshot emit (`emitRoomSnapshot`, `queue.server` `emitSnapshot`) reconciles the anchor: it is dropped when the room is no longer open, the speaker seat changed, or the current queue item changed (skip, jump, remove-current, take over, reclaim, leave, kick). Ending a room clears it. Each drop publishes SSE `{ type: "position", anchor: null }`.
- **No late restore.** A report re-reads the speaker seat and the current row right before it stores, with no await between that check and the write, and is refused if any snapshot moved the speaker, current item or status since it started (403 for a lost speaker seat, 409 otherwise). A report that was in flight during a skip or takeover can therefore not bring back the anchor reconcile just dropped.
- **Fan-out.** Each accepted report publishes SSE `{ type: "position", anchor, serverNowMs }`. A new SSE connection receives `connected`, `room_snapshot`, then `position` with the stored anchor, or `anchor: null` when there is none, so a reconnecting client drops a stale one. `serverNowMs` is the send time, so a late-joiner replay is still a valid clock sample.
- **Client clock.** The heartbeat response gains `serverTimeMs` (presence behaviour unchanged). Clients keep the last 16 heartbeat round trips and use the NTP midpoint of the lowest-RTT sample. SSE `serverNowMs` gives one-way lower bounds (`offset ≥ serverMs − clientRecvMs`) that the estimate never drops below.
- **Extrapolation.** `positionMs + (serverNow − serverTimeMs) × playbackRate` while playing; `positionMs` while paused; never below 0. Clients drop (not just hide) their anchor when the open room, the speaker seat or the current queue item changes, and drop an anchor whose `queueItemId` is not their current item, so returning to the same speaker or row cannot revive an old playhead. Older clients ignore the unknown `position` event.
- **Client surface.** `useRoomPlaybackPosition({ tickMs, animationFrame })` reads a separate `RoomPlaybackContext`, so anchors every 2.5 s do not re-render every `usePartyRoom` consumer. With `animationFrame: true` it re-reads the position every animation frame while playing instead of every `tickMs`.

## Alternatives considered

- **Persist the anchor on `Room` and bump `roomVersion`.** Rejected: a write every 2.5 s per room for data that is stale in seconds, and a snapshot refetch on every tick.
- **Clients trust their own clock.** Rejected: phone clocks are off by seconds; the estimate would be wrong by the skew.
- **A dedicated speaker position timer.** Rejected: the progress heartbeat already fires while the playhead moves, including on a locked screen.
- **Guests play audio in sync.** Still rejected (ADR-030 non-goal).

## Consequences

- New `app/features/party-room/playback-anchor.ts` (pure math, clock estimator) and `playback-anchor.server.ts` (store, report, reconcile).
- Multi-machine deployment would need anchor fan-out with the SSE fan-out.
- Guest lyrics ([#680](https://github.com/Seven74AI/music-library/issues/680)) follow the speaker from this anchor only, re-read per animation frame. To read them, the karaoke lyrics endpoint (`/resources/rooms/karaoke/:trackId`) moved from the speaker grant to a participant grant: any seated participant of an open room that has the track queued. Room audio and video stay speaker-only.
