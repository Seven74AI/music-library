/**
 * @vitest-environment jsdom
 */
import { render, screen, act } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { claimReveal, RevealProvider, useRowReveal } from "./use-row-reveal";

test("claimReveal staggers the first 12 rows and drops late mounts", () => {
  const win = { blocked: false, firstClaimAt: null };
  expect(claimReveal(win, 0, 1000)).toBe(0);
  expect(claimReveal(win, 5, 1010)).toBe(5);
  // Rows past 12 appear with the last batch when mounted together with the first row.
  expect(claimReveal(win, 30, 1020)).toBe(11);
  // Infinite-scroll pages and virtual remounts later on do not replay.
  expect(claimReveal(win, 30, 2000)).toBeNull();
  expect(claimReveal(win, 3, 4000)).toBeNull();
  // Back and forward navigation never reveals.
  expect(claimReveal({ blocked: true, firstClaimAt: null }, 0, 0)).toBeNull();
});

function Row({ index }: { index: number }) {
  const reveal = useRowReveal(index);
  return <li data-testid={`row-${index}`} className={reveal.className} style={reveal.style} />;
}

function List() {
  return (
    <ul>
      <Row index={2} />
    </ul>
  );
}

test("a pushed page reveals its rows; coming back with POP does not", async () => {
  // The provider sits above the routes, as in root.tsx, so it survives navigation.
  const router = createMemoryRouter(
    [
      {
        element: (
          <RevealProvider>
            <Outlet />
          </RevealProvider>
        ),
        children: [
          { path: "/", element: <List /> },
          { path: "/other", element: <p>Other</p> },
        ],
      },
    ],
    { initialEntries: ["/", "/other"], initialIndex: 1 },
  );
  render(<RouterProvider router={router} />);
  expect(screen.getByText("Other")).toBeDefined();

  // POP back to the list: rows render at once.
  await act(async () => {
    await router.navigate(-1);
  });
  expect(screen.getByTestId("row-2").className).toBe("");

  // Pushing to the list again opens a fresh window.
  await act(async () => {
    await router.navigate("/other");
  });
  await act(async () => {
    await router.navigate("/");
  });
  const row = screen.getByTestId("row-2");
  expect(row.className).toBe("row-reveal");
  expect(row.style.getPropertyValue("--reveal-step")).toBe("2");
});

test("re-rendering the provider on the initial page does not close its window", async () => {
  const router = createMemoryRouter(
    [
      {
        element: (
          <RevealProvider>
            <Outlet />
          </RevealProvider>
        ),
        children: [{ path: "/", element: <List /> }],
      },
    ],
    { initialEntries: ["/"] },
  );
  const { rerender } = render(<RouterProvider router={router} />);
  rerender(<RouterProvider router={router} />);
  expect(screen.getByTestId("row-2").className).toBe("row-reveal");
});
