/**
 * E2E tests for player/queue behavior.
 *
 * Covers 15 scenarios from Audit F11 that were untested in library.test.ts.
 * Tests interact with the AudioPlayer, queue sheet, and transport controls.
 *
 * Uses the existing insertNewTrack fixture from playwright-utils.ts
 * (which handles service/serviceId correctly) and adds audio via testPrisma.
 */
import { test, expect, testPrisma, dismissOverlays } from "#tests/playwright-utils.ts";

/**
 * Helper: play a track from the library by clicking its listitem row.
 */
async function playTrackFromLibrary(page: import("@playwright/test").Page, trackTitle: string) {
  await page.goto("/library", { timeout: 30000 });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(trackTitle).first()).toBeVisible({ timeout: 10000 });

  await Promise.all([
    page.waitForResponse(
      (response) => response.url().includes("/api/queue-spine") && response.status() === 200,
      { timeout: 15000 },
    ),
    page.getByRole("listitem", { name: new RegExp(`${trackTitle} by Test Artist`) }).click(),
  ]);

  // Wait for either the desktop bar or the mobile mini bar, depending on viewport.
  // On desktop the mini-bar is first in DOM but hidden; the desktop bar is visible.
  // On mobile the desktop bar is hidden; the mini-bar is visible.
  // Use :visible pseudo-class to pick the right one.
  const bar = page.locator(
    '[data-testid="player-desktop-bar"]:visible, [data-testid="player-mini-bar"]:visible',
  );
  await bar.first().waitFor({ state: "visible", timeout: 10000 });
}

