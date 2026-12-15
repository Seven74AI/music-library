# Design: archive worker backfill preserves curator edits (R27, story s10)

Author: Winston (architect). Status: DRAFT for owner and s10. Nothing built, no issues or labels touched.
Target: PRD `docs/specs/youtube-search-filter/prd.md` R27 (`:41`), OQ-6(c) (`:72`). Amends ADR-012.

## Verdict in brief

1. **Signal.** Not "a `TrackEdit` row exists". Use "a curator-owned field of the Track now differs from a `TrackEdit` snapshot of it", derived at backfill time. No schema change.
2. **Granularity.** Field-level. All-or-nothing would also skip `duration`, which is the reason ADR-012 exists.
3. **Change.** One helper plus one edit to `backfillTrackMetadata`. All five fields (title, artist, album, releaseDate, plus the other 12 curator-editable ones) are gated by one set. `duration` stays unconditional. The caller `runBackfillBestEffort` needs no change.
4. **ADR-012.** Amend section 1; draft text below.

## Evidence

### E1. `TrackEdit` records a snapshot from *before* the edit, not which fields changed

- Model: `prisma/schema.prisma:744-778`. It holds `editedBy`, `editedAt`, `comment`, a full copy of 16 editable fields, `genreIds`, and `videoChange`. It has **no** changed-fields column and no "after" values.
- The edit route builds the row from `trackBeforeWrite` (`app/routes/api+/metadata+/tracks+/$trackId.edit.tsx:149-173`, comment "Snapshot current state … (before update)"). Bulk edit (`bulk-edit.tsx:247-270`) and restore (`$trackId.restore.$editId.tsx:197-215`) do the same.
- The history view already derives "what changed" by diffing snapshots against the next snapshot or the current Track (`$trackId.history.tsx:36-72`, `computeChanges`). So "which fields" is derivable, not stored.
- Consequence: the latest edit's *after* state exists only on the Track row. That is exactly what backfill can read.

### E2. A bare `TrackEdit` row is a false positive for "curator edited metadata"

- `recordVideoChange` writes a `TrackEdit` with `videoChange` set and an unchanged snapshot on every video attach, replace or remove (`app/features/track-video/track-editor-video.server.ts:125-165`; schema `:773-774`). A curator attaching a video while audio processes would, under the PRD's provisional rule, block all backfill with no metadata edit at all.
- Writers of `TrackEdit` today (grep, non-test): edit route, bulk edit, restore, `recordVideoChange`. No system writer. So rows with `videoChange = null` are curator metadata actions, but the row still does not say *which* fields.

### E3. `duration` is not curator-editable

- Not in `EditTrackSchema` (`$trackId.edit.tsx:23-42`), not in the snapshot select, not on `TrackEdit`. Nothing a curator does can edit it.
- So "never overwrite curator-edited duration" (R11 wording) is vacuous for backfill. Duration must keep being written whenever the file has one. For a synced track it is `NULL` until the worker runs (ADR-012 context).

### E4. Backfill overwrites many more curator-editable fields than the PRD lists

`backfill-track-metadata.server.ts:43-74` writes title, artist, album, year, albumArtist, bpm, label, isrc, originalYear, totalTracks, totalDiscs, lyrics, trackNumber, releaseDate, originalDate, and (via `replaceTrackGenresFromStrings`, `:87-89`) genres. All are in the curator edit snapshot. R27 says "must not overwrite fields a curator has edited"; the story must cover all of them, not the four named in R11. A curator who fixes a genre or BPM while the download runs loses it today.

### E5. Existing options, and who sets them

- `preserveTitle`, `preserveArtist`, `preserveAlbum` exist (`:19-26`, used at `:43`, `:61`, `:67`). Nothing exists for duration, releaseDate, or the other fields.
- Local upload sets them from the upload form (`create-local-upload.server.ts:232-243`, `:258`). The worker path calls `persistTrackAudio` with no options (`app/features/audio-archive/worker.server.ts:319`), which calls `runBackfillBestEffort(trackId, metadata)` → `backfillTrackMetadata(trackId, metadata)` with none (`app/features/track-audio-ingest/persist-track-audio.server.ts:139-143`, called at `:450` and `:457`). This confirms the PRD's open assumption (`prd.md:204`): the worker path passes no `preserve*`.
- **Path correction:** the brief and PRD say `app/features/audio-archive/persist-track-audio.server.ts`. The file is `app/features/track-audio-ingest/persist-track-audio.server.ts`.
- `persistTrackAudio` re-runs backfill when a `TrackAudioFile` already exists (archive retry, `:449-451`). Backfill can therefore run twice per track.

