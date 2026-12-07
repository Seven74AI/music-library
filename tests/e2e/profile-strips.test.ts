import { test, expect, testPrisma, dismissOverlays } from "#tests/playwright-utils.ts";

// Enough items that every strip is wider than a 390 px phone.
const ITEM_COUNT = 8;

test.use({ viewport: { width: 390, height: 844 } });

test("profile strips scroll sideways inside the page at 390 px", async ({
  page,
  insertNewUser,
  insertNewTrack,
}) => {
  const listener = await insertNewUser();
  const suffix = Math.random().toString(36).slice(2, 8);
  const trackIds: string[] = [];
  for (let i = 0; i < ITEM_COUNT; i++) {
    const track = await insertNewTrack(
      { title: `Strip Song ${i + 1}`, artist: `Strip Artist ${i + 1} ${suffix}` },
      listener.id,
    );
    trackIds.push(track.id);
  }
  await testPrisma.usageEvent.createMany({
    data: trackIds.map((trackId, i) => ({
      type: "play_completed",
      userId: listener.id,
      trackId,
      createdAt: new Date(Date.now() - (i + 1) * 60_000),
    })),
  });
  for (let i = 0; i < ITEM_COUNT; i++) {
    await testPrisma.userPlaylist.create({
      data: {
        title: `Strip Playlist ${i + 1}`,
        ownerId: listener.id,
        visibility: "PUBLIC",
        tracks: { create: { trackId: trackIds[i]!, position: 0 } },
      },
    });
  }

  await page.goto(`/users/${listener.username}`);
  await expect(page.getByRole("heading", { level: 2, name: "Playlists" })).toBeVisible({
    timeout: 10000,
  });
  await dismissOverlays(page);

  const doc = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
  expect(doc.scrollWidth).toBeLessThanOrEqual(390);

  for (const name of ["Top artists", "Recently played", "Playlists"]) {
    const strip = page.getByRole("region", { name }).getByRole("list");
    await expect(strip.getByRole("listitem")).toHaveCount(ITEM_COUNT);
    const { scrollWidth, clientWidth } = await strip.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollWidth, `${name} overflows its strip`).toBeGreaterThan(clientWidth);
  }
});