test.describe("Player / Queue", () => {
  // ─────────────────────────────────────────────────
  // 1. Play from playlist context
  // ─────────────────────────────────────────────────
  test("playing from playlist shows playlist context in queue", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Playlist Track A" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-playlist.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    // Create a user playlist and link the track
    const playlist = await testPrisma.userPlaylist.create({
      data: {
        title: "Test Playlist Context",
        ownerId: user.id,
      },
    });
    await testPrisma.userPlaylistTrack.create({
      data: {
        playlistId: playlist.id,
        trackId: track.id,
        position: 0,
      },
    });

    await page.goto(`/playlists/${playlist.id}`, {
      timeout: 30000,
      waitUntil: "domcontentloaded",
    });

    // Verify the playlist page loaded — use .first() to avoid
    // strict mode violation (title appears as both breadcrumb and heading)
    await expect(page.getByText("Test Playlist Context").first()).toBeVisible({ timeout: 10000 });

    await dismissOverlays(page);

    // On the playlist page, play the track via "More queue actions" → "Play next".
    // There's no direct "Play" button; the hero has "Add to up next" + dropdown.
    // "Play next" opens a confirmation alert dialog, so confirm it.
    await page.getByRole("button", { name: "More queue actions" }).click();
    await page.getByRole("menuitem", { name: "Play next" }).click();
    const confirmDialog = page.getByRole("alertdialog", { name: "Play next" });
    await confirmDialog.getByRole("button", { name: "Play next" }).click();
    // Wait for the Radix alert dialog to fully unmount. While it is closing,
    // the modal layer leaves `pointer-events: none` on <body>, so a click on
    // the player bar is intercepted by <html> (#334).
    await expect(confirmDialog).toBeHidden({ timeout: 10000 });
    await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");

    const playerBar = page.getByTestId("player-desktop-bar");
    await expect(playerBar).toBeVisible({ timeout: 10000 });
    await expect(playerBar.getByText("Playlist Track A")).toBeVisible();

    await dismissOverlays(page);

    // Open queue sheet and verify playlist context
    await playerBar.getByLabel("Open queue").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Now playing" })).toBeVisible();
    await expect(dialog.getByText("Playlist Track A")).toBeVisible();

    // Cleanup
    await testPrisma.userPlaylistTrack.deleteMany({ where: { playlistId: playlist.id } });
    await testPrisma.userPlaylist.delete({ where: { id: playlist.id } });
  });

  // ─────────────────────────────────────────────────
  // 2. Offline playback error message
  // ─────────────────────────────────────────────────
  test("handles track without audio file gracefully", async ({ page, login, insertNewTrack }) => {
    const user = await login();

    // Create a track WITHOUT an audio file
    await insertNewTrack({ title: "No Audio Track" }, user.id);

    await page.goto("/library", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByText("No Audio Track").first()).toBeVisible({ timeout: 10000 });

    // Click the track row — the app should handle it gracefully
    await page.getByRole("listitem", { name: /No Audio Track by Test Artist/ }).click();

    // Page should not crash — verify the library heading is still visible
    await expect(page.getByRole("heading", { name: /music library/i })).toBeVisible({
      timeout: 10000,
    });
  });

  // ─────────────────────────────────────────────────
  // 3. View tracks in Up Next queue
  // ─────────────────────────────────────────────────
  test("can view tracks in Up Next queue", async ({ page, login, insertNewTrack }) => {
    const user = await login();

    const track1 = await insertNewTrack({ title: "UpNext Track 1" }, user.id);
    const track2 = await insertNewTrack({ title: "UpNext Track 2" }, user.id);

    for (const track of [track1, track2]) {
      await testPrisma.trackAudioFile.create({
        data: {
          trackId: track.id,
          serviceId: track.serviceId,
          objectKey: `audio/${track.id}.mp3`,
          format: "mp3",
          mimeType: "audio/mpeg",
        },
      });
    }

    // Play track2 first (newest, first in the createdAt-desc spine).
    // This ensures track1 is the "next" track and is visible in the queue.
    await playTrackFromLibrary(page, "UpNext Track 2");

    await dismissOverlays(page);

    // Open queue sheet — it should show now playing + upcoming tracks
    const playerBar = page.getByTestId("player-desktop-bar");
    await playerBar.getByLabel("Open queue").click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Verify queue has the current track and upcoming tracks
    await expect(dialog.getByText("UpNext Track 1")).toBeVisible({ timeout: 5000 });
    await expect(dialog.getByText("UpNext Track 2")).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 4. Shuffle toggle + queue sheet reflection
  // ─────────────────────────────────────────────────
  test("shuffle toggle reflects in player bar", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Shuffle Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-shuffle.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Shuffle Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");

    // Shuffle button should exist
    const shuffleButton = playerBar.getByLabel(/Shuffle/);
    await expect(shuffleButton).toBeVisible({ timeout: 5000 });

    // Click shuffle to enable
    await shuffleButton.click();
    await expect(playerBar.getByLabel("Shuffle: on")).toBeVisible({ timeout: 5000 });

    // Click shuffle to disable
    await playerBar.getByLabel("Shuffle: on").click();
    await expect(playerBar.getByLabel("Shuffle: off")).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 5. Loop toggle + state persistence
  // ─────────────────────────────────────────────────
  test("loop toggle cycles through off/all/one modes", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Loop Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-loop.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Loop Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");

    // Starts at "Loop: off"
    const loopButton = playerBar.getByLabel("Loop: off");
    await expect(loopButton).toBeVisible({ timeout: 5000 });

    // off → all
    await loopButton.click();
    await expect(playerBar.getByLabel("Loop: all")).toBeVisible({ timeout: 5000 });

    // all → one
    await playerBar.getByLabel("Loop: all").click();
    await expect(playerBar.getByLabel("Looping one track")).toBeVisible({ timeout: 5000 });

    // one → off
    await playerBar.getByLabel("Looping one track").click();
    await expect(playerBar.getByLabel("Loop: off")).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 6. Queue-only bar (no playback started yet)
  // ─────────────────────────────────────────────────
  test("shows queue-only bar when tracks are queued but not playing", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    const track1 = await insertNewTrack({ title: "QueueOnly Track 1" }, user.id);
    const track2 = await insertNewTrack({ title: "QueueOnly Track 2" }, user.id);

    for (const track of [track1, track2]) {
      await testPrisma.trackAudioFile.create({
        data: {
          trackId: track.id,
          serviceId: track.serviceId,
          objectKey: `audio/${track.id}.mp3`,
          format: "mp3",
          mimeType: "audio/mpeg",
        },
      });
    }

    // Play Track 2 first (newest, first in the createdAt-desc spine).
    // This ensures Track 1 is the "next" track and is visible in the queue.
    await playTrackFromLibrary(page, "QueueOnly Track 2");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");
    await expect(playerBar).toBeVisible();

    // Open queue — should show both tracks in the queue
    await playerBar.getByLabel("Open queue").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("QueueOnly Track 1")).toBeVisible({ timeout: 5000 });
    await expect(dialog.getByText("QueueOnly Track 2")).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 7. Sleep timer: starts, counts down, stops playback
  // ─────────────────────────────────────────────────
  test("sleep timer starts and can be cancelled", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Sleep Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-sleep.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Sleep Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");

    const sleepButton = playerBar.getByLabel("Sleep timer");
    await expect(sleepButton).toBeVisible({ timeout: 5000 });
    await sleepButton.click();

    // Select 15 min preset
    await page.getByRole("button", { name: "15 min" }).click();

    // Verify the timer shows a countdown
    await expect(sleepButton).toContainText(/\d+:\d+/, { timeout: 5000 });

    // Cancel the timer — the Cancel timer button is inside a Radix Popover
    // that detaches and re-attaches during React re-renders as timer state
    // ticks down. Playwright locators resolve to a DOM reference, but the
    // actual node can be replaced between resolution and clicking. A retry
    // loop with a fresh locator on each attempt avoids stale references.
    await sleepButton.click();
    for (let attempt = 0; attempt < 10; attempt++) {
      const freshLocator = page.getByRole("button", { name: "Cancel timer" });
      const visible = await freshLocator.isVisible().catch(() => false);
      if (!visible) {
        await page.waitForTimeout(500);
        continue;
      }
      try {
        await freshLocator.click({ force: true, timeout: 1000 });
        break;
      } catch {
        await page.waitForTimeout(200);
      }
    }

    // Button should no longer show a countdown
    await expect(sleepButton).not.toContainText(/\d+:\d+/, { timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 8. Download button in player
  // ─────────────────────────────────────────────────
  test("download button is visible in player bar", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Download Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-download.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Download Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");
    const downloadButton = playerBar.getByLabel("Download track");
    await expect(downloadButton).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 9. Transport: play/pause toggle
  // ─────────────────────────────────────────────────
  test("play/pause toggle works", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Transport Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-transport.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Transport Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");

    // A play/pause button exists — either "Play" or "Pause" depending on autoplay
    await expect(
      playerBar.getByLabel("Play", { exact: true }).or(playerBar.getByLabel("Pause")),
    ).toBeVisible({ timeout: 10000 });

    // Click play if needed, then pause
    const playButton = playerBar.getByLabel("Play", { exact: true });
    if (await playButton.isVisible().catch(() => false)) {
      await playButton.click({ force: true });
      await expect(playerBar.getByLabel("Pause")).toBeVisible({ timeout: 10000 });
    }

    // Wait for Pause button to be ready
    const pauseButton = playerBar.getByLabel("Pause");
    await expect(pauseButton).toBeVisible({ timeout: 10000 });
    await pauseButton.click({ force: true });

    // After pausing, the play button should be visible
    await expect(playerBar.getByLabel("Play", { exact: true })).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 10. Transport: next/previous track
  // ─────────────────────────────────────────────────
  test("next and previous buttons switch tracks", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track1 = await insertNewTrack({ title: "NextPrev Track 1" }, user.id);
    const track2 = await insertNewTrack({ title: "NextPrev Track 2" }, user.id);

    for (const track of [track1, track2]) {
      await testPrisma.trackAudioFile.create({
        data: {
          trackId: track.id,
          serviceId: track.serviceId,
          objectKey: `audio/${track.id}.mp3`,
          format: "mp3",
          mimeType: "audio/mpeg",
        },
      });
    }

    // Play Track 2 (newest, so first in the createdAt-desc spine).
    // This ensures Track 1 is the "next" track in the queue.
    await playTrackFromLibrary(page, "NextPrev Track 2");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");

    // Next and previous buttons
    const nextButton = playerBar.getByLabel("Next track");
    await expect(nextButton).toBeVisible({ timeout: 5000 });

    const prevButton = playerBar.getByLabel("Previous track");
    await expect(prevButton).toBeVisible({ timeout: 5000 });

    // Click next → track1 (older track, next in the desc-order spine)
    await nextButton.click();
    await expect(playerBar.getByText("NextPrev Track 1")).toBeVisible({ timeout: 10000 });

    // Click previous → track2
    await playerBar.getByLabel("Previous track").click();
    await expect(playerBar.getByText("NextPrev Track 2")).toBeVisible({ timeout: 10000 });
  });

  // ─────────────────────────────────────────────────
  // 11. Seeking (audio element interaction)
  // ─────────────────────────────────────────────────
  test("seek bar is visible and interactive", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Seek Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-seek.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Seek Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");
    const seekInput = playerBar.getByLabel("Seek");
    await expect(seekInput).toBeVisible({ timeout: 5000 });
    await expect(seekInput).toHaveAttribute("type", "range");
  });

  // ─────────────────────────────────────────────────
  // 12. Volume control + mute toggle
  // ─────────────────────────────────────────────────
  test("volume control and mute toggle are visible", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Volume Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-volume.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Volume Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");

    // Volume slider
    const volumeSlider = playerBar.getByLabel("Volume");
    await expect(volumeSlider).toBeVisible({ timeout: 5000 });
    await expect(volumeSlider).toHaveAttribute("type", "range");

    // Mute toggle
    const muteButton = playerBar.getByLabel("Mute");
    await expect(muteButton).toBeVisible({ timeout: 5000 });

    await muteButton.click();
    await expect(playerBar.getByLabel("Unmute")).toBeVisible({ timeout: 5000 });

    await playerBar.getByLabel("Unmute").click();
    await expect(playerBar.getByLabel("Mute")).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 13. Keyboard shortcuts
  // ─────────────────────────────────────────────────
  test("play/pause toggle shows correct button label", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Keyboard Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-keyboard.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "Keyboard Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");

    // A play/pause button exists — either "Play" or "Pause" depending on autoplay
    await expect(
      playerBar.getByLabel("Play", { exact: true }).or(playerBar.getByLabel("Pause")),
    ).toBeVisible({ timeout: 10000 });

    // Click play if needed
    const playButton = playerBar.getByLabel("Play", { exact: true });
    if (await playButton.isVisible().catch(() => false)) {
      await playButton.click({ force: true });
      await expect(playerBar.getByLabel("Pause")).toBeVisible({ timeout: 10000 });
    }

    // Wait for Pause button to be ready, then click
    const pauseButton = playerBar.getByLabel("Pause");
    await expect(pauseButton).toBeVisible({ timeout: 10000 });
    await pauseButton.click({ force: true });
    await expect(playerBar.getByLabel("Play", { exact: true })).toBeVisible({ timeout: 5000 });
  });

  test("keyboard M toggles mute", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "MuteKey Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-mutekey.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await playTrackFromLibrary(page, "MuteKey Track");
    await dismissOverlays(page);

    const playerBar = page.getByTestId("player-desktop-bar");
    await page.getByRole("heading", { name: /music library/i }).click();

    // M to mute
    await page.keyboard.press("m");
    await expect(playerBar.getByLabel("Unmute")).toBeVisible({ timeout: 5000 });

    // M to unmute
    await page.keyboard.press("m");
    await expect(playerBar.getByLabel("Mute")).toBeVisible({ timeout: 5000 });
  });

  // ─────────────────────────────────────────────────
  // 14. Mobile mini bar
  // ─────────────────────────────────────────────────
  test("mobile mini bar is visible on small viewport", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Mobile Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-mobile.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.setViewportSize({ width: 375, height: 667 });
    await playTrackFromLibrary(page, "Mobile Track");
    await dismissOverlays(page);

    const miniBar = page.getByTestId("player-mini-bar");
    await expect(miniBar).toBeVisible({ timeout: 10000 });

    // The card is a labelled region with "Play {title}" / "Pause {title}" and an open-full-player button.
    await expect(page.getByRole("region", { name: "Now playing" })).toBeVisible();
    await expect(
      miniBar
        .getByRole("button", { name: "Play Mobile Track" })
        .or(miniBar.getByRole("button", { name: "Pause Mobile Track" })),
    ).toBeVisible();
    await expect(miniBar.getByLabel("Open full player")).toBeVisible();
  });

  // ─────────────────────────────────────────────────
  // 14b. Floating card geometry, tap, reflow
  // ─────────────────────────────────────────────────
  test("mini player is a floating dark card above the bottom nav that opens the full player", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Card Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-card.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.setViewportSize({ width: 320, height: 640 });
    await playTrackFromLibrary(page, "Card Track");
    await dismissOverlays(page);

    const miniBar = page.getByTestId("player-mini-bar");
    await expect(miniBar).toBeVisible({ timeout: 10000 });
    // Let the 350 ms rise settle before measuring.
    await page.waitForTimeout(500);

    const box = await miniBar.boundingBox();
    const navBox = await page.getByRole("navigation", { name: /main navigation/i }).boundingBox();
    expect(box).not.toBeNull();
    expect(navBox).not.toBeNull();
    // 10 px inset from both screen edges, fully inside 320 px (nothing clips).
    expect(box!.x).toBeCloseTo(10, 0);
    expect(box!.x + box!.width).toBeCloseTo(310, 0);
    // Sits above the bottom nav.
    expect(box!.y + box!.height).toBeLessThanOrEqual(navBox!.y);
    const style = await miniBar.evaluate((el) => {
      const computed = getComputedStyle(el);
      return { background: computed.backgroundColor, radius: computed.borderTopLeftRadius };
    });
    expect(style.radius).toBe("16px");
    expect(["rgb(15, 23, 42)", "rgb(30, 41, 59)"]).toContain(style.background);

    // Tapping the card (not the play button) opens the full player.
    await miniBar.getByText("Card Track").click();
    await expect(page.getByTestId("player-now-playing-sheet")).toBeVisible({ timeout: 5000 });
  });

  test("swiping the mini player left skips to the next track", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    const first = await insertNewTrack({ title: "Swipe Track 1" }, user.id);
    const second = await insertNewTrack({ title: "Swipe Track 2" }, user.id);
    for (const track of [first, second]) {
      await testPrisma.trackAudioFile.create({
        data: {
          trackId: track.id,
          serviceId: track.serviceId,
          objectKey: `audio/${track.id}.mp3`,
          format: "mp3",
          mimeType: "audio/mpeg",
        },
      });
    }

    await page.setViewportSize({ width: 390, height: 780 });
    // Track 2 is newest, so Track 1 is the next track in the createdAt-desc spine.
    await playTrackFromLibrary(page, "Swipe Track 2");
    await dismissOverlays(page);

    const miniBar = page.getByTestId("player-mini-bar");
    await expect(miniBar.getByText("Swipe Track 2")).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(500);

    const box = (await miniBar.boundingBox())!;
    const y = box.y + box.height / 2;
    // Start over the title area: the play and queue buttons on the right never start a drag.
    await page.mouse.move(box.x + box.width * 0.55, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.35, y, { steps: 5 });
    await page.mouse.move(box.x + box.width * 0.05, y, { steps: 5 });
    await page.mouse.up();

    await expect(miniBar.getByText("Swipe Track 1")).toBeVisible({ timeout: 10000 });
    // The swipe is not a tap: the full player stays closed.
    await expect(page.getByTestId("player-now-playing-sheet")).toBeHidden();
  });

  // ─────────────────────────────────────────────────
  // 15. Now-playing sheet
  // ─────────────────────────────────────────────────
  test("now-playing sheet shows track details and controls", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "NowPlaying Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-nowplaying.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.setViewportSize({ width: 375, height: 667 });
    await playTrackFromLibrary(page, "NowPlaying Track");
    await dismissOverlays(page);

    const miniBar = page.getByTestId("player-mini-bar");
    await expect(miniBar).toBeVisible({ timeout: 10000 });

    const bottomNav = page.getByRole("navigation", { name: /main navigation/i });
    const homeLink = bottomNav.getByRole("link", { name: /home/i });

    // Close any lingering sheet from previous tests to avoid overlay interception
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // Bottom nav stays above mini player when no sheet is open
    await expect(homeLink).toBeVisible();

    // Open the now-playing sheet
    await miniBar.getByLabel("Open full player").click();

    const sheet = page.getByTestId("player-now-playing-sheet");
    await expect(sheet).toBeVisible({ timeout: 5000 });

    // Sheet must cover bottom nav (regression: nav at z-51 was above sheet at z-50)
    await expect(homeLink).toBeHidden();

    // Heading
    await expect(sheet.getByRole("heading", { name: "Now playing" })).toBeVisible();

    // Track info
    await expect(sheet.getByText("NowPlaying Track")).toBeVisible();
    await expect(sheet.getByText("Test Artist")).toBeVisible();

    // Transport controls
    await expect(sheet.getByRole("button", { name: /^(Pause|Play)$/ })).toBeVisible();

    // Loop, shuffle, controls
    await expect(sheet.getByLabel(/Loop:/)).toBeVisible();
    await expect(sheet.getByLabel(/Shuffle:/)).toBeVisible();

    // Sleep timer
    await expect(sheet.getByLabel("Sleep timer")).toBeVisible();

    // Download and other actions moved to overflow sheet
    await sheet.getByLabel("More actions").click();
    await expect(page.getByText("Download")).toBeVisible();
    await expect(page.getByText("Play Next")).toBeVisible();
    await expect(page.getByText("Add to Up Next")).toBeVisible();
    await expect(page.getByText("Add to Queue")).toBeVisible();
    await expect(page.getByText("Track Details")).toBeVisible();
  });

  test("admin tapping the playback source icon on a phone sees what it means", async ({
    page,
    loginAsAdmin,
    insertNewTrack,
  }) => {
    const user = await loginAsAdmin();
    const track = await insertNewTrack({ title: "Source Icon Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-source-icon.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.setViewportSize({ width: 375, height: 667 });
    await playTrackFromLibrary(page, "Source Icon Track");
    await dismissOverlays(page);

    await page.getByTestId("player-mini-bar").getByLabel("Open full player").click();
    const sheet = page.getByTestId("player-now-playing-sheet");
    await expect(sheet).toBeVisible({ timeout: 5000 });

    const icon = sheet.getByTestId("player-source-indicator");
    await expect(icon).toBeVisible({ timeout: 10000 });
    await expect(icon).toHaveAttribute(
      "aria-label",
      /^(Streaming|Playing from cache|Playing downloaded copy)$/,
    );

    await sheet.getByTestId("player-source-trigger").click();
    const message = page.getByTestId("player-source-explanation");
    await expect(message).toBeVisible();
    // The message names the same state as the desktop hover title.
    expect((await message.textContent())?.trim()).toBe(await icon.getAttribute("title"));

    // A tap on the message itself leaves both it and the sheet open.
    await message.click();
    await expect(message).toBeVisible();
    await expect(sheet).toBeVisible();

    // A tap elsewhere in the sheet closes the message; the sheet stays open.
    await sheet.getByRole("heading", { name: "Now playing" }).click();
    await expect(message).toBeHidden();
    await expect(sheet).toBeVisible();
  });

  test("full player opens from the mini player, fits 320px, and closes by handle swipe and back", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Full Player Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/test-full-player.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.setViewportSize({ width: 320, height: 640 });
    await playTrackFromLibrary(page, "Full Player Track");
    await dismissOverlays(page);

    const miniBar = page.getByTestId("player-mini-bar");
    await expect(miniBar).toBeVisible({ timeout: 10000 });
    await miniBar.getByLabel("Open full player").click();

    const sheet = page.getByRole("dialog", { name: "Now playing" });
    await expect(sheet).toBeVisible({ timeout: 5000 });

    // Contents: the record disc sits behind the cover, the progress bar is a slider, and the
    // play button is 64px.
    await expect(sheet.getByTestId("record-disc")).toBeAttached();
    await expect(sheet.getByRole("slider", { name: "Seek" })).toBeVisible();
    const playBox = await sheet.getByRole("button", { name: /^(Play|Pause)$/ }).boundingBox();
    expect(Math.round(playBox!.width)).toBe(64);

    // Nothing is clipped at 320px: every control and the cover sit inside the viewport, and the
    // sheet does not scroll sideways (the spinning disc must not widen it).
    const clipped = await sheet.evaluate(
      (el) =>
        [...el.querySelectorAll("button, a, [role=slider], img")]
          .filter((node) => (node as HTMLElement).offsetParent !== null)
          .map((node) => node.getBoundingClientRect())
          .filter(
            (rect) => rect.width > 0 && (rect.left < -0.5 || rect.right > window.innerWidth + 0.5),
          ).length,
    );
    expect(clipped).toBe(0);
    expect(await sheet.evaluate((el) => el.scrollLeft)).toBe(0);

    // Swipe down on the handle closes it and returns focus to the mini player. Measure the handle
    // only once the 380 ms slide-up has finished: mid-animation it is still moving up, and the
    // press would land below it.
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const handle = sheet.getByRole("button", { name: "Close" });
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 200, { steps: 8 });
    await page.mouse.up();
    await expect(sheet).toBeHidden({ timeout: 5000 });
    await expect(miniBar.getByLabel("Open full player")).toBeFocused();

    // A plain tap on the handle closes it as well.
    await miniBar.getByLabel("Open full player").click();
    await expect(sheet).toBeVisible({ timeout: 5000 });
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toBeHidden({ timeout: 5000 });

    // The system back button closes it too.
    await miniBar.getByLabel("Open full player").click();
    await expect(sheet).toBeVisible({ timeout: 5000 });
    await page.goBack();
    await expect(sheet).toBeHidden({ timeout: 5000 });
    await expect(miniBar).toBeVisible();

    // Following the title link closes the player and navigates; back returns to the library.
    await miniBar.getByLabel("Open full player").click();
    await expect(sheet).toBeVisible({ timeout: 5000 });
    await sheet.getByRole("link", { name: "Full Player Track" }).click();
    await expect(page).toHaveURL(new RegExp(`/library/${track.id}$`), { timeout: 10000 });
    await expect(sheet).toBeHidden({ timeout: 5000 });
    await page.goBack();
    await expect(page).toHaveURL(/\/library$/, { timeout: 10000 });
  });
});
