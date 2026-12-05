import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRef } from "react";
import { useSheetSwipeDown } from "#app/hooks/use-sheet-swipe-down";
import { cn } from "#app/utils/misc.tsx";
import { useBackToClose } from "./ui/bottom-sheet";

type FullPlayerSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Visible, accessible name of the dialog. */
  title: React.ReactNode;
  description: string;
  /** The mini player's open button: focus returns to it on close. */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  /** Cover stage: gets the swipe-down gesture (the cover follows the finger with the sheet). */
  renderCover: (
    gestureProps: ReturnType<typeof useSheetSwipeDown>["gestureProps"],
  ) => React.ReactNode;
  /** Everything below the title: identity, progress, controls. */
  children: React.ReactNode;
  /** Sits next to the title (e.g. the playback source indicator). */
  titleAccessory?: React.ReactNode;
  inert?: boolean;
  className?: string;
  onPointerDownOutside?: React.ComponentProps<
    typeof DialogPrimitive.Content
  >["onPointerDownOutside"];
  "data-testid"?: string;
};

/**
 * Shell of the full player (DESIGN.md > Full player sheet, EXPERIENCE.md > Component Patterns).
 * A modal dialog with an accessible name and a focus trap. It is anchored to the bottom and sized
 * to its content, capped at 85dvh (scrolls past that). It slides up over 380 ms (cross-fades
 * over 150 ms with reduced motion) and closes by swiping down on the handle or cover (it follows
 * the finger), tapping the handle, Escape, or the system back gesture/button. Focus returns to
 * the mini player.
 */
export function FullPlayerSheet({
  open,
  onOpenChange,
  title,
  titleAccessory,
  description,
  returnFocusRef,
  renderCover,
  children,
  inert,
  className,
  onPointerDownOutside,
  "data-testid": testId,
}: FullPlayerSheetProps) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  useBackToClose(open, onOpenChange);
  const { gestureProps, consumeDrag } = useSheetSwipeDown(contentRef, () => onOpenChange(false));

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="bottom-sheet-backdrop fixed inset-0 z-53 bg-black/35" />
        <DialogPrimitive.Content
          ref={contentRef}
          inert={inert ? true : undefined}
          data-testid={testId}
          aria-modal="true"
          onPointerDownOutside={onPointerDownOutside}
          onCloseAutoFocus={(event) => {
            const target = returnFocusRef?.current;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
          className={cn(
            "full-player-sheet fixed inset-x-0 bottom-0 z-53 flex max-h-[85dvh] flex-col overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-[22px] bg-background pb-[env(safe-area-inset-bottom)] shadow-[0_10px_24px_rgba(15,23,42,0.2)] focus-visible:outline-none md:mx-auto md:max-w-md",
            className,
          )}
        >
          <div className="flex shrink-0 touch-none justify-center" {...gestureProps}>
            <DialogPrimitive.Close
              aria-label="Close"
              onClick={(event) => {
                // A drag that ends on the handle fires a click; only a real tap closes.
                if (consumeDrag()) event.preventDefault();
              }}
              className="flex h-11 w-full items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="h-1.5 w-10 rounded-full bg-muted-foreground/40" />
            </DialogPrimitive.Close>
          </div>
          <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-center gap-x-2 px-4">
            <DialogPrimitive.Title className="text-sm font-semibold text-muted-foreground">
              {title}
            </DialogPrimitive.Title>
            {titleAccessory}
          </div>
          <DialogPrimitive.Description className="sr-only">
            {description}
          </DialogPrimitive.Description>
          <div className="flex w-full flex-col items-center gap-5 px-4 pb-6 pt-3 sm:px-6">
            {renderCover(gestureProps)}
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
