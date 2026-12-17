import { devices, type Page } from "@playwright/test";
import { expect, test, testPrisma } from "#tests/playwright-utils.ts";

const LINES = [
  [
    { word: "hello", start: 1, end: 1.5 },
    { word: "big", start: 1.6, end: 2 },
  ],
  [{ word: "world", start: 3, end: 3.5 }],
];

/** Seed a karaoke version with two lines of words on a fresh track; returns the editor path. */
async function seedEditor(insertNewTrack: (o?: { title?: string }) => Promise<{ id: string }>) {
  const track = await insertNewTrack({ title: "Karaoke Editor Sizes" });
  const version = await testPrisma.trackKaraokeVersion.create({
    data: {
      trackId: track.id,
      language: "en",
      source: "paste",
      lyricsText: "hello big\nworld",
      lines: JSON.stringify(LINES),
      status: "draft",
    },
  });
  await testPrisma.trackKaraoke.create({
    data: { trackId: track.id, currentVersionId: version.id },
  });
  return `/library/${track.id}/karaoke/${version.id}`;
}

/**
 * Select a word and return the height of every button and input in the selected-word editor,
 * plus each Play line button.
 */
async function editorControlHeights(page: Page, path: string) {
  await page.goto(path);
  // Retried until hydration has attached the chip's handler.
  const chip = page.getByRole("button", { name: /^Select word 1\.2:/ });
  const editor = page.getByTestId("selected-word-editor");
  await expect(async () => {
    await chip.dispatchEvent("click");
    await expect(editor.getByRole("group", { name: "Timing" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  // Open the new-word form so its field and Add/Cancel are measured too.
  await editor.getByRole("button", { name: "Add word after 1.2" }).dispatchEvent("click");
  await expect(editor.getByLabel("New word text")).toBeVisible();
  const controls = editor.locator("button, input");
  const count = await controls.count();
  expect(count).toBeGreaterThan(10);
  const heights: { name: string; height: number }[] = [];
  for (let i = 0; i < count; i++) {
    const control = controls.nth(i);
    const box = await control.boundingBox();
    const name =
      (await control.getAttribute("aria-label")) ?? (await control.textContent()) ?? `#${i}`;
    heights.push({ name, height: box?.height ?? 0 });
  }
  // Each line's Play line button follows the same size rule.
  for (const name of ["Play line 1", "Play line 2"]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    heights.push({ name, height: box?.height ?? 0 });
  }
  return heights;
}

test.describe("karaoke editor: selected-word controls", () => {
  test.describe("desktop", () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("every control is at least 32 px tall", async ({ page, login, insertNewTrack }) => {
      await login();
      const path = await seedEditor(insertNewTrack);
      const heights = await editorControlHeights(page, path);
      expect(heights.filter((c) => c.height < 32)).toEqual([]);
    });
  });

  test.describe("phone", () => {
    // The device's browser type can't be switched per describe; keep the project's.
    const { defaultBrowserType: _, ...iPhone } = devices["iPhone 13"];
    test.use(iPhone);

    test("a compact pinned player; the word editor opens as a sheet with its chip in view; every control is at least 44 px tall", async ({
      page,
      login,
      insertNewTrack,
    }) => {
      await login();
      const path = await seedEditor(insertNewTrack);
      await page.goto(path);
      const player = page.getByRole("region", { name: "Player" });
      // The phone layout is client-only: Show timeline appears once it applies.
      await expect(page.getByRole("button", { name: "Show timeline" })).toBeVisible();
      // The timeline waits behind Show timeline.
      await expect(page.getByTestId("karaoke-waveform")).toHaveCount(0);
      await expect(player.getByRole("button", { name: "Save" })).toBeVisible();
      // At most 180 px without its messages (alerts and statuses such as the audio error, which
      // may or may not have arrived yet); each message adds its height plus the 6 px row gap.
      const playerHeight = await player.evaluate((el) => {
        let height = el.getBoundingClientRect().height;
        for (const message of el.querySelectorAll(
          ':scope > p[role="alert"], :scope > p[role="status"]',
        )) {
          height -= message.getBoundingClientRect().height + 6;
        }
        return height;
      });
      expect(playerHeight).toBeLessThanOrEqual(180);

      // Selecting a word opens the word sheet, and the chip sits between the player and it.
      const chip = page.getByRole("button", { name: /^Select word 2\.1:/ });
      const sheet = page.getByTestId("word-sheet");
      await expect(async () => {
        await chip.click();
        await expect(sheet).toBeVisible({ timeout: 1000 });
      }).toPass();
      await expect(sheet.getByRole("group", { name: "Timing" })).toBeVisible();
      await expect(async () => {
        const c = (await chip.boundingBox())!;
        const p = (await player.boundingBox())!;
        const s = (await sheet.boundingBox())!;
        expect(c.y).toBeGreaterThanOrEqual(p.y + p.height - 1);
        expect(c.y + c.height).toBeLessThanOrEqual(s.y + 1);
      }).toPass();

      // Every visible button, input and textarea in the editor, the word sheet included.
      const editor = page.getByTestId("karaoke-editor");
      const tooSmall: { name: string; height: number }[] = [];
      const measure = async (step: string) => {
        const controls = editor.locator("button, input, textarea");
        const count = await controls.count();
        for (let i = 0; i < count; i++) {
          const control = controls.nth(i);
          if (!(await control.isVisible())) continue;
          const box = await control.boundingBox();
          if (!box || box.height >= 44) continue;
          const name =
            (await control.getAttribute("aria-label")) ?? (await control.textContent()) ?? `#${i}`;
          tooSmall.push({ name: `${step}: ${name}`, height: box.height });
        }
      };
      await measure("Timing");
      await sheet.getByRole("button", { name: "Word", exact: true }).click();
      await sheet.getByRole("button", { name: "Add word after 2.1" }).click();
      await expect(sheet.getByLabel("New word text")).toBeVisible();
      await measure("Word");
      await sheet.getByRole("button", { name: "Line", exact: true }).click();
      await expect(sheet.getByRole("group", { name: "Line" })).toBeVisible();
      await sheet.getByRole("button", { name: "Tap mode" }).click();
      await expect(sheet.getByRole("button", { name: "Tap", exact: true })).toBeVisible();
      await measure("Line + tap mode");
      await page.getByRole("button", { name: "Show timeline" }).click();
      await expect(page.getByTestId("karaoke-waveform")).toBeVisible();
      await measure("Timeline");

      // A header sheet opens as a bottom sheet (portalled), with 44 px controls too.
      await page.getByRole("button", { name: "Re-time…" }).click();
      const bottomSheet = page.getByTestId("editor-bottom-sheet");
      await expect(bottomSheet.getByLabel("Lyrics text")).toBeVisible();
      await expect(sheet).toHaveCount(0); // the word sheet steps aside
      const sheetControls = bottomSheet.locator("button, input, textarea");
      const sheetCount = await sheetControls.count();
      expect(sheetCount).toBeGreaterThan(2);
      for (let i = 0; i < sheetCount; i++) {
        const control = sheetControls.nth(i);
        if (!(await control.isVisible())) continue;
        const box = await control.boundingBox();
        if (!box || box.height >= 44) continue;
        const name =
          (await control.getAttribute("aria-label")) ?? (await control.textContent()) ?? `#${i}`;
        tooSmall.push({ name: `Re-time sheet: ${name}`, height: box.height });
      }
      expect(tooSmall).toEqual([]);
    });
  });
});

test.describe("karaoke editor: desktop layout", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the editor uses the full width and the selected-word editor sits beside Lines", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    await login();
    const path = await seedEditor(insertNewTrack);
    await page.goto(path);
    await expect(
      page.getByRole("heading", { level: 1, name: "Karaoke Editor Sizes" }),
    ).toBeVisible();

    // Full width: the timeline spans the page, and the first line is on the first screen.
    const timeline = await page.getByTestId("karaoke-waveform").boundingBox();
    expect(timeline!.width).toBeGreaterThan(1300);
    const firstLine = page.getByTestId("karaoke-line").first();
    // "On the first screen" = the line starts above the fold. The page header, title, pinned
    // player and timeline total ~600 px, so a hard 600 px cutoff flakes on sub-pixel font and
    // rounding drift across browser builds. Keep the bar at the top 3/4 of the viewport.
    expect((await firstLine.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height * 0.75);

    // Selecting a word opens its editor in the side column, right of a ~70ch Lines column.
    const chip = page.getByRole("button", { name: /^Select word 1\.2:/ });
    const editor = page.getByTestId("selected-word-editor");
    await expect(async () => {
      await chip.click();
      await expect(editor).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(editor).toHaveCount(1);
    const line = (await firstLine.boundingBox())!;
    const list = (await page.getByTestId("karaoke-line-list").boundingBox())!;
    const box = (await editor.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(line.x + line.width);
    // 70ch of the 14 px body text is well under 800 px.
    expect(list.width).toBeLessThanOrEqual(800);
  });
});
