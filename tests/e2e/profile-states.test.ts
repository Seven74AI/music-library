import { type Page } from "@playwright/test";
import { test, expect } from "#tests/playwright-utils.ts";

/** Running animations inside the profile skeleton (the shimmer runs on each block's ::after). */
async function skeletonAnimations(page: Page) {
  return page.evaluate(
    () =>
      document.getAnimations().filter((animation) => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        return (
          target instanceof Element &&
          target.closest("[data-profile-skeleton]") !== null &&
          animation.playState === "running"
        );
      }).length,
  );
}

/** Holds the profile's client data requests until the returned release function is called. */
async function holdProfileData(page: Page, username: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pattern = `**/users/${username}.data*`;
  await page.route(pattern, async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  return async () => {
    release();
    await page.unroute(pattern);
  };
}

test.describe("Profile states", () => {
  test("an unknown username answers 404 inside the app frame with ways on", async ({
    page,
    login,
  }) => {
    await login();
    const response = await page.goto("/users/nobody-by-this-name");
    expect(response?.status()).toBe(404);
    await expect(page.getByText("No listener called “nobody-by-this-name”.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Find people" })).toHaveAttribute("href", "/users");
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    await expect(page.locator("#main-content").getByRole("link", { name: "Home" })).toBeVisible();
    await expect(page).toHaveTitle(/7D Music/);
  });

  test("following a link to a profile shows a static skeleton until it loads", async ({
    page,
    login,
    insertNewUser,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await login();
    const listener = await insertNewUser();

    await page.goto(`/users?search=${listener.username}`);
    const link = page.getByRole("link", { name: `${listener.name || listener.username} profile` });
    await expect(link).toBeVisible({ timeout: 10000 });
    await expect
      .poll(
        () =>
          link.evaluate((element) =>
            Object.keys(element).some(
              (key) => key.startsWith("__reactProps") || key.startsWith("__reactFiber"),
            ),
          ),
        { timeout: 15000 },
      )
      .toBe(true);

    const release = await holdProfileData(page, listener.username);
    // A dispatched click skips the hover, so no intent prefetch answers the navigation.
    await link.dispatchEvent("click");

    const skeleton = page.getByRole("status", { name: "Loading profile" });
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toHaveAttribute("aria-busy", "true");
    await expect(skeleton.locator("[data-skeleton-photo]")).toBeVisible();
    await expect(skeleton.locator("[data-skeleton-sections] > *")).toHaveCount(3);
    await expect(skeleton.locator("[data-skeleton-rail]")).toBeVisible();
    await expect(skeleton.locator("a, button, input, [tabindex]")).toHaveCount(0);
    expect(await skeletonAnimations(page)).toBe(0);
    const photoBox = (await skeleton.locator("[data-skeleton-photo]").boundingBox())!;

    await release();
    const heading = page.getByRole("heading", {
      level: 1,
      name: listener.name ?? listener.username,
    });
    await expect(heading).toBeVisible({ timeout: 10000 });
    await expect(skeleton).toHaveCount(0);
    // The real photo lands where its placeholder was (the people page's top margin does not
    // push the skeleton down).
    const realPhoto = (await heading
      .locator("xpath=ancestor::div[contains(@class,'mb-8')][1]/div[1]")
      .boundingBox())!;
    expect(Math.abs(realPhoto.x - photoBox.x)).toBeLessThan(8);
    expect(Math.abs(realPhoto.y - photoBox.y)).toBeLessThan(8);
  });
});
