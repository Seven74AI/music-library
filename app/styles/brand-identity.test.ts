import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const css = fs.readFileSync(path.join(import.meta.dirname, "tailwind.css"), "utf8");

function block(selector: RegExp) {
  const match = selector.exec(css);
  if (!match) throw new Error(`missing ${selector}`);
  return match[0];
}

function token(scope: string, name: string) {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(scope);
  if (!match?.[1]) throw new Error(`missing --${name}`);
  return match[1].toLowerCase();
}

function luminance(hex: string) {
  const channels = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

test("indigo identity: tokens meet contrast in both themes and the heading font is self-hosted", () => {
  const light = block(/:root\s*\{[\s\S]*?\n\}/);
  const dark = block(/\n\.dark\s*\{[\s\S]*?\n\}/);

  expect(token(light, "primary")).toBe("#4f46e5");
  expect(token(light, "primary-foreground")).toBe("#ffffff");
  expect(token(light, "ring")).toBe("#4f46e5");
  expect(token(dark, "primary")).toBe("#818cf8");
  expect(token(dark, "primary-foreground")).toBe("#0f172a");
  expect(token(dark, "ring")).toBe("#818cf8");

  // Text pairs >= 4.5:1, focus ring >= 3:1 against the page background.
  const darkBackground = "#0f172a";
  for (const [fg, bg] of [
    [token(light, "primary-foreground"), token(light, "primary")],
    [token(light, "brand-ink"), token(light, "brand-tint")],
    [token(dark, "primary-foreground"), token(dark, "primary")],
    [token(dark, "brand-ink"), token(dark, "brand-tint")],
    [token(dark, "primary"), darkBackground],
  ] as const) {
    expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(token(light, "ring"), "#ffffff")).toBeGreaterThanOrEqual(3);
  expect(contrast(token(dark, "ring"), darkBackground)).toBeGreaterThanOrEqual(3);

  // Destructive red keeps its original value.
  expect(light).toContain("--destructive: oklch(57.14% 0.2121 27.25)");
  expect(dark).toContain("--destructive: oklch(47.6% 0.159 25.64)");

  // Font is served from the app's own origin: relative url(), woff2, 600-800, swap.
  const faces = css.match(/@font-face\s*\{[\s\S]*?\n\}/g) ?? [];
  expect(faces.length).toBeGreaterThan(0);
  for (const face of faces) {
    expect(face).toContain('font-family: "Bricolage Grotesque"');
    expect(face).toContain("font-weight: 600 800");
    expect(face).toContain("font-display: swap");
    const url = /url\("([^"]+)"\)/.exec(face)?.[1];
    expect(url).toBeDefined();
    expect(url).not.toMatch(/^(?:https?:)?\/\//);
    expect(url).toMatch(/\.woff2$/);
    expect(fs.existsSync(path.resolve(import.meta.dirname, url!))).toBe(true);
  }
  expect(css).not.toContain("fonts.googleapis.com");
});