## Decision 1: what "curator-edited" means

**A field F is curator-edited for a track when at least one `TrackEdit` row for it with `videoChange = null` has a snapshot value of F that differs from the Track's current value of F.**

Read it as: "the curator changed F away from the value the track had when recorded." Because snapshots are pre-edit states, any edit that changed F leaves a row whose snapshot ≠ the post-edit current value (unless later edits restored the old value, in which case there is nothing to protect).

Why not the alternatives:

| Option | Verdict |
|---|---|
| `TrackEdit` row exists (PRD provisional) | Rejected. Counts video changes (E2), and cannot say which fields (E1), so it forces all-or-nothing. |
| Add `Track.curatorEditedFields` / `metadataLockedAt` column | Rejected for now. Needs a migration and a write in four routes (edit, bulk, restore, future), and drifts if one is missed. Cleaner provenance, but more surface than this fix needs. Revisit if a second feature needs field provenance. |
| Compare Track to a worker-written "last system value" | Rejected. Not stored anywhere. |
| Derive from `TrackEdit` snapshots vs current Track (chosen) | No schema change, one read-only helper, reuses the same diff idea as `computeChanges`. |

Known limits (accept and document):

- A curator who saves a field with the same value it already had is not protected for that field. Intentional: unchanged = not edited.
- On a backfill **re-run** (archive retry), fields the first run wrote from the file differ from older snapshots and look "edited", so the retry skips them. The retry would have written the same file values anyway (same video, same file), so no harm. Do not "fix" this.
- Genre compare: snapshots hold `genreIds` (JSON, `track-genres.server.ts:24-28`; `parseGenreIdSnapshot` handles absent or invalid). Compare as id sets. When `genreIds` is `absent` or `invalid` (rows from before multi-genre), fall back to `genre` (primary name) vs the current primary genre name. Order is not compared: file genres never reorder, and curator order intent is covered by the set difference.
- Date compare via `toISOString()`, as in `computeChanges`.

## Decision 2: field-level, not all-or-nothing

**Recommend field-level.**

- All-or-nothing ("any metadata edit → skip backfill") also skips `duration`. A synced track edited while processing would keep `duration = NULL` and show `--:--` forever. That reintroduces the defect ADR-012 was written to fix. A patch "skip all but duration" is just a field list with worse naming.
- All-or-nothing also drops harmless backfill: a curator who only fixed the genre would lose file-derived ISRC, label, bpm, lyrics, track numbers.
- Field-level costs one set lookup and a guard per assignment. The code already has per-field assignments, so the guard is local.
- Data-integrity tradeoff of field-level: a track can mix curator values and file values (curator title, file bpm). That is the intended outcome, and History already shows who changed what. The one coupling to handle: **album is scoped to an artist** (`getOrCreateAlbum(artistId, …)`, `:67-68`). If the curator edited the artist, the file's album name belongs to the *file's* artist, so album backfill must be skipped too. Rule: `skipAlbum = albumEdited || artistEdited`.
- Residual risk: a field-level helper must stay in step with the snapshot's field list. Mitigation: one exported `CURATOR_EDITABLE_FIELDS` constant and a test that fails if `TrackEdit` gains a snapshot column the list lacks (see AC8).

## Decision 3: the exact change

### 3a. New helper (new file, same folder)

`app/features/track-audio-ingest/curator-edited-fields.server.ts`

```ts
export const CURATOR_EDITABLE_FIELDS = [
  "title", "artistId", "albumId", "genre", "year", "trackNumber", "albumArtist",
  "bpm", "label", "isrc", "releaseDate", "originalDate", "originalYear",
  "totalTracks", "totalDiscs", "lyrics",
] as const;
export type CuratorEditableField = (typeof CURATOR_EDITABLE_FIELDS)[number];

/** Fields on this track a curator has changed (see design doc, Decision 1). */
export async function getCuratorEditedFields(
  trackId: string,
  db = prisma,
): Promise<{ fields: Set<CuratorEditableField>; trackUpdatedAt: Date | null }>;
```

Behaviour: one query for `trackEdit.findMany({ where: { trackId, videoChange: null } })` and one for the track (the 16 fields, genres with ids and names, `updatedAt`). Diff per Decision 1. Returns an empty set when there are no rows. Returns `trackUpdatedAt` for the guard in 3c.

### 3b. `backfillTrackMetadata`: gate by the set

