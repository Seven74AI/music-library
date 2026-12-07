import { devices } from "@playwright/test";
import { expect, test, testPrisma } from "#tests/playwright-utils.ts";

// The device's browser type can't be switched per describe; keep the project's.
const { defaultBrowserType: _, ...iPhone } = devices["iPhone 13"];

test.describe("karaoke list on a phone", () => {
  test.use(iPhone);

  test("a long title stays readable, actions are 44 px, ⋯ opens a sheet", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const tag = `kl${Date.now().toString(36)}`;
    const title = `${tag} A Rather Long Karaoke Title Here`.padEnd(40, "x").slice(0, 40);
    expect(title).toHaveLength(40);
    const track = await insertNewTrack({ title });
    const version = await testPrisma.trackKaraokeVersion.create({
      data: {
        trackId: track.id,
        language: "en",
        source: "paste",
        lyricsText: "la",
        lines: "[]",
        status: "draft",
      },
    });
    await testPrisma.trackKaraoke.create({
      data: { trackId: track.id, currentVersionId: version.id },
    });

    await login();
    await page.goto(`/karaoke?q=${tag}`);
    expect(page.viewportSize()?.width).toBe(390);

    const titleLink = page.getByRole("link", { name: title });
    await expect(titleLink).toBeVisible();
    // Two clamped lines hold the whole title: nothing is cut off.
    const clipped = await titleLink.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    expect(clipped).toBe(false);

    const sing = page.getByRole("button", { name: `Sing ${title}` });
    const more = page.getByRole("button", { name: `More actions for ${title}` });
    for (const control of [sing, more]) {
      const box = await control.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }

    const sheet = page.getByRole("dialog", { name: `Karaoke actions: ${title}` });
    // The first tap can land before the page hydrates (or before the phone layout applies).
    await expect(async () => {
      await more.click();
      await expect(sheet).toBeVisible({ timeout: 1500 });
    }).toPass();
    await expect(sheet.getByRole("link", { name: "Edit karaoke" })).toHaveAttribute(
      "href",
      `/library/${track.id}/karaoke/${version.id}`,
    );
    await expect(sheet.getByRole("link", { name: "New karaoke version" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Open track" })).toBeVisible();
  });
});
