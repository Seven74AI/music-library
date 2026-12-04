import { createContext, useContext, useState, type CSSProperties } from "react";
import { useLocation, useNavigationType } from "react-router";

/** At most this many rows are staggered (80ms apart); later rows appear with the last batch. */
const STAGGER_ROWS = 12;
/** Rows claimed this long after the first row of a location still reveal (covers progressive mounting). */
const REVEAL_WINDOW_MS = 1500;
/** Rows past the stagger count only reveal when mounted in the same batch as the first row. */
const SAME_BATCH_MS = 100;

export type RevealWindow = {
  /** Back/forward navigation never replays the reveal. */
  blocked: boolean;
  firstClaimAt: number | null;
};

/**
 * Decide the stagger step for a row mounting now, or `null` for no reveal. The first claim in a
 * window starts the clock, so a slow load still reveals; rows mounted later (infinite scroll,
 * virtual-list remounts) get `null`.
 */
export function claimReveal(win: RevealWindow, index: number, now: number): number | null {
  if (win.blocked) return null;
  win.firstClaimAt ??= now;
  const age = now - win.firstClaimAt;
  if (index >= STAGGER_ROWS) return age <= SAME_BATCH_MS ? STAGGER_ROWS - 1 : null;
  return age <= REVEAL_WINDOW_MS ? index : null;
}

const RevealContext = createContext<RevealWindow | null>(null);

/**
 * One reveal window per location entry. A fresh push or replace (and the initial page load) opens
 * a window; POP (back or forward) is blocked so rows never replay.
 */
export function RevealProvider({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigationType = useNavigationType();
  // The first window (initial page load, reported as POP) is always open. Any later POP is a
  // back or forward navigation. Derived during render so re-renders never flip a window.
  const [windowKey, setWindowKey] = useState(location.key);
  const [win, setWin] = useState<RevealWindow>(() => ({ blocked: false, firstClaimAt: null }));
  if (windowKey !== location.key) {
    setWindowKey(location.key);
    setWin({ blocked: navigationType === "POP", firstClaimAt: null });
  }
  return <RevealContext.Provider value={win}>{children}</RevealContext.Provider>;
}

/**
 * Props for a row that fades in and rises 12px on first render of a list (`.row-reveal`).
 * Decided once at mount, so re-renders and later pages never replay. Outside a provider: none.
 */
export function useRowReveal(
  index: number,
  enabled = true,
): { className?: string; style?: CSSProperties } {
  const win = useContext(RevealContext);
  const [step] = useState(() => (enabled && win ? claimReveal(win, index, Date.now()) : null));
  if (step === null) return {};
  return {
    className: "row-reveal",
    style: { "--reveal-step": step } as CSSProperties,
  };
}