Replace the `existingTrack` select (`:38-41`) with a call to `getCuratorEditedFields`, then gate each assignment. `duration` is never gated.

```ts
const { fields: edited, trackUpdatedAt } = await getCuratorEditedFields(trackId);
const keep = (f: CuratorEditableField, flag?: boolean) => edited.has(f) || Boolean(flag);

if (metadata.title && !keep("title", options.preserveTitle)) data.title = metadata.title;
if (metadata.duration !== undefined) data.duration = metadata.duration;        // unchanged, never curator-owned
if (metadata.albumArtist && !keep("albumArtist")) data.albumArtist = metadata.albumArtist;
// bpm, label, isrc, originalYear, totalTracks, totalDiscs, lyrics, trackNumber, year:
//   same pattern, e.g. if (!keep("bpm")) assignOptionalInt(data, "bpm", metadata.bpm);
if (releaseDate && !keep("releaseDate")) data.releaseDate = releaseDate;
if (originalDate && !keep("originalDate")) data.originalDate = originalDate;

const artistKept = keep("artistId", options.preserveArtist);
let artistId = existingTrack?.artistId;
if (metadata.artist && !artistKept) { /* getOrCreateArtist as today */ }

if (metadata.album && artistId && !keep("albumId", options.preserveAlbum) && !artistKept) { /* getOrCreateAlbum as today */ }

if (hasGenreBackfill && !keep("genre")) await replaceTrackGenresFromStrings(...);
```

Rules:

- Ordering: compute `edited` **before** `getOrCreateArtist` / `getOrCreateAlbum`, so a kept field creates no orphan Artist or Album row.
- The existing `preserve*` options stay and are OR-ed in (local upload keeps working; its tests stay green). No new option is needed on `backfillTrackMetadata`, so neither `runBackfillBestEffort` (`:139-143`) nor the worker changes.
- Local upload calls the same function with no `TrackEdit` rows yet, so it gets an empty set and unchanged behaviour.
- **Race (edit lands between read and write):** make the final write conditional on the track not having moved: `prisma.track.updateMany({ where: { id: trackId, updatedAt: trackUpdatedAt }, data })`. A curator edit updates the Track row (`$trackId.edit.tsx:190`), which bumps `updatedAt`. If `count === 0`, recompute once and retry; on the second miss, log and skip (best-effort, ADR-012 section 2, never throw). `year`/other non-edit writers also bump `updatedAt`, which only causes a harmless retry.
  - Not recommended: wrapping everything in `prisma.$transaction`. `getOrCreateArtist` and `getOrCreateAlbum` use the global client, so a long interactive SQLite transaction risks lock waits.
- Genres are written after the scalar update (`:87-89`) and sit outside the guard. Accepted: the window is milliseconds and genre edits are the same rare race. Note it in a code comment.

### 3c. Answer to "title/artist have `preserve*`, others do not"

Correct. The minimal change is **not** to add `preserveDuration`, `preserveReleaseDate`, `preserveAlbum`-style flags per field (a 16-flag options bag). It is a single derived set, as above. `preserveTitle/Artist/Album` remain only because local upload passes intent in; they are subsumed for the worker path. `duration` needs no flag (E3).

### Not in this story

- `importTrackDirectly` (R12/s3) and playlist sync (R26/s9) are other write paths and do not use this helper. They stop writing metadata for existing tracks instead of detecting edits.
- No schema, no migration, no UI. No change to the History view.

## Decision 4: ADR-012 amendment (draft)

Add a section after "Decision", following the style of ADR-008 and ADR-019 (`## Amendment (<date>): <title>`), and update the header and revision history.

```markdown
**Status:** Accepted. **Amended 2026-12-15**: backfill no longer overwrites fields a curator has edited (see Amendment).

## Amendment (2026-12-15): backfill preserves curator edits

### Context

Section 1 made the archive worker the single source of metadata backfill and let it overwrite title, artist, album, release date and the other file-derived fields. Adding a track from YouTube search (the YouTube search filter, PRD R11/R27) creates the Track before its audio exists, so a curator can correct a title or genre while the download is still queued. When the download finished, the backfill replaced the correction.

### Decision

1. Backfill keeps the audio file as the source for every field **a curator has not edited**. For a field a curator has edited, the stored value wins and the file value is ignored.
2. A field counts as curator-edited when a `TrackEdit` row (not a video change) holds a snapshot of that field that differs from the track's current value. `TrackEdit` stores the pre-edit state, so "the stored value differs from a recorded snapshot" is the only signal; no schema column was added.
3. The rule is per field. Fields the curator has not touched are still backfilled. `duration` is not curator-editable and is always backfilled, so a track edited while processing still gets its duration.
4. Album follows artist: when the artist was edited, the file's album is not applied, because an album belongs to one artist.
5. Best-effort (section 2) is unchanged. If a curator saves during backfill, the backfill retries once, then skips and logs; it never fails the job.

### Consequences

- A curator edit made before or during processing survives the download. A track can end up with curator values for some fields and file values for the rest.
- Saving a field with the value it already had does not protect it. After an archive retry, fields the first run took from the file count as edited and are skipped; the values are the same.
- Section 1's "single source of metadata backfill" now reads "single automated source". Playlist sync and import still must not write metadata to an existing Track (PRD R26, R12).
```

