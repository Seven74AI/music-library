---
name: 7D Music
description: Personal music library PWA, mobile first. shadcn/ui on React Router + Tailwind v4; this DESIGN.md specifies the brand-layer delta over the existing theme in app/styles/tailwind.css.
status: final
updated: 2026-12-02
colors:
  # Brand overrides. Every unlisted shadcn token (background, foreground, card,
  # popover, secondary, muted, muted-foreground, accent, border, input,
  # destructive) keeps its current value in app/styles/tailwind.css.
  primary: "#4F46E5"
  primary-foreground: "#FFFFFF"
  primary-dark: "#818CF8"
  primary-foreground-dark: "#0F172A"
  brand-tint: "#EEF0FF"
  brand-tint-dark: "#1E1B4B"
  brand-ink: "#3730A3"
  brand-ink-dark: "#C7D2FE"
  ring: "#4F46E5"
  ring-dark: "#818CF8"
  logo-tile: "#4F46E5"
  logo-bar: "#FFFFFF"
  player-surface: "#0F172A"
  player-surface-dark: "#1E293B"
  player-foreground: "#FFFFFF"
  player-muted: "#94A3B8"
  progress-track: "#E2E8F0"
  progress-track-dark: "#334155"
  vinyl: "#111111"
  vinyl-groove: "#2A2A2A"
  # Generated-cover palette: 8 background / shape pairs. Never includes the primary.
  cover-1-bg: "#F3D9B1"
  cover-1-fg: "#B6452C"
  cover-2-bg: "#C9302C"
  cover-2-fg: "#FFE08A"
  cover-3-bg: "#2A2347"
  cover-3-fg: "#8B7BFF"
  cover-4-bg: "#0E3B3A"
  cover-4-fg: "#5FD0C4"
  cover-5-bg: "#E8E4DA"
  cover-5-fg: "#1F2937"
  cover-6-bg: "#1E3A5F"
  cover-6-fg: "#F59E7B"
  cover-7-bg: "#D8E3D1"
  cover-7-fg: "#3F6B4A"
  cover-8-bg: "#5E5418"
  cover-8-fg: "#F2E6B0"
typography:
  # Body, labels, inputs, numbers and captions stay on the system UI stack
  # (Tailwind default font-sans). Only headings change.
  heading-page:
    fontFamily: "Bricolage Grotesque"
    fontSize: 28px
    fontWeight: "800"
    lineHeight: "1.15"
    letterSpacing: -0.01em
  heading-page-desktop:
    fontFamily: "Bricolage Grotesque"
    fontSize: 32px
    fontWeight: "800"
    lineHeight: "1.1"
    letterSpacing: -0.01em
  heading-section:
    fontFamily: "Bricolage Grotesque"
    fontSize: 20px
    fontWeight: "700"
    lineHeight: "1.25"
  heading-card:
    fontFamily: "Bricolage Grotesque"
    fontSize: 17px
    fontWeight: "700"
    lineHeight: "1.3"
  player-title:
    fontFamily: "Bricolage Grotesque"
    fontSize: 24px
    fontWeight: "800"
    lineHeight: "1.2"
  wordmark-top:
    fontFamily: "system-ui"
    fontWeight: "300"
    lineHeight: "1.05"
  wordmark-bottom:
    fontFamily: "Bricolage Grotesque"
    fontWeight: "800"
    lineHeight: "1.05"
  body:
    fontFamily: "system-ui"
    fontSize: 16px
    fontWeight: "400"
    lineHeight: "1.5"
  body-sm:
    fontFamily: "system-ui"
    fontSize: 14px
    fontWeight: "400"
    lineHeight: "1.45"
  caption:
    fontFamily: "system-ui"
    fontSize: 13px
    fontWeight: "400"
    lineHeight: "1.4"
rounded:
  # shadcn --radius (0.5rem) and its sm/md/lg/xl derivatives are inherited.
  cover-sm: 8px
  cover-md: 10px
  cover-lg: 16px
  logo-tile: 25%
  card-player: 16px
  sheet: 22px
  full: 9999px
spacing:
  # Tailwind 4-based scale inherited. Named additions only.
  touch-target: 44px
  player-inset: 10px
  bottom-nav-height: 64px
  logo-clear-space: 25%
