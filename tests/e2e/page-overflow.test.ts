/**
 * Invariant: the page itself never scrolls sideways (issue #877). Header nav links scroll inside
 * the nav at tablet widths; the list-header "Actions" cell clips on phones. Block-level carousels
 * such as "Recently added" keep their own horizontal scroll.
 */

import { type Page } from "@playwright/test";
import { test, expect } from "#tests/playwright-utils.ts";

async function expectNoPageScroll(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByText("Overflow Track 0").first()).toBeVisible();
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `${path} at ${innerWidth}px`).toBeLessThanOrEqual(innerWidth);
}

test("pages never scroll horizontally while carousels still do", async ({
  page,
  loginAsAdmin,
  insertNewTrack,
}) => {
  const user = await loginAsAdmin();
  for (let i = 0; i < 8; i++) {
    await insertNewTrack({ title: `Overflow Track ${i}` }, user.id);
  }

  await page.setViewportSize({ width: 768, height: 1024 });
  for (const path of ["/", "/discover", "/library"]) {
    await expectNoPageScroll(page, path);
  }
  const primaryNav = page.getByRole("banner").getByRole("navigation", { name: /primary/i });
  await expect(primaryNav).toBeVisible();
  // The links overflow inside the nav rather than pushing the page.
  expect(await primaryNav.evaluate((nav) => nav.scrollWidth > nav.clientWidth)).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/discover", "/library"]) {
    await expectNoPageScroll(page, path);
  }

  await expectNoPageScroll(page, "/");
  const recentRow = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Recently added" }) })
    .locator(".overflow-x-auto")
    .first();
  const carousel = await recentRow.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(carousel.scrollWidth).toBeGreaterThan(carousel.clientWidth);
});
