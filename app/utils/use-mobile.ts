import { useEffect, useState } from "react";

/**
 * Hook to detect if the user is on a mobile device
 * Uses media query to check if screen width is below 768px (md breakpoint)
 * Automatically updates when screen size changes
 *
 * @returns boolean indicating if user is on mobile
 * @example
 * ```tsx
 * function MyComponent() {
 *   const isMobile = useIsMobile()
 *
 *   return isMobile ? <MobileView /> : <DesktopView />
 * }
 * ```
 */
export function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    // Test environments (jsdom) may have no matchMedia: stay on the desktop answer.
    if (typeof window.matchMedia !== "function") return;
    const checkMobile = () => {
      setIsMobile(window.matchMedia("(max-width: 767px)").matches);
    };

    checkMobile();
    const mediaQuery = window.matchMedia("(max-width: 767px)");
    mediaQuery.addEventListener("change", checkMobile);

    return () => mediaQuery.removeEventListener("change", checkMobile);
  }, []);

  return isMobile;
}

/** The query the track editor's sheet CSS uses (`max-md`, `width < 48rem`). */
const SHEET_VIEWPORT_QUERY = "(width < 48rem)";

/**
 * True below the `md` breakpoint as CSS sees it (`width < 48rem`). Unlike `useIsMobile` (767 px),
 * this follows the user's font size, so behaviour (back, swipe, keyboard inset) agrees with a
 * layout styled by `max-md:` at any text size.
 */
export function useIsSheetViewport() {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(SHEET_VIEWPORT_QUERY);
    const update = () => setMatches(mediaQuery.matches);
    update();
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, []);

  return matches;
}
