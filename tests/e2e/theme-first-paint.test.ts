import { test, expect } from "#tests/playwright-utils.ts";

/**
 * Issue #601: the first paint on app open must already be themed, not a
 * light/unstyled flash while the stylesheet or the client-hint reload is pending.
 */
test.describe("theme on first paint", () => {
  test("the HTML alone paints a dark user's theme, and the client-hint reload can hide the page", async ({
    page,
    context,
    baseURL,
  }) => {
    const cspViolations: string[] = [];
    page.on("console", (msg) => {
      if (msg.text().includes("style-src-elem")) cspViolations.push(msg.text());
    });

    // First open, OS in dark mode, no hint cookies yet: the client-hint check
    // reloads, hiding the page meanwhile with an inline <style> the CSP must allow.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/", { waitUntil: "load" });
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    expect(cspViolations).toEqual([]);

    // A dark-theme user whose stylesheet has not arrived still gets the dark
    // background and light text from the HTML itself. (OS stays dark so the
    // hint cookie set above matches and no hint reload races the check.)
    await context.addCookies([{ name: "en_theme", value: "dark", url: baseURL! }]);
    await page.route("**/*.css", (route) => route.abort());
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const colors = await page.evaluate(() => {
      // The app's dark --background, resolved the way the browser serializes it.
      const probe = document.createElement("div");
      probe.style.backgroundColor = "oklch(13.71% 0.036 258.53)";
      document.body.append(probe);
      const darkBackground = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return {
        matchesDarkBackground:
          getComputedStyle(document.documentElement).backgroundColor === darkBackground,
        text: getComputedStyle(document.body).color,
      };
    });
    expect(colors).toEqual({ matchesDarkBackground: true, text: "rgb(255, 255, 255)" });
  });
});
