/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useSheetSwipeDown } from "./use-sheet-swipe-down.ts";

function Harness({ onClose, onTap }: { onClose: () => void | boolean; onTap?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { gestureProps, consumeDrag } = useSheetSwipeDown(ref, onClose);
  return (
    <div ref={ref} data-testid="sheet">
      <div data-testid="handle" {...gestureProps}>
        <button
          type="button"
          onClick={() => {
            if (!consumeDrag()) onTap?.();
          }}
        >
          <span data-testid="pill">grab</span>
        </button>
      </div>
      <div data-testid="below-handle">title</div>
    </div>
  );
}

const originalSetPointerCapture = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "setPointerCapture",
);
const captures: Element[] = [];

beforeEach(() => {
  // jsdom has no pointer capture: record which node takes it.
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
    configurable: true,
    writable: true,
    value(this: HTMLElement) {
      captures.push(this);
    },
  });
});

afterEach(() => {
  captures.length = 0;
  if (originalSetPointerCapture) {
    Object.defineProperty(HTMLElement.prototype, "setPointerCapture", originalSetPointerCapture);
  } else {
    delete (HTMLElement.prototype as { setPointerCapture?: unknown }).setPointerCapture;
  }
});

function pointer(
  type: "pointerDown" | "pointerMove" | "pointerUp",
  target: Element,
  clientY: number,
  clientX = 160,
) {
  fireEvent[type](target, { pointerId: 1, clientX, clientY, button: 0, isPrimary: true });
}

/**
 * Where the browser sends the pointer's later events: the node holding capture, or else whatever
 * is under the finger once it has left the 44px handle.
 */
function afterLeavingHandle() {
  return captures.at(-1) ?? screen.getByTestId("below-handle");
}

test("a fast swipe whose first move leaves the handle still closes the sheet", () => {
  const onClose = vi.fn();
  render(<Harness onClose={onClose} />);
  const pill = screen.getByTestId("pill");

  pointer("pointerDown", pill, 100);
  // Capture is taken at once, on the node that was hit, not on the listener wrapper (capturing
  // the wrapper would retarget the Close button's click).
  expect(captures).toEqual([pill]);

  // The first move is already below the handle.
  const target = afterLeavingHandle();
  pointer("pointerMove", target, 160);
  pointer("pointerMove", target, 300);
  pointer("pointerUp", target, 300);

  expect(onClose).toHaveBeenCalledOnce();
  expect(screen.getByTestId("sheet").style.getPropertyValue("--sheet-drag")).toBe("200px");
});

test("a drag released before the close threshold snaps back and does not close", () => {
  const onClose = vi.fn();
  render(<Harness onClose={onClose} />);
  const pill = screen.getByTestId("pill");
  const sheet = screen.getByTestId("sheet");

  // Past the tap slop but short of the flick distance (jsdom does not let a test set event
  // timestamps, so velocity cannot be held low) and far short of the close distance.
  pointer("pointerDown", pill, 100);
  pointer("pointerMove", pill, 120);
  expect(sheet.style.getPropertyValue("--sheet-drag")).toBe("20px");
  pointer("pointerUp", pill, 120);

  expect(onClose).not.toHaveBeenCalled();
  expect(sheet.style.getPropertyValue("--sheet-drag")).toBe("0px");
  expect(sheet.style.transition).toContain("transform");
});

test("a tap on the handle button is not a drag, so its click still counts", () => {
  const onClose = vi.fn();
  const onTap = vi.fn();
  render(<Harness onClose={onClose} onTap={onTap} />);
  const pill = screen.getByTestId("pill");

  pointer("pointerDown", pill, 100);
  pointer("pointerUp", pill, 102);
  fireEvent.click(pill);

  expect(onTap).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});

test("the click after a drag that ends on the handle is not a tap", () => {
  const onClose = vi.fn();
  const onTap = vi.fn();
  render(<Harness onClose={onClose} onTap={onTap} />);
  const pill = screen.getByTestId("pill");

  pointer("pointerDown", pill, 100);
  pointer("pointerMove", pill, 120);
  pointer("pointerUp", pill, 120);
  fireEvent.click(pill);

  expect(onTap).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("a press dragged up or sideways off the handle is cancelled, not a tap", () => {
  const onClose = vi.fn();
  const onTap = vi.fn();
  render(<Harness onClose={onClose} onTap={onTap} />);
  const pill = screen.getByTestId("pill");

  // Capture keeps the click on the pill, so only the drag check stops it from closing.
  pointer("pointerDown", pill, 100);
  pointer("pointerMove", pill, 60);
  pointer("pointerUp", pill, 60);
  fireEvent.click(pill);

  pointer("pointerDown", pill, 100);
  pointer("pointerMove", pill, 100, 260);
  pointer("pointerUp", pill, 100, 260);
  fireEvent.click(pill);

  expect(onTap).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("a close the owner refuses snaps the sheet back", () => {
  vi.useFakeTimers();
  try {
    const onClose = vi.fn(() => false);
    render(<Harness onClose={onClose} />);
    const handle = screen.getByTestId("handle");
    const sheet = screen.getByTestId("sheet");

    pointer("pointerDown", handle, 100);
    pointer("pointerMove", handle, 250);
    expect(sheet.style.getPropertyValue("--sheet-drag")).toBe("150px");
    pointer("pointerUp", handle, 250);

    expect(onClose).toHaveBeenCalledTimes(1);
    // Back to the top, animated, then the drag is cleared.
    expect(sheet.style.getPropertyValue("--sheet-drag")).toBe("0px");
    expect(sheet.style.transition).toContain("transform");
    vi.advanceTimersByTime(300);
    expect(sheet.style.getPropertyValue("--sheet-drag")).toBe("");
  } finally {
    vi.useRealTimers();
  }
});
