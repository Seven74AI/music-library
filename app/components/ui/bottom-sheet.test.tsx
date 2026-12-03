/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { expect, test } from "vitest";
import { BottomSheet } from "./bottom-sheet";

function Harness() {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);
  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          openerRef.current = event.currentTarget;
          setOpen(true);
        }}
      >
        More actions
      </button>
      <BottomSheet
        open={open}
        onOpenChange={setOpen}
        title="Track actions"
        returnFocusRef={openerRef}
      >
        <button type="button">First action</button>
      </BottomSheet>
    </>
  );
}

test("sheet is a named modal dialog that every close path dismisses, returning focus to the opener", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const opener = screen.getByRole("button", { name: "More actions" });

  const closers: Array<() => Promise<void> | void> = [
    () => user.keyboard("{Escape}"),
    () => user.click(screen.getByRole("button", { name: "Close" })),
    () => user.click(screen.getByTestId("bottom-sheet-backdrop")),
    () => {
      // Swipe down on the handle past the threshold.
      const handle = screen.getByRole("button", { name: "Close" }).parentElement!;
      fireEvent.pointerDown(handle, { clientY: 100 });
      fireEvent.pointerMove(handle, { clientY: 220 });
      fireEvent.pointerUp(handle, { clientY: 220 });
    },
    () => {
      // Browser back.
      window.dispatchEvent(new PopStateEvent("popstate"));
    },
  ];

  for (const [i, close] of closers.entries()) {
    await user.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Track actions" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    await close();
    expect(screen.queryByRole("dialog"), `close path ${i}`).not.toBeInTheDocument();
    await waitFor(() => expect(opener, `close path ${i}`).toHaveFocus());
  }
});

test("a short swipe does not close the sheet", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByRole("button", { name: "More actions" }));
  const handle = screen.getByRole("button", { name: "Close" }).parentElement!;
  fireEvent.pointerDown(handle, { clientY: 100 });
  fireEvent.pointerMove(handle, { clientY: 130 });
  fireEvent.pointerUp(handle, { clientY: 130 });
  // The browser follows a drag that ends on the handle with a click; it must not close.
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByRole("dialog", { name: "Track actions" })).toBeInTheDocument();
});
