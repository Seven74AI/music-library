import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { THEME_BACKGROUND } from "./theme.ts";

test("the first-paint backgrounds on <html> are the stylesheet's theme backgrounds", () => {
  // The inline <html> background outlives the stylesheet load, so a drift would
  // show as a mismatched canvas around <body> (overscroll, safe areas).
  const css = readFileSync(new URL("../styles/tailwind.css", import.meta.url), "utf8");
  const background = (selector: string) =>
    css
      .match(new RegExp(`^${selector.replace(".", "\\.")} \\{([^}]*)\\}`, "m"))?.[1]
      ?.match(/--background:\s*([^;]+);/)?.[1];

  expect(background(":root")).toBe(THEME_BACKGROUND.light);
  expect(background(".dark")).toBe(THEME_BACKGROUND.dark);
});
