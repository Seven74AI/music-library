# Music videos on tracks

Design documents for the epic [#727 Music videos on tracks, independent of karaoke](https://github.com/Seven74AI/music-library/issues/727). The epic and its three story issues say what to build and how it is checked; these files say how it looks and how it fits the player.

| File                               | What it holds                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| [ux-contract.md](ux-contract.md)   | Screen-by-screen rules, states and copy (decisions `MV-1` to `MV-22`)                             |
| [ux-overview.md](ux-overview.md)   | The UX run's summary and reasoning                                                                |
| [wireframes.html](wireframes.html) | Wireframes; the UX contract wins over them                                                        |
| [architecture.md](architecture.md) | Video presence and the heard-source seam (decisions `AD-1` to `AD-9`, invariants `I-1` to `I-12`) |
| [build-notes.md](build-notes.md)   | Code facts, the bugs the closed PR #728 hit, and testing rules                                    |

## Owner decisions

Decided by the owner on 2026-12-11. The UX contract and the architecture document state these calls. This list is the record.

- On a phone, Your history stays the first section. The Video section comes after it. From 768 px the Video section stays first in the main column, above Lyrics, and the fact rail is unchanged.
- stakes are a personal app that ships to production with no deadline; correctness over speed.
- music video is a separate feature from karaoke. Karaoke keeps working exactly as before: listeners can still add a video inside karaoke and its existing routes get no curator gate. The gate in R6 covers only the track editor's paths.
- karaoke and music video share the track's one video; there is no second video. The curator gate protects the track editor's paths only; a listener can still replace a track's video through karaoke, and that is accepted.
- lengths differ: on track sound both stop at the track's end; on video sound the video plays to its own end; the queue advances at the end of whichever is heard. On video sound this overrides the ux-epic's "Video shorter than the track" hand-back.
- video sound is never offered in a Party Room.
- watching on video sound counts as a play; loop, sleep timer and lock screen follow whichever is heard.
- offline hides the Watch entry; a track looks as if it has no video.
- a track the listener cannot play, or with no audio, still shows its video; play is disabled unless on video sound.
- removing a video that karaoke versions use warns and is allowed; the track editor respects the karaoke edit lock.
- AD-1 confirmed: settled decision 61 stands and video presence is fetched on demand. This closes the conflict with #727's plan to add presence to `FullTrack`.
- AD-3 and AD-4 confirmed: the video becomes the player's heard source; no seek is added to the player context.
- any hand-back to track sound past the track's end counts as the track ending.
- watching a track with no playable audio leaves the queue paused where it was, the bar shows the watched track, and a play is recorded.
- when the phone pauses the video on lock while on video sound, the pause is accepted; lock-screen play resumes the video when the browser allows.
- Party Room guest and karaoke-room Watch entries follow the UX contract as written.
- the track editor checks the karaoke edit lock without taking it; the curator edit lock (ADR-032) covers the Video tab; a running karaoke generation job does not block.
- "an attach is already running" is per track; Remove is disabled while another attach runs.
- attach, replace and remove write History entries.
- confirmed: no live push, listeners see a change the next time their app asks; the karaoke warning is on Remove only; seek bars show whichever is heard; a track with no playable audio shows no Video section until story 2 lands; the production smoke is the owner's.
- the automatic return is dropped: after a removal the curator re-adds the video in the karaoke editor, and the warning keeps its words. This supersedes the owner's earlier yes to an automatic return and closes the conflict with docs/karaoke-editor.md and C4.
- History records attach, replace and remove; the minimal additive schema change it needs is allowed, and story 3 carries its exact shape.
- in a Party Room, a track with no playable audio shows no Video section.
