# ADR-046: Profile Rework — Five Privacy Switches and a Listener Bio

## Status

Accepted

**Tracking:** [#661](https://github.com/Seven74AI/music-library/issues/661) (epic [#660](https://github.com/Seven74AI/music-library/issues/660))

**Date:** 2026-12-07

**Supersedes (in part):** [ADR-043](./043-profile-stats-privacy.md) and [ADR-044](./044-profile-page-design.md) — see [What this supersedes](#what-this-supersedes).

## Context

`ProfilePrivacy` had grown to six switches (ADR-043, ADR-044, ADR-045), two of which — `showTopTracks` and `showHeavyRotation` — both answer "may visitors see what I play most?". The profile rework (epic #660) presents those two lists as one **Most played** area, and gives listeners a short line about themselves. Later stories in the epic build the new layout; this decision fixes the data model and the constraints they build on.

## Decision

### Five privacy switches

`ProfilePrivacy` has exactly five fields, all `Boolean @default(true)`, shown on `/settings/profile` in this order with these labels:

| Field                | Label            | Gates                      |
| -------------------- | ---------------- | -------------------------- |
| `showMostPlayed`     | Most played      | The Most played section    |
| `showTopArtists`     | Top artists      | Top artists                |
| `showRecentlyPlayed` | Recently played  | Recently played            |
| `showPlaylists`      | Playlists        | PUBLIC playlists (ADR-045) |
| `showTotals`         | Listening totals | Totals stat row            |

- `showMostPlayed` replaces `showTopTracks` and `showHeavyRotation`. With it off, the loader calls neither `getTopTracks` nor `getHeavyRotationTracks` and returns no `mostPlayed`.
- The owner's `hiddenBlocks` has a single `mostPlayed` key in place of `topTracks` and `heavyRotation`; the one Most played placeholder reads it. Superseded by the owner view (story [#666](https://github.com/Seven74AI/music-library/issues/666)): the loader no longer returns `hiddenBlocks`; the owner alone receives `visibility` (one key per section, `true` = visible to visitors) and every section's data.
- **Migration** (`20261207000000_profile_most_played_and_bio`, hand-written): `showMostPlayed = showTopTracks AND showHeavyRotation`. The stricter choice wins, so nothing a listener hid becomes visible. The other four columns are copied unchanged; users without a row get no row.

### Listener bio

- `User.bio String?`: optional plain text, at most **160** characters after trimming (`BIO_MAX_LENGTH`, `BioSchema`). An empty value is stored as `null`.
- Edited as **About you** in the Account section of `/settings/profile` (`update-profile` intent). A value over the limit is rejected with a 400 and a field error on `bio`; nothing is saved.
- Never rendered as HTML or with auto-linked anchors. When it is set, the profile header shows it as plain text under the meta line. It is included in "Download your data" because that export includes the whole `User` row.

### Profile rework decisions (built by the later stories of epic #660)

- **One Most played section.** Top tracks and Heavy rotation become one section of track rows with a **This month / All time** switch, kept in the URL (`?period=all`). `showMostPlayed` gates the whole section.
- **Items play or link.** Every track, artist and playlist on the profile is a working play control or a link. A track row plays for a viewer who may play the track (the audio route would serve it to them) and links to the track page otherwise. The profile never widens playback access.
- **The owner sees their hidden sections.** On their own profile the owner sees every section, a hidden one dimmed and marked private to them, plus a visitor preview. A hidden section still never reaches a visitor.
- **Switches save at once, on the profile and in settings.** Each section on the owner's profile carries its privacy switch, and a change saves immediately; settings keeps the same five switches.
- **Bio, Top genres and curator badges on the profile.** The profile shows the bio, the listener's top genres, and the curator role and badges, each only when it has content.

### What this keeps

- **Data-time enforcement**: a hidden block is neither computed nor returned to a visitor (ADR-043).
- **Missing row ⇒ all visible**; **public by default** (ADR-043).
- `play_completed` as the only signal, with full-duration crediting per completed play (ADR-043).
- Only `PUBLIC` playlists are listed (ADR-045).
- Per-block granularity (ADR-044).

### What this supersedes

From **ADR-043**:

- `ProfilePrivacy` field list (`showTopTracks` is gone).
- Non-goal "no time-range control" on the profile.
- Non-goal "playable/clickable top items".
- Privacy being editable only on `/settings/profile`.

From **ADR-044**:

- Separate Top tracks and Heavy rotation sections, each with its own switch (`showHeavyRotation` is gone).
- "No time-range control on the profile".
- "Visitors see the same cards but cannot play them".
- The owner-placeholder model for hidden blocks, and the owner-only `hiddenBlocks` loader key (ADR-043, ADR-044), replaced by `visibility` (#666).
- "Public profile layout": the header card (`bg-muted rounded-3xl`), the sections grid, and Edit profile and logout in the header. Replaced by the shared entity header, a main column with a 340 px Listening rail, and no Logout on the profile (see [EXPERIENCE.md › Profile](../design/EXPERIENCE.md#profile)).
- "Settings": the carded sections Profile photo / Account / Privacy / Security / Data in `bg-muted` panels, and the privacy form's Switch + hidden-input bridge with one Save button. Replaced by a Settings page of white bordered cards (Profile, Privacy, Security, Your data) whose privacy switches each save at once through the same `privacy-update` intent as the profile's switches; the action still accepts the all-five form (#667, see [EXPERIENCE.md › Profile](../design/EXPERIENCE.md#profile), Settings).

They are replaced by the profile rework decisions above. Each takes effect when the story of epic #660 that builds it merges; until then the current behaviour stands.

## Non-goals

- Any layout or visual change to the profile or settings beyond the switch labels and the About you field.
- Building the decisions above in this story; each later story of epic #660 builds its part.

## Consequences

- One switch now hides two lists. Listeners who had hidden only one of them see both hidden after the migration.
- `hiddenBlocks.topTracks` and `hiddenBlocks.heavyRotation` no longer exist. Since #666 `hiddenBlocks` itself is gone; the owner's page reads `visibility.mostPlayed` and the other `visibility` keys.
- The bio is user-supplied text on a public surface once shown; it must stay plain text wherever it is rendered.
