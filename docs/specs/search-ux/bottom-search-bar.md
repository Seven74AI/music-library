# Design decision: bottom-anchored search bar

Status: IMPLEMENTED (#795). Author: Sally (UX). Date: 2026-12-15.

As built (#795), where the code differs from this design:

- The input has no `aria-label`; its placeholder "What do you want to listen to?" stays its accessible name.
- The type row has no right-edge fade.
- Desktop order uses `md:order-1` / `md:order-2` / `md:order-3` on the strip, dock and body, with `md:order-first` on the input row inside the dock.
- Recent is bottom-aligned with `mt-auto` (not `justify-end`), and the body is scrolled to its bottom when Recent is shown and again whenever the body resizes (a `ResizeObserver`, which also covers Android's `resizes-content` keyboard), so the newest entry stays next to the input when the list overflows. Recent and results share one scroller, so when Recent gives way to results, loading, or the empty/error state, the body returns to the top once; later result updates (load more) keep their position.
- The `visualViewport` keyboard hook only acts when the visual viewport is unzoomed, so pinch zoom does not resize the overlay. While it is active the dock uses `pb-2`.
- The real-device keyboard check (iOS Safari, Android Chrome) is not done yet. It is a manual follow-up.
- The table in section 0 describes the layout before #795.
  Scope: `app/routes/search.tsx` (the `/search` full-screen overlay). No new dependencies, no schema or API change.

## 0. Grounding: what the code does today

Verified against the source, not the brief:

| Fact                                                                                                                                                     | Where                                          | Note                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------- |
| Overlay is `fixed z-52 flex flex-col bg-background`, `inset-0 h-dvh`; with a listener room bar it is `inset-x-0 top-0` plus `bottom: ROOM_BAR_CLEARANCE` | `search.tsx:297-304`                           |                                                                  |
| `ROOM_BAR_CLEARANCE = calc(var(--bottom-bar-height, 64px) + var(--player-error-height, 0px) + env(safe-area-inset-bottom) + 4rem)`                       | `search.tsx:33-34`                             | Applied only when `listenerRoomBarVisible`                       |
| Bottom nav is **z-51**, `md:hidden`, `pb-[env(safe-area-inset-bottom)]`                                                                                  | `bottom-nav.tsx:19`                            | The brief said z-50. It is z-51. Still below the overlay's z-52. |
| Mini player / listener bar is z-50                                                                                                                       | `audio-player.tsx:1262`                        |                                                                  |
| Viewport meta is `interactive-widget=resizes-content`                                                                                                    | `root.tsx:236`                                 | Matters for the keyboard (section 5)                             |
| Header holds: `InRoomChip` (room open), back arrow, search form with clear button, then the scope row and the type row                                   | `search.tsx:306-398`                           |                                                                  |
| Body: Recent list (`!query.trim() && !isLoading`), empty state, results, error, spinner                                                                  | `search.tsx:401-477`                           |                                                                  |
| Search overlay hides the bottom nav entirely on mobile                                                                                                   | e2e comment, `tests/e2e/bottom-nav.test.ts:90` | So the back arrow is the only in-UI exit                         |
| Desktop has no bottom nav; a header link to `/search` opens the same overlay                                                                             | `root.tsx:363`                                 | Thumb reach is not a desktop concern                             |

## 1. Decision

**Move the search input, back arrow, scope toggle and type pills into a single bottom "dock" on mobile (`< md`). Keep today's top layout from `md` up. Keep results top-aligned and scrolling. Bottom-align the Recent list just above the dock.**

### Alternatives considered

| Option                                                 | Thumb reach                                                                                                                                                                                                                   | Verdict                                                           |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A. Do nothing (input and filters at the top)           | Worst. Input, back arrow and 7 filter targets all sit in the top 160px, a stretch on any phone over about 6".                                                                                                                 | Rejected: it is the owner's complaint.                            |
| B. Input at bottom only; filters stay at top           | Fixes typing but not filtering. The owner said "filter should be accessible too".                                                                                                                                             | Rejected.                                                         |
| C. Bottom dock with input and filters (**chosen**)     | Every control the user touches repeatedly sits in the bottom ~150px, the natural thumb zone. The keyboard opens directly under the input, so the typing loop (type, glance at results, adjust a filter) happens in one place. | Chosen.                                                           |
| D. Filters in a bottom sheet behind a "Filters" button | Reachable, but hides state (which scope and type are active) and adds a tap to every filter change. Filters are changed often during search.                                                                                  | Rejected. Revisit only if the dock is too tall (open question 3). |
| E. Bottom dock at all breakpoints                      | Simplest, one layout. Moves the input away from the desktop header search link for no benefit.                                                                                                                                | Fallback (open question 1).                                       |

### Why the order inside the dock is Scope, then Type, then Input (top to bottom)

- The input is the bottom-most row: it is the primary control and the one the keyboard attaches to.
- Type pills are closer to the thumb than scope: they change per query. Scope is a persisted preference (`localStorage` key `music-library:search-scope`) that changes rarely.
- The top-to-bottom order of the two filter rows is unchanged from today. Users keep their mental model.

## 2. Component layout

### Mobile (`< md`)

```
┌──────────────────────────────────────┐ overlay (fixed z-52)
│ [ InRoomChip ]  (only if roomOpen)   │ top strip, shrink-0, no border when empty
├──────────────────────────────────────┤
│                                      │
│  body: flex-1 overflow-y-auto        │
│   - results (top-aligned), or        │
│   - Recent (bottom-aligned), or      │
│   - empty / error / spinner          │
│                                      │
├──────────────────────────────────────┤ border-t
│ ( All Tracks )( My Library )         │ scope row, h-9 pills
│ ( All )( Tracks )( Albums )( Art… →  │ type row, horizontal scroll
│ [←] [🔍 What do you want to…   (×)]  │ input row, back + form
│ ░░ safe-area-inset-bottom ░░░░░░░░░░ │
└──────────────────────────────────────┘
```

### Desktop (`>= md`)

Unchanged from today: back arrow, input, scope row, type row at the top, in that order. Implemented with `md:order-first` on the dock and `md:order-*` on its rows. See the a11y note in section 6 on DOM and visual order.

### Element mapping

| Element                                                      | Position in dock            | Existing handler / state (unchanged)                                                                                                    | Changes                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scope toggle** (All Tracks / My Library)                   | Row 1                       | `handleScopeChange("all" \| "library")` → `setActiveScope`, `setSearchScope`, `doSearch(query, activeType, scope)`                      | Move only. Pills `h-9`, `gap-2`. Wrap in `role="group" aria-label="Search scope"`. Add `aria-pressed={activeScope === …}`. Keep the existing `aria-label`s ("Search all tracks", "Search my library"): the e2e tests and the visible text both rely on them.                     |
| **Type pills** (All / Tracks / Albums / Artists / Playlists) | Row 2                       | `handleTypeChange(f.value)` → `setActiveType`, `doSearch(query, type, activeScope)` over `TYPE_FILTERS`                                 | Move only. Same `h-9`, `overflow-x-auto`, `shrink-0`. Add `role="group" aria-label="Result type"` and `aria-pressed`. Keep `aria-label="Filter by …"`. Add `scroll-px` and a right-edge fade so the cut-off pill reads as scrollable.                                            |
| **Back arrow**                                               | Input row, left of the form | `handleCancel` → `navigate(-1)`                                                                                                         | Move from the top header to the dock. Button becomes `h-11 w-11` (44px). Keep `aria-label="Back"` (`tests/e2e/search.test.ts:96` uses `getByLabel("Back")`).                                                                                                                     |
| **Search input**                                             | Input row, `flex-1`         | `handleInputChange` → `setQuery`, `doSearch`; `handleSubmit` → `addRecentSearch`, `navigate("/search?q&type", { replace })`; `inputRef` | Move only. Keep `h-12`, `type="search"`, placeholder (e2e keys on it). Add `aria-label="Search music"`, `enterKeyHint="search"`, `autoCapitalize="off"`. Keep a 16px+ font so iOS does not zoom. Keep the auto-focus effect (`focusedLocationKey`, `inputRef.current?.focus()`). |
| **Clear button**                                             | Inside the input, right     | `setQuery("")`, `setActiveType("all")`, `inputRef.current?.focus()`                                                                     | Hit area grows from `p-1` plus a 16px icon (about 24px) to `h-10 w-10` (40px) with a 16px icon. Input padding goes from `pr-4` to `pr-12`. Today the button overlaps long text, an existing defect that this change fixes. Keep `aria-label="Clear search"`.                     |
| **InRoomChip**                                               | Top strip, unchanged        | n/a                                                                                                                                     | Stays at the top. It is informational, not a frequent control.                                                                                                                                                                                                                   |

The `<form>` keeps `onSubmit={handleSubmit}`. Wrap the whole dock in `<div role="search" aria-label="Search music library">`, so the controls form one landmark. The input stays in the form. The pills are not form controls, so keep `type="button"` on every pill and on the back button, so they never submit the form.

### Spacing (design targets)

Dock = 8 + 36 (scope) + 8 + 36 (type) + 8 + 48 (input) + 8 = about 152px, plus the safe-area inset when applicable. Use `px` from the existing `container` class.

- Controls: pills at least 36px high with 8px gaps. WCAG 2.5.8 passes at 24px. 44px is the Apple/Material recommendation, and this is a deliberate compromise to protect result space. Back and Clear are at least 40px and 44px.
- Dock: `bg-background border-t`. No shadow or blur is needed because the dock is a flex sibling, not an overlay on the list. Nothing scrolls underneath it.
- Body: no extra bottom padding for the dock, since it is a flex sibling and cannot cover the last result. Keep `py-4`.

## 3. Recent searches placement (owner's open question)

**Recommendation: keep "Recent" in the scrolling body, bottom-aligned, so the list sits directly above the dock with the most recent item closest to the input.**

Why:

1. Thumb reach is the whole point of the change. A Recent list that hangs from the top forces the same stretch the owner is trying to remove. Recent items are tapped as often as filters.
2. It mirrors the bottom-bar convention in mobile browsers, where suggestions grow upward from the address bar.
3. Keeping Recent in the body (not inside the dock) keeps the dock fixed at about 152px. Putting up to 8 rows (about 400px) in the dock would crush the viewport once the keyboard is open.
4. It disappears when `query` is non-empty, exactly as today (`showRecentSearches = !query.trim() && !isLoading`). Nothing changes in the state logic.

Details:

- Body wrapper for the Recent state: `min-h-full flex flex-col justify-end`. The `<h2>` "Recent" stays above the list.
- **Order**: render the array reversed (oldest first, newest last) so the newest item is nearest the input **and** DOM order equals visual order. Do not use `flex-col-reverse`, which would break reading and focus order (WCAG 1.3.2, 2.4.3). Screen readers hear oldest first, so give the `<ul>` `aria-label="Recent searches, newest last"`. (If the reversed-order reading is judged too odd, fall back to the existing newest-first top-aligned list. It is the safe default.) This reversal and the scroll-to-end apply only below `md`, where the input sits under the list; the page tracks the breakpoint live with `matchMedia`. At `md` and up, where the input is above the list, keep storage order (newest first), open the body at the top, and label the list "Recent searches".
- Rows: `min-h-12`; the remove button grows from `p-1` plus a 12px icon (about 20px) to `h-10 w-10`. The tap target for the row stays `handleRecentClick(q)`; removal stays `removeRecentSearch(q)` + `setRecentSearches(getRecentSearches())`.
- Empty state (no recents): keep it centered in the body. Do not bottom-align.
- Results state: **top-aligned and scrolling as today**. Do not reverse result lists: infinite scroll (`onLoadMore`, ADR 021) assumes growth downward, and reversed lists complicate scroll anchoring.
- Out of scope: "Clear all" for Recent (candidate follow-up).

## 4. Back arrow placement

**Move it into the dock, left of the input: `[←] [ input … (×) ]`.**

- Rationale: on mobile the overlay covers the bottom nav (z-52 over z-51), so the back arrow is the only visible exit. If it stayed top-left, one-handed use would still need a thumb stretch to leave search, which defeats the change. Placing it next to the input also matches today's left-to-right arrangement, just lower.
- Cost: about 52px of input width (44px button plus 8px gap). On a 375px viewport the input is still about 290px wide.
- Behavior is unchanged: `handleCancel` → `navigate(-1)`. System back (Android) and iOS edge-swipe still work.
- At `md+` it returns to the top-left, in its current place.
- Observed, not changed here: a cold deep link to `/search?q=…` followed by Back leaves the app, because `navigate(-1)` has no in-app history. Existing behavior; candidate follow-up (open question 5).

## 5. Safe-area and existing-bar interactions

Layers on mobile: bottom nav z-51 and mini player/listener bar z-50 are both **under** the overlay (z-52); dialogs are z-53. The overlay already hides both.

| Situation                                         | Overlay geometry (unchanged)                                                                                                                          | Dock bottom padding                                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **No room bar** (default)                         | `inset-0 h-dvh`; the overlay reaches the physical screen bottom                                                                                       | `pb-[max(env(safe-area-inset-bottom),0.5rem)]`. The dock must clear the home indicator.       |
| **Listener room bar visible** (`roomBarVisible`)  | `inset-x-0 top-0`, `bottom: ROOM_BAR_CLEARANCE`. The overlay ends above the bar and the clearance **already includes** `env(safe-area-inset-bottom)`. | `pb-2` only. Adding the inset again would double-count it and leave a gap above the room bar. |
| **Player error banner** (`--player-error-height`) | Already inside `ROOM_BAR_CLEARANCE` when the room bar shows; otherwise covered by the overlay as today                                                | No change                                                                                     |
| **Keyboard open**                                 | See below                                                                                                                                             | See below                                                                                     |

Implementation note: keep `ROOM_BAR_CLEARANCE` as the single source of truth for the room-bar case and do not copy its math into the dock. The dock only chooses between two padding values using the existing `roomBarVisible` boolean.

### Keyboard (the biggest risk)

- `root.tsx:236` sets `interactive-widget=resizes-content`. On Chromium Android the layout viewport shrinks when the keyboard opens, so the overlay (`inset-0 h-dvh`) shrinks and the dock rides directly above the keyboard. Expected to work without extra code.
- **iOS Safari does not, to my knowledge, honor `interactive-widget`**; the keyboard overlays the page and `position: fixed; bottom` elements can end up behind it. This is new risk introduced by bottom-anchoring: the old top layout never sat near the keyboard. The story **must** be verified on a real iOS device or the iOS simulator. If it fails, the mitigation uses no new dependency: a `window.visualViewport` `resize`/`scroll` listener that sets the overlay's height to `visualViewport.height` (and `top` to `visualViewport.offsetTop`) while the input is focused. Keep it inside `search.tsx` or a small local hook.
- Room bar plus keyboard: the room bar is hidden behind the keyboard anyway, but `bottom: ROOM_BAR_CLEARANCE` would keep the overlay about 130px off the keyboard, an empty band right where space is scarcest. Recommended default: while the keyboard is open (input focused and `visualViewport` shorter than the layout viewport by 150px or more), drop the clearance (`bottom: 0`). Acceptable v1 fallback: accept the gap. That is the rare room-listener-searching case.
- Results space check at 375x667 with a roughly 260px keyboard: about 667 - 260 - 152 = 255px for the body. Tight but usable. See open question 3.

## 6. Accessibility

- **Landmark**: the dock is `role="search"` with an accessible name. Screen-reader users can jump to it directly. The results container gets `aria-live="polite"`-style announcement only if the existing `SearchResults` does not already announce counts (check; do not double-announce).
- **Focus order**: on mobile, DOM order equals visual order top to bottom (top strip, body, scope, type, back, input, clear). The input is auto-focused on open, so keyboard and switch users start in the right place. At `md+` the dock is moved visually to the top with CSS `order`, so visual order (input, scope, type, results) differs from DOM order (results, scope, type, input) there. This is the main a11y cost of the dual layout. Mitigations: the input is auto-focused; the dock is a named landmark. The story's review gate: tab through at `md` and confirm it is acceptable. If not, take the fallback in open question 1 (bottom dock at all sizes) rather than ship a confusing order.
- **Pills**: `<button type="button" aria-pressed>` inside labelled groups. Selected state must not depend on color alone: keep `bg-primary text-primary-foreground` and add `font-semibold` or a check icon for the selected pill (WCAG 1.4.1). Existing `aria-label`s contain the visible words ("Search all tracks" contains "All Tracks"), which satisfies 2.5.3 (label in name).
- **Clear / Back**: `aria-label` kept; focus returns to the input after Clear (existing). After Back there is nothing to restore.
- **Keyboard**: Enter submits (`enterKeyHint="search"` shows a "Search" key on mobile keyboards). Esc on desktop: out of scope, no new shortcut.
- **Reflow and zoom**: at 200% text size or 320px width the type row still scrolls horizontally; scope pills wrap rather than clip (`flex-wrap`).
- **Reduced motion**: the dock is static, no new animation.
- **Safe area**: the viewport meta (`root.tsx:236`) has no `viewport-fit=cover`. On iOS without it, `env(safe-area-inset-bottom)` can resolve to 0 in browser mode. That matches the bottom nav's existing behavior, so it is not a regression. Verify the dock clears the home indicator in the installed PWA (standalone) and in Safari. Do not change the viewport meta in this story.

## 7. Open product or behavior questions (with recommended defaults)

1. **Desktop**: bottom dock at all sizes, or mobile only? Default: mobile only (`< md`); desktop keeps the current top layout. Fallback if the dual-layout tab order is judged poor: dock at the bottom everywhere.
2. **Clear button resets the type filter to "All"** (`setActiveType("all")`, `search.tsx:343`). With filters now prominent, this feels like a surprise. Default: leave as is for this story; it is existing behavior and outside the request. Consider keeping the filter in a follow-up.
3. **Dock height (about 152px)**: acceptable, or should scope collapse (for example a single combined chip row) when the keyboard is open? Default: keep two rows, measure on 375x667, and revisit only if the results area is judged too small.
4. **Recent order**: newest nearest the input (recommended), or keep newest-first from the top? Default: newest nearest the input.
5. **Back with no in-app history** (cold deep link): should Back fall back to `/` instead of leaving the app? Default: no change here; file separately.
6. **Pending debounce on Clear**: Clear does not cancel a pending debounced fetch (`debounceRef`), so a stale response can arrive after clearing. Harmless today (`showResults` requires a query). Default: out of scope.

## 8. Draft story (ready to file; one story)

> Not filed. No labels applied. Per policy, `ready-for-agent` is added only on explicit request.

**Title**: Search page: one-handed search with the search bar and filters at the bottom on mobile

**Parent / context**: search overlay (`app/routes/search.tsx`). ADR 009 (global FTS5 search) is a backend decision and unaffected. Only ADR 009 was checked; no other search-UI ADR was identified by title.

**Problem**
On a phone the search input, back arrow, scope toggle and type pills are at the top of the screen. They cannot be reached with one thumb. Owner: "putting the search bar on bottom of the page would be more easier to use for a user. Because it's accessible with only one hand." and "filter should be accessible too".

**Scope**
Below `md`, move the search dock (scope toggle, type pills, back arrow, input, clear button) to the bottom of the `/search` overlay. Bottom-align the Recent list above it. At `md` and up, keep today's top layout. No change to search behavior, API, URL params, or Recent storage.

**Acceptance criteria**

1. On a viewport narrower than `md`, the order top to bottom is: in-room chip (if a room is open), scrolling body, scope row, type row, input row. The input row is `[Back] [search input with Clear]`.
2. Every control keeps its current behavior and accessible name: placeholder "What do you want to listen to?", `Back`, `Clear search`, `Search all tracks`, `Search my library`, `Filter by all|tracks|albums|artists|playlists`. Existing handlers (`handleScopeChange`, `handleTypeChange`, `handleCancel`, `handleSubmit`, `handleInputChange`) are reused.
3. The input is auto-focused on open as today.
4. With no room bar, the dock clears the home indicator (`env(safe-area-inset-bottom)`). With the listener room bar visible, the overlay still stops at `ROOM_BAR_CLEARANCE`, the dock does not add the inset a second time, and the room bar is never covered (existing `search.ui.test.tsx` cases still pass).
5. With the keyboard open on Android Chrome and on iOS Safari, the whole dock is visible above the keyboard and not clipped. Document how the iOS case was verified. If it required a `visualViewport` fallback, that lives in `search.tsx` or a local hook with no new dependency.
6. Recent searches: when the query is empty and recents exist, the list is bottom-aligned directly above the dock, newest nearest the input, with DOM order equal to visual order. The row remove buttons and Clear are at least 40px targets. The empty state stays centered. With a non-empty query, results are top-aligned and infinite scroll works as before.
7. The type and scope pills expose `aria-pressed`, sit in labelled groups, and the selected pill is distinguishable without color alone. The dock is a `role="search"` landmark. The Clear button no longer overlaps long query text (`pr-12`).
8. At `md` and up the layout matches today's. Keyboard Tab order at `md` is checked and recorded in the PR; if unacceptable, fall back to the dock at the bottom for all sizes and note it in the PR.
9. Docs: if any file in `docs/` describes the search layout, update it in the same PR (`docs/CONTEXT.md` mentions search only generally; check before editing).

**Tests (follow `testingprinciples.md`)**

- Update or extend `app/routes/search.ui.test.tsx` for DOM order and landmark/`aria-pressed` assertions. The existing selectors (placeholder, labels) should keep working unchanged.
- E2E `tests/e2e/search.test.ts` and the Back step in `tests/e2e/bottom-nav.test.ts:90` should pass without selector changes. Add one mobile-viewport (375x667) smoke check that the filter pills and input are within the bottom 40% of the viewport.
- Manual: Android Chrome and iOS Safari keyboard check (AC 5).

**Out of scope**
Desktop redesign, reversed or bottom-growing result lists, "Clear all" recents, changing Clear's filter-reset, Back-fallback routing, any search API or ranking change.

**Implementation hints (non-binding)**
Reorder the JSX in `search.tsx` into strip / body / dock. Use `md:order-first` and per-row `md:order-*` for the desktop layout. Dock padding: `pb-[max(env(safe-area-inset-bottom),0.5rem)]` normally, `pb-2` when `roomBarVisible`. Do not touch `ROOM_BAR_CLEARANCE`.

**Risks**
iOS keyboard and fixed-bottom behavior (section 5); dock height versus result space on short screens; desktop tab order if the dual layout is kept.

### Suggested split

One story (above). If the iOS `visualViewport` fix turns out to be non-trivial, split it into a follow-up story ("Keep the search dock above the iOS keyboard") rather than growing this one. Not drafted.
