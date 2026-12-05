/**
 * Theme values the HTML itself must carry so the first paint is already
 * themed, before `tailwind.css` arrives (issue #601). They are the exact
 * `--background` values of `:root` and `.dark` in `app/styles/tailwind.css`;
 * `theme.test.ts` keeps the two in sync.
 */
export type ResolvedTheme = "light" | "dark";

export const THEME_BACKGROUND: Record<ResolvedTheme, string> = {
  light: "oklch(100% 0 0)",
  dark: "oklch(13.71% 0.036 258.53)",
};

/**
 * Inline style for `<html>`: `color-scheme` makes the canvas and default text
 * follow the theme, and the background matches the app's. A style attribute
 * (not a `<style>` block) because the CSP allows inline style attributes only.
 */
export function getThemeRootStyle(theme: ResolvedTheme) {
  return { colorScheme: theme, backgroundColor: THEME_BACKGROUND[theme] };
}