components:
  # {colors.background} and {colors.muted} are inherited shadcn tokens from app/styles/tailwind.css.
  button-primary:
    background: "{colors.primary}"
    foreground: "{colors.primary-foreground}"
  nav-item-active-desktop:
    background: "{colors.brand-tint}"
    foreground: "{colors.brand-ink}"
  nav-item-active-mobile:
    foreground: "{colors.primary}"
  focus-ring:
    color: "{colors.ring}"
    width: 2px
    offset: 2px
  logo-mark:
    background: "{colors.logo-tile}"
    bar: "{colors.logo-bar}"
    radius: "{rounded.logo-tile}"
  now-playing-bars:
    color: "{colors.primary}"
    count: 3
  track-row-current:
    title: "{colors.brand-ink}"
  mini-player-mobile:
    background: "{colors.player-surface}"
    foreground: "{colors.player-foreground}"
    radius: "{rounded.card-player}"
    inset: "{spacing.player-inset}"
  full-player-sheet:
    background: "{colors.background}"
    cover-radius: "{rounded.cover-lg}"
    title: "{typography.player-title}"
  play-button:
    background: "{colors.primary}"
    foreground: "{colors.primary-foreground}"
    size: 64px
    size-mini: 44px
  progress-bar:
    track: "{colors.progress-track}"
    fill: "{colors.primary}"
    thumb: "{colors.primary}"
    height-mobile: 6px
    height-desktop: 4px
    thumb-size: 18px
  record-disc:
    vinyl: "{colors.vinyl}"
    groove: "{colors.vinyl-groove}"
    label: "{colors.primary}"
  generated-cover:
    radius-list: "{rounded.cover-sm}"
    radius-card: "{rounded.cover-md}"
    radius-player: "{rounded.cover-lg}"
  bottom-sheet:
    background: "{colors.background}"
    radius: "{rounded.sheet}"
  skeleton-shimmer:
    base: "{colors.progress-track}"
    highlight: "{colors.muted}"
---

## Brand & Style

7D Music is a personal music library you own: calm, roomy, and out of the way until music is playing. The brand layer is deliberately thin. The shadcn layout, slate neutrals and system UI font stay as they are. On top of them sit four additions: one indigo accent, a heading font, the seven-bars logo, and covers that are never blank. The one place the app gets lively is **what's playing now**. Indigo bars move, the record spins, and that's the brand moving.

