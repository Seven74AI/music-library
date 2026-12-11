# Architecture Decision Records

ADRs live in this directory with three-digit numbering (`001-…`), one file per decision named `NNN-<slug>.md`.

## Numbering notes

- **003** is unused — no ADR was ever published under that number; the sequence skips from 002 to 004.
- **015** is the Queue Spine ADR (`015-queue-spine-architecture.md`). The unified offline middleware ADR (`039-unified-offline-middleware.md`, accepted 2026-07-30) was formerly misnumbered `0015` and stranded in a stray `docs/adr/` directory; it was moved here and renumbered **039** to avoid the collision and orphan directory.

## Partial supersessions

- **ADR-044** supersedes parts of ADR-043 (recently played on the profile; three-field `ProfilePrivacy`).
- **ADR-046** ([profile rework](./046-profile-rework.md)) supersedes parts of ADR-043 and ADR-044: `showTopTracks` and `showHeavyRotation` merge into `showMostPlayed` (five switches), `User.bio` is added, and the profile non-goals on time ranges, playable items, settings-only privacy editing and the owner-placeholder model are lifted for epic #660.
- **ADR-047** ([room playback anchor](./047-room-playback-anchor.md)) amends ADR-030: the speaker shares its position over the room SSE, server-clocked and in memory only.
- **ADR-048** ([heard source](./048-heard-source-external-master.md)) extends ADR-040: a video can become the player's external master (video sound) through `claimExternalMaster`; it is a source of the same state machine, not a second one.
