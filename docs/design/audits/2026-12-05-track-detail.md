---
title: "UX audit — Track detail page"
status: final
created: "2026-12-05"
sources:
  - https://claude.ai/artifact/PrTsuX8kNuPNaUCpojvN12
  - DESIGN.md
  - EXPERIENCE.md
---

# UX audit — Track detail page

Audit of `/library/:trackId` (`app/routes/library.$trackId.tsx`) of 5 Dec 2026, by Sally (UX). Baseline: [DESIGN.md](../DESIGN.md) and [EXPERIENCE.md](../EXPERIENCE.md). This file is the committed copy of the [audit artifact](https://claude.ai/artifact/PrTsuX8kNuPNaUCpojvN12), so that every agent can read it. Finding ids (U-1, R-2, …) and target-layout ids (I-1, L-2, …) are the ones the epic and stories cite.

The epic built from this audit is [Seven74AI/music-library#618](https://github.com/Seven74AI/music-library/issues/618). Where a story and this audit differ, the story wins: the owner made later decisions there.

Line numbers cite the route file as it was on 5 Dec 2026.

## Overview

**Verdict: Friction.** Works, but shows data in storage order.

The page works and respects the brand tokens, but it presents data in storage order: file specs first, a flat meta line, two facts stretched across the screen. On a phone the first screen is a wall of seven buttons. Useful facts the app already stores (your plays, date added, release details, karaoke/video availability) never appear.

**Owner's focus:** the way information is presented is not good. The owner wants to show more information and display it better. This audit therefore weights information content and presentation highest. The other dimensions are still scored.

| Dimension                           | Score    | Findings        |
| ----------------------------------- | -------- | --------------- |
| Usability and task clarity          | Friction | 8               |
| Visual hierarchy and craft          | Friction | 6               |
| State and edge coverage             | Friction | 7               |
| Accessibility and keyboard          | Adequate | 5               |
| Responsive and consistency          | Friction | 5               |
| Information content (owner's focus) | Friction | U-1 to U-4, V-1 |

### Top three blockers

1. **Mobile first screen is all buttons** (R-1, U-5): no track information is visible without scrolling, and one button is cut off.
2. **Information in the wrong order and partly missing** (U-1 to U-4, V-1): technical file data leads; history, release and availability are absent.
3. **Mobile uses desktop menus** (R-2, A-3): this contradicts DESIGN.md/EXPERIENCE.md and the app's own track rows.

## Findings

### Usability and task clarity: Friction

Every task can be done, but the page shows data in the order it is stored, not the order a listener cares about. Some useful facts are missing, and others are buried in menus.

#### U-1 Flat meta line

Severity: High

One grey line holds six kinds of fact at the same weight: artist, album, duration, year, genres and file format. The file format is technical noise in the identity line, and the genres get lost in it.

**Evidence:** `app/routes/library.$trackId.tsx#L412`, [mob-fold.png](2026-12-05-track-detail/mob-fold.png)

#### U-2 File specs lead the content

Severity: Medium

The first section under the header is "Audio": a bordered box reading `FLAC · 867 kbps · 44.1 kHz · 15.8 MB`. Listeners rarely need this, yet it gets top billing. "Playback" (the file used when there are several) is unexplained.

**Evidence:** `app/routes/library.$trackId.tsx#L599`, [desk-full.png](2026-12-05-track-detail/desk-full.png)

#### U-3 Details grid is thin and ungrouped

Severity: High

It shows whatever happens to exist. With sparse metadata you get "Track 1" and "ISRC FRX281962890" spread across a two-column grid that is 1200 px wide. Release facts, credits and identifiers are mixed with no grouping. "ISRC" is jargon to most listeners.

**Evidence:** `app/routes/library.$trackId.tsx#L375`, `app/routes/library.$trackId.tsx#L622`

#### U-4 Stored facts never shown

Severity: High

The data exists but the page doesn't show it: date added to your library (`UserTrack.createdAt`), your play count (`getTrackPlayCounts`), original release year/date, disc number (`totalDiscs`), the source service (only inside the ⋯ menu), and whether karaoke or a video exists (only hinted at by menu items).

**Evidence:** `prisma/schema.prisma`, `app/utils/track-popularity.server.ts#L29`

#### U-5 Action overload

Severity: High

Up to seven buttons in one row (Play, Download, Add to playlist, Add to library, ⋯, Edit track, Flag for review). Listener and curator actions get equal weight, so only Play stands out.

**Evidence:** `app/routes/library.$trackId.tsx#L459`, [mob-fold.png](2026-12-05-track-detail/mob-fold.png)

#### U-6 Mixed ⋯ menu

Severity: Medium

Queue actions, "Open on {service}", karaoke ("Edit karaoke", "New version" with a play icon) and "Report issue" share one ungrouped list. "New version" doesn't say what it is a version of.

**Evidence:** `app/routes/library.$trackId.tsx#L507`, [mob-more.png](2026-12-05-track-detail/mob-more.png)

#### U-7 Page hard to reach

Severity: Medium

Track rows elsewhere open a details dialog instead of this page. Users get here only from the player, uploads, the dashboard or admin screens.

**Evidence:** `app/components/track-list-item.tsx#L150`, `app/components/player-track-identity.tsx#L34`

#### U-8 "In your playlists" is bare

Severity: Low

A plain list of link text, with no cover, no track count and no way to remove the track from a playlist here.

**Evidence:** `app/routes/library.$trackId.tsx#L645`

Works well: the related-tracks block ("More from {album}", with See all) and lyrics shown only when present.

### Visual hierarchy and craft: Friction

The brand tokens are applied correctly: indigo appears only on Play, headings use Bricolage, and the generated cover is in place. The problem is the layout. The header is strong, but everything under it is a stack of equal-weight sections with no visual rhythm.

#### V-1 No focal order below the header

Severity: High

Audio, Details, Lyrics, playlists, related and curator notes all use the same `heading-section` + `gap-10` pattern. Nothing tells the eye what matters, and a bordered file box is the heaviest element under the header.

**Evidence:** `app/routes/library.$trackId.tsx#L598`, [desk-full.png](2026-12-05-track-detail/desk-full.png)

#### V-2 Wasted width on desktop

Severity: Medium

Content runs full container width (≈1216 px). A two-fact `sm:grid-cols-2` grid puts "Track 1" and "ISRC" 600 px apart, and lyrics lines would run very long.

**Evidence:** `app/routes/library.$trackId.tsx#L625`, [desk-full.png](2026-12-05-track-detail/desk-full.png)

#### V-3 Button wall competes with Play

Severity: Medium

Six outline buttons next to Play make one dense block. Curator buttons ("Edit track", "Flag for review") have the same weight as listener actions.

**Evidence:** `app/routes/library.$trackId.tsx#L459`

#### V-4 Meta line has no internal hierarchy

Severity: Medium

Artist and album are `font-medium text-foreground` links. Duration, year, genres and format are plain muted text joined by `·`, so the genres (useful) look the same as the format (noise).

**Evidence:** `app/routes/library.$trackId.tsx#L283`

#### V-5 Lyrics in a nested scroll box

Severity: Low

`max-h-80 overflow-y-auto` creates a scroll area inside the page scroll. That's awkward on touch and invisible until you try it.

**Evidence:** `app/routes/library.$trackId.tsx#L639`

#### V-6 Curator empty state off-voice

Severity: Low

"No notes yet. Be the first to add one!" in a dashed box with a document icon. EXPERIENCE.md bans exclamation marks and decorative empty boxes.

**Evidence:** [desk-full.png](2026-12-05-track-detail/desk-full.png), `docs/design/EXPERIENCE.md#voice-and-tone`

### State and edge coverage: Friction

The data-dependent sections hide themselves correctly when empty. Loading, not-found and offline treatments fall short of EXPERIENCE.md.

#### S-1 Cold load / navigation

Severity: Low

**Observed:** No skeleton. The old page stays until the loader resolves; only the global progress bar moves.  
**Contract:** Skeleton shimmer shaped like covers and lines  
**Gap:** Add a track-page skeleton for the header and the fact rail (wanted by the owner)

#### S-2 Not found (bad id)

Severity: Medium

**Observed:** "Track" breadcrumb + "404 Track not found" ([notfound.png](2026-12-05-track-detail/notfound.png))  
**Contract:** Inline message with a way forward  
**Gap:** Friendly copy ("This track isn't in the library any more.") with links back to Library and Search

#### S-3 No audio

Severity: Medium

**Observed:** One muted line, "Audio is not available for this track yet."; Play is disabled with no reason given on the button  
**Contract:** One line of microcopy plus one action  
**Gap:** Say why next to the disabled Play; offer "Report issue" or the source link

#### S-4 Sparse metadata

Severity: Low

**Observed:** Details shows only what exists (here: Track 1, ISRC)  
**Contract:** —  
**Gap:** The new release card and credits must keep a tidy shape with 1–2 facts and hide fully at 0; no "Unknown" rows. Duration already falls back to "Unknown duration" (`app/routes/library.$trackId.tsx#L446`), which should be hidden instead.

#### S-5 No history yet

Severity: Low

**Observed:** n/a (not shown)  
**Contract:** —  
**Gap:** Never played: show "Not played yet" instead of "0 plays"; never-in-library tracks show only "In {n} playlists"

#### S-6 Offline

Severity: Low

**Observed:** Whole page replaced by `OfflineUnavailableView`, even for a downloaded track  
**Contract:** Cached and downloaded tracks play normally  
**Gap:** Show cached track info and Play when the file is downloaded (see Assumptions); otherwise keep the blocker

#### S-7 Action errors

Severity: Medium

**Observed:** Library add: server toast "Error" + message, and the button reverts. Queue actions: toast titled "Success".  
**Contract:** “Couldn't add it. Try again.” plus Retry  
**Gap:** Align toast copy with Voice and Tone: no "Success"/"Error" titles, offer Retry on failure

#### Permission

**Observed:** Curator tools hidden for listeners; download hidden without access  
**Contract:** —  
**Gap:** OK

### Accessibility and keyboard: Adequate

Scope: clear WCAG 2.2 AA blockers only. Shared shadcn buttons already give a 2 px focus ring and expand to a 44 px hit area on touch screens (`pointer-coarse:after:min-h-11`, `app/components/ui/button.tsx#L8`). The keyboard tab order follows the visual order (skip link → nav → breadcrumb → artist → album → Play → … → related → notes).

#### A-1 Lyrics scroll box not keyboard-reachable

Severity: Medium

A scrollable `<p>` with no `tabIndex`, role or label. Keyboard users can't scroll long lyrics (WCAG 2.1.1). Fixed for free by L-3's "Show all" expander.

**Evidence:** `app/routes/library.$trackId.tsx#L639`

#### A-2 Header artwork alt repeats the title

Severity: Low

Real artwork gets the track title as its alt text, right next to the `<h1>` with the same text. EXPERIENCE.md says artwork that adds no information is `alt=""`.

**Evidence:** `app/components/music-entity-header.tsx`

#### A-3 Mobile track actions are not a modal sheet

Severity: Medium

The ⋯ and Add to playlist dropdowns on mobile don't follow the bottom-sheet pattern (focus trap, backdrop, Escape/back closes, focus returns).

**Evidence:** [mob-more.png](2026-12-05-track-detail/mob-more.png), `docs/design/EXPERIENCE.md#component-patterns`

#### A-4 Disabled Play gives no reason

Severity: Low

`disabled` removes it from the tab order, and nothing explains why there's no audio.

**Evidence:** `app/routes/library.$trackId.tsx#L460`

#### A-5 New badges and stats need text semantics

For the build: the Available-as badges are links or buttons with full names ("Open karaoke"), stats are a `<dl>`, and emoji/icons are `aria-hidden`.

**Evidence:** target layout

Not checked: dark-mode contrast for the new pills and cards [open question], screen-reader announcements of queue toasts.

### Responsive and consistency: Friction

Mobile is where the page breaks down most, and where it drifts furthest from the design contracts.

#### R-1 Mobile first screen is all buttons

Severity: High

On a 390 px phone, actions wrap onto three rows, and "Flag for review" is cut off by the bottom nav. At 320 px the meta line wraps and buttons fill the screen. None of the track information appears without scrolling.

**Evidence:** [mob-fold.png](2026-12-05-track-detail/mob-fold.png), [n320-fold.png](2026-12-05-track-detail/n320-fold.png)

#### R-2 Desktop menus on mobile

Severity: High

The track page uses `DropdownMenu` on every screen size. Track rows already switch to `BottomSheet` with `useIsMobile()`, so the same actions look and behave differently one tap apart.

**Evidence:** `app/components/track-list-item.tsx#L248`, `app/components/track-list-item.tsx#L973`, [mob-addpl.png](2026-12-05-track-detail/mob-addpl.png)

#### R-3 Add-to-playlist popover is cramped

Severity: Medium

On a phone it opens as a 288 px popover over the header, with a large empty area and a search field.

**Evidence:** [mob-addpl.png](2026-12-05-track-detail/mob-addpl.png)

#### R-4 Copy drift

Severity: Low

"Preparing...", "Adding..." (three dots, not an ellipsis), toast titled "Success", "Be the first to add one!", and "New version" with a play icon.

**Evidence:** `app/routes/library.$trackId.tsx#L465`, `app/routes/library.$trackId.tsx#L363`, `app/routes/library.$trackId.tsx#L562`

#### R-5 No contract coverage

Severity: Low

Neither DESIGN.md nor EXPERIENCE.md describes this page, so it drifted.

**Evidence:** `docs/design/EXPERIENCE.md#foundation`

Out of scope but seen: the global mobile header shows four unlabeled icons, two of them identical laptops (Admin and System) ([mob-fold.png](2026-12-05-track-detail/mob-fold.png)).

## Target layout

The owner accepted Sally's recommendation. New information groups, then how they sit on each screen.

| Group                    | Kind                    | Content                                                                                     |
| ------------------------ | ----------------------- | ------------------------------------------------------------------------------------------- |
| I-1 — Your history       | Personal stats          | Added to library on {date} · played {n} times · last played {when} · in {n} playlists       |
| I-2 — Release card       | Where it comes from     | Album with cover, track {n} of {total} (disc {d}), released {year} (original {year}), label |
| I-3 — Credits & tags     | Describing it           | Genres as chips, BPM, album artist; ISRC under "More details"                               |
| I-4 — Available as       | What you can do with it | Neutral badges: Karaoke, Video, Lyrics, Source: {service}                                   |
| I-5 — File info, demoted | Technical               | File specs move to the bottom, collapsed under "File info"                                  |

- **L-1 — Mobile:** centred cover and title (record-sleeve feel, track page only), one action row (wide Play, an add-to-playlist button, ⋯), then Your history 2 × 2 → Available as badges → lyrics preview with "Show all" → Release → Credits & tags → More from → In your playlists → File info (collapsed) → Curator block.
- **L-2 — Desktop:** header with cover left; badges and the listener actions under the title. Below it, two columns: a main column (lyrics, More from, curator block) and a 340 px fact rail (Your history, Release, Credits & tags, In your playlists, File info).
- **L-3 — Lyrics stay high:** directly under the header on desktop, after history and badges on mobile.
- Badges and genre chips use neutral slate pills, never indigo (DESIGN.md: indigo means _act here_ or _playing_).

The artifact also holds a layout sketch image; it is not copied here. L-1 to L-3 describe it in words.

## Build plan

Eight slices, built one at a time in this order. Each is a story of the epic, which carries the full fix and check.

| #   | Slice                                       | Story                                                         |
| --- | ------------------------------------------- | ------------------------------------------------------------- |
| 1   | Mobile action row + bottom sheet            | [#619](https://github.com/Seven74AI/music-library/issues/619) |
| 2   | Two-column desktop layout + section reorder | [#620](https://github.com/Seven74AI/music-library/issues/620) |
| 3   | Your history card                           | [#621](https://github.com/Seven74AI/music-library/issues/621) |
| 4   | Release card + Credits & tags               | [#622](https://github.com/Seven74AI/music-library/issues/622) |
| 5   | Available-as badges                         | [#623](https://github.com/Seven74AI/music-library/issues/623) |
| 6   | Lyrics preview                              | [#624](https://github.com/Seven74AI/music-library/issues/624) |
| 7   | State and copy pass                         | [#625](https://github.com/Seven74AI/music-library/issues/625) |
| 8   | Loading skeleton                            | [#626](https://github.com/Seven74AI/music-library/issues/626) |

Owner decisions made after the audit, recorded in the stories:

- Your history uses the signed-in user's own play count and reads "{n} plays".
- The Release card has no disc part: a track stores the total number of discs, not which disc it is on.
- The main genre is the first genre alphabetically.
- The Karaoke badge links to `/karaoke`. There is no Video badge in this epic.
- A disabled Play reads "No audio for this track yet." with Report issue, or "Add it to your library to play it." with Add to library.

Follow-ups, not filed: track rows link to this page (U-7); an offline view for downloaded tracks (S-6); labels for the global mobile header icons; a Video badge; "Success" toast titles from the shared track row; a richer "In your playlists" list (U-8).

## Screenshots

The page before the epic, admin user on seed data. These were retaken on 6 Dec 2026 from the same code and the same seed track as the audit's own screenshots, under the audit's file names.

| File                                                   | Shows                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------- |
| [mob-fold.png](2026-12-05-track-detail/mob-fold.png)   | 390 px, first screen: the buttons wrap onto three rows                    |
| [n320-fold.png](2026-12-05-track-detail/n320-fold.png) | 320 px, first screen                                                      |
| [mob-more.png](2026-12-05-track-detail/mob-more.png)   | 390 px, ⋯ opens a desktop dropdown menu                                   |
| [mob-addpl.png](2026-12-05-track-detail/mob-addpl.png) | 390 px, Add to playlist opens a popover over the header                   |
| [desk-full.png](2026-12-05-track-detail/desk-full.png) | 1280 px, full page: file specs lead; two facts stretched across the width |
| [notfound.png](2026-12-05-track-detail/notfound.png)   | 1280 px, a bad track id: "404 Track not found"                            |

![390 px, first screen](2026-12-05-track-detail/mob-fold.png)

![1280 px, full page](2026-12-05-track-detail/desk-full.png)

## Open questions

- **Accessibility depth** (A-1 to A-5): only clear WCAG 2.2 AA blockers were audited.
- **Offline downloaded tracks** (S-6): showing cached info and Play offline is assumed worthwhile; parked as a separate follow-up.
- **Dark-mode contrast** for the new pills and cards was not checked.
