import { type Locator, type Page } from "@playwright/test";
import { test, expect, testPrisma, dismissOverlays } from "#tests/playwright-utils.ts";

/** Running animations on the skeleton's blocks (the shimmer runs on each block's ::after). */
async function skeletonAnimations(page: Page) {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        return (
          target instanceof Element &&
          target.closest("[data-track-detail-skeleton]") !== null &&
          animation.playState === "running"
        );
      })
      .map((animation) => Number(animation.effect?.getTiming().duration)),
  );
}

/**
 * Holds the track's client data requests until the returned release function is called. A request
 * aborted by a cancelled navigation is already handled, so continuing it is skipped.
 */
async function holdTrackData(page: Page, trackId: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pattern = `**/library/${trackId}.data*`;
  await page.route(pattern, async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  return async () => {
    release();
    await page.unroute(pattern);
  };
}

/**
 * Follows the player's link to the track. A dispatched click skips the hover, so the link's
 * intent prefetch cannot answer the navigation from the browser's prefetch cache.
 */
async function followTrackLink(link: Locator) {
  await link.dispatchEvent("click");
}

type InsertNewTrack = (
  options?: { title?: string },
  userId?: string,
) => Promise<{ id: string; title: string; serviceId: string }>;

/** Plays a track with audio, so the player bar links to its page, then opens the Karaoke page. */
async function playTrackThenOpenKaraoke(
  page: Page,
  insertNewTrack: InsertNewTrack,
  userId: string,
) {
  const track = await insertNewTrack({ title: "Skeleton Track" }, userId);
  await testPrisma.trackAudioFile.create({
    data: {
      trackId: track.id,
      serviceId: track.serviceId,
      objectKey: `audio/${track.id}.mp3`,
      format: "mp3",
      mimeType: "audio/mpeg",
    },
  });

  // Start the track so the player bar holds a link to its page.
  await page.goto(`/library/${track.id}`);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.getByRole("heading", { name: track.title, level: 1 })).toBeVisible({
    timeout: 10000,
  });
  const playButton = page.getByRole("button", { name: "Play", exact: true });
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
  await playButton.click();
  const playerBar = page.getByTestId("player-desktop-bar");
  const playerTrackLink = playerBar.getByRole("link", { name: track.title });
  await expect(playerTrackLink).toBeVisible({ timeout: 10000 });

  const primaryNav = page.getByRole("navigation", { name: "Primary navigation" });
  await primaryNav.getByRole("link", { name: "Karaoke tracks" }).click();
  const karaokeHeading = page.getByRole("heading", { name: "Karaoke", level: 1 });
  await expect(karaokeHeading).toBeVisible();
  return { track, playerBar, playerTrackLink, primaryNav, karaokeHeading };
}

