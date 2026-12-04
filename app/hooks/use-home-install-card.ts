import { useLayoutEffect, useSyncExternalStore } from "react";

// The logged-in Home page renders its own in-page install card. While that card is
// mounted it owns the install prompt, so the global bottom banner stands down.
let claims = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Called by the Home card while it is on screen. */
export function useClaimHomeInstallCard(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    claims += 1;
    emit();
    return () => {
      claims -= 1;
      emit();
    };
  }, [active]);
}

/** True while the Home install card is on screen (the global banner should hide). */
export function useHomeInstallCardShown() {
  return useSyncExternalStore(
    subscribe,
    () => claims > 0,
    () => false,
  );
}