Source of the decisions: [visual identity canvas, “Round 3 · Evolve today's design”](https://claude.ai/artifact/6yvdDjgeU11ThRM3xUTiAk). This file wins on any conflict with the canvas.

## Colors

- **Indigo (`{colors.primary}` / `{colors.primary-dark}`)** is the only brand colour. It is used for primary buttons, the play button, the active navigation item, now-playing bars, progress fill, focus rings and the logo tile. It replaces shadcn's near-black `primary`, so every default `Button` becomes indigo.
- **Indigo tint and ink (`{colors.brand-tint}` + `{colors.brand-ink}`)** mark selected-but-not-pressed things: the active desktop nav pill, the current track's title, and the explore panel on Home. In dark mode they become `{colors.brand-tint-dark}` and `{colors.brand-ink-dark}`.
- **Player surface (`{colors.player-surface}`)**: the floating mobile mini player is a dark card in both themes [ASSUMPTION: dark in light theme too, as on the canvas], so it reads as one object above the content.
- **Cover palette (`cover-1` to `cover-8`)** exists only for generated covers. It never includes indigo, so the brand colour keeps its meaning.
- **Everything else** inherits from the existing theme. Destructive red stays shadcn's.

Contrast (WCAG AA, computed): white on indigo 6.3:1. Brand ink on tint 8.8:1. Brand ink on white 9.9:1. Light indigo on the dark background 6.7:1. Dark text on light indigo 6.0:1. Ink-dark on tint-dark 10.7:1. Player muted text on the player surface 7.0:1 (light) and 5.7:1 (dark). Indigo as a non-text indicator on white is 6.3:1.

Don't use indigo for decoration, illustration, large background fills, chart series or status badges. Indigo means _you can act here_ or _this is playing_.

## Typography

**Bricolage Grotesque** is used for headings only: page titles (`{typography.heading-page}`, `{typography.heading-page-desktop}` from `md`), section titles such as “Recently added” (`{typography.heading-section}`), card titles (`{typography.heading-card}`), the full-player track title (`{typography.player-title}`) and the word “Music” in the logo. Serve it from the app's own origin (self-hosted woff2, `font-display: swap`, weights 600–800 only) so the Content-Security-Policy stays at `font-src 'self'`.

Everything else stays on the system UI stack: body, labels, buttons, inputs, track rows, durations and captions. Track and artist names in lists stay system font, because they are data, not headings. The existing `--text-*` scale in `tailwind.css` remains valid for body sizes.

## Layout & Spacing

The layout, `container` utility and Tailwind spacing scale are inherited unchanged. On mobile, the bottom nav is `{spacing.bottom-nav-height}` tall. The floating mini player sits above it, inset `{spacing.player-inset}` from the screen edges. Content needs bottom padding equal to nav plus player height, so the last row is never hidden. Every tappable element has a hit area of at least `{spacing.touch-target}`.

## Elevation & Depth

shadcn shadows are inherited. Three additions: the mobile mini player, the full-player cover and bottom sheets each get one soft shadow (`0 10px 24px rgba(15,23,42,.2)`). Elevation never marks hierarchy elsewhere.

## Shapes

The shadcn radius (0.5rem) is inherited for controls and cards. Covers scale their radius with their size: `{rounded.cover-sm}` in lists, `{rounded.cover-md}` in grids, `{rounded.cover-lg}` in the full player. The mobile mini player uses `{rounded.card-player}`, bottom sheets `{rounded.sheet}` on their top corners. Pills (`{rounded.full}`) are kept for search and toggle chips, and as neutral slate pills (`secondary-foreground` text on `secondary`, never indigo) for genre chips and Available-as badges.

## Components

shadcn components (`Button`, `Card`, `Dialog`, `Sheet`, `DropdownMenu`, `Toast`, `Skeleton`, `Slider`, `Tabs`) stay as they are, apart from the new `primary` value. Brand-layer components:

- **Logo mark.** A rounded tile (`{rounded.logo-tile}` of its size) in `{colors.logo-tile}` holding **seven white bars**, centred vertically like a waveform.
  - Bar heights are 21%, 39%, 54%, 32%, 46%, 25% and 14% of the tile, left to right.
  - Bar width is about 5.5% of the tile and the gap about 5.5%, with rounded bar ends.
  - Reference sizes: 56 px tile with 3 px bars and 3 px gaps; 96 px with 6 px and 5 px; 40 px with 3 px and 2 px.
  - At 24 px and below (favicon, small tabs), draw five bars by dropping the two shortest outer bars, with 2 px bars and 1 px gaps. [ASSUMPTION: five-bar favicon simplification]
  - The tile colour is the same in light and dark themes.
- **Logo lockup.** The tile, then a 10–12 px gap, then the stacked wordmark: “7D” in `{typography.wordmark-top}` over “Music” in `{typography.wordmark-bottom}`. “Music” is set about 10% larger than “7D”. Clear space around the lockup is at least 25% of the tile size. Minimum tile size is 20 px.
- **App icons (PWA).** Full-bleed `{colors.logo-tile}` with the bars inside the central 80% safe zone, so the maskable icon survives any mask shape. Regenerate `favicon.ico`, the `apple-touch-icon` and the 192 and 512 icons in `public/favicons/`. Keep the manifest entries as they are; update `theme_color` to `{colors.primary}`. [ASSUMPTION: theme colour becomes indigo]
- **Generated cover.** Used only when a track, album or playlist has no real artwork; real artwork always wins.
  - A hash of the item's title, plus the artist for tracks, picks one of 8 colour pairs and one of 5 shapes: circle, square, rounded square, half-disc, leaf.
  - The shape fills 50% of the tile, centred, in the pair's `-fg` colour on its `-bg` colour.
  - There is no text and no icon. The same input always produces the same cover in both themes.
  - Radius follows the size rule in Shapes. This replaces the blank document icon everywhere.
- **Now-playing bars.** Three bars in `{colors.primary}`. Use 3 px bars with 2 px gaps at 12–16 px high in rows and the mini player; inside a cover, put them on a white chip.
- **Current track row.** The title in `{colors.brand-ink}` plus now-playing bars at the end of the row.
- **Mobile mini player.**
  - A `{components.mini-player-mobile.background}` card floating above the bottom nav.
  - It holds a cover (40 px), the title, now-playing bars and a 44 px play/pause button.
  - On desktop (`md` and up), it stays the full-width bottom bar with an indigo play button and progress bar.
- **Full player sheet.** Opens from the mini player. It is anchored to the bottom with `{rounded.sheet}` top corners and is as tall as its content, capped at 85% of the viewport height.
  - Contents: a grab handle, the cover at `{rounded.cover-lg}` with the record disc behind it, the title in `{typography.player-title}`, the artist, the progress bar, and a 64 px play button with previous and next on either side.
- **Record disc.** A vinyl disc in `{colors.vinyl}` with grooves in `{colors.vinyl-groove}` and an indigo centre label. It sits behind the cover in the full player and on the desktop bar, slides out to the right by about 35% of the cover width while playing, and slides back behind the cover when paused.
- **Progress bar.**
  - The track is `{components.progress-bar.height-mobile}` on mobile and `{components.progress-bar.height-desktop}` on desktop, with an indigo fill.
  - On mobile the 18 px thumb is always visible.
  - On desktop the thumb appears on hover or focus and while dragging.
  - The hit area is at least 44 px tall.
- **Bottom sheet.** Used for add to playlist and track actions on mobile: `{colors.background}` with a `{rounded.sheet}` top radius, a grab handle, and rows at least 52 px tall over a dimmed backdrop. On desktop, the same actions use dropdown menus and dialogs.
- **Skeleton shimmer.** Replaces the blank document-icon boxes while content loads: `{colors.progress-track}` with a lighter moving highlight, shaped like the covers and text lines it stands in for.

## Do's and Don'ts

| Do                                                             | Don't                                                          |
| -------------------------------------------------------------- | -------------------------------------------------------------- |
| Keep shadcn defaults for anything not listed here              | Restyle shadcn components beyond the new `primary`             |
| Use indigo only for actions, focus, the logo and “playing now” | Use indigo for decoration, illustration, charts or large fills |
| Use Bricolage Grotesque for headings and the “Music” wordmark  | Set track names, buttons or body text in Bricolage             |
| Show a generated cover whenever there is no artwork            | Show a blank box, a document icon or initials as a cover       |
| Keep real artwork whenever it exists                           | Tint or crop real artwork to match the brand                   |
| Keep the logo tile indigo in both themes                       | Recolour, outline or add effects to the logo                   |
