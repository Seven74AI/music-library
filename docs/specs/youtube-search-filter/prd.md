# PRD: YouTube filter on the search page

Status: DRAFT (Sofia, Product Owner, 2026-12-15). No GitHub issues, labels or commits made. Epic slug: `youtube-search-filter`.

Sources: owner brief `youtube-search-prd-brief.md` (owner answers are authoritative); code read on `main` at `b0bcc9ab`. Every claim about code carries a `file:line` or file reference. Items I could not verify are in section 7.

Glossary terms (`docs/CONTEXT.md`): Track, UserTrack, ArchiveJob, Auto-enqueue, Archive worker, Heavy Rotation. ADRs that bear on this: ADR-011 (audio archive worker), ADR-012 (track metadata from the audio file), ADR-009 (global search FTS5), ADR-021 (infinite-scroll search results). No ADR forbids this feature. ADR-012 conflicts with one requirement; see OQ-6.

## 1. Problem and goal

Owner's intent: add a "YouTube" filter to the search page. When it is on, search ALSO returns results from YouTube. The user can add a YouTube result to his library.

Today a song that is not in the catalog can be added by pasting a URL on the import page (`app/routes/music+/services+/youtube+/import.tsx`) or by syncing a playlist. The import page ALSO has an uncapped YouTube search-as-you-type (`import.tsx:57-70` calls `searchYouTubeVideos(query, 10)` with only `requireUserId`), so YouTube search exists but is buried under `/music/services/youtube/import`, uncapped and uncached. The main search page — the place people go first — cannot search YouTube.

Goal: from the search page, find a song that is not in the catalog, add it with one click, and have it play once its audio is downloaded.

Out of scope for v1: preview, embed, queue or playlist actions on a YouTube result (the only actions are "add to library" and a link out to YouTube); merging near-duplicate tracks; retiring the import page; auto-cleaning or editing titles on add; any new permission.

## 2. Requirements

IDs are stable; stories cite them.

### Filter and search behaviour

- **R1 Filter.** The search page gets a "YouTube" filter control. It is OFF by default and resets to OFF on every visit (no persistence, unlike the scope toggle, which persists in `localStorage` under `music-library:search-scope`, `app/routes/search.tsx:42`). Source: owner.
- **R2 Audience.** Shown only to signed-in users. The server also refuses the YouTube search for a guest (the UI check alone is not enough). The new YouTube route/loader MUST use `requireUserId`, NOT `getUserIdOrNull` — the existing `/api/search` and search loader use `getUserIdOrNull` and are reachable by guests (challenge finding). No new permission or role is added. Source: owner.
- **R3 Scope.** In "My Library" scope the filter is hidden or disabled; in "All Tracks" scope it is available. Source: owner. (`handleScopeChange` is `search.tsx:293`.)
- **R4 Trigger.** YouTube is queried only on Enter or submit, never while typing. The existing catalog search stays debounced as-you-type (400 ms, `search.tsx:233-257`). With the filter on, typing still updates catalog results; the YouTube section updates only on submit. Source: owner.
- **R5 Placement.** YouTube results appear only under the All and Tracks type pills (`TYPE_FILTERS`, `search.tsx:138`). Albums, Artists and Playlists pills never show them. Exact position on the page is deferred to Sally (UX). Source: owner.
- **R6 Category.** Any video category; the search does not restrict to Music. Source: owner. (The existing call sets no `videoCategoryId`; `youtube-search.server.ts:68-74`.)
- **R7 Results.** 10 results per YouTube search (default, OQ-2). Each row shows the title, the channel name, the duration, the thumbnail and a link out to YouTube.
- **R8 Dedupe by exact video.** A YouTube result whose video is already a catalog Track is shown as a normal catalog track and NOT as a YouTube result. Dedupe key is `(serviceId = YouTube service id, externalId = videoId)`. The repo already enforces it with `@@unique([serviceId, externalId])` on Track (`prisma/schema.prisma:326-380`). Matching must be a database lookup after the YouTube response returns, so a deduped video is dropped from the YouTube list and the user sees one entry, not two. A different video of the same song is a separate Track in v1. Source: owner.
- **R9 Add to library.** One click on a YouTube result does all of: find or create the Track, add it to my library (UserTrack, active), and queue the audio download (ArchiveJob). Source: owner.
  - Reuse `addTrackToUserLibrary` (`app/features/user-library/user-library.server.ts:39`; it also re-activates a soft-removed UserTrack and records the `library_add` usage event) and `enqueueArchiveJob` plus `scheduleArchiveQueueTickAfterCommit` (`app/features/audio-archive/auto-enqueue.server.ts`).
  - The server must not trust a client-supplied title: the add action takes ONLY a video id. Metadata is obtained server-side by `getYouTubeVideoDetails` (1 quota unit) on add, or from a video-id-keyed cache entry if one exists. (The search-result cache is keyed by QUERY, so it cannot be looked up by video id — challenge finding.) A re-fetch on add is acceptable: adds are rarer than searches and cost 1 unit each.
  - Add is idempotent. A double click, or two users adding the same new video at once, yields one Track and one ArchiveJob (unique constraints on Track and `ArchiveJob.trackId`; `enqueueArchiveJob` already swallows the unique error).
