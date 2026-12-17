# UX placement: YouTube filter and results on the search page

Status: DRAFT (Sally, UX Designer, 2026-12-15). No issues, labels, commits or tests were made. Companion to `prd.md` (R1–R24 are authoritative). Read `docs/specs/search-ux/bottom-search-bar.md` first: it is the layout this builds on, and it is implemented (#795).

Grounded in `app/routes/search.tsx`, `app/components/search-results.tsx`, `app/components/track-list-item.tsx` and `app/routes/library.$trackId.tsx` on `main` at `b0bcc9ab`. Widths below are my arithmetic, not measurements; the builder must measure at 320, 360, 375 and 390 px.

## 0. Decisions in one screen

| #   | Question                        | Decision                                                                                                                                                                                                                                                                     |
| --- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Where does the filter live?     | A separate on/off toggle button **in the scope row of the bottom dock**, right-aligned, outside the scope group. Not a third scope option, not a type pill, not a new row. Not rendered at all in My Library scope.                                                          |
| 2   | Where do the results sit?       | Their own labelled section **below** the catalog results, inside the same scrolling body. Never interleaved. A "jump to YouTube" row at the top of the results covers a long catalog list. With no catalog hits, the section moves up and replaces the dead-end empty state. |
| 3   | How is a YouTube row different? | Tinted card container, 16:9 thumbnail with a duration chip, channel name as the subtitle, a labelled **Add** button, and a title that opens YouTube in a new tab. No play control.                                                                                           |
| 4   | Badges                          | Reuse the existing "Archiving" chip for the not-yet-playable state (it already shows in My Library lists). Add an "Audio unavailable" chip for failed jobs. On the track page add a status line under the metadata, with the Retry button there.                             |

## 1. The filter control

### 1.1 Options

| Option                                                           | Fits the constraints?                                                                                                                                                                                                                                    | Verdict  |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| A. Third scope option ("All Tracks / My Library / +YouTube")     | No. Scope is exclusive and persisted (`music-library:search-scope`). The filter is **additive** ("search ALSO returns YouTube"), OFF by default and never persisted (R1). A radio-like third choice would make YouTube replace the catalog.              | Rejected |
| B. Type pill (All / Tracks / … / YouTube)                        | No. Type pills are exclusive result types and "YouTube" is not a catalog type. It would vanish the moment the user picks Albums. It also adds a seventh target to a row that already scrolls sideways.                                                   | Rejected |
| C. Its own row in the dock                                       | Works, but costs about 44 px (dock goes from about 152 to about 196 px). With the keyboard open on 375×667 the body is about 255 px; this would take it to about 211 px.                                                                                 | Rejected |
| D. Toggle in the scope row, outside the scope group (**chosen**) | The scope row has room, the control sits in the thumb zone, and its position next to scope reads correctly: it only applies to All Tracks. When scope is My Library the toggle is simply absent, so the row shrinks to two pills and nothing else moves. | Chosen   |
| E. Move to a sheet or menu behind a "Filters" button             | Hides state and adds a tap. Already rejected as option D in the bottom-search-bar spec.                                                                                                                                                                  | Rejected |

### 1.2 Behaviour and constraints (from the PRD)

- State is plain component state: `useState(false)`. Do not read or write `localStorage`, do not put it in the URL (no `?youtube=1`; `handleSubmit` calls `navigate("/search?q&type", { replace: true })`, which keeps the same mounted page, so the state survives a submit and resets on the next visit). R1.
- **Rendered only when** `youtubeSearchAvailable && activeScope === "all"`. `youtubeSearchAvailable` comes from the loader and means: signed in (R2), audio archive enabled (R16), YouTube key present (R17). The client does not infer any of these. The loader returns `{ playlists: [] }` for guests; add the flag there (`false`).
- Hidden, not disabled, in My Library (R3). The `youtubeOn` state is **kept** when the user flips to My Library and back, so the section reappears without a new search. While hidden it sends nothing and shows nothing.
- Turning it on with text already in the input does **not** fire a search (R4). It shows the prompt row (section 2.4).
- Turning it off removes the section. It does not clear cached results.

### 1.3 Layout and JSX direction

Restructure the scope row so the toggle is a sibling of the scope group, not a member (the group is `role="group" aria-label="Search scope"` and YouTube is not a scope):

```tsx
{
  /* Scope row: scope group (exclusive) + YouTube add-on toggle (additive) */
}
<div className="container flex flex-wrap items-center gap-2 md:border-b md:pb-2">
  <div role="group" aria-label="Search scope" className="flex gap-2">
    {/* the two existing scope pills, unchanged */}
  </div>

  {showYoutubeToggle ? (
    <button
      type="button"
      aria-pressed={youtubeOn}
      aria-label="Include YouTube results"
      onClick={() => setYoutubeOn((on) => !on)}
      className={cn(
        "ml-auto inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm transition-colors",
        youtubeOn
          ? "bg-primary font-semibold text-primary-foreground"
          : "border border-input bg-background font-medium hover:bg-muted/60",
      )}
    >
      <Icon
        name={youtubeOn ? "check" : "youtube"}
        className={cn("h-4 w-4", !youtubeOn && "text-red-500")}
      />
      YouTube
    </button>
  ) : null}
</div>;
```

Why it looks the way it does:

- **Outline when off, filled when on.** The scope and type pills are filled muted when off. An outlined pill reads as an optional add-on rather than a third scope. On, it uses the same filled primary as every selected pill, with the `check` icon so the state is not colour alone (same rule as the existing pills).
- `ml-auto` pushes it to the right edge, away from the two scope pills, so the exclusive pair and the additive toggle are not read as one set.
- `px-3` (not `px-4`) saves 8 px. Width at 375 px: container is about 343 px. "✓ All Tracks" about 120, "My Library" about 102, gap 8, toggle about 100 → about 338. Very tight. `flex-wrap` stays; on a narrower phone the toggle wraps to its own line and the dock grows by about 44 px. Accept that on ≤ 340 px screens. **Builder: measure**; if it wraps at 360/375 shorten the visible label to "YouTube" only (already so) and drop `px-3` to `px-2.5`, in that order.
- Hit area is 36 px high, matching the other pills (bottom-search-bar section 2 accepted this compromise).
- The red YouTube glyph already marks YouTube-sourced catalog rows (`track-list-item.tsx:656`), so the colour is established vocabulary.

Announce the change politely: an always-mounted visually hidden `<div role="status" aria-live="polite" className="sr-only">` in the dock that says "YouTube results on. Press Enter to search YouTube." / "YouTube results off." (set on toggle).

### 1.4 What happens under the Albums / Artists / Playlists pills (R5)

The toggle stays visible and pressed (it is a scope-level choice, not a type-level one), but no YouTube section renders. To avoid a silent "why is nothing happening", render one muted line at the end of the results when `youtubeOn && type not in {all, tracks} && query submitted`:

> YouTube search covers tracks only. Switch to All or Tracks to see it.

(`text-sm text-muted-foreground`, `py-4`, no icon.) This is cheap and removes the "my filter is broken" reading. See open question OQ-UX3.

## 2. Where the YouTube results sit

### 2.1 Options

| Option                                              | Problem                                                                                                                                                                                                       | Verdict  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Interleave by relevance                             | YouTube has no score comparable to FTS5 (ADR-009). Mixed rows hide that these are not in the library and the Add action would sit next to the catalog's own "add to library" icon.                            | Rejected |
| Above the catalog                                   | A 10-row section is about 640 px and pushes the catalog (the primary, as-you-type content) off screen, and it arrives later (on Enter), so the catalog would jump down after the user has started reading it. | Rejected |
| Appended, no label                                  | Not distinguishable; a user scanning for "the one I want" cannot tell what Add means.                                                                                                                         | Rejected |
| **Own labelled section below the catalog (chosen)** | Catalog stays first and stable. The section arrives after submit, below the content the user is already reading, so nothing shifts.                                                                           | Chosen   |

### 2.2 The reachability problem and its fix

Catalog results use infinite scroll (ADR-021, `hasNext` + `InfiniteScrollSentinel` inside `SearchResults`). A section placed below it is only reachable after scrolling every catalog page. Keep ADR-021 unchanged and add a **jump row**:

- Shown at the top of the results only when `youtubeSectionLoaded && hasNext` (the catalog list is long). One line, `text-sm`, a button styled as a link: "Not here? See YouTube results ↓".
- Tap scrolls the section heading into view (`scrollIntoView({ block: "start" })`) and moves focus to the section heading (`tabIndex={-1}`).
- When the catalog list is short (no `hasNext`), the section is already on screen or one scroll away; no jump row.

### 2.3 Structure and JSX direction

`SearchResults` returns early in two cases (no results; no query), so the YouTube section cannot live inside its list. Render it as a **sibling after `<SearchResults>`** in `search.tsx`, in the same `container` column:

```tsx
{showResults && !hasError && (
  <>
    {showJumpRow ? <JumpToYoutubeRow onJump={scrollToYoutube} /> : null}
    <SearchResults ... youtubeActive={showYoutubeSection} />   {/* only changes the empty-state copy */}
    {showYoutubeSection ? <YoutubeSearchSection ... /> : null}
    {showTracksOnlyNote ? <p className="py-4 text-sm text-muted-foreground">…</p> : null}
  </>
)}
```

`showYoutubeSection = youtubeOn && showYoutubeToggle && (activeType === "all" || activeType === "tracks")`.

New component `app/components/youtube-search-section.tsx`. Suggested skeleton:

```tsx
<section aria-labelledby="yt-heading" className="mt-6 rounded-xl bg-muted/40 p-3">
  <header className="flex items-start justify-between gap-3">
    <div className="min-w-0">
      <h2 id="yt-heading" tabIndex={-1} className="heading-section flex items-center gap-2">
        <Icon name="youtube" className="h-4 w-4 text-red-500" />
        From YouTube
      </h2>
      <p className="truncate text-xs text-muted-foreground">
        “{submittedQuery}” · updated {relativeTime}
      </p>
    </div>
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9 shrink-0"
      onClick={onRefresh}
      disabled={isRefreshing}
    >
      <Icon name="update" className={cn("mr-1.5 h-4 w-4", isRefreshing && "animate-spin")} />
      Refresh
    </Button>
  </header>
  <ul className="mt-2 divide-y divide-border/60">{rows}</ul>
</section>
```

- Why a tinted rounded container: it is the one visual cue that says "these are outside the library". It is lighter than a border, cheap, and survives dark mode (`bg-muted/40`). The catalog rows have no container.
- Heading is an `<h2>` like "Recent" (`heading-section`). `tabIndex={-1}` makes it a focus target for the jump row.
- `mt-6` separates it from the catalog list. Catalog rows keep `role="list"`; the YouTube rows are a real `<ul>` inside a `<section>`.
- Dock reading order is unchanged: body (catalog, YouTube) above, dock below. At `md+` the CSS `order` rules from the dock spec already apply.

### 2.4 When the section shows what

The section is keyed to the **submitted** query (normalised the same way as the server cache: trim, lower-case, collapse whitespace).

| Situation                                                         | Section shows                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Filter on, input empty                                            | No section. Recent list (or the empty state) shows. The empty state gets one extra line: "YouTube is on. Type a song, then press Enter."                                                                                                                            |
| Filter on, text typed, nothing submitted for this text            | The **prompt row**: one full-width button, `min-h-12`, inside the tinted container: "Search YouTube for “q” ⏎". Tapping it is the same as Enter. No quota is spent until then (R4).                                                                                 |
| Submitted, loading                                                | Header (no Refresh) + 3 skeleton rows, `aria-busy="true"`.                                                                                                                                                                                                          |
| Submitted, results                                                | Header + rows (10 max, R7).                                                                                                                                                                                                                                         |
| User edits the input so it no longer equals the submitted query   | Back to the prompt row for the new text. The old results are **not** left under new catalog results: a catalog list for "q2" above YouTube results for "q1" is a mismatch. Retyping the exact submitted query restores them from the held data with no new request. |
| 0 YouTube results                                                 | Header + "No YouTube results for “q”." No link out (R24 only covers the limit state).                                                                                                                                                                               |
| Every YouTube hit is already in the catalog (R8 removed them all) | Header + "Everything YouTube found is already in the catalog above."                                                                                                                                                                                                |
| Catalog has 0 hits and the section is showing                     | See 2.5.                                                                                                                                                                                                                                                            |

### 2.5 Zero catalog results

`SearchResults` shows "No results found / No tracks, albums, artists, or playlists match “q”". With the section on, that is a dead end placed right above the thing that fixes it. Add `youtubeActive` and, when set, render a compact version instead: a one-line `py-4 text-sm text-muted-foreground` "Nothing in the catalog for “q”." with no big icon, and the section directly under it. The jump row is not needed.

### 2.6 Enter and submit wiring (direction only)

- Use a **second fetcher**, key `"youtube-search"`, so it never clobbers the catalog fetcher (`key: "search"`). Route name and payload belong to story s1.
- `handleSubmit` already ends with `navigate(...replace)`. After that line, add: `if (showYoutubeSection-eligible && trimmed) youtubeFetcher.load(...)`. Do **not** call it from the debounce, from `handleInputChange`, or from the `queryFromUrl` effect (a deep link must not spend quota).
- Tapping a recent search is an explicit submit (`handleRecentClick`); treat it like Enter when the filter is on. See OQ-UX2.
- Refresh: second `load` with the bypass flag; counts against the cap (R19).

## 3. The YouTube row

### 3.1 Distinguishing it from a catalog row

|            | Catalog row (`TrackListItem` compact)                | YouTube row                                                                                        |
| ---------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Container  | none                                                 | inside the tinted "From YouTube" card                                                              |
| Thumbnail  | square cover                                         | **16:9** `h-[54px] w-24 rounded-md object-cover`, with a duration chip bottom-right                |
| Subtitle   | artist                                               | **channel name** · duration (text, so it survives without the chip)                                |
| Tap target | plays the track                                      | the title and thumbnail are one link that **opens YouTube in a new tab**; nothing plays in the app |
| Action     | quick-add to playlist, add to library icons          | one labelled **Add** button                                                                        |
| Glyph      | red YouTube icon only on tracks sourced from YouTube | none per row (the section heading carries it)                                                      |

No row has a play button and the thumbnail does not play. The PRD has no preview (out of scope), and a thumbnail that opens YouTube instead of playing is the main expectation to set, so the link carries a visible link-out glyph.

### 3.2 JSX direction (idle state)

```tsx
<li className="flex items-center gap-3 py-2">
  <a
    href={`https://www.youtube.com/watch?v=${videoId}`}
    target="_blank"
    rel="noopener noreferrer"
    className="flex min-w-0 flex-1 items-center gap-3"
    aria-label={`Open “${title}” on YouTube (opens in a new tab)`}
  >
    <div className="relative h-[54px] w-24 shrink-0 overflow-hidden rounded-md bg-muted">
      <img src={thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
      <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[10px] font-medium text-white">
        {formatDuration(duration)}
      </span>
    </div>
    <div className="min-w-0 flex-1">
      <p className="line-clamp-2 text-sm font-medium">{title}</p>
      <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
        <span className="truncate">{channelName}</span>
        <Icon name="link-2" className="h-3 w-3 shrink-0" aria-hidden />
      </p>
    </div>
  </a>
  <Button type="button" variant="outline" className="h-10 shrink-0" onClick={onAdd}>
    <Icon name="plus" className="mr-1.5 h-4 w-4" />
    Add
  </Button>
</li>
```

- Row width at 375 px: 343 container − 12 card padding×2 = 319. Thumb 96, gaps 12+12, Add button about 72 → text column about 127 px. Tight for a two-line title but workable with `line-clamp-2`. If it feels cramped, drop the "Add" label to an icon-only 44 px button with `aria-label` (text column grows to about 155 px). **Default: labelled**, because the catalog row already has an unlabelled add-to-library icon and the two must not be confused.
- Icon for link-out: the sprite has no `external-link`. Use `link-2`, already used 27 times. Adding an arrow icon to the sprite is optional polish, not a blocker.
- The Add button is 40 px high, 4 px under the 44 px guideline, in line with the dock's accepted compromise.
- The thumbnail `<img>` is `alt=""`: the link already names the video.

## 4. Row and section states

### 4.1 Row

| State                                      | Rendering                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Idle                                       | As 3.2.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Adding (R9)                                | Button `disabled`, label "Adding…", `update` icon spinning. The link stays active. Guards double-taps client-side; the server is idempotent anyway.                                                                                                                                                                                                                                                                      |
| **Added · audio processing (R13)**         | The button is replaced by a `check-circled` icon (`h-5 w-5 text-primary`, `aria-hidden`). A third line appears under the channel: `<p role="status" className="text-xs text-muted-foreground">Added · audio processing</p>` (exact PRD string). The row never shows Add again. It does **not** move into the catalog list on its own; the row is stable and only becomes a normal catalog track on the next submit (R8). |
| Add failed                                 | The button comes back as "Try again" and a `text-xs text-destructive` line "Couldn't add this. Try again." with `role="alert"`. The row stays addable.                                                                                                                                                                                                                                                                   |
| Already in library but not in catalog list | Cannot happen: R8 removes any video that is a catalog Track before the list is shown.                                                                                                                                                                                                                                                                                                                                    |

Note: the text column in the Added state gains one line (about +16 px of row height). That is the only row that grows.

### 4.2 Section (R19, R20, R21, R24)

| State                                                   | Rendering                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Results, fresh                                          | Sub-line "“q” · updated just now" (under 1 min). Refresh enabled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Results, cached (R19)                                   | "“q” · updated 12 min ago". Refresh enabled. Relative time is computed on the client from a `cachedAt` timestamp the server returns, and recomputed on a 60 s timer while visible.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Refreshing                                              | Refresh disabled with a spinning icon, label unchanged; existing rows stay visible, `aria-busy="true"` on the `<ul>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Limit reached (R20/R24)**                             | The whole section content (header and rows) is **replaced** by this, in the same tinted container, catalog results untouched above: heading "From YouTube" (no Refresh, no sub-line), then `<p role="status">YouTube search limit reached, try later</p>`, then a link button: `<a href={"https://www.youtube.com/results?search_query=" + encodeURIComponent(query)} target="_blank" rel="noopener noreferrer">` labelled "Search “q” on YouTube" with a `link-2` icon, styled as an outline `Button` (`h-10`). Same state for the per-user cap and for a YouTube quota error (`YouTubeQuotaError`). Never retried automatically, never cached. Shown after a submit or a Refresh; the prompt row is unaffected until the user acts. |
| Other error (R21)                                       | Heading, then `<p role="alert">YouTube search is unavailable right now</p>` and a "Try again" outline button that re-submits. Catalog untouched. No link-out (R24 is limit-only).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Filter on but audio downloads turned off or key missing | Not a section state: the toggle is not rendered (R16, R17).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## 5. Badges (R13, R15)

### 5.1 What exists

`TrackListItem` (`track-list-item.tsx:357,614`) already shows a small chip, **"Archiving"**, next to the title on any non-deleted track with zero audio files, and the home banner, the profile strips and their tests use the same word (`profile-strips.test.tsx:149-155`). So My Library already marks an unplayable new track; story s6 is mostly about the **track page** and the **failed** state. The track page (`library.$trackId.tsx`) has no unplayable-state signal beyond `playBlocked`.

### 5.2 My Library (list row)

- **Processing:** keep the existing "Archiving" chip and its classes (`rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground`). Add a `title="Audio is being downloaded"`. Do not add a second chip.
- **Audio unavailable (R15):** when the ArchiveJob is `failed` (and no TrackAudioFile), render **instead of** "Archiving" a chip with the same geometry: `rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive`, text "Audio unavailable" (the word carries the meaning, never colour alone). The row is not retryable in the list; tapping it does nothing for unplayable rows, and that stays true. Retry lives on the track page (below).
- Needs loader data: the list item receives no job status. Add a boolean (for example `audioFailed`) to the track payload; builder's call how. Do not infer "failed" from "no audio file".

### 5.3 Track page

Put a status line directly under the metadata block and above `TrackDetailActions` (inside the `metadata` slot of `MusicEntityHeader`, after the second `MetaLine`, before `<AvailableAs />`):

| State             | Line                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Processing        | `<p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Icon name="clock" className="h-4 w-4" aria-hidden /> Audio is processing. This track will be playable when the download finishes.</p>`                                                                                   |
| Audio unavailable | `<div role="alert" className="flex flex-wrap items-center gap-2 text-sm"><span className="flex items-center gap-2 text-destructive"><Icon name="speaker-x-mark" className="h-4 w-4" aria-hidden /> Audio unavailable.</span> <Button type="button" variant="outline" size="sm">Retry download</Button></div>` |

- The Retry button is shown only to a signed-in user who has the track in their library (OQ-5 default). After tapping: button `disabled` with "Retrying…", then the Processing line takes over.
- Play and other audio actions keep their existing blocked behaviour (`playBlocked`). The line only explains why; it does not duplicate the disabled Play with another control.
- When the file lands, the line disappears with the next loader revalidation (the PRD note on s6 flags that a revalidation cue may be needed). If the cue is a poll, announce completion once with `role="status"`: "Audio ready." and then remove it.
- Do not add a chip next to the `<h1>`. The title row is already crowded on mobile (`centerOnMobile`), and the line is more readable than a 10 px chip.

## 6. Accessibility

- The toggle is a real `<button aria-pressed>`; selected is carried by the check icon and weight, not colour alone. Its `aria-label` "Include YouTube results" contains the visible word "YouTube" (WCAG 2.5.3).
- Section is a `<section aria-labelledby>`; the jump row moves focus to the heading; the prompt row and Add buttons are ordinary buttons reachable in DOM order.
- All status text uses `role="status"` (polite) or `role="alert"` (errors, assertive). Avoid announcing both a row's Added line and the sr-only toggle line at once; they never occur together.
- Every link-out opens a new tab, says so in its `aria-label`, and has `rel="noopener noreferrer"` (R24).
- Reduced motion: the only motion is the existing `animate-spin`; keep it, no entrance animation for the section.
- Keyboard at `md+`: the dock is first visually but last in DOM (existing trade-off from the dock spec); the toggle follows scope in the Tab order, results come before the dock. No new problem introduced.

## 7. Open questions (recommended defaults; only the owner can settle)

| ID     | Question                                                                                                                                                | Recommended default                                                                                                                                                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OQ-UX1 | The PRD says "processing" (R13); the shipped product says "Archiving" (list chip, home banner, profile strips). Two words for one state.                | Keep **"Archiving"** on the chip (exists, tested in three places) and keep the PRD's exact sentence "Added · audio processing" on the new row, and on the track page. Flip to one word everywhere only if the owner wants; it changes tests in three files. |
| OQ-UX2 | Does tapping a recent search count as "submit" and so spend a YouTube search when the filter is on?                                                     | **Yes.** It is an explicit choice, and the filter resets to off on each visit, so it only happens after a deliberate toggle.                                                                                                                                |
| OQ-UX3 | With the filter on and the user on Albums, Artists or Playlists: keep the toggle visible with a note (decided above), or hide it under those pills too? | Keep visible with the one-line note (section 1.4). Hiding it would change dock content on every pill tap.                                                                                                                                                   |
| OQ-UX4 | Show the user their remaining daily YouTube searches? The cap (20) is otherwise invisible until it bites. Needs one more field from the server.         | Show a muted "N searches left today" in the section sub-line **only when 3 or fewer remain**. Not shown for admins (exempt). Leave out if the owner wants v1 minimal.                                                                                       |
| OQ-UX5 | The 10-row section is long on a phone (about 10 × 64 = 640 px). Collapse to 5 with "Show 5 more"?                                                       | **No collapse in v1.** The jump row handles reachability; extra taps for a rare path cost more than the scroll. Revisit with usage data.                                                                                                                    |

## 8. What this changes for the stories

- **s4 (UI):** scope-row restructure and toggle (section 1.3), loader flag, `YoutubeSearchSection` skeleton, prompt row, jump row, empty-state variant (2.5), limit and error states, second fetcher. Update `search.ui.test.tsx` and the existing e2e selectors that use "Search all tracks" / "Search my library": they still work because the pills are unchanged.
- **s5 (Add):** row states in 4.1.
- **s6 (processing):** the list chip already exists; new work is the track-page line (5.3), loader exposure and the revalidation cue.
- **s7 (failed):** the failed chip (5.2), the Retry button on the track page, a `audioFailed` flag on the payload.
- **Docs:** if `docs/` describes the search layout, update it in the same PR as s4 (project rule).
- **Not touched:** `ROOM_BAR_CLEARANCE`, keyboard handling, dock height (the toggle shares the scope row), ADR-021 infinite scroll, ADR-009.

## 9. Risks to watch in review

- The scope row may wrap on narrow phones and push the dock to about 196 px (section 1.3). Check at 320, 360, 375, 390.
- Row text column is narrow with the labelled Add button (about 127 px at 375). If titles read badly, take the icon-only fallback.
- The prompt row and the jump row are new surfaces; keep their copy short and test with the on-screen keyboard open on the 375×667 case from the dock spec.
- iOS and Android keyboard behaviour is unchanged by this work, but the real-device check from the dock spec is outstanding and is a prerequisite for trusting any bottom-dock addition.

## 10. As built (gh-802 story s4, gh-803 story s5, gh-804 story s6, gh-805 story s7)

What shipped on the search page, against the design above:

- **Toggle (1.2, 1.3):** built as specified. Rendered only when the loader's `youtubeSearchAvailable` is true (signed in, `AUDIO_ARCHIVE_ENABLED === "true"`, and an API key or YouTube mocks via `isYouTubeSearchAvailable()`) and scope is All Tracks. Plain `useState(false)`; never in `localStorage` or the URL. A visually hidden polite status line announces on/off.
- **Fetching (2.6):** a plain `fetch` (kept in component state, with an `AbortController`), not a second fetcher: React Router revalidates fetchers after any action on the page, which would silently re-run a capped search. It calls `GET /api/youtube-search?q=` only from Enter, a recent-search tap, the prompt row, Refresh (`refresh=1`) and Try again; a repeat submit of the query already shown is not re-sent. Typing, the debounce, the `?q=` deep-link effect and the toggle never call it. Nothing is fetched under Albums, Artists or Playlists, or in My Library.
- **Section (2.3, 2.4, 2.5, 4.2):** `app/components/youtube-search-section.tsx`, below `<SearchResults>`, only under All and Tracks. States built: prompt row, loading skeleton, results (≤10 rows, header `“q” · updated just now | N min ago` computed at render, Refresh), 0 rows, limit reached (exact copy plus link to YouTube's own search), unavailable (exact copy plus Try again; a non-`status` body such as a 400 counts as unavailable). Editing the input away from the submitted query swaps the rows for the prompt row; retyping it restores them with no new request. With no catalog hits, `SearchResults` shows the compact "Nothing in the catalog for “q”." line.
- **Rows (3.2):** thumbnail with duration chip, title, channel · duration, link-out glyph; the thumbnail and text are one link to `https://www.youtube.com/watch?v=<id>` in a new tab, active in every row state.
- **Add (4.1, gh-803, story s5):** each row has a labelled outline **Add** button (`aria-label` "Add “title” to my library"). It POSTs only `videoId` (form data) to `/api/youtube-add` with a plain `fetch`, not a fetcher action, so the catalog search and the page loader are not revalidated. On success it removes the cached My Library list pages (react-query `["user-tracks"]`) so `/library` shows the new track at once with its Archiving chip (gh-841). States as 4.1: Adding… (disabled, spinning `update` icon; a same-tick double click still sends one request), Added · audio processing (`role="status"`, `check-circled` icon replaces the button, never Add again), and "Couldn't add this. Try again." (`role="alert"`, button "Try again"). Only a JSON body with `status: "added"` counts; any other status, a non-JSON body (e.g. a guest redirect) or a network error is a failure. Add state is held by the search page per video id, so it survives the rows unmounting (editing the query away and back). The added row stays in the YouTube section until the catalog is next reloaded, and from then on the track shows once, as a catalog track (R8): Enter on the same query re-runs the catalog search and re-requests YouTube (usually a cache hit server-side; past the cache TTL it is a normal capped search; deduped against the catalog); Refresh also re-runs the catalog search, so an added track is not lost when the refreshed list drops it or comes back limit reached or unavailable; and any other catalog reload (type filter, query edited away and back) hides the added video from the held YouTube rows once its results arrive, without asking YouTube again.
- **Processing (5.2, 5.3, gh-804, story s6):** built; see the "Archiving" chip and the track page's processing line in `docs/design/EXPERIENCE.md`.
- **Failed download (5.2, 5.3, gh-805, story s7):** "failed" is the ArchiveJob's `failed` status with no TrackAudioFile (`isAudioUnavailable`), never a missing file alone. My Library reads `archiveJob.status`, already on the list payload, instead of a new `audioFailed` flag, and shows the "Audio unavailable" chip (5.2 classes) instead of "Archiving"; the row does not play and has no retry. The track page shows the 5.3 alert line ("Audio unavailable.", `speaker-x-mark` icon) in the processing line's slot, to a listener who can play the track; Play is described by it. "Retry download" shows only to a signed-in listener with the track in their library (OQ-5) and only while a retry would be accepted (`canListenerRetryArchiveJob`): downloads on, the last error not AUTH/COOKIE_EXPIRED (an admin's cookie upload resets those), and no listener retry of this job in the last hour (`ArchiveJob.listenerRetryAt`, set by the retry; the worker's `lastAttemptAt` does not count, so a download that has just failed offers Retry at once); otherwise the line shows alone. The button POSTs `trackId` with a plain `fetch` to `/resources/track-audio-retry` (403 not in the caller's active library, 409 not retryable), reads "Retrying…" (disabled) in flight, then revalidates the loader so the processing line takes over; a refused or failed retry shows "Couldn't retry. Try again." inside the line. The retry resets only a `failed` job to `pending` (retry count, next attempt and error history cleared, `listenerRetryAt` stamped, `priority` unchanged) and wakes the worker; the worker's own failure handling never deletes the Track or the UserTrack.

Not built in this story (deferred):

- Jump row (2.2), tracks-only note under Albums/Artists/Playlists (1.4), the "YouTube is on" line in the empty state (2.4), the "everything is already in the catalog" state (2.4), remaining-searches hint (OQ-UX4), 60 s timer for "updated X ago" (4.2).
- An E2E positive path: it needs `AUDIO_ARCHIVE_ENABLED=true` on the E2E server, which would start the archive worker for every E2E test. Covered by jsdom UI tests (`app/routes/search.ui.test.tsx`); E2E only checks the toggle is hidden with downloads off.
- Real-device width check of the scope row at 320/360/375/390 px (1.3) is pending.
