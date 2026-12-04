import { useCallback, useSyncExternalStore } from "react";
import {
  dismissInstallPrompt,
  isAndroidDevice,
  isIosSafari,
  isStandaloneDisplayMode,
  readInstallPromptDismissed,
  shouldShowInstallPrompt,
} from "#app/utils/pwa-install.client.ts";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type InstallState = {
  visible: boolean;
  deferredPrompt: BeforeInstallPromptEvent | null;
  isIos: boolean;
  isAndroid: boolean;
};

const initialState: InstallState = {
  visible: false,
  deferredPrompt: null,
  isIos: false,
  isAndroid: false,
};

// One shared store for every surface (global banner, Home card): dismissal and the
// captured `beforeinstallprompt` event live here, so dismissing either hides both
// with no reload. Browser listeners attach once, on first subscription.
let state = initialState;
let attached = false;
const listeners = new Set<() => void>();

function setState(patch: Partial<InstallState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function refreshVisibility() {
  setState({
    visible: shouldShowInstallPrompt({
      isStandalone: isStandaloneDisplayMode(),
      dismissed: readInstallPromptDismissed(),
    }),
  });
}

function onBeforeInstallPrompt(event: Event) {
  event.preventDefault();
  state = { ...state, deferredPrompt: event as BeforeInstallPromptEvent };
  refreshVisibility();
}

function onAppInstalled() {
  setState({ deferredPrompt: null, visible: false });
}

function attach() {
  attached = true;
  const ua = navigator.userAgent;
  state = { ...state, isIos: isIosSafari(ua), isAndroid: isAndroidDevice(ua) };
  refreshVisibility();
  window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  window.addEventListener("appinstalled", onAppInstalled);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!attached) attach();
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => state;
const getServerSnapshot = () => initialState;

/** Test-only: drop shared state and listeners so each test starts fresh. */
export function resetPwaInstallStoreForTests() {
  if (typeof window !== "undefined") {
    window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.removeEventListener("appinstalled", onAppInstalled);
  }
  attached = false;
  state = initialState;
  listeners.clear();
}

export function usePwaInstall() {
  const { visible, deferredPrompt, isIos, isAndroid } = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot,
  );

  const dismiss = useCallback(() => {
    try {
      dismissInstallPrompt();
    } catch (error) {
      console.error("Failed to persist PWA install dismiss:", error);
    }
    setState({ visible: false });
  }, []);

  const install = useCallback(async () => {
    if (!deferredPrompt) return false;

    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      setState({ deferredPrompt: null });

      if (outcome === "accepted") {
        setState({ visible: false });
        return true;
      }

      return false;
    } catch (error) {
      console.error("PWA install prompt failed:", error);
      setState({ deferredPrompt: null, visible: false });
      return false;
    }
  }, [deferredPrompt]);

  const canInstallNatively = Boolean(deferredPrompt);

  return {
    visible,
    dismiss,
    install,
    isIos,
    isAndroid,
    canInstallNatively,
  };
}
