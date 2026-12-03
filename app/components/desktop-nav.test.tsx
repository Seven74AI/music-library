/**
 * @vitest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { desktopNavItemsFor } from "./app-navigation.ts";
import { BottomNav } from "./bottom-nav.tsx";
import { DesktopNav } from "./desktop-nav.tsx";

test("current page uses brand tint and ink on desktop and indigo on the mobile bottom nav", () => {
  const items = desktopNavItemsFor(true);
  const current = items[1]!;
  const other = items[0]!;
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <>
            <DesktopNav signedIn />
            <BottomNav signedIn />
          </>
        ),
      },
    ],
    { initialEntries: [current.to] },
  );
  render(<RouterProvider router={router} />);

  const [pill] = screen.getAllByRole("link", { name: current.ariaLabel });
  expect(pill).toHaveClass("bg-brand-tint", "text-brand-ink");

  const [otherPill] = screen.getAllByRole("link", { name: other.ariaLabel });
  expect(otherPill).not.toHaveClass("bg-brand-tint");

  const mobile = screen.getAllByRole("link", { name: current.ariaLabel }).at(-1);
  expect(mobile).toHaveClass("text-primary");
});
