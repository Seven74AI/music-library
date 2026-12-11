---
title: "Music videos — epic UX"
template: ux-epic
version: 1.0.0
status: final
created: 2026-12-11
updated: 2026-12-11
companions: [ux-contract.md]
sources:
  - https://github.com/Seven74AI/music-library/issues/727
  - build-notes.md
  - https://github.com/Seven74AI/music-library/issues/727
  - ../../design/DESIGN.md
  - ../../design/EXPERIENCE.md
  - ../../design/audits/2026-12-05-track-detail.md
  - ../../CONTEXT.md
  - ../../karaoke-editor.md
  - ../../AUDIO_PLAYER_AND_QUEUE.md
  - ../../../app/routes/library.$trackId.tsx
  - ../../../app/components/player-chrome.tsx
  - ../../../app/components/track-details-dialog.tsx
  - ../../../app/components/party-room/karaoke-overlay.tsx
---

# Music videos — epic UX

> Where this document says "Needs the owner", lists an open question, or is marked draft, the **Owner decisions** in [README.md](README.md) are the answer and win.

Run summary and router. The contract is [EXPERIENCE.md](ux-contract.md); wireframes are in [wireframes.html](wireframes.html). The contract wins over the wireframes, and the system spines win over both.

## Table of Contents

- [Context and inherited system](#context-and-inherited-system)
- [Screens and IA](#screens-and-ia)
- [Flows and journeys](#flows-and-journeys)
- [States and edge cases](#states-and-edge-cases)
- [Component and visual deltas](#component-and-visual-deltas)
- [Microcopy and accessibility](#microcopy-and-accessibility)
- [Mockups and visual references](#mockups-and-visual-references)
- [System impact and deferred](#system-impact-and-deferred)
- [Open questions](#open-questions)

## Context and inherited system

- Epic: [epic-music-videos.md](https://github.com/Seven74AI/music-library/issues/727), with [build notes](build-notes.md) and [tickets.toml](https://github.com/Seven74AI/music-library/issues/727).
- Inherited read-only: [DESIGN.md](../../design/DESIGN.md) and [EXPERIENCE.md](../../design/EXPERIENCE.md). No `DESIGN.md` delta in this run: the epic adds no token and no colour.
- Settled before this run and not reopened: music video is separate from karaoke; one video per track; track sound is the default; the sound choice is per track and not remembered; any signed-in user may watch.
- This run settles the nine layout, placement, fullscreen, copy and state questions handed over by the product owner. Eight questions belong to the owner and are listed, with options, in [Needs the owner](ux-contract.md#needs-the-owner).

## Screens and IA

No new route. Full table: [Surfaces](ux-contract.md#surfaces).

| Surface                      | Decision                                                                                                                                                                                                  | Covers  | Story |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----- |
| Track detail › Video section | Its own section under the action row (phone) / first in the main column (desktop); the cover is untouched. Starts from a poster; pressing it plays the track. [Track detail](ux-contract.md#track-detail) | R7, R10 | 1     |
| Full player sheet            | Watch video pill on the cover; the video then takes the cover's place. [Now playing](ux-contract.md#now-playing)                                                                                          | R8      | 1     |
| Mini player                  | Never a video.                                                                                                                                                                                            | R8      | 1     |
| Desktop bar                  | One Watch video button that opens the video view; no picture in the bar.                                                                                                                                  | R8, R9  | 1     |
| Video view                   | A full-window modal dialog with its own seek, play/pause, skip and Close. [Video view](ux-contract.md#video-view)                                                                                         | R9      | 1     |
| Sound switch                 | "Sound": Track / Video, wherever a picture shows. [Sound switch](ux-contract.md#sound-switch)                                                                                                             | R11–R15 | 2     |
| Track editor › Video tab     | State, three ways to attach, progress, failures, confirmed Remove. [Track editor — Video tab](ux-contract.md#track-editor--video-tab)                                                                     | R1–R6   | 3     |

## Flows and journeys

Three flows in [Key flows](ux-contract.md#key-flows): watch from Track detail (R7, R9, R10), switch sound (R11–R13, R15), curate (R1–R5).

## States and edge cases

- Matrix for no video, not watching, loading, stalled, failed, ended, removed, autoplay blocked, paused: [States](ux-contract.md#states).
- Loading on request only, and what "watching" means across tracks: [Watching and loading](ux-contract.md#watching-and-loading).
- Video shorter than the track: [Video shorter than the track](ux-contract.md#video-shorter-than-the-track).
- Removed or replaced mid-watch: [Removed or replaced while watching](ux-contract.md#removed-or-replaced-while-watching).
- Curator failures and progress: [Track editor — Video tab](ux-contract.md#track-editor--video-tab).
- Offline and permission (cannot play / no audio) are owner questions O-4 and O-5.

## Component and visual deltas

Three epic-local patterns, all built from inherited tokens:

- **Video frame and poster** ([Terms](ux-contract.md#terms)): 16:9, black, `{rounded.cover-lg}`; the poster reuses the cover and `{components.play-button}`.
- **Sound switch**: the neutral segmented switch from Profile, with radio semantics.
- **Video view**: a full-window dialog reusing the full player's transport and progress bar on a dark surface, in the manner of the karaoke overlay.

## Microcopy and accessibility

- Names, roles and 44 px targets: [Accessible names and targets](ux-contract.md#accessible-names-and-targets).
- Reduced motion: [States](ux-contract.md#states), last paragraph.
- Final copy for the sound switch: label "Sound", segments "Track" and "Video" (accessible names "Track sound", "Video sound").
- All messages follow Voice and Tone: short sentences, no exclamation marks, no toast titles.

## Mockups and visual references

- [wireframes.html](wireframes.html): lo-fi placement for Track detail (phone and desktop), the full player sheet (not watching, watching, failed), the video view and the Video tab (none, attached with upload progress, Remove confirmation). Linked from the top of EXPERIENCE.md.

## System impact and deferred

To fold into `docs/design/EXPERIENCE.md` by the stories (build notes already list that file):

- Track detail: add the Video section; on mobile it now precedes Your history (the line "the first section under the header on mobile" changes); "There is no Video badge" stays true.
- Component Patterns: add Video frame, Video view and Sound switch. Stacking rule: the video view is a dialog that may sit above the full player sheet.
- State Patterns: add the video rows.

Deferred past this epic: browser fullscreen on desktop as an extra; picture-in-picture and casting; a time-offset control for videos that do not start with the track; captions; a data-saver setting; a video thumbnail in the track editor.

## Open questions

None for UX. Eight questions need the owner before the stories they block are ready: O-1 to O-8 in [Needs the owner](ux-contract.md#needs-the-owner). Standing assumptions: [Assumptions](ux-contract.md#assumptions).
