import { type Locator, type Page } from "@playwright/test";
import { test, expect, testPrisma, dismissOverlays } from "#tests/playwright-utils.ts";

async function addAudio(track: { id: string; serviceId: string }) {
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

async function openTrackPage(page: Page, trackId: string, title: string) {
  await page.goto(`/library/${trackId}`);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible({
    timeout: 10000,
  });
  const playButton = page.getByRole("button", { name: "Play", exact: true });
  // The row is in the server HTML. Wait until React has hydrated it.
  await expect
    .poll(
      () =>
        playButton.evaluate((button) =>
          Object.keys(button).some(
            (key) => key.startsWith("__reactProps") || key.startsWith("__reactFiber"),
          ),
        ),
      { timeout: 15000 },
    )
    .toBe(true);
  await dismissOverlays(page);
}

/**
 * useIsMobile starts false, so the first hydrated paint uses the desktop dropdowns. Retry until
 * the opener shows the bottom sheet rather than a menu.
 */
async function openSheet(page: Page, opener: Locator, sheetName: string) {
  const sheet = page.getByRole("dialog", { name: sheetName });
  await expect(async () => {
    if (await page.getByRole("menu").isVisible()) await page.keyboard.press("Escape");
    await opener.click();
    await expect(sheet).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10000 });
  return sheet;
}

test.describe("Track detail actions", () => {
  test("mobile header puts Play on its own row above Add to playlist and More actions", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const user = await login();
    const track = await insertNewTrack({ title: "Mobile Row Track" }, user.id);
    await addAudio(track);
    // Worst case for the row: not in the library (Add to library exists) but downloadable
    // through a playlist (Download exists, hidden on mobile).
    await testPrisma.userTrack.deleteMany({ where: { trackId: track.id, userId: user.id } });
    await testPrisma.userPlaylist.create({
      data: {
        title: "Row Worst Case",
        ownerId: user.id,
        tracks: { create: { trackId: track.id, position: 0 } },
      },
    });

    await openTrackPage(page, track.id, "Mobile Row Track");

    const row = page.getByTestId("track-detail-actions");
    // Not in the library: the old row would have shown Add to library here.
    await expect(row.locator("button:visible")).toHaveCount(3);
    const controls = [
      row.getByRole("button", { name: "Play", exact: true }),
      row.getByRole("button", { name: "Add to playlist" }),
      row.getByRole("button", { name: "More actions" }),
    ];
    const [playBox, playlistBox, moreBox] = await Promise.all(
      controls.map(async (control) => {
        await expect(control).toBeVisible();
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        return box!;
      }),
    );
    // Tier 1: Play alone on its row, full width and taller than the secondary controls.
    const rowBox = (await row.boundingBox())!;
    expect(playBox!.height).toBeGreaterThan(playlistBox!.height);
    expect(Math.abs(playBox!.width - rowBox.width)).toBeLessThan(1);
    // Tier 2: Add to playlist and More actions share a row below Play.
    for (const box of [playlistBox!, moreBox!]) {
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.y).toBeGreaterThanOrEqual(playBox!.y + playBox!.height);
    }
    expect(Math.abs(playlistBox!.y - moreBox!.y)).toBeLessThan(1);
    await expect(row.getByRole("button", { name: /download/i, includeHidden: true })).toHaveCount(
      1,
    );
    await expect(row.getByRole("button", { name: /download/i })).toBeHidden();
    await expect(row.getByRole("button", { name: "Add to library" })).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 640 });
    await expect(row.locator("button:visible")).toHaveCount(3);
    const narrow = [];
    for (const control of controls) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(320);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      narrow.push(box!);
    }
    const [narrowPlay, narrowPlaylist, narrowMore] = narrow;
    expect(Math.abs(narrowPlay!.width - (await row.boundingBox())!.width)).toBeLessThan(1);
    expect(narrowPlaylist!.y).toBeGreaterThanOrEqual(narrowPlay!.y + narrowPlay!.height);
    expect(Math.abs(narrowPlaylist!.y - narrowMore!.y)).toBeLessThan(1);
  });

  test("mobile More actions opens a modal sheet and Escape returns focus", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const user = await login();
    const track = await insertNewTrack({ title: "Mobile Sheet Track" }, user.id);
    await addAudio(track);

    await openTrackPage(page, track.id, "Mobile Sheet Track");

    const more = page.getByRole("button", { name: "More actions" });
    const sheet = await openSheet(page, more, "Track actions");
    await expect(sheet).toHaveAttribute("aria-modal", "true");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(sheet.getByRole("group", { name: "Queue" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "New karaoke version" })).toBeVisible();
    await expect
      .poll(() => sheet.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(more).toBeFocused();
  });

  test("mobile Add to playlist sheet adds to a playlist and returns focus", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const user = await login();
    const track = await insertNewTrack({ title: "Mobile Playlist Track" }, user.id);
    await addAudio(track);
    await testPrisma.userPlaylist.create({
      data: { title: "Sheet Road Trip", ownerId: user.id },
    });

    await openTrackPage(page, track.id, "Mobile Playlist Track");

    const opener = page.getByRole("button", { name: "Add to playlist" });
    let sheet = await openSheet(page, opener, "Add to playlist");
    await expect(sheet).toHaveAttribute("aria-modal", "true");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();

    sheet = await openSheet(page, opener, "Add to playlist");
    const playlist = sheet.getByRole("listitem", { name: /Sheet Road Trip/ });
    await expect(playlist).toBeVisible({ timeout: 10000 });
    await playlist.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId("toast")).toContainText('Added to "Sheet Road Trip".', {
      timeout: 10000,
    });
  });
});
