/**
 * E2E tests for search functionality
 * Tests the full-screen search page with overlay UX
 */

import { test, expect, testPrisma, dismissOverlays } from "#tests/playwright-utils.ts";

async function waitForPlayerBar(page: import("@playwright/test").Page) {
  const bar = page.locator(
    '[data-testid="player-desktop-bar"]:visible, [data-testid="player-mini-bar"]:visible',
  );
  await bar.first().waitFor({ state: "visible" });
  return bar.first();
}

function uniqueWord(prefix: string) {
  return `${prefix}${Math.random().toString(36).slice(2, 8)}`;
}

async function searchFor(page: import("@playwright/test").Page, query: string) {
  await page.goto("/search");
  await dismissOverlays(page);
  const searchInput = page.getByPlaceholder(/what do you want to listen to/i);
  await searchInput.fill(query);
  return searchInput;
}

test.describe("Global Search", () => {
  test("can navigate to search page", { tag: "@smoke" }, async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();
    await page.goto("/search");

    // Search page should show a search input with placeholder text
    const searchInput = page.getByPlaceholder(/what do you want to listen to/i);
    await expect(searchInput).toBeVisible();
  });

  test("the YouTube filter is hidden while audio downloads are disabled", async ({
    page,
    login,
  }) => {
    // The E2E server runs with AUDIO_ARCHIVE_ENABLED unset (downloads off).
    const youtubeToggle = page.getByRole("button", { name: "Include YouTube results" });

    await page.goto("/search");
    await expect(page.getByRole("button", { name: "Search all tracks" })).toBeVisible();
    await expect(youtubeToggle).toHaveCount(0);

    await login();
    await page.goto("/search");
    await expect(page.getByRole("button", { name: "Search all tracks" })).toBeVisible();
    await expect(youtubeToggle).toHaveCount(0);
  });

  test("search page shows type filter pills", async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();
    await page.goto("/search");

    // Type filter pills should be visible
    await expect(page.getByRole("button", { name: "Filter by all" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Filter by tracks" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Filter by albums" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Filter by artists" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Filter by playlists" })).toBeVisible();
  });

  test("can filter search by type", async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();
    await page.goto("/search");

    // Click the Tracks filter pill
    await page.getByRole("button", { name: "Filter by tracks" }).click();

    // Type something to trigger search
    const searchInput = page.getByPlaceholder(/what do you want to listen to/i);
    await searchInput.fill("test");

    // Results or no-results state should appear — the empty state should go away
    await expect(page.getByText(/search for tracks, albums, artists/i)).not.toBeVisible();
  });

  test("search page shows empty state when no query", async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();
    await page.goto("/search");

    // Should show a friendly prompt to search
    await expect(page.getByText(/search for tracks, albums, artists/i)).toBeVisible();
  });

  test("phone puts the search dock in the bottom of the screen and desktop keeps it on top", async ({
    page,
    loginAsAdmin,
  }) => {
    await loginAsAdmin();
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/search");
    await dismissOverlays(page);

    const searchInput = page.getByPlaceholder(/what do you want to listen to/i);
    const allType = page.getByRole("button", { name: "Filter by all" });
    const allScope = page.getByRole("button", { name: "Search all tracks" });
    await expect(searchInput).toBeFocused();
    for (const control of [allType, allScope, searchInput]) {
      const box = await control.boundingBox();
      if (!box) throw new Error("search dock control has no box");
      expect(box.y).toBeGreaterThanOrEqual(0.6 * 667);
      expect(box.y + box.height).toBeLessThanOrEqual(667);
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(async () => {
      const input = await searchInput.boundingBox();
      const scope = await allScope.boundingBox();
      const type = await allType.boundingBox();
      if (!input || !scope || !type) throw new Error("search dock control has no box");
      expect(input.y + input.height).toBeLessThanOrEqual(scope.y);
      expect(scope.y + scope.height).toBeLessThanOrEqual(type.y);
      expect(type.y + type.height).toBeLessThanOrEqual(0.3 * 800);
    }).toPass({ timeout: 5000 });
  });

  test("phone shows the newest recent search just above the search dock", async ({
    page,
    loginAsAdmin,
  }) => {
    await loginAsAdmin();
    await page.setViewportSize({ width: 375, height: 667 });
    const recents = Array.from({ length: 8 }, (_, i) => `recent query ${i + 1}`);
    await page.addInitScript((value) => {
      localStorage.setItem("music-library:recent-searches", value);
    }, JSON.stringify(recents));
    await page.goto("/search");
    await dismissOverlays(page);

    const newest = page
      .getByRole("list", { name: "Recent searches, newest last" })
      .getByRole("listitem")
      .last();
    await expect(newest).toContainText(recents[0]!);
    await expect(newest).toBeInViewport();
    const row = await newest.boundingBox();
    const dockTop = await page.getByRole("button", { name: "Search all tracks" }).boundingBox();
    if (!row || !dockTop) throw new Error("recent row or search dock has no box");
    expect(row.y).toBeGreaterThanOrEqual(0);
    expect(row.y + row.height).toBeLessThanOrEqual(dockTop.y);
  });

  test("desktop lists recent searches newest first from the top", async ({
    page,
    loginAsAdmin,
  }) => {
    await loginAsAdmin();
    await page.setViewportSize({ width: 1280, height: 800 });
    // Taller than the body, so a scroll-to-end would hide the heading.
    const recents = Array.from({ length: 20 }, (_, i) => `recent query ${i + 1}`);
    await page.addInitScript((value) => {
      localStorage.setItem("music-library:recent-searches", value);
    }, JSON.stringify(recents));
    await page.goto("/search");
    await dismissOverlays(page);

    const list = page.getByRole("list", { name: "Recent searches", exact: true });
    await expect(list.getByRole("listitem").first()).toContainText(recents[0]!);
    await expect(page.getByRole("heading", { name: "Recent" })).toBeInViewport();
    const body = page.getByTestId("search-overlay").locator(".overflow-y-auto").first();
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await body.evaluate((el) => el.scrollTop)).toBe(0);

    // Crossing below md flips the order live, not just on first paint.
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(
      page.getByRole("list", { name: "Recent searches, newest last" }).getByRole("listitem").last(),
    ).toContainText(recents[0]!);
  });

  test("search API endpoint returns results", async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();

    // Test API endpoint directly. A fresh DB with an empty FTS5 index must
    // return 200 with empty results — not 500 — so assert the success code
    // unconditionally and validate the stable results/pagination shape.
    const response = await page.request.get("/api/search?q=test");
    expect(response.status()).toBe(200);

    const data = await response.json();
    expect(data).toHaveProperty("results");
    expect(data).toHaveProperty("pagination");
    expect(Array.isArray(data.results)).toBe(true);
  });

  test("search API validates query parameter", async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();

    const response = await page.request.get("/api/search");
    expect(response.status()).toBe(400);
  });

  test("search API handles invalid limit", async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();

    const response = await page.request.get("/api/search?q=test&limit=invalid");
    expect(response.status()).toBe(400);
  });

  test("back button returns to previous page", async ({ page, loginAsAdmin }) => {
    await loginAsAdmin();
    await page.goto("/library");
    await page.goto("/search");

    // Click the back arrow button
    await page.getByLabel("Back").click();

    // Should be back on library page
    await expect(page).toHaveURL(/\/library/);
  });

  test("clicking a track result plays the track", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({ title: "Search Play Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: "audio/search-play.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.goto("/search");
    await dismissOverlays(page);

    const searchInput = page.getByPlaceholder(/what do you want to listen to/i);
    await searchInput.fill("Search Play Track");

    const trackRow = page.getByRole("listitem", { name: /Search Play Track by Test Artist/i });
    await expect(trackRow).toBeVisible();

    await Promise.all([
      page.waitForResponse(
        (response) => response.url().includes("/api/queue-spine") && response.status() === 200,
      ),
      trackRow.click(),
    ]);

    // The player bar should show the track that was just played from search
    const playerBar = await waitForPlayerBar(page);
    await expect(playerBar.getByText("Search Play Track")).toBeVisible();
  });

  test("quick add button opens add-to-playlist from search track row", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    await insertNewTrack({ title: "Search Add Track" }, user.id);

    await page.goto("/search");
    await dismissOverlays(page);

    const searchInput = page.getByPlaceholder(/what do you want to listen to/i);
    await searchInput.fill("Search Add Track");

    await expect(page.getByText("Search Add Track").first()).toBeVisible();
    await page.getByRole("button", { name: "Add to playlist" }).first().click();
    await expect(page.getByRole("button", { name: "New playlist" })).toBeVisible();
  });

  test("artist search result navigates to artist page", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    await insertNewTrack({ title: "Artist Nav Track", artist: "Unique Search Artist" }, user.id);

    await page.goto("/search");
    await dismissOverlays(page);

    const searchInput = page.getByPlaceholder(/what do you want to listen to/i);
    await searchInput.fill("Unique Search Artist");

    const artistLink = page.getByRole("link", { name: /Unique Search Artist/i });
    await expect(artistLink).toBeVisible();
    await artistLink.click();

    await expect(page).toHaveURL(/\/artists\//);
    await expect(page.getByRole("heading", { name: "Unique Search Artist" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Tracks/i })).toBeVisible();
    await expect(page.getByText("Artist Nav Track")).toBeVisible();
  });

  test("search list keeps scrolling after a listener opens and closes track details", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const user = await login();
    const word = uniqueWord("Scrollcheck");
    for (let i = 0; i < 20; i++) {
      await insertNewTrack({ title: `${word} Track ${i}` }, user.id);
    }

    const searchInput = await searchFor(page, word);
    const rows = page.getByRole("listitem", { name: new RegExp(`${word} Track`) });
    await expect(rows.first()).toBeVisible({ timeout: 10000 });
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(15);

    const scroller = rows
      .first()
      .locator("xpath=ancestor::div[contains(@class, 'overflow-y-auto')][1]");
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight))
      .toBeGreaterThan(200);
    // A modal dialog aria-hides the page, so keep a handle instead of a role locator.
    const scrollerHandle = await scroller.elementHandle();
    if (!scrollerHandle) throw new Error("search scroll container not found");
    const scrollTop = () => scrollerHandle.evaluate((el) => el.scrollTop);

    // Scroll the results down and use a row further down that is in view, so a
    // focus-driven scroll jump on open or close would show.
    const row = rows.nth(8);
    await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect.poll(scrollTop).toBeGreaterThan(0);
    await expect(row).toBeInViewport();
    const scrolledTo = await scrollTop();

    const moreActions = row.getByRole("button", { name: "More actions" });
    await moreActions.click();
    await page.getByRole("menuitem", { name: "View track details" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Track Information")).toBeVisible();
    expect(await scrollTop()).toBe(scrolledTo);
    await expect(searchInput).toHaveValue(word);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("player-desktop-bar")).toHaveCount(0);

    // Keyboard: focus returns to the row's menu button inside the list, and the
    // dialog's scroll lock lets go once its close animation ends.
    await expect(moreActions).toBeFocused();
    expect(await scrollTop()).toBe(scrolledTo);
    await expect(async () => {
      await page.keyboard.press("PageDown");
      expect(await scrollTop()).toBeGreaterThan(scrolledTo);
    }).toPass({ timeout: 5000 });

    // Wheel over the list: once the keyboard scroll settles, wheel back up.
    let settled = -1;
    await expect
      .poll(async () => {
        const previous = settled;
        settled = await scrollTop();
        return settled === previous;
      })
      .toBe(true);
    await page.mouse.move(640, 500);
    await expect(async () => {
      await page.mouse.wheel(0, -300);
      expect(await scrollTop()).toBeLessThan(settled);
    }).toPass({ timeout: 5000 });
    await expect(searchInput).toHaveValue(word);
  });

  for (const viewport of [
    { name: "desktop", width: 1280, height: 800 },
    { name: "phone", width: 390, height: 844 },
  ]) {
    test(`curator opens the metadata editor from a search row on ${viewport.name}`, async ({
      page,
      login,
      insertNewTrack,
    }) => {
      test.setTimeout(45_000);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const user = await login({ roles: ["curator", "user"] });
      const word = uniqueWord("Curatorsearch");
      const track = await insertNewTrack({ title: `${word} Track` }, user.id);

      await searchFor(page, word);
      const row = page.getByRole("listitem", { name: new RegExp(`${word} Track`) });
      await expect(row).toBeVisible({ timeout: 10000 });

      const detailsResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/resources/track-details") &&
          response.url().includes(track.id) &&
          response.ok(),
      );
      if (viewport.name === "phone") {
        // useIsMobile starts false: wait until the row switches to the mobile sheet.
        await expect(async () => {
          await row.getByRole("button", { name: "More actions" }).click();
          await expect(page.getByRole("button", { name: "View track details" })).toBeVisible({
            timeout: 1500,
          });
        }).toPass({ timeout: 10000 });
        await page.getByRole("button", { name: "View track details" }).click();
      } else {
        await row.getByRole("button", { name: "More actions" }).click();
        await page.getByRole("menuitem", { name: "View track details" }).click();
      }
      await detailsResponse;

      const dialog = page.getByRole("dialog");
      for (const tab of ["Basic", "Extended", "History", "Notes"]) {
        await expect(dialog.getByRole("tab", { name: tab })).toBeVisible();
      }
      await expect(page.getByText("Track Information")).toHaveCount(0);
      await expect(page.getByTestId("player-desktop-bar")).toHaveCount(0);
      await expect(page.getByTestId("player-mini-bar")).toHaveCount(0);
    });
  }
});
