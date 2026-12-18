import { prisma } from "#app/utils/db.server.ts";
import {
  test,
  expect,
  testPrisma,
  dismissOverlays,
  dismissVisibleToasts,
} from "#tests/playwright-utils.ts";

/** The editor's five tabs fill the width on a phone: no sideways scroll, nothing clipped, 44 px. */
async function expectEditorTabsFit(dialog: import("@playwright/test").Locator) {
  const tabList = dialog.getByRole("tablist");
  const fit = await tabList.evaluate((list) => {
    const listBox = list.getBoundingClientRect();
    const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]")];
    return {
      scrolls: list.scrollWidth > list.clientWidth,
      tabs: tabs.map((tab) => {
        const box = tab.getBoundingClientRect();
        return {
          height: box.height,
          inside: box.left >= listBox.left - 0.5 && box.right <= listBox.right + 0.5,
          clipped: tab.scrollWidth > tab.clientWidth,
        };
      }),
    };
  });
  expect(fit.scrolls).toBe(false);
  expect(fit.tabs).toHaveLength(5);
  for (const tab of fit.tabs) {
    expect(tab.inside).toBe(true);
    expect(tab.clipped).toBe(false);
    expect(tab.height).toBeGreaterThanOrEqual(44);
  }
}

/**
 * Fixed-format editor fields (date, number) fit their grid column on a phone: none scrolls sideways.
 * Free-text fields may scroll a long value; the section nav scrolls on purpose.
 */
async function expectEditorFieldsFit(dialog: import("@playwright/test").Locator) {
  await expect(dialog.getByLabel(/^Release date/)).toBeVisible();
  const fields = await dialog.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('form input[type="date"], form input[type="number"]')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({ id: el.id, scrolls: el.scrollWidth > el.clientWidth })),
  );
  expect(fields.map((f) => f.id)).toContain("details-releaseDate");
  expect(fields.filter((f) => f.scrolls).map((f) => f.id)).toEqual([]);
}

