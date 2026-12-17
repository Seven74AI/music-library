# Curator guide

Curators and admins edit library metadata, clean up duplicates, and work the review queue. Open the tools from the user menu.

## Edit a track

1. Open a track’s overflow menu and choose **View track details**.
2. On the **Details** tab, edit any field in its four sections (Essentials, Release, Credits & tags, Lyrics). Changed fields show an indigo dot, and the save bar at the bottom counts and names them. **Save changes** sends every field in one edit, with an optional comment; **Discard** puts every field back.
3. Use the History tab to restore an earlier snapshot.

The dialog keeps an edit lock while it is open so two curators do not overwrite each other.

## A track's video

The **Video** tab (Details, Video, Cover, History, Notes) shows the track's one video: "No video yet." or "Video attached" with its format and size. From there you can:

- **Use this track's YouTube video** (only for a track with a YouTube link), **Upload a file** (up to the configured limit, 500 MB by default) or paste a **YouTube link** and press **Attach**. With a video already attached this replaces it; the current video stays until the new one is ready, and a failed attempt leaves it as it was. Closing the dialog during an upload asks first ("Stop uploading?"); a YouTube attach keeps running on the server.
- **Remove video** asks first. The stored file is deleted unless another track uses the same file. Karaoke versions that used the video show "No video" and cannot be sung until a video is added again in the karaoke editor; attaching a new video here does not give it back to them.

One attach runs per track at a time, for every curator. Someone else's karaoke edit lock refuses a change ("Someone is editing this track's karaoke. Try again later."); the tab never takes that lock. The track's edit lock covers the tab like the other ones. Each attach, replace and remove is a row in History (who, when, format and size); it has no Restore, and restoring any row never changes the video. Listeners see the change without a reload; one watching a removed video is told when it next fails to load. Details: [music-videos.md](music-videos.md#curators).

## A track's cover

The **Cover** tab shows the track's cover with its format and size, or "No cover yet." with the generated cover that shows instead. From there you can:

- **Get cover from YouTube** (only for a track with a YouTube link) downloads the video's thumbnail, or **Choose image** uploads a file (up to 10 MB). With a cover already set this replaces it; a failed attempt leaves the cover as it was. Identical images are stored once and shared.
- **Remove cover** asks first. The track shows its generated cover again; the stored image is kept, since other tracks or albums may share it.

One cover change runs per track at a time, for every curator. The track's edit lock covers the tab like the other ones. Each attach, replace and remove is a row in History ("Cover attached", "Cover replaced" or "Cover removed", with who and when). **Restore** on a cover row, even the newest one, puts back the cover the track had before that change (or no cover) and adds a new History row; it never changes the title, artist, album, genres or video. It is refused while another cover change for the track is running, or when the track already has that cover. Restoring a metadata row never changes the cover. Album covers are not changed here. The dialog header and the library show the new cover at once.

## Bulk edit

1. Turn on selection mode from the curator tools.
2. Select the tracks you want to change.
3. Choose **Bulk edit**, pick the fields to update, and confirm.

## Merge duplicates

1. Open **Duplicates**.
2. Review exact and fuzzy artist or album groups.
3. Merge the duplicate into the record you want to keep. Tracks move to the target, and the merge is recorded in edit history.

## Review queue

1. Open **Review queue** or the dashboard Queue tab.
2. Filter by status, entity, or source (user reports, system checks, curator flags).
3. Claim an item. It leaves the open list and appears under **My claims**, with the matter and the track, artist, or album name. Unclaim puts it back on **Open**. Resolve moves it to **Resolved** and restates the decision.
4. Listeners find the reports they filed under **My reports** in the user menu.

Resolved user reports count toward the Community Helper badge.

## Session recovery

Curator workflow state is saved in this browser only: selected tracks, open edit dialogs (including unsaved field drafts), filters, the dashboard tab, and scroll position. Selection and filters last 24 hours. Unsaved dialog drafts last 2 hours.

After a refresh, the app asks **Restore previous session?** Choose **Restore** to put that work back, or **Discard** to clear it. **Clear saved session** in the user menu does the same thing. Nothing in the saved session is sent to the server.

## Metadata clipboard

On a track’s overflow menu:

1. **Copy Metadata** stores artist, album, genre, year, album artist, BPM, and label in memory for this tab. A toast confirms the copy. It is not written to browser storage.
2. **Paste Metadata** on another track opens a dialog. Uncheck any fields you do not want, then apply.

Paste uses the same track edit endpoint as the track editor.

## Badges

The dashboard leaderboard and activity feed show badges earned from existing curator work:

- First Edit (1 edit), Getting Started (10), Regular Contributor (50), Power Curator (200), Master Curator (500), Elite Curator (1000)
- Duplicate Hunter (10 merges)
- Quality Guardian (50 review-queue resolutions)
- Genre Specialist (100 genre edits)
- Community Helper (10 resolved user reports)

Badges are recalculated when the dashboard or badge API loads and are stored once. `GET /api/curator/badges` returns them, with an optional `userId` filter.
