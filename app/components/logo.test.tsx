/**
 * @vitest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { Logo } from "./logo.tsx";

function renderLogo() {
  const router = createMemoryRouter(
    [
      { path: "/", element: <div>Home page</div> },
      { path: "/library", element: <Logo /> },
    ],
    { initialEntries: ["/library"] },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, ...view };
}

test("the logo is one static home link named '7D Music, home' with a hidden lockup", async () => {
  const user = userEvent.setup();
  const { router, container } = renderLogo();

  // One link, named for screen readers, and nothing else of the lockup is exposed.
  const link = screen.getByRole("link", { name: "7D Music, home" });
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(link).toHaveAttribute("href", "/");
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  const hidden = link.querySelector("[aria-hidden='true']");
  expect(hidden).toHaveTextContent("7DMusic");

  // Seven white bars on the indigo tile, the same in both themes (fixed fill, no theme class).
  const svg = container.querySelector("svg");
  const rects = svg?.querySelectorAll("rect") ?? [];
  expect(rects).toHaveLength(8);
  expect(rects[0]).toHaveAttribute("fill", "#4F46E5");
  expect(rects[1]).toHaveAttribute("fill", "#FFFFFF");

  // Static: no transition, transform or animation utility anywhere in the lockup.
  const classes = [link, ...link.querySelectorAll("*")].map((el) => el.getAttribute("class") ?? "");
  expect(classes.join(" ")).not.toMatch(/transition|translate|scale|animate|hover:|active:/);

  // 44 px hit area, and activating it goes Home.
  expect(link.className).toMatch(/min-h-11/);
  expect(link.className).toMatch(/min-w-11/);
  await user.click(link);
  expect(router.state.location.pathname).toBe("/");
});
