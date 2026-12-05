/**
 * @vitest-environment jsdom
 */
import { afterEach, expect, test, vi } from "vitest";
import {
  generateOfflineShellHtml,
  OFFLINE_SHELL_THEME_SCRIPT,
} from "./generate-offline-shell-html.ts";

afterEach(() => {
  document.cookie = "en_theme=; path=/; max-age=0";
  document.documentElement.removeAttribute("style");
  document.documentElement.className = "";
});

const runThemeScript = () => new Function(OFFLINE_SHELL_THEME_SCRIPT)();

test("offline cold start paints the saved theme, else the OS theme, before the stylesheet loads", async () => {
  const html = await generateOfflineShellHtml({ entryClient: "/assets/entry.client-x.js" });
  expect(html).toContain('style="color-scheme:light;background-color:oklch(100% 0 0)"');

  // Saved theme cookie wins.
  document.cookie = "en_theme=dark; path=/";
  runThemeScript();
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(document.documentElement.getAttribute("style")).toBe(
    "color-scheme: dark; background-color: oklch(0.1371 0.036 258.53);",
  );

  // Nothing saved: follow the OS preference.
  document.cookie = "en_theme=; path=/; max-age=0";
  document.documentElement.removeAttribute("style");
  document.documentElement.className = "light";
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("dark") }));
  runThemeScript();
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(document.documentElement.getAttribute("style")).toContain("color-scheme: dark");
});
