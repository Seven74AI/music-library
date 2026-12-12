import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as React from "react";
import { cn } from "#app/utils/misc.tsx";

/** Exit animation (380ms) plus a margin: wait this long before opening a dialog from a closing sheet. */
export const SHEET_CLOSE_MS = 400;

/** Pixels the finger must travel down before releasing closes the sheet. */
const SWIPE_CLOSE_DISTANCE = 80;
/** Movement under this still counts as a tap on the handle. */
const DRAG_TAP_SLOP = 10;

type BottomSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Accessible name of the dialog. */
  title: string;
  /** Visible heading. Omit to render `title` as a screen-reader-only name. */
  header?: React.ReactNode;
  description?: string;
  /** The ⋯ (or +) button that opened the sheet; focus returns to it on close. */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  className?: string;
  "data-testid"?: string;
  children: React.ReactNode;
};

/**
 * Mobile bottom sheet (DESIGN.md > Components > Bottom sheet). A modal dialog
 * with a focus trap, a grab handle, and a dimmed backdrop. It closes from the
 * backdrop, a swipe down, the handle, Escape, or the browser back button.
 * Desktop keeps dropdown menus; callers decide when to render this.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  header,
  description,
  returnFocusRef,
  className,
  children,
  "data-testid": testId,
}: BottomSheetProps) {
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const dragStartY = React.useRef<number | null>(null);
  const didDrag = React.useRef(false);

  useBackToClose(open, onOpenChange);

  const resetDrag = React.useCallback(() => {
    dragStartY.current = null;
    const node = contentRef.current;
    if (node) {
      node.style.removeProperty("transform");
      node.style.removeProperty("transition");
    }
  }, []);

  const handlePointerDown = (event: React.PointerEvent<HTMLElement>) => {
    dragStartY.current = event.clientY;
    didDrag.current = false;
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (dragStartY.current == null) return;
    const delta = Math.max(0, event.clientY - dragStartY.current);
    if (delta > DRAG_TAP_SLOP) didDrag.current = true;
    const node = contentRef.current;
    if (node && delta > 0) {
      node.style.transition = "none";
      node.style.transform = `translateY(${delta}px)`;
    }
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLElement>) => {
    const start = dragStartY.current;
    resetDrag();
    if (start != null && event.clientY - start >= SWIPE_CLOSE_DISTANCE) {
      onOpenChange(false);
    }
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-testid="bottom-sheet-backdrop"
          className="bottom-sheet-backdrop fixed inset-0 z-53 bg-black/35"
        />
        <DialogPrimitive.Content
          ref={contentRef}
          data-testid={testId}
          aria-modal="true"
          className={cn(
            "bottom-sheet-content fixed inset-x-0 bottom-0 z-53 flex max-h-[85vh] flex-col rounded-t-[22px] bg-background pb-[env(safe-area-inset-bottom)] shadow-[0_10px_24px_rgba(15,23,42,0.2)] focus-visible:outline-none",
            className,
          )}
          onCloseAutoFocus={(event) => {
            const target = returnFocusRef?.current;
            // A dialog opened from the sheet (report, flag, paste) already took focus: leave it.
            const focusedElsewhere = document.activeElement?.closest(
              '[role="dialog"], [role="alertdialog"]',
            );
            if (target?.isConnected && !focusedElsewhere) {
              event.preventDefault();
              target.focus();
            }
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <div
            className="flex shrink-0 touch-none justify-center"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={resetDrag}
          >
            <DialogPrimitive.Close
              aria-label="Close"
              onClick={(event) => {
                // A drag that ends on the handle fires a click; only a real tap closes.
                if (didDrag.current) event.preventDefault();
              }}
              className="flex h-11 w-full items-center sm:h-6 pointer-coarse:h-11 justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="h-1 w-10 rounded-full bg-muted-foreground/40" />
            </DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {header ? (
            <div
              className="shrink-0 touch-none px-4 pb-2 text-left text-lg font-semibold"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={resetDrag}
            >
              {header}
            </div>
          ) : null}
          {description ? (
            <DialogPrimitive.Description className="sr-only">
              {description}
            </DialogPrimitive.Description>
          ) : (
            <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

type BackLayer = { close: () => void; closing: boolean };

/** Open back-to-close layers, oldest first. Only the top one answers a back press. */
const backLayers: BackLayer[] = [];
/** Popstates we caused ourselves (layers closed some other way popped their entries): swallowed. */
let pendingPops = 0;
/** Entries to drop, collected while layers unmount together and popped with one `history.go`. */
let entriesToDrop = 0;
let popListenerInstalled = false;

/**
 * One shared popstate listener, so there is no ordering between layers: a press closes the top
 * layer; a pop we caused ourselves (a layer closed by tap) never reaches the layers below or
 * the router.
 */
function onBackPop(event: PopStateEvent) {
  if (pendingPops > 0) {
    pendingPops -= 1;
    event.stopImmediatePropagation();
  } else {
    const top = [...backLayers].reverse().find((layer) => !layer.closing);
    if (top) {
      event.stopImmediatePropagation();
      top.closing = true;
      top.close();
    }
  }
  if (backLayers.length === 0 && pendingPops === 0) removePopListener();
}

function installPopListener() {
  if (popListenerInstalled) return;
  popListenerInstalled = true;
  window.addEventListener("popstate", onBackPop, { capture: true });
}

function removePopListener() {
  popListenerInstalled = false;
  window.removeEventListener("popstate", onBackPop, { capture: true });
}

/**
 * Lets the browser back button close a sheet: pushes one history entry while
 * open (keeping the router's own `idx` so its index bookkeeping stays right) and
 * swallows the matching popstate before the router sees it. Layers stack: a sheet
 * opened above the full player closes first, then the next back press closes the player.
 */
export function useBackToClose(open: boolean, onOpenChange: (open: boolean) => void) {
  const onOpenChangeRef = React.useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  React.useEffect(() => {
    if (!open) return;
    const layer: BackLayer = { close: () => onOpenChangeRef.current(false), closing: false };
    backLayers.push(layer);
    installPopListener();
    const marker = { ...(window.history.state as object | null), bottomSheet: true };
    window.history.pushState(marker, "");
    const hrefAtOpen = window.location.href;

    return () => {
      backLayers.splice(backLayers.indexOf(layer), 1);
      if (layer.closing) return;
      // The page navigated while we were open (a link inside the sheet): the new entry sits
      // above ours, so popping would undo the navigation. Leave our entry behind.
      if (window.location.href !== hrefAtOpen) {
        if (backLayers.length === 0 && pendingPops === 0) removePopListener();
        return;
      }
      // Closed some other way: drop our entry without letting the router react.
      if ((window.history.state as { bottomSheet?: boolean } | null)?.bottomSheet) {
        // Layers that unmount together (the player and a sheet above it) drop their entries with
        // one history.go(-n), which fires one popstate in every browser.
        if (entriesToDrop++ === 0) {
          queueMicrotask(() => {
            const count = entriesToDrop;
            entriesToDrop = 0;
            pendingPops += 1;
            window.history.go(-count);
          });
        }
      } else if (backLayers.length === 0 && pendingPops === 0) {
        removePopListener();
      }
    };
  }, [open]);
}