Also add to `docs/CONTEXT.md` decision 36 (`:352`) a clause "except fields a curator has edited (ADR-012 amendment)", and to ADR-012 Revision History: `- **2026-12-15**: Amendment, backfill preserves curator edits`. Use the actual merge date at ship time.

## Story s10 acceptance criteria

Use `docs/CONTEXT.md` terms. Tests follow `testingprinciples.md`; behaviour tests through `backfillTrackMetadata` with a real test database (the existing `backfill-track-metadata.server.test.ts` uses both mocks and real rows, and mocks `track-genres.server.ts` at `:10`, so s10 tests that touch genres need the real helper or an explicit mock).

1. **Edited field survives.** Track with a curator `TrackEdit` that changed `title` (pre-edit snapshot title ≠ current title). Backfill with a different file title leaves the current title.
2. **Untouched fields still backfill.** Same track, the curator changed only title: bpm, label, isrc, lyrics, genres and `duration` are written from the file.
3. **Duration always written.** Track with any curator edit and `duration = null`: backfill sets `duration` from the file.
4. **No false positive from video changes.** Track whose only `TrackEdit` has `videoChange = "attached"`: backfill overwrites title, artist, release date as before.
5. **No edit history = today's behaviour.** Track with no `TrackEdit`: every existing backfill test passes unchanged, including the local-upload `preserve*` cases.
6. **Artist and album coupling.** Curator edited the artist: file artist is not applied, the album is not applied, and no Artist or Album row is created for the skipped file values.
7. **Release date and genre.** Curator-edited `releaseDate` is kept. Curator-edited genre set is kept, including a legacy `TrackEdit` with `genreIds = null` (falls back to the `genre` name).
8. **Field list guard.** A test fails if `TrackEdit` gains a snapshot column that is not in `CURATOR_EDITABLE_FIELDS` and not on an explicit exclusion list (`id`, `trackId`, `editedBy`, `editedAt`, `comment`, `videoChange`, `genreIds`, `user`, `track`).
9. **Race guard.** If the Track's `updatedAt` changes between read and write, the write is retried once with a fresh edited set; a second change logs and skips without throwing (test with an injected edit between the read and the write).
10. **Path integration.** `persistTrackAudio` for a track with a curator title edit and an existing `TrackAudioFile` (retry branch, `persist-track-audio.server.ts:449-451`) and for a new file (`:457`) both keep the edited title.
11. **Docs.** ADR-012 amended with the text above; `docs/CONTEXT.md` decision 36 updated; PRD R27 text updated to the final signal (replace "a `TrackEdit` row exists" with the Decision 1 rule). Update any feature doc under `docs/` that describes backfill.
12. **No scope creep.** No schema change, no UI change, and `importTrackDirectly` and playlist sync are untouched (R12/s3, R26/s9).

## What I did not verify

- Whether anything outside the four known writers creates `TrackEdit` rows (merge flows, scripts, seeds). I grepped `app/` for `trackEdit.create`/`createMany` and found only the four; `prisma/` seed and `scripts/` were not searched.
- `Track.updatedAt` is `@updatedAt` (`schema.prisma:~362`), so any Track write bumps it. I did not check that the edit route's `track.update` and bulk `updateMany` both touch it in practice (`updateMany` also bumps `@updatedAt` in Prisma, but unverified in this repo's SQLite adapter).
- Whether the worker's retry path re-extracts metadata from a re-downloaded file that could differ from the first file.
- I did not run any code or tests.

## Open for the owner

- None blocking. One judgment call to confirm: protecting **all 16** curator-editable fields (E4), not only the four in R11. I recommend yes; R27's own sentence says "fields a curator has edited".