test.describe("Music Library", () => {
  test("can view library page", { tag: "@smoke" }, async ({ page, login }) => {
    await login();

    await page.goto("/library");
    // Wait for page to load
    await page.waitForLoadState("domcontentloaded");
    // Check for the main heading
    await expect(page.getByRole("heading", { name: /music library/i })).toBeVisible({
      timeout: 10000,
    });
    // Should show empty state or tracks
    await expect(page.getByRole("heading", { name: "Nothing here yet." })).toBeVisible({
      timeout: 10000,
    });
  });

  test("shows tracks in library", { tag: "@smoke" }, async ({ page, login, insertNewTrack }) => {
    const user = await login();

    // Create a test track using the fixture (will be cleaned up automatically)
    await insertNewTrack({}, user.id);

    await page.goto("/library");
    // Wait for page to load
    await page.waitForLoadState("domcontentloaded");

    // Should show the track in the table
    await expect(page.getByText("Test Track").first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Test Artist").first()).toBeVisible({ timeout: 10000 });
  });

  test("can view individual track", async ({ page, login, insertNewTrack }) => {
    const user = await login();

    // Create a test track using the fixture (will be cleaned up automatically)
    const track = await insertNewTrack({}, user.id);

    await page.goto(`/library/${track.id}`);
    // Wait for page to load
    await page.waitForLoadState("domcontentloaded");

    await expect(page.getByRole("heading", { name: "Test Track", level: 1 })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByRole("link", { name: "Test Artist", exact: true })).toBeVisible({
      timeout: 10000,
    });
  });

  test("playing from track detail uses a one-track queue", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(60_000);
    const user = await login();
    const track = await insertNewTrack({ title: "Detail Queue Track" }, user.id);
    const otherTrack = await insertNewTrack({ title: "Detail Queue Other" }, user.id);

    for (const playableTrack of [track, otherTrack]) {
      await testPrisma.trackAudioFile.create({
        data: {
          trackId: playableTrack.id,
          serviceId: playableTrack.serviceId,
          objectKey: `audio/${playableTrack.id}.mp3`,
          format: "mp3",
          mimeType: "audio/mpeg",
        },
      });
    }

    await page.goto(`/library/${track.id}`);
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("heading", { name: "Detail Queue Track", level: 1 })).toBeVisible({
      timeout: 10000,
    });
    const playButton = page.getByRole("button", { name: "Play", exact: true });
    // The button is in the server HTML. Wait until React has hydrated it so the click runs play.
    await expect
      .poll(() =>
        playButton.evaluate((button) =>
          Object.keys(button).some(
            (key) => key.startsWith("__reactProps") || key.startsWith("__reactFiber"),
          ),
        ),
      )
      .toBe(true);
    await dismissOverlays(page);

    await Promise.all([
      page.waitForResponse(
        (response) => response.url().includes("/api/queue-spine") && response.status() === 200,
        { timeout: 15000 },
      ),
      playButton.click(),
    ]);

    const playerBar = page.locator(
      '[data-testid="player-desktop-bar"]:visible, [data-testid="player-mini-bar"]:visible',
    );
    await expect(playerBar.first()).toBeVisible({ timeout: 10000 });
    await expect(playerBar.getByText("Detail Queue Track")).toBeVisible();

    await dismissVisibleToasts(page);
    await playerBar.getByLabel("Open queue").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Queue (1 from track)" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "From Track", exact: true })).toBeVisible();
    await expect(dialog.getByText("Detail Queue Track")).toBeVisible();
    await expect(dialog.getByText("Detail Queue Other")).not.toBeVisible();
  });

  test("can create playlist from library track row", async ({ page, login, insertNewTrack }) => {
    const user = await login();
    const track = await insertNewTrack({}, user.id);

    await page.goto("/library");
    await page.waitForLoadState("domcontentloaded");

    await page.getByRole("button", { name: "More actions" }).first().click();
    await page.getByRole("menuitem", { name: "Add to Playlist" }).click();
    await page.getByRole("button", { name: "New playlist" }).click();
    const playlistNameInput = page.getByPlaceholder("Playlist name");
    await playlistNameInput.fill("From Library");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/resources/create-playlist-with-track") && response.ok(),
      ),
      playlistNameInput.press("Enter"),
    ]);

    await expect
      .poll(async () => {
        const result = await prisma.userPlaylist.findFirst({
          where: { ownerId: user.id, title: "From Library" },
        });
        return result?.id ?? "";
      })
      .not.toBe("");

    const playlist = await prisma.userPlaylist.findFirst({
      where: { ownerId: user.id, title: "From Library" },
      include: { tracks: true },
    });

    expect(playlist).not.toBeNull();
    if (!playlist) return;

    expect(playlist.tracks).toHaveLength(1);
    expect(playlist.tracks[0]?.trackId).toBe(track.id);

    await prisma.userPlaylistTrack.deleteMany({ where: { playlistId: playlist.id } });
    await prisma.userPlaylist.delete({ where: { id: playlist.id } });
  });

  test("rejects duplicate playlist name inline from library track row", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    const user = await login();
    await insertNewTrack({}, user.id);

    const existing = await prisma.userPlaylist.create({
      data: {
        title: "Road Trip",
        ownerId: user.id,
      },
    });

    await page.goto("/library");
    await page.waitForLoadState("domcontentloaded");

    await page.getByRole("button", { name: "More actions" }).first().click();
    await page.getByRole("menuitem", { name: "Add to Playlist" }).click();
    await page.getByRole("button", { name: "New playlist" }).click();
    const playlistNameInput = page.getByPlaceholder("Playlist name");
    await playlistNameInput.fill("road trip");
    await playlistNameInput.press("Enter");

    await expect(page.getByTestId("toast")).toContainText(/already have a playlist named/i, {
      timeout: 10000,
    });
    await expect(page).toHaveURL("/library");

    await prisma.userPlaylist.delete({ where: { id: existing.id } });
  });

  test("filters library list to only tracks with audio", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(60_000);
    const user = await login();

    await insertNewTrack({ title: "Metadata Only Track" }, user.id);
    const playable = await insertNewTrack({ title: "Playable Filter Track" }, user.id);

    await testPrisma.trackAudioFile.create({
      data: {
        trackId: playable.id,
        serviceId: playable.serviceId,
        objectKey: "audio/test-filter.mp3",
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.goto("/library", { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState("domcontentloaded");

    await expect(page.getByText("Metadata Only Track")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Playable Filter Track")).toBeVisible({ timeout: 10000 });

    await page.getByLabel("Only tracks with audio").click();
    await expect(page).toHaveURL(/hasAudio=1/);
    await expect(page.getByText("Playable Filter Track")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Metadata Only Track")).not.toBeVisible();

    await page.getByLabel("Only tracks with audio").click();
    await expect(page).not.toHaveURL(/hasAudio=1/);
    await expect(page.getByText("Metadata Only Track")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Playable Filter Track")).toBeVisible({ timeout: 10000 });
  });

  test("curator opens the metadata editor from the library row on desktop without playing", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const user = await login({ roles: ["curator", "user"] });
    const track = await insertNewTrack({ title: "Curator Editor Track" }, user.id);
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: `audio/${track.id}.mp3`,
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.goto("/library");
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByText("Curator Editor Track").first()).toBeVisible({ timeout: 10000 });
    await dismissOverlays(page);
    expect(page.viewportSize()).toEqual({ width: 1280, height: 800 });

    const detailsResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/resources/track-details") &&
        response.url().includes(track.id) &&
        response.ok(),
    );
    await page.getByRole("button", { name: "More actions" }).first().click();
    await page.getByRole("menuitem", { name: "View track details" }).click();
    await detailsResponse;

    const dialog = page.getByRole("dialog");
    for (const tab of ["Details", "Video", "History", "Notes"]) {
      await expect(dialog.getByRole("tab", { name: tab })).toBeVisible();
    }
    await expect(dialog.getByRole("tab", { name: "Details" })).toHaveAttribute(
      "data-state",
      "active",
    );
    for (const section of ["Essentials", "Release", "Credits & tags", "Lyrics"]) {
      await expect(dialog.getByRole("heading", { name: section })).toBeAttached();
    }
    await expect(page.getByTestId("player-desktop-bar")).toHaveCount(0);
    await expect(page.getByTestId("player-mini-bar")).toHaveCount(0);
    expect(page.viewportSize()).toEqual({ width: 1280, height: 800 });

    // The form scrolls under a pinned save bar.
    const saveBar = dialog.getByTestId("details-save-bar");
    await expect(saveBar.getByRole("status")).toHaveText("No changes");
    await dialog.getByRole("textbox", { name: /^Lyrics/ }).scrollIntoViewIfNeeded();
    await expect(saveBar).toBeInViewport();
    await dialog.getByRole("textbox", { name: /^Label/ }).fill("E2E Label");
    await expect(saveBar.getByRole("status")).toHaveText("1 unsaved change");
    await expect(saveBar.getByRole("button", { name: "Save changes" })).toBeEnabled();

    await dialog.getByRole("tab", { name: "History" }).click();
    await dialog.getByRole("tab", { name: "Details" }).click();
    await expect(dialog.getByRole("textbox", { name: /^Label/ })).toHaveValue("E2E Label");
    await expect(page.getByTestId("player-desktop-bar")).toHaveCount(0);

    // Closing with unsaved changes asks first, as a centred alert dialog on desktop.
    await page.keyboard.press("Escape");
    const prompt = page.getByRole("alertdialog", { name: "Save your changes?" });
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText(
      "You changed the label of “Curator Editor Track”. They aren't saved yet.",
    );
    await expect(prompt.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await prompt.getByRole("button", { name: "Keep editing" }).click();
    await expect(prompt).toHaveCount(0);
    await expect(dialog.getByRole("textbox", { name: /^Label/ })).toHaveValue("E2E Label");

    await dialog.getByRole("button", { name: "Close" }).click();
    await prompt.getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("admin opens the metadata editor from the library row on mobile without playing", async ({
    page,
    loginAsAdmin,
    insertNewTrack,
  }) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const user = await loginAsAdmin();
    const longArtist = "An Artist Name Long Enough To Need A Second Line On A Phone Screen";
    const track = await insertNewTrack(
      {
        title:
          "Admin Mobile Editor Track - Collard Greens (Explicit) (Official Music Video) ft. A Very Long Featured Artist",
        artist: longArtist,
      },
      user.id,
    );
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: `audio/${track.id}.mp3`,
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.goto("/library");
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByText("Admin Mobile Editor Track").first()).toBeVisible({
      timeout: 10000,
    });
    await expect(page).toHaveURL(/\/library/);
    await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();

    // useIsMobile starts false so the first paint is the desktop menu. Wait until
    // the row has switched to the mobile sheet before opening track details.
    await expect(async () => {
      await page.getByRole("button", { name: "More actions" }).first().click();
      await expect(page.getByRole("button", { name: "View track details" })).toBeVisible({
        timeout: 1500,
      });
    }).toPass({ timeout: 10000 });

    const detailsResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/resources/track-details") &&
        response.url().includes(track.id) &&
        response.ok(),
    );
    await page.getByRole("button", { name: "View track details" }).click();
    await detailsResponse;

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("tab", { name: "Details" })).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Video" })).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "History" })).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Notes" })).toBeVisible();

    // Long title and artist wrap onto several lines in full instead of being cut
    // with an ellipsis, and the header does not overflow the dialog sideways.
    const heading = dialog.getByRole("heading").first();
    for (const text of [track.title, longArtist]) {
      const line = heading.getByText(text, { exact: true });
      // The artist is an inline span in the subtitle line: measure that block line.
      const box = await line.evaluate((found) => {
        const el = getComputedStyle(found).display === "inline" ? found.parentElement! : found;
        const style = getComputedStyle(el);
        return {
          height: el.getBoundingClientRect().height,
          fontSize: parseFloat(style.fontSize),
          lineHeight: parseFloat(style.lineHeight),
          textOverflow: style.textOverflow,
          whiteSpace: style.whiteSpace,
          overflows: el.scrollWidth > el.clientWidth,
        };
      });
      expect(box.textOverflow).not.toBe("ellipsis");
      expect(box.whiteSpace).not.toBe("nowrap");
      expect(box.overflows).toBe(false);
      // Wrapped lines need real leading, or descenders collide with the next line.
      expect(box.lineHeight).toBeGreaterThan(box.fontSize);
      expect(box.height).toBeGreaterThan(box.lineHeight * 1.5);
    }
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expectEditorFieldsFit(dialog);

    await expect(page.getByText("Track Information")).toHaveCount(0);
    await expect(page.getByTestId("player-desktop-bar")).toHaveCount(0);
    await expect(page.getByTestId("player-mini-bar")).toHaveCount(0);

    // Closing with unsaved changes: the prompt is a bottom sheet with full-width 48 px buttons.
    await dialog.getByRole("textbox", { name: /^Label/ }).fill("Mobile Label");
    await page.keyboard.press("Escape");
    const prompt = page.getByRole("alertdialog", { name: "Save your changes?" });
    await expect(prompt).toBeVisible();
    await expect(prompt.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await expect(async () => {
      const box = (await prompt.boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(844);
      expect(Math.round(box.x)).toBe(0);
      expect(Math.round(box.width)).toBe(390);
    }).toPass({ timeout: 5000 });
    const promptBox = (await prompt.boundingBox())!;
    for (const name of ["Save changes", "Discard changes", "Keep editing"]) {
      const button = (await prompt.getByRole("button", { name }).boundingBox())!;
      expect(Math.round(button.height)).toBe(48);
      expect(button.width).toBeGreaterThan(promptBox.width - 64);
    }
    await prompt.getByRole("button", { name: "Keep editing" }).click();
    await expect(dialog.getByRole("textbox", { name: /^Label/ })).toHaveValue("Mobile Label");

    // The editor is a bottom sheet: flush with the bottom and sides, 24 px from the top.
    await expect(async () => {
      const box = (await dialog.boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(844);
      expect(Math.round(box.y)).toBe(24);
      expect(Math.round(box.x)).toBe(0);
      expect(Math.round(box.width)).toBe(390);
    }).toPass({ timeout: 5000 });
    expect(await dialog.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("22px");
    await expect(dialog.getByTestId("track-editor-handle")).toBeVisible();
    const close = (await dialog.getByRole("button", { name: "Close" }).boundingBox())!;
    expect(Math.round(close.height)).toBeGreaterThanOrEqual(44);
    expect(Math.round(close.width)).toBeGreaterThanOrEqual(44);
    await expectEditorTabsFit(dialog);

    // With a field focused the save bar stays in the viewport. On phones Save reads "Save" and
    // Discard lives in the close prompt.
    const saveBar = dialog.getByTestId("details-save-bar");
    await dialog.getByRole("textbox", { name: /^Label/ }).focus();
    await expect(saveBar).toBeInViewport({ ratio: 1 });
    await expect(saveBar.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await expect(saveBar.getByRole("button", { name: "Discard" })).toBeHidden();
    const labelBox = (await dialog.getByRole("textbox", { name: /^Label/ }).boundingBox())!;
    expect(Math.round(labelBox.height)).toBe(44);

    // Scrolling the form shrinks the header to the title and Close; back at the top it returns.
    // (Focusing Label above scrolled the form, so the header is compact already.)
    const subtitle = heading.getByText(longArtist, { exact: true });
    const scroller = dialog.locator("#section-essentials").locator("..");
    await expect(subtitle).toBeHidden();
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(subtitle).toBeVisible();
    await scroller.evaluate((el) => el.scrollTo({ top: 600 }));
    await expect(subtitle).toBeHidden();
    await expect(heading.getByText(track.title, { exact: true })).toBeVisible();
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(subtitle).toBeVisible();

    // Swiping the handle down with unsaved changes asks first and the sheet snaps back.
    const handle = (await dialog.getByTestId("track-editor-handle").boundingBox())!;
    expect(handle.height).toBeGreaterThanOrEqual(44);
    const handleX = handle.x + handle.width / 2;
    const handleY = handle.y + handle.height / 2;
    await page.mouse.move(handleX, handleY);
    await page.mouse.down();
    await page.mouse.move(handleX, handleY + 80, { steps: 4 });
    await page.mouse.move(handleX, handleY + 200, { steps: 4 });
    await page.mouse.up();
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Keep editing" }).click();
    await expect(prompt).toHaveCount(0);
    await expect(async () => {
      const box = (await dialog.boundingBox())!;
      expect(Math.round(box.y)).toBe(24);
    }).toPass({ timeout: 5000 });

    // Back asks too, and works again after Keep editing.
    await page.evaluate(() => window.history.back());
    await expect(prompt).toBeVisible();
    // Back while the prompt shows answers it like Keep editing; the page stays.
    await page.evaluate(() => window.history.back());
    await expect(prompt).toHaveCount(0);
    await expect(page).toHaveURL(/\/library/);
    await expect(dialog.getByRole("textbox", { name: /^Label/ })).toHaveValue("Mobile Label");
    await page.evaluate(() => window.history.back());
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/library/);
  });

  test("the mobile editor's tabs fit a 320 px phone with no sideways scroll", async ({
    page,
    loginAsAdmin,
    insertNewTrack,
  }) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 320, height: 640 });
    // Reduced motion: the sheet appears without sliding.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const user = await loginAsAdmin();
    const track = await insertNewTrack({ title: "Narrow Phone Editor Track" }, user.id);
    // A note count badge makes the Notes tab the widest it gets.
    await testPrisma.curatorNote.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        entityType: "track",
        entityId: track.id,
        curatorId: user.id,
        content: `Note ${i + 1}`,
      })),
    });
    await testPrisma.trackAudioFile.create({
      data: {
        trackId: track.id,
        serviceId: track.serviceId,
        objectKey: `audio/${track.id}.mp3`,
        format: "mp3",
        mimeType: "audio/mpeg",
      },
    });

    await page.goto("/library");
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByText("Narrow Phone Editor Track").first()).toBeVisible({
      timeout: 10000,
    });
    await expect(async () => {
      await page.getByRole("button", { name: "More actions" }).first().click();
      await expect(page.getByRole("button", { name: "View track details" })).toBeVisible({
        timeout: 1500,
      });
    }).toPass({ timeout: 10000 });
    const detailsResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/resources/track-details") &&
        response.url().includes(track.id) &&
        response.ok(),
    );
    await page.getByRole("button", { name: "View track details" }).click();
    await detailsResponse;

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("tab", { name: "Details" })).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Notes 12" })).toBeVisible();
    await expect(async () => {
      const box = (await dialog.boundingBox())!;
      expect(Math.round(box.y + box.height)).toBe(640);
      expect(Math.round(box.y)).toBe(24);
      expect(Math.round(box.x)).toBe(0);
      expect(Math.round(box.width)).toBe(320);
    }).toPass({ timeout: 5000 });
    await expectEditorTabsFit(dialog);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expectEditorFieldsFit(dialog);
    expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    expect(
      await page
        .getByTestId("track-details-overlay")
        .evaluate((el) => getComputedStyle(el).animationName),
    ).toBe("none");

    // A large phone in landscape (640–767 px) keeps the sheet's corners.
    await page.setViewportSize({ width: 700, height: 640 });
    await expect(async () => {
      const radii = await dialog.evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.borderTopLeftRadius, style.borderBottomLeftRadius];
      });
      expect(radii).toEqual(["22px", "0px"]);
    }).toPass({ timeout: 5000 });
  });

  test("non-curator library row opens the same read-only track details panel as the player", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(45_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const user = await login();
    const track = await insertNewTrack({ title: "Read Only Details Track" }, user.id);

    await page.goto("/library");
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByText("Read Only Details Track").first()).toBeVisible({
      timeout: 10000,
    });
    await dismissOverlays(page);

    const detailsResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/resources/track-details") &&
        response.url().includes(track.id) &&
        response.ok(),
    );
    await page.getByRole("button", { name: "More actions" }).first().click();
    await page.getByRole("menuitem", { name: "View track details" }).click();
    await detailsResponse;

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Track Information")).toBeVisible();
    await expect(dialog.getByText(/Artist: Test Artist/)).toBeVisible();
    await expect(dialog.getByText(/Added:/)).toBeVisible();
    await expect(dialog.getByRole("tab", { name: "Details" })).toHaveCount(0);
    await expect(page.getByTestId("player-desktop-bar")).toHaveCount(0);
  });

  test("playing from library shows upcoming tracks in the queue sheet", async ({
    page,
    login,
    insertNewTrack,
  }) => {
    test.setTimeout(60_000);
    const user = await login();
    const firstTrack = await insertNewTrack({ title: "Queue Alpha" }, user.id);
    const secondTrack = await insertNewTrack({ title: "Queue Beta" }, user.id);

    for (const track of [firstTrack, secondTrack]) {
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

    await page.goto("/library");
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("heading", { name: /music library/i })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText("Queue Alpha").first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Queue Beta").first()).toBeVisible({ timeout: 10000 });

    await Promise.all([
      page.waitForResponse(
        (response) => response.url().includes("/api/queue-spine") && response.status() === 200,
        { timeout: 15000 },
      ),
      page.getByRole("listitem", { name: /Queue Beta by Test Artist/i }).click(),
    ]);

    const playerBar = page.getByTestId("player-desktop-bar");
    await expect(playerBar).toBeVisible({ timeout: 10000 });
    await expect(playerBar.getByText("Queue Beta")).toBeVisible();

    const installBanner = page.getByRole("region", { name: "Install app" });
    if (await installBanner.isVisible().catch(() => false)) {
      await page.getByRole("button", { name: "Not now" }).click();
    }

    await playerBar.getByLabel("Open queue").click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Now playing" })).toBeVisible();
    await expect(dialog.getByText("Queue Beta")).toBeVisible();
    await expect(dialog.getByText("Queue Alpha")).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Queue (2 from library)" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "From Library", exact: true })).toBeVisible();
  });
});