test.describe("Track detail skeleton", () => {
  test("a track link shows a skeleton until the track loads, keeping navigation usable", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const user = await login();
    const { track, playerBar, playerTrackLink, primaryNav, karaokeHeading } =
      await playTrackThenOpenKaraoke(page, insertNewTrack, user.id);

    // No motion preference: the skeleton replaces the page and its blocks shimmer on a 1.3 s loop.
    let releaseTrack = await holdTrackData(page, track.id);
    await followTrackLink(playerTrackLink);
    const skeleton = page.getByRole("status", { name: "Loading track" });
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toHaveAttribute("aria-busy", "true");
    await expect(karaokeHeading).toBeHidden();
    await expect(skeleton.locator("[data-skeleton-cover]")).toBeVisible();
    await expect(skeleton.locator("[data-skeleton-actions]")).toBeVisible();
    await expect(skeleton.locator("[data-skeleton-rail] > *")).toHaveCount(3);
    await expect(skeleton.locator("a, button, input, [tabindex]")).toHaveCount(0);
    await expect(skeleton.locator(".animate-spin")).toHaveCount(0);
    const durations = await skeletonAnimations(page);
    expect(durations.length).toBeGreaterThan(0);
    expect(new Set(durations)).toEqual(new Set([1300]));

    // Desktop: cover on the left, fact cards in the 340 px rail.
    const desktopCover = await skeleton.locator("[data-skeleton-cover]").boundingBox();
    const rail = await skeleton.locator("[data-skeleton-rail]").boundingBox();
    expect(rail?.width).toBe(340);
    expect(desktopCover && rail && desktopCover.x < rail.x).toBe(true);

    // The player still responds while the track loads (shuffle does not depend on audio loading).
    const shuffle = playerBar.getByRole("button", { name: /^Shuffle: / });
    const shuffleLabel = await shuffle.getAttribute("aria-label");
    await shuffle.click();
    await expect(shuffle).not.toHaveAttribute("aria-label", shuffleLabel ?? "");
    await expect(skeleton).toBeVisible();

    // Header navigation still works while the track loads.
    await primaryNav.getByRole("link", { name: "Listening history" }).click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByRole("heading", { name: "Play History", level: 1 })).toBeVisible();
    await expect(skeleton).toHaveCount(0);
    await releaseTrack();

    // Reduced motion: the same shapes, no running animation.
    await page.emulateMedia({ reducedMotion: "reduce" });
    releaseTrack = await holdTrackData(page, track.id);
    await followTrackLink(playerTrackLink);
    await expect(skeleton).toBeVisible();
    await expect(page.getByRole("heading", { name: "Play History", level: 1 })).toBeHidden();
    await expect(skeleton.locator("[data-skeleton-cover]")).toBeVisible();
    expect(await skeletonAnimations(page)).toEqual([]);

    // Mobile: cover centred, card blocks stacked in one column.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(skeleton.locator("[data-skeleton-rail]")).toBeHidden();
    const mobileCover = await skeleton.locator("[data-skeleton-cover]").boundingBox();
    const viewportCentre = 390 / 2;
    expect(mobileCover).not.toBeNull();
    expect(Math.abs(mobileCover!.x + mobileCover!.width / 2 - viewportCentre)).toBeLessThan(24);
    const stacked = skeleton.locator("[data-skeleton-stacked] > *");
    await expect(stacked).toHaveCount(3);
    const actionsBox = await skeleton.locator("[data-skeleton-actions]").boundingBox();
    let previousBottom = actionsBox!.y + actionsBox!.height;
    for (const card of await stacked.all()) {
      const box = (await card.boundingBox())!;
      // One column: each card sits below the one before it.
      expect(box.y).toBeGreaterThanOrEqual(previousBottom);
      previousBottom = box.y + box.height;
    }
    const titleBox = (await skeleton.locator("[data-skeleton-title]").boundingBox())!;

    // The data arrives: the real page replaces the skeleton.
    await releaseTrack();
    await expect(page.getByRole("heading", { name: track.title, level: 1 })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    await expect(skeleton).toHaveCount(0);

    // The real cover, title and action row land where their placeholders were.
    const realTitle = (await page
      .getByRole("heading", { name: track.title, level: 1 })
      .boundingBox())!;
    const realActions = (await page.getByTestId("track-detail-actions").boundingBox())!;
    const realCover = (await page
      .locator("h1")
      .locator("xpath=ancestor::div[contains(@class,'mb-8')][1]/div[1]")
      .boundingBox())!;
    expect(Math.abs(realCover.x - mobileCover!.x)).toBeLessThan(8);
    expect(Math.abs(realCover.y - mobileCover!.y)).toBeLessThan(8);
    expect(Math.abs(realTitle.y - titleBox.y)).toBeLessThan(16);
    expect(Math.abs(realActions.y - actionsBox!.y)).toBeLessThan(40);
  });

  test("leaving a pending track load keeps the previous page's scroll position", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const user = await login();
    const { track, playerTrackLink, primaryNav } = await playTrackThenOpenKaraoke(
      page,
      insertNewTrack,
      user.id,
    );

    // A short viewport so the Karaoke page scrolls; scroll it down.
    await page.setViewportSize({ width: 1280, height: 320 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolledTo = await page.evaluate(() => window.scrollY);
    expect(scrolledTo).toBeGreaterThan(50);

    const releaseTrack = await holdTrackData(page, track.id);
    await followTrackLink(playerTrackLink);
    const skeleton = page.getByRole("status", { name: "Loading track" });
    await expect(skeleton).toBeVisible();
    // The skeleton shows where the listener is looking, and the window has not moved.
    await expect(skeleton.locator("[data-skeleton-cover]")).toBeInViewport({ ratio: 0.2 });
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolledTo);

    // Leave for another page without scrolling to its link, then come back.
    await primaryNav.getByRole("link", { name: "Listening history" }).dispatchEvent("click");
    await expect(page.getByRole("heading", { name: "Play History", level: 1 })).toBeVisible();
    await releaseTrack();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Karaoke", level: 1 })).toBeAttached();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrolledTo);
  });
});
