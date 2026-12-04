# Changelog

Notable user-facing changes, newest first. This file starts with the 7D Music identity refresh (epic #559); earlier releases predate it.

## 7D Music identity refresh — 2026-12-04

The visual and interaction identity of the music library is rebuilt end to end: a new indigo theme, seven-bars logo, generated covers, and a mobile player that flows from library to mini player to full player, with calm state messaging throughout. Epic #559.

### Theme and brand
- Indigo theme and Bricolage Grotesque headings (#560).
- Seven-bars logo lockup and app icons (#561).
- Generated covers replace every document-icon placeholder (#562).

### Library and loading
- Skeleton shimmer, staggered reveal, press feedback and now-playing bars; "Now playing" is announced and the current row uses the brand indigo (#563).

### Player
- Floating mini player card: rises on queue start, skips on swipe, opens the full player on tap, never hides content, and gains a "Close player" row in the queue sheet (#564).
- Full player sheet: record disc peek and spin, play/pause morph with ring pulse, and a thick seekable progress bar (drag, tap, arrow keys, Page Up/Down) (#565).
- Track actions and add-to-playlist bottom sheet (#566).

### States and tone
- Calm microcopy for autoplay-blocked ("Tap play to start."), buffering, offline rows, empty and error states; reduced-motion and screen-reader fallbacks throughout (#567).
- Install prompt shows once on Home with shared dismissal across the card and bottom banner (#568).
