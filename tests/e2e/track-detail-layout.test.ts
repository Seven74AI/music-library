import { type Page } from "@playwright/test";
import { test, expect, testPrisma, dismissOverlays } from "#tests/playwright-utils.ts";

async function openTrackPage(page: Page, trackId: string, title: string) {
  await page.goto(`/library/${trackId}`);
  await page.waitForLoadState("domcontentloaded");
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible({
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
}

/** A track with lyrics, facts, audio, a playlist and an artist neighbour. */
async function seedFullTrack(
  insertNewTrack: (
    options?: { title?: string; artist?: string },
    userId?: string,
  ) => Promise<{ id: string; title: string; serviceId: string }>,
  userId: string,
  title: string,
) {
  const artist = `Layout Artist ${Math.random().toString(36).slice(2, 8)}`;
  const track = await insertNewTrack({ title, artist }, userId);
  await insertNewTrack({ title: `${title} Neighbour`, artist }, userId);
  await testPrisma.track.update({
    where: { id: track.id },
    data: {
      lyrics: "First line\nSecond line",
      bpm: 120,
      label: "Layout Records",
      isrc: "USLAY0000001",
    },
  });
  await testPrisma.trackAudioFile.create({
    data: {
      trackId: track.id,
      serviceId: track.serviceId,
      objectKey: `audio/${track.id}.mp3`,
      format: "mp3",
      mimeType: "audio/mpeg",
      bitrate: 320,
      sampleRate: 44100,
      fileSize: 5 * 1024 * 1024,
    },
  });
  await testPrisma.userPlaylist.create({
    data: {
      title: "Layout Playlist",
      ownerId: userId,
      tracks: { create: { trackId: track.id, position: 0 } },
    },
  });
  return { track, artist };
}

/** Visible section headings (h2 and the File info summary) below the header, top to bottom. */
async function visibleSections(page: Page) {
  return page.evaluate(() => {
    const grid = document.querySelector("[data-track-detail-columns]");
    if (!grid) return [];
    return (
      Array.from(grid.querySelectorAll<HTMLElement>("h2, summary"))
        .filter((node) => node.offsetParent !== null)
        // A disclosure inside a card (Credits & tags "More details") is not a section.
        .filter((node) => node.tagName !== "SUMMARY" || !node.closest("section"))
        .map((node) => ({ name: node.textContent ?? "", y: node.getBoundingClientRect().top }))
        .sort((a, b) => a.y - b.y)
        .map((entry) => entry.name)
    );
  });
}

/** Tabs once through the columns and returns where each focused element sits inside them. */
async function tabThroughColumns(page: Page, maxPresses: number) {
  await page.locator("body").focus();
  const visits: Array<{ column: "main" | "rail"; y: number }> = [];
  for (let i = 0; i < maxPresses; i++) {
    await page.keyboard.press("Tab");
    const visit = await page.evaluate(() => {
      const grid = document.querySelector("[data-track-detail-columns]");
      const active = document.activeElement;
      if (!grid || !active || !grid.contains(active)) return null;
      const rail = grid.querySelector("aside");
      return {
        column: rail?.contains(active) ? ("rail" as const) : ("main" as const),
        y: active.getBoundingClientRect().top + window.scrollY,
      };
    });
    if (visit) visits.push(visit);
    else if (visits.length > 0) break;
  }
  return visits;
}

test.describe("Track detail layout", () => {
  test("desktop shows the main column and a 340 px fact rail, tabbing main then rail", async ({
    page,
    loginAsAdmin,
    insertNewTrack,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const user = await loginAsAdmin();
    const { track, artist } = await seedFullTrack(insertNewTrack, user.id, "Desktop Layout Track");

    await openTrackPage(page, track.id, track.title);

    const rail = page.getByRole("complementary", { name: "Track facts" });
    await expect(rail).toBeVisible();
    const railBox = (await rail.boundingBox())!;
    expect(Math.abs(railBox.width - 340)).toBeLessThan(2);

    const lyrics = page.getByRole("heading", { name: "Lyrics" });
    const moreFrom = page.getByRole("heading", { name: `More from ${artist}` });
    const lyricsBox = (await lyrics.boundingBox())!;
    const moreFromBox = (await moreFrom.boundingBox())!;
    expect(lyricsBox.y).toBeLessThan(moreFromBox.y);
    expect(lyricsBox.x + lyricsBox.width).toBeLessThanOrEqual(railBox.x);
    expect(moreFromBox.x + moreFromBox.width).toBeLessThanOrEqual(railBox.x);

    await expect(rail.getByRole("heading", { level: 2 })).toHaveText([
      "Your history",
      "Release",
      "Credits & tags",
      "In your playlists",
    ]);
    await expect(page.getByRole("heading", { name: "Details" })).toHaveCount(0);

    const fileInfo = rail.locator("details", { hasText: "File info" });
    await expect(fileInfo.locator("summary")).toHaveText("File info");
    await expect(fileInfo).not.toHaveAttribute("open");
    await expect(fileInfo.getByText(/MP3 · 320 kbps/)).toBeHidden();
    const summaryBox = (await fileInfo.locator("summary").boundingBox())!;
    expect(summaryBox.height).toBeGreaterThanOrEqual(44);
    const curatorBox = (await page.getByRole("heading", { name: "Curator notes" }).boundingBox())!;
    expect(moreFromBox.y).toBeLessThan(curatorBox.y);
    expect(curatorBox.x + curatorBox.width).toBeLessThanOrEqual(railBox.x);

    const visits = await tabThroughColumns(page, 120);
    const columns = visits.map((visit) => visit.column);
    expect(columns).toContain("main");
    expect(columns).toContain("rail");
    const firstRail = columns.indexOf("rail");
    expect(columns.slice(0, firstRail).every((column) => column === "main")).toBe(true);
    expect(columns.slice(firstRail).every((column) => column === "rail")).toBe(true);

    // ISRC sits in a closed "More details" disclosure that the keyboard opens.
    const moreDetails = rail.locator("details", { hasText: "More details" });
    await expect(moreDetails).not.toHaveAttribute("open");
    await moreDetails.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(moreDetails).toHaveAttribute("open");
    await expect(moreDetails.getByText("USLAY0000001")).toBeVisible();
  });

  test("mobile stacks sections in the agreed order with a centred header", async ({
    page,
    loginAsAdmin,
    insertNewTrack,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const user = await loginAsAdmin();
    const { track, artist } = await seedFullTrack(insertNewTrack, user.id, "Mobile Layout Track");

    await openTrackPage(page, track.id, track.title);

    await expect(page.getByRole("complementary", { name: "Track facts" })).toBeHidden();
    expect(await visibleSections(page)).toEqual([
      "Your history",
      "Lyrics",
      "Release",
      "Credits & tags",
      `More from ${artist}`,
      "In your playlists",
      "File info",
      "Curator notes",
    ]);

    // Your history facts sit in two columns: the first two share a row.
    const historyTerms = page
      .locator("section:visible", { has: page.getByRole("heading", { name: "Your history" }) })
      .locator("dt");
    await expect(historyTerms.first()).toHaveText("Added");
    const [firstTerm, secondTerm] = await Promise.all([
      historyTerms.nth(0).boundingBox(),
      historyTerms.nth(1).boundingBox(),
    ]);
    expect(Math.abs(firstTerm!.y - secondTerm!.y)).toBeLessThan(2);
    expect(secondTerm!.x).toBeGreaterThan(firstTerm!.x);

    const row = page.getByTestId("track-detail-actions");
    const lyricsBox = (await page.getByRole("heading", { name: "Lyrics" }).boundingBox())!;
    expect((await row.boundingBox())!.y).toBeLessThan(lyricsBox.y);

    const title = page.getByRole("heading", { level: 1, name: "Mobile Layout Track" });
    expect(await title.evaluate((node) => getComputedStyle(node).textAlign)).toBe("center");
    const coverBox = await title.evaluate((node) => {
      const cover = node.parentElement!.previousElementSibling!;
      const rect = cover.getBoundingClientRect();
      return { x: rect.x, width: rect.width };
    });
    const viewportWidth = page.viewportSize()!.width;
    expect(Math.abs(coverBox.x + coverBox.width / 2 - viewportWidth / 2)).toBeLessThan(2);

    const fileInfo = page.locator("details:visible", { hasText: "File info" });
    await expect(fileInfo).toHaveCount(1);
    await expect(fileInfo).not.toHaveAttribute("open");

    const visits = await tabThroughColumns(page, 120);
    expect(visits.length).toBeGreaterThan(0);
    expect(visits.every((visit) => visit.column === "main")).toBe(true);
    for (let i = 1; i < visits.length; i++) {
      expect(visits[i]!.y).toBeGreaterThanOrEqual(visits[i - 1]!.y - 1);
    }
  });

  test("long lyrics preview six lines and expand in place without an inner scroll area", async ({
    page,
    loginAsAdmin,
    insertNewTrack,
  }) => {
    test.setTimeout(60_000);
    const user = await loginAsAdmin();
    const track = await insertNewTrack({ title: "Long Lyrics Track" }, user.id);
    const lines = Array.from({ length: 30 }, (_, i) => `Lyric line ${i + 1}`);
    await testPrisma.track.update({ where: { id: track.id }, data: { lyrics: lines.join("\n") } });

    await openTrackPage(page, track.id, track.title);

    const section = page.locator("#track-lyrics");
    const scrollers = () =>
      section.evaluate(
        (root) =>
          [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))].filter((node) => {
            const { overflowY } = getComputedStyle(node);
            return (
              (overflowY === "auto" || overflowY === "scroll") &&
              node.scrollHeight > node.clientHeight
            );
          }).length,
      );

    await expect(section.getByText("Lyric line 6")).toBeVisible();
    await expect(section.getByText("Lyric line 7")).toHaveCount(0);
    expect(await scrollers()).toBe(0);
    const collapsedHeight = (await section.boundingBox())!.height;

    const button = section.locator('button[aria-controls="track-lyrics-text"]');
    await expect(button).toHaveAccessibleName("Show all lyrics");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await button.focus();
    await page.keyboard.press("Enter");

    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(button).toHaveAccessibleName("Show less");
    await expect(section.getByText("Lyric line 30")).toBeVisible();
    expect((await section.boundingBox())!.height).toBeGreaterThan(collapsedHeight);
    expect(await scrollers()).toBe(0);
  });
});
