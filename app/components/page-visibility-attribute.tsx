import { useEffect } from "react";

/**
 * Mirrors `document.visibilityState` onto `<html data-page-hidden>` so CSS loops (shimmer, bars)
 * pause while the page is hidden and resume when it is visible again.
 */
export function PageVisibilityAttribute() {
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      if (document.visibilityState === "hidden") root.setAttribute("data-page-hidden", "");
      else root.removeAttribute("data-page-hidden");
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      root.removeAttribute("data-page-hidden");
    };
  }, []);
  return null;
}
