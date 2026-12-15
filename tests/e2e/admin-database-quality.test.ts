/**
 * E2E: Database integrity and FTS index admin pages (gh-775).
 * Tabs and Refresh Metrics update in place (no document reload, no scroll
 * reset), View Duplicates lands on the duplicates page, and the FTS summary
 * table scrolls sideways on a phone-width viewport.
 */
import { expect, type Locator } from "@playwright/test";
import { test } from "#tests/playwright-utils.ts";

declare global {
  interface Window {
    noReloadMarker?: string;
  }
}

test.describe("Admin database integrity and FTS index", () => {
  // A cold dev server compiles these admin routes on first visit.
  test.setTimeout(60_000);

  test("tabs and refresh keep the document and scroll position; View Duplicates opens duplicates", async ({
    page,
    loginAsAdmin,
  }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await loginAsAdmin();
    await page.goto("/admin/database-quality");
    await expect(page.getByRole("heading", { name: /database quality/i })).toBeVisible();
    // Wait for hydration so clicks run client-side navigation and fetchers.
    const refreshButton = page.getByRole("button", { name: /refresh metrics/i });
    await expect
      .poll(() =>
        refreshButton.evaluate((button) =>
          Object.keys(button).some(
            (key) => key.startsWith("__reactProps") || key.startsWith("__reactFiber"),
          ),
        ),
      )
      .toBe(true);

    await page.evaluate(() => {
      window.noReloadMarker = "alive";
    });

    // Scroll so the target sits near the top of the viewport. Playwright's
    // click then needs no auto-scroll, so any scroll change comes from the app.
    async function scrollTargetNearTop(locator: Locator) {
      await locator.evaluate((el) => {
        window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 40);
      });
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      return page.evaluate(() => window.scrollY);
    }

    const metadataTab = page.getByRole("link", { name: "Metadata", exact: true });
    const scrollBefore = await scrollTargetNearTop(metadataTab);

    // Tab switch: URL updates, scroll stays put, same document.
    await metadataTab.click();
    await expect(page).toHaveURL(/[?&]tab=metadata/);
    // Scroll reset (if any) runs in the same commit that renders the new tab.
    await expect(page.getByText("Issue Breakdown")).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
    expect(await page.evaluate(() => window.noReloadMarker)).toBe("alive");

    // Back returns to the previous tab.
    await page.goBack();
    await expect(page).not.toHaveURL(/tab=metadata/);
    await expect(page.getByRole("link", { name: "View Duplicates" }).first()).toBeVisible();

    // Refresh Metrics: fetcher POST + revalidation, no reload.
    const scrollBeforeRefresh = await scrollTargetNearTop(refreshButton);
    const postDone = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().includes("/admin/database-quality"),
    );
    await refreshButton.click();
    await postDone;
    await expect(page.getByRole("button", { name: /refresh metrics/i })).toBeEnabled();
    await expect(page.getByText(/last updated: just now/i)).toBeVisible();
    expect(await page.evaluate(() => window.noReloadMarker)).toBe("alive");
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeRefresh);

    // Overview "View Duplicates" renders the duplicates page without an error.
    await page.getByRole("link", { name: "View Duplicates" }).first().click();
    // A cold dev server compiles the duplicates route on first visit.
    await expect(page).toHaveURL(/\/music\/admin\/duplicates/, { timeout: 15000 });
    await expect(page.getByRole("heading", { name: /duplicate management/i })).toBeVisible({
      timeout: 15000,
    });

    // The Duplicates tab's "View Duplicates" opens the same page.
    await page.goto("/admin/database-quality?tab=duplicates");
    await page.getByRole("link", { name: /view duplicate tracks/i }).click();
    await expect(page).toHaveURL(/\/music\/admin\/duplicates/);
    await expect(page.getByRole("heading", { name: /duplicate management/i })).toBeVisible();
  });

  test("FTS summary table scrolls horizontally at phone width", async ({ page, loginAsAdmin }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await loginAsAdmin();
    await page.goto("/admin/fts-index");
    await expect(page.getByRole("heading", { name: /fts5 index management/i })).toBeVisible();

    const table = page.getByRole("table").first();
    const wrapper = table.locator("xpath=..");
    const { scrollWidth, clientWidth } = await wrapper.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollWidth).toBeGreaterThan(clientWidth);

    // No horizontal page scroll: only the wrapper scrolls.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    const actionHeader = table.getByRole("columnheader", { name: "Action" });
    await wrapper.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect(actionHeader).toBeInViewport();
  });
});