- **R10 Raw metadata.** The new Track takes the raw YouTube title and the channel name as artist, as is. No auto-clean, no edit form. Same as the existing YouTube sync-playlist flow. Curators fix names later. Source: owner (resolved).
- **R11 Never overwrite curator-edited metadata.** Adding a video whose Track already exists must not change that Track's title, artist, duration or release date. Applies to ALL THREE write paths: import (R12), playlist sync (R26), archive worker backfill (R27). Source: owner.
- **R12 Fix the existing import overwrite.** `importTrackDirectly` (`app/utils/service-import.server.ts:154-170`) upserts with an `update` branch that rewrites `title`, `artistId`, `duration` and `releaseDate` from YouTube every time. Change it so an existing Track keeps its metadata (create sets metadata; update touches nothing but ensures the ArchiveJob). The import page stays and keeps working. Source: owner.
- **R26 Playlist sync does not overwrite curator-edited metadata.** `app/features/service-playlist/batch-processor.server.ts` spreads the YouTube values into the update (`:716-722`), even before audio exists. Change it so an existing Track keeps its metadata (create sets metadata; update does not rewrite title/artist/duration/releaseDate). Source: owner (OQ-6 flip).
- **R27 Archive worker backfill preserves curator edits.** `backfill-track-metadata.server.ts` overwrites 16 curator-editable fields (title, artist, duration, releaseDate, album, bpm, label, isrc, lyrics, genres, year, trackNumber, and more) from the audio file by design (ADR-012). It must not overwrite a field a curator has edited. Design (Winston, `docs/specs/youtube-search-filter/backfill-preserve-design.md`): a field is curator-edited when a `TrackEdit` row with `videoChange = null` has a snapshot of that field differing from the track's current value (no schema change — a bare "TrackEdit row exists" is wrong: it doesn't record which fields changed, and video attach/replace/remove also writes TrackEdit rows). Field-level skip via a `getCuratorEditedFields` helper checked per assignment; `duration` stays unconditional (curators can't edit it); race-guarded by an `updatedAt`-conditional write. Write the ADR-012 amendment. Protect all 16 fields. Source: owner (OQ-6 flip) + Winston.
- **R13 In-library state is visible.** After add, the result row shows "Added · audio processing". The track shows a "processing" badge in My Library and on its track page until a TrackAudioFile exists. Default per OQ-1.
- **R14 Playable once downloaded.** When the archive worker finishes, the track plays like any archived track with no further user action. Source: owner scenario.
- **R15 Failed download.** A permanently failed ArchiveJob keeps the track, shows "audio unavailable" with a retry affordance, and never silently removes it. Default per OQ-4. The worker marks a job `failed` after `MAX_RETRIES = 3` retries or on a non-retriable error (`worker.server.ts:36`, `:390`).
- **R16 Audio downloads disabled.** If audio downloads are off server-side (`AUDIO_ARCHIVE_ENABLED !== "true"`, `worker.server.ts:73,163,517`), the YouTube filter is hidden entirely, because an add would create a track that can never play. The loader decides this; the client must not infer it.
- **R17 No YouTube key.** If `YOUTUBE_API_KEY` is not set and mocks are off, `searchYouTubeVideos` throws `NO_API_KEY` (`youtube-search.server.ts:56-60`). The filter is hidden in that case too.

### Quota, cap and cache

- **R18 Daily per-user cap.** 20 YouTube searches per user per day (OQ-2). Admins are exempt (`userHasRoleById` `app/utils/permissions.server.ts:7`, `isAdmin` `app/utils/permissions.ts:35`). The day resets at 00:00 UTC, matching the repo's UTC day (`getUtcDayStart`, `app/features/usage-analytics/record-usage.server.ts:48`). The counter must survive a restart, so it is stored in the database, not in memory. Use a `(userId, day)` row with an ATOMIC increment (race-free); a count-then-insert is racy. Reusing `UsageEvent` is a fork (it has a `userId, type, createdAt` index, but a new event type forces a new admin-chart metric) — a dedicated counter table is preferred.
  - `makeRateLimiter` (`app/utils/rate-limit.server.ts`) is NOT enough: it is an in-memory 60-second window that cannot express a daily cap and resets on every deploy. It is still worth reusing as a short burst guard (for example 5 per minute per user) on top of the daily cap, so one user cannot spend the day's cap in seconds.
- **R19 Cached repeats.** Repeated identical queries are served from cache for 1 hour (OQ-2) and do not count against the user's cap or the API quota. Cache key is the normalised query (trimmed, lower-cased, collapsed whitespace) and the result count. The cache is shared across users (the results do not depend on the user); the "already in catalog" check (R8) is applied on every read, not cached. Use the repo's `cachified` wrapper from `app/utils/cache.server.ts` (same pattern as `app/utils/search-cache.server.ts`).
  - The cached YouTube section shows "updated X min ago" and a Refresh button that bypasses the cache for one fresh fetch (a refresh that hits the API counts against the cap). Owner chose 1 h over 24 h so stale results are never served silently.
- **R20 Quota exhausted.** When the user's cap is reached, or YouTube returns a quota error (`YouTubeQuotaError`, `app/utils/youtube-errors.ts:53`), the page shows "YouTube search limit reached, try later" in place of the YouTube section. Catalog results stay visible. A quota error from YouTube must not be retried in a loop and must not be cached as a result. Quota detection is a case-sensitive `includes("quota")` match (`youtube-search.server.ts:115`) — the limit-reached state depends on it; keep that contract or make the match case-insensitive.
- **R21 Other errors.** Network, auth and other YouTube failures show a short inline "YouTube search is unavailable right now" in the YouTube section only; the catalog results are unaffected.
- **R24 Quota-exhausted YouTube link.** When the user's daily cap is reached or YouTube returns a quota error (the R20 state), the message includes a link that opens the same query on YouTube's own search in a new tab: `https://www.youtube.com/results?search_query=<encoded query>`. Use `target="_blank"` and `rel="noopener noreferrer"`. Source: owner.
- **R22 Quota cost, stated.** One YouTube search costs about 101 quota units (`search.list` 100 plus `videos.list` 1; `youtube-search.server.ts:68-94`). The default allowance is 10,000 units a day, about 99 uncached searches a day for the whole app, shared with playlist sync and the import page. 20 searches per user a day therefore exhausts the app quota at 5 active users. This is the main risk (section 6) and the reason the cap and the cache are required, not optional. Quota is per Google Cloud project, not per user: per-user OAuth tokens draw from the same project pool, so a YouTube OAuth "connection" does NOT raise the quota (owner asked; rejected). A quota extension is a separate Google compliance audit (form + demo access + evidence screenshots), and is NOT a dependency of this design — build for the ~99/day ceiling.

### Existing surfaces

- **R23 Import page stays.** `/music/services/youtube/import` keeps working for pasting a URL. Not retired. Source: owner.
- **R25 Import-page search is capped and cached.** The import page's existing YouTube search (`import.tsx:57-70`) is routed through the SAME capped + cached server function as the search page (R18/R19), so it cannot drain the day's quota outside the cap. Source: challenge finding + owner default (OQ-7).

## 3. Open questions (default applied; the owner can flip)

| ID | Question | Default applied in this PRD | Flip means |
|----|----------|------------------------------|-----------|
| OQ-1 | How is "not playable yet" shown? | Result row says "Added · audio processing"; a "processing" badge on the track in My Library and on the track page until a TrackAudioFile exists. | Result-row message only (smaller, but a user who leaves the page loses the signal). |
| OQ-2 | Numbers | 20 YouTube searches per user per day; 10 results per search; 1 h cache with a Refresh button and "updated X ago"; day resets 00:00 UTC; admins exempt. Plus a 5 per minute burst guard (R18). | Change one constant each. Note R22: the app-wide quota, not the per-user number, is the real ceiling. |
| OQ-4 | Download fails permanently | Keep the track, show "audio unavailable" with a retry, never remove. | Auto-remove from library on permanent failure (rejected as silent data loss). |
| OQ-5 | (new) Who can retry a failed download? | Any signed-in user who has the track in their library can request one retry; retry re-queues the existing ArchiveJob. Admins can already reset failed jobs (`resetAuthFailedJobs`, `worker.server.ts:454`; admin page `app/routes/admin+/audio-queue`). | Admin-only retry (fewer abuse paths, but the owner of the track cannot fix it). |
| OQ-6 | (new) How far does "never overwrite curator-edited metadata" reach? | Three write paths touch Track metadata from YouTube data: (a) the import page upsert (R12, fixed in this epic), (b) playlist sync before audio exists (`app/features/service-playlist/batch-processor.server.ts:716-722` spreads the YouTube values into the update), (c) the archive worker backfill after download (`app/features/track-audio-ingest/backfill-track-metadata.server.ts:43-65` overwrites title, artist, duration and more from the audio file by design, ADR-012). RESOLVED by owner (OQ-6 flip): fix ALL THREE paths in this epic — (a) via R12/s3, (b) via R26/s9, (c) via R27/s10. Without (c) fixed, a curator who corrects a title while the audio is still processing would see it replaced when the download finishes. | (Flipped — this is now the default.) |

| OQ-7 | (new, challenge) The import page already has an uncapped YouTube search that drains the same quota. Cap/cache it in this epic? | Yes — R25 adds the import-page search to the shared cap+cache (story s8). Root-cause: an uncapped import-page search defeats the cap. | Leave the import-page search uncapped (quota stays drainable outside the cap). |

Resolved by the owner (not open): metadata on add is the raw YouTube title and channel, as is (R10).

Source conflict: R11 ("never overwrite curator-edited metadata") against ADR-012 ("the archive worker is the single source of metadata backfill"). I did not pick a winner; OQ-6 holds both and the default keeps ADR-012 intact for the worker.

## 4. Story split

Dependency-ordered. The first story proves the riskiest path: a real search call that is capped, cached and deduped, before any UI is built on it. Format follows `tickets.toml` entries. `after` lists story ids that must be done first. Ids are placeholders (`s1`..`s7`) until the tickets are created; no tickets exist yet.

```toml
[[entry]]
id = "s1"
type = "story"
title = "A signed-in user's YouTube search is capped, cached and deduped on the server"
covers = ["R2", "R6", "R7", "R8", "R17", "R18", "R19", "R20", "R21", "R22"]
after = []
verify = "Server test: with the filter request for \"q\", a guest is refused; a signed-in user gets up to 10 YouTube results; a video that is already a catalog Track is not in the YouTube list; the same query twice calls the YouTube API once and counts once against the cap; the 21st distinct search in one UTC day returns the limit-reached state; an admin is not capped; a YouTube quota error returns the limit-reached state and is not cached. The daily count is stored in the database and survives a restart."
note = "New server module and a new daily-counter table with an atomic (userId, day) increment (schema change: migrate + `npx prisma generate --sql`). Reuses searchYouTubeVideos, cachified and makeRateLimiter (burst guard). Riskiest path: quota math (R22). The capped+cached search function is shared by s8 (import page)."

[[entry]]
id = "s2"
type = "story"
title = "Add a YouTube video to my library with one action"
covers = ["R9", "R10", "R11", "R16", "R23"]
after = ["s1"]
verify = "Server test: adding a video that is not in the catalog creates one Track (raw YouTube title and channel), one active UserTrack for me and one pending ArchiveJob; adding it twice, or two users adding it at once, still gives one Track and one ArchiveJob; adding a video that already exists changes none of its title, artist, duration or release date; with AUDIO_ARCHIVE_ENABLED off the action refuses; no client-supplied title is stored."
note = "New action. Reuses addTrackToUserLibrary, enqueueArchiveJob, scheduleArchiveQueueTickAfterCommit. Does not call videos.list when the cached search entry exists."

[[entry]]
id = "s3"
type = "story"
title = "Importing a video by URL no longer overwrites a track's metadata"
covers = ["R11", "R12", "R23"]
after = []
verify = "Test on importTrackDirectly: importing a URL whose Track exists with a changed title, artist and duration leaves all three unchanged and still ensures an ArchiveJob; importing a new URL creates the Track as before. The import page still works end to end (existing import tests pass)."
note = "Independent of the search work; can ship first or in parallel. Small. Fixes app/utils/service-import.server.ts update branch."

[[entry]]
id = "s4"
type = "story"
title = "A signed-in user can turn on YouTube search on the search page and see results"
covers = ["R1", "R2", "R3", "R4", "R5", "R7", "R8", "R16", "R17", "R20", "R21", "R24"]
after = ["s1"]
hitl = true
verify = "E2E/UI test: signed out, no YouTube filter; signed in, filter is off on every fresh visit; turning it on and typing sends no YouTube request; pressing Enter shows a YouTube section with up to 10 rows under All and Tracks and nothing under Albums, Artists, Playlists; in My Library scope the filter is hidden; a song already in the catalog appears once, as a normal track; the limit-reached state shows \"YouTube search limit reached, try later\" with catalog results still visible and a link out to YouTube search; with audio downloads disabled the filter is not shown. Each row has a link out to YouTube."
note = "hitl: placement on the page is Sally's call (R5). Do not build the layout before the UX design lands. Search overlay was just reworked (bottom-anchored search bar, #796), so read docs/specs/search-ux/bottom-search-bar.md and docs/specs/youtube-search-filter/ux-placement.md first. Dev mock ids are 12 chars (fail the 11-char rule in extractYouTubeVideoId) and return at most 5 rows — fix the mock to real-looking 11-char ids and 10 rows for E2E (challenge finding)."

[[entry]]
id = "s5"
type = "story"
title = "Add from a YouTube result and see it as added and processing"
covers = ["R9", "R13"]
after = ["s2", "s4"]
verify = "UI test: clicking Add on a YouTube row calls the add action once, disables the button while it runs, then shows \"Added · audio processing\"; the row does not show Add again; reloading the search shows that video as a normal catalog track; a failed add shows an error and the row stays addable."
note = "Joins s2 (server) and s4 (UI)."

[[entry]]
id = "s6"
type = "story"
title = "A track whose audio is still processing is marked, then plays when the download finishes"
covers = ["R13", "R14"]
after = ["s2"]
verify = "UI test: a track in My Library and on its track page with an ArchiveJob not completed and no TrackAudioFile shows a \"processing\" badge and cannot be played; once a TrackAudioFile exists the badge is gone and the track plays. The state comes from a new ArchiveJob status field exposed by the library and track loaders (challenge finding: the existing loaders select no job state)."
note = "Loader change to expose a new ArchiveJob status field (challenge finding: audioFiles is selected at library.$trackId.tsx:266/:345-359 but no ArchiveJob is selected anywhere; the track page already shows 'No audio for this track yet.' at track-detail-actions.tsx:230 — the new line replaces it). Badge placement is Sally's. May need a revalidation cue so a user on the page sees it finish."

[[entry]]
id = "s7"
type = "story"
title = "A track whose download failed stays, says audio unavailable and can be retried"
covers = ["R15"]
after = ["s6"]
verify = "Test: a track whose ArchiveJob is failed shows \"audio unavailable\" and a Retry; retry puts the job back to pending and schedules the worker; a user without the track in their library cannot retry it; the track is never removed on failure."
note = "Open question OQ-5 (who may retry). Challenge finding: there is no reusable generic retry — resetAuthFailedJobs (worker.server.ts:454) resets ONLY auth failures; the generic retry is inline in the admin route and sets priority:true. s7 builds a proper retry rather than reusing a reset that does not exist."

[[entry]]
id = "s8"
type = "story"
title = "The import page's YouTube search is capped and cached like the search page"
covers = ["R18", "R19", "R25"]
after = ["s1"]
verify = "Server test: the import page's search goes through the shared capped+cached function; a user who hits the daily cap on the search page also gets the limit state on the import page; repeated identical import-page queries are served from cache and do not re-burn quota. Existing import-page tests pass."
note = "Challenge finding: import.tsx:57-70 calls searchYouTubeVideos(query, 10) with only requireUserId — uncapped and uncached. Route it through the s1 function. Small."
```

Order and why:

1. `s1` first: it proves the riskiest path (quota, cap, cache, dedupe) with no UI.
2. `s3` has no dependencies and can go in parallel with `s1`; it is the bug fix the owner asked for.
3. `s2` next (add action), then `s4` (UI, waits for Sally's placement) and `s6` (processing state).
4. `s5` joins add and UI. `s7` closes the failure path. `s8` caps the import-page search (parallel-safe after s1).

Not split further: `s1` is the largest. If it is too big for one build, the clean seam is "daily counter and cap" against "cache and dedupe". I would split only if the builder asks.

## 5. Acceptance check (epic Done-when)

The owner runs this on a deployed or dev build with `AUDIO_ARCHIVE_ENABLED=true`:

1. Sign in. Open Search. Turn on the YouTube filter.
2. Type the name of a song that is not in the catalog. Nothing from YouTube appears while typing.
3. Press Enter. A YouTube result appears.
4. Press Add. The row says "Added · audio processing".
5. Open My Library. The track is there, marked as processing.
6. Wait for the download to finish. The processing mark goes and the track plays.

Plus three checks from the requirements, so Done is not only the happy path:

7. Search the same song again. It now appears as a normal catalog track, not as a YouTube result.
8. Edit that track's title as a curator, then import the same video by URL on the import page. The title you set is still there.
9. Use up the daily cap (or lower it for the test). The page says "YouTube search limit reached, try later" with a link out to YouTube search, and catalog results are still shown.

## 6. Risks

| Risk | Why it matters | Mitigation in this PRD |
|------|----------------|-------------------------|
| **Quota** | About 101 units per uncached search, 10,000 units a day for the whole app, per project — per-user OAuth does not raise it (R22). 20 per user a day is a ceiling per person, not a budget: five active users can use the day. The same key serves playlist sync and import. | Cache (R19), daily cap (R18), burst guard, admin exempt, friendly limit state (R20). A quota extension is a later Google compliance audit, not a dependency. |
| **Near-duplicates** | Official, "Topic", lyric and live uploads of one song are separate Tracks in v1. Search results will show several, and users will add several. The library fills with copies. | Accepted by the owner for v1 (R8). Curator duplicate detection exists (ADR-034) and is the later answer. |
| **Curator metadata** | Raw YouTube titles ("Artist - Song (Official Video) [HD]") and channel names become Track title and Artist; a new Artist row per channel. Three paths overwrite curator edits (OQ-6). | R10 accepted by the owner; R11 and R12 fix the import path; OQ-6 asks about the other two. |
| **No audio until download** | The track exists and is in the library but cannot play until the archive worker finishes. The worker is one in-process queue with sleep intervals and long breaks (ADR-011), so the wait can be long when many tracks are queued. Downloads can fail permanently (cookies, geo, removed video). | Visible "processing" state (R13), kept-and-retry on failure (R15), filter hidden when downloads are off (R16). |
| **Any category** | Not restricted to Music, so results include talks, gameplay and so on. Users can add non-music into a shared global catalog. | Owner chose this. Worth watching in curator review (ADR-035) after launch. |
| **Shared catalog growth** | Every add creates a global Track visible to everyone's search, with no permission gate. | Owner chose "signed-in only, no new permission". The daily cap bounds it. |
| **Legal/ToS** | Downloading YouTube audio was removed once (ADR-004) and reintroduced (ADR-011). This feature widens who can trigger a download. | Not new in kind. Flagged so the owner decides knowingly. |

## 7. What I could not verify against code

| Claim | What I would need |
|-------|-------------------|
| The search page's "All Tracks / My Library" scope names and the `/api/search` response shape for placing a YouTube section beside catalog results | I read the route, the loader and the types but not `search-results.tsx` or `search.server.ts` in full. A builder of `s4` should read them before choosing where the section goes. |
| ~~That the daily counter needs a new table~~ | RESOLVED by challenge: no existing per-user per-day counter; a dedicated `(userId, day)` table with an atomic increment is preferred over reusing `UsageEvent` (new event type forces a new admin-chart metric; count-then-insert is racy). See R18. |
| That a Track with an `ArchiveJob` not yet completed always means "processing" | `ArchiveJob` states are pending, processing, completed, failed (`schema.prisma:659`), and `status` can go back to pending on retry. I did not trace every path that creates a TrackAudioFile without completing the job. |
| That the worker backfill passes no `preserve*` options | `runBackfillBestEffort` calls `backfillTrackMetadata(trackId, metadata)` with no options (`persist-track-audio.server.ts:139`); I did not check whether the YouTube worker path elsewhere sets them. Treat OQ-6(c) as likely, not proven. |
| The dev mock is unfit for E2E (challenge-confirmed) | `getMockSearchResults` returns 5 results at most with 12-char ids `mock-video-N` (`youtube-search.server.ts:212`), which fail the 11-char rule in `extractYouTubeVideoId` (`service-import.server.ts:62`). s4/s5 must fix the mock to 11-char real-looking ids and 10 rows. |
| ~~Admin detection for the cap exemption~~ | RESOLVED by challenge: non-throwing helpers exist — `userHasRoleById` (`app/utils/permissions.server.ts:7`) and `isAdmin` (`app/utils/permissions.ts:35`). The earlier doubt was wrong. |
| The "no ADR forbids this" statement | I listed `docs/decisions/` names and read ADR-004, 011 and 012. I did not read all 48. |
| Quota figures | 100 units for `search.list`, 1 for `videos.list` and a 10,000-unit default come from the brief and YouTube's published rules, not from the repo. Check the Google Cloud console for this project's real allowance. |

## 8. Next steps (not started)

- Owner: answer OQ-5, OQ-6, OQ-7 — or accept the defaults (all applied in this PRD).
- DONE: Sally placement → `docs/specs/youtube-search-filter/ux-placement.md` (blocks s4).
- DONE: challenge pass → `challenge-server.md` + `challenge-ui.md`; findings folded into this PRD (R2/R9/R18/R20/R25, s6/s7/s8, §7 corrections).
- DONE (decided): daily counter = new atomic `(userId, day)` table (not reuse UsageEvent).
- Next: create the epic and story issues on `Seven74AI/music-library` (needs the owner's yes; not done here).
- Owner (separate, later): decide whether to pursue a YouTube quota-extension compliance audit. Not a dependency; the design assumes the ~99/day ceiling.