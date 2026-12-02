---
title: "7D Music — System UX Design"
template: ux-system
label: "System UX Design"
version: 1.0.0
category: ux-product
status: final
created: "2026-12-02"
updated: "2026-12-02"
sources:
  - https://claude.ai/artifact/6yvdDjgeU11ThRM3xUTiAk
  - ../../app/styles/tailwind.css
  - ../decisions/013-pwa.md
---

# 7D Music — System UX Design

## Table of Contents

- [Design brief and foundation](#design-brief-and-foundation): scope, posture, sources
- [Visual identity and tokens](#visual-identity-and-tokens): indigo, Bricolage, logo, covers
- [Information architecture](#information-architecture): surfaces and player layers
- [Component and state patterns](#component-and-state-patterns): brand components, states
- [Interaction and accessibility](#interaction-and-accessibility): gestures, motion, WCAG AA
- [Key system flows](#key-system-flows): play, skip, add to playlist
- [Artifacts and handoffs](#artifacts-and-handoffs): canvas and what builders read
- [Open questions](#open-questions)

## Design brief and foundation

An identity refresh of the existing 7D Music app: a mobile-first PWA built with React Router, Tailwind v4 and shadcn/ui. It is not a redesign. The current layout, navigation, slate neutrals and system UI font are kept. Design-system posture: **component-library delta over shadcn**. Only brand-layer overrides are specified.

- Visual contract: [DESIGN.md](DESIGN.md)
- Experience contract: [EXPERIENCE.md](EXPERIENCE.md)
- Decisions came from the [visual identity canvas](https://claude.ai/artifact/6yvdDjgeU11ThRM3xUTiAk), page “Round 3 · Evolve today's design”.
- Current tokens: [app/styles/tailwind.css](../../app/styles/tailwind.css). App icons: [ADR 013 — PWA](../decisions/013-pwa.md).
- Accessibility target: WCAG 2.2 AA.

## Visual identity and tokens

- **One accent:** indigo `#4F46E5` (dark theme `#818CF8`) replaces shadcn's near-black `primary`. It is used for actions, focus, the logo, and anything that marks what's playing now. A tint and ink pair (`#EEF0FF` / `#3730A3`) marks selected states.
- **Headings only:** Bricolage Grotesque for page, section and card titles and the full-player title. Everything else stays on the system font.
- **Logo:** the seven-bars tile (option B) beside a stacked “7D / Music” wordmark. It is static, the same tile colour in both themes, and becomes five bars at favicon size.
- **Generated covers:** 8 colour pairs × 5 shapes, picked from a hash of the title (plus artist for tracks). They replace the document icons; real artwork always wins.
- Details and contrast checks: [DESIGN.md › Colors](DESIGN.md#colors) and [DESIGN.md › Components](DESIGN.md#components).

## Information architecture

No new surfaces. Mobile uses the bottom nav, a floating mini player and a full player sheet; desktop keeps the top nav and the full-width player bar. Track actions open a bottom sheet on mobile and stay as dropdowns on desktop. See [EXPERIENCE.md › Information Architecture](EXPERIENCE.md#information-architecture).

## Component and state patterns

Brand components: logo, generated cover, now-playing bars, current track row, mini player, full player sheet with record disc, progress bar, bottom sheet, skeleton shimmer. Visual specs are in [DESIGN.md › Components](DESIGN.md#components); behaviour is in [EXPERIENCE.md › Component Patterns](EXPERIENCE.md#component-patterns). Loading, empty, playing, paused, buffering, autoplay-blocked, offline, error and focus states are in [EXPERIENCE.md › State Patterns](EXPERIENCE.md#state-patterns).

## Interaction and accessibility

Tap first: nothing depends on hover. Press feedback, swipe to skip, and swipe down to close. The motion set is specified with triggers, timings and reduced-motion fallbacks in [EXPERIENCE.md › Motion](EXPERIENCE.md#motion). The WCAG 2.2 AA floor (contrast, focus, 44 px targets, gesture alternatives, motion, screen readers) is in [EXPERIENCE.md › Accessibility Floor](EXPERIENCE.md#accessibility-floor).

## Key system flows

Three flows with their failure paths: play from the library, skip and open the full player, add to a playlist. See [EXPERIENCE.md › Key Flows](EXPERIENCE.md#key-flows).

## Artifacts and handoffs

- **Canvas** (reference only): [7D Music — visual identity directions](https://claude.ai/artifact/6yvdDjgeU11ThRM3xUTiAk). The relevant boards are Evolved, Logo — sound bars (option B), and Motion — mobile first. The desktop motion board is an effect library only.
- `DESIGN.md` and `EXPERIENCE.md` win on any conflict with the canvas.
- No mockups are promoted into this folder; the canvas boards stay the visual reference.
- **Next step:** Sofia (`bmad-agent-po`) slices this into an epic and stories that cite the sections above.

## Open questions

| Question                                                                                                                          | Owner                     | Revisit when         |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------- |
| Five-bar favicon at 24 px and below: confirm it reads well when rendered                                                          | Builder of the logo story | First favicon render |
| Proposed microcopy, offline and buffering treatments, toast timings, swipe threshold and keyboard seek steps are Sally's defaults | Product owner             | Story refinement     |
