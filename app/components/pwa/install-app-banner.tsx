import { useLayoutEffect, useRef } from "react";
import { useHomeInstallCardShown } from "#app/hooks/use-home-install-card.ts";
import { usePwaInstall } from "#app/hooks/use-pwa-install.ts";
import { cn } from "#app/utils/misc.tsx";
import { InstallAppPrompt } from "./install-app-prompt.tsx";

type InstallAppBannerProps = {
  playerVisible: boolean;
};

// Mobile nav is fixed at z-51 / h-16. The mini player is z-50 and starts at bottom-16.
// z-51 paints with the nav and after it, so the action row receives the tap, while
// search (z-52) and dialogs stay above the banner.
// Idle clearance is the nav (or 0 in the guest shell). md:bottom-0 drops it to the
// viewport edge where that nav is hidden. With the player open, --toast-bottom-offset
// is the measured chrome height so the banner sits above the mini player and the
// desktop controls instead of covering them.
// --install-banner-height is this banner's own height (0 once dismissed) so the shell
// can scroll room controls clear of the banner, the player, and the nav.
const idleClearance =
  "bottom-[calc(var(--bottom-bar-height,4rem)+env(safe-area-inset-bottom))] md:bottom-0";
const playerClearance =
  "bottom-[var(--toast-bottom-offset,calc(var(--bottom-bar-height,126px)+var(--player-error-height,0px)+env(safe-area-inset-bottom)))]";

export const roomChromeScrollClearance =
  "pb-[calc(var(--bottom-bar-height)+var(--player-error-height,0px)+var(--install-banner-height,0px)+env(safe-area-inset-bottom))] md:pb-[calc(var(--toast-bottom-offset,0px)+var(--install-banner-height,0px))]";

const INSTALL_BANNER_HEIGHT_VAR = "--install-banner-height";

type RoomChromeCollisionPadding = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

function readCssPx(name: string) {
  if (typeof document === "undefined") return 0;
  const raw = getComputedStyle(document.body).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 0;
}

/** Padding so portaled menus stay above the fixed install banner and the mobile nav. */
export function roomChromeCollisionPadding(): RoomChromeCollisionPadding {
  const edge = 8;
  const banner = readCssPx(INSTALL_BANNER_HEIGHT_VAR);
  const desktop =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(min-width: 48rem)").matches;
  const bottom = desktop
    ? readCssPx("--toast-bottom-offset") + banner
    : readCssPx("--bottom-nav-height") +
      readCssPx("--mini-player-height") +
      readCssPx("--player-error-height") +
      banner;
  return { top: edge, right: edge, bottom: bottom + edge, left: edge };
}

export function withRoomChromeCollisionPadding(
  explicit?: number | Partial<RoomChromeCollisionPadding>,
): RoomChromeCollisionPadding {
  const chrome = roomChromeCollisionPadding();
  if (explicit == null) return chrome;
  if (typeof explicit === "number") {
    return {
      top: explicit,
      right: explicit,
      bottom: Math.max(explicit, chrome.bottom),
      left: explicit,
    };
  }
  return {
    top: explicit.top ?? chrome.top,
    right: explicit.right ?? chrome.right,
    bottom: Math.max(explicit.bottom ?? 0, chrome.bottom),
    left: explicit.left ?? chrome.left,
  };
}

export function InstallAppBanner({ playerVisible }: InstallAppBannerProps) {
  const { visible: promptVisible, dismiss, install, isIos, canInstallNatively } = usePwaInstall();
  // The Home page shows the same prompt as an in-page card; don't show it twice.
  const homeCardShown = useHomeInstallCardShown();
  const visible = promptVisible && !homeCardShown;
  const bannerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = bannerRef.current;
    if (!visible || !node) {
      document.body.style.removeProperty(INSTALL_BANNER_HEIGHT_VAR);
      return;
    }

    const apply = () => {
      document.body.style.setProperty(INSTALL_BANNER_HEIGHT_VAR, `${node.offsetHeight}px`);
    };
    apply();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      document.body.style.removeProperty(INSTALL_BANNER_HEIGHT_VAR);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      ref={bannerRef}
      data-testid="install-app-banner"
      className={cn("fixed left-0 right-0 z-51", playerVisible ? playerClearance : idleClearance)}
    >
      <InstallAppPrompt
        layout="banner"
        isIos={isIos}
        canInstallNatively={canInstallNatively}
        onInstall={() => void install()}
        onDismiss={dismiss}
      />
    </div>
  );
}
