/**
 * @vitest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import SettingsFrame, { handle } from "./profile.tsx";

const user = { id: "user-1", name: "Kody Koala", username: "kody", image: null, roles: [] };

function renderFrame(path: string) {
  const router = createMemoryRouter(
    [
      {
        id: "root",
        path: "/",
        loader: () => ({ user }),
        HydrateFallback: () => null,
        children: [
          {
            path: "settings/profile",
            handle,
            Component: SettingsFrame,
            children: [
              { index: true, element: <p>Settings index</p> },
              {
                path: "password",
                handle: { breadcrumb: "Password" },
                element: <p>Password form</p>,
              },
            ],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  return render(<RouterProvider router={router} />);
}

afterEach(() => {
  vi.restoreAllMocks();
});

test("settings frame: owner crumb, one h1, a section list, and sub-pages in a card", async () => {
  const index = renderFrame("/settings/profile");

  const crumbs = within(await screen.findByRole("navigation", { name: "breadcrumb" }));
  expect(crumbs.getByRole("link", { name: "Kody Koala" })).toHaveAttribute("href", "/users/kody");
  expect(crumbs.getByText("Settings")).toHaveAttribute("aria-current", "page");
  expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
    "Settings",
  ]);

  const sections = within(screen.getByRole("navigation", { name: "Settings sections" }));
  const links = sections.getAllByRole("link");
  expect(links.map((link) => link.textContent)).toEqual([
    "Profile",
    "Privacy",
    "Security",
    "Your data",
  ]);
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "/settings/profile#profile",
    "/settings/profile#privacy",
    "/settings/profile#security",
    "/settings/profile#your-data",
  ]);
  expect(sections.getByRole("link", { name: "Profile" })).toHaveAttribute("aria-current", "true");
  expect(screen.getByText("Settings index").parentElement).not.toHaveClass("border");
  index.unmount();

  renderFrame("/settings/profile/password");
  const subCrumbs = within(await screen.findByRole("navigation", { name: "breadcrumb" }));
  expect(subCrumbs.getByRole("link", { name: "Kody Koala" })).toBeInTheDocument();
  expect(subCrumbs.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "/settings/profile",
  );
  expect(subCrumbs.getByText("Password")).toHaveAttribute("aria-current", "page");
  expect(
    within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("link", {
      name: "Security",
    }),
  ).toHaveAttribute("aria-current", "true");
  expect(screen.getByText("Password form").parentElement).toHaveClass("border", "bg-card");
});

test("offline, the frame and breadcrumbs stay and the content says so", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const { container } = renderFrame("/settings/profile");

  expect(
    await screen.findByRole("heading", { level: 2, name: "You're offline" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Settings", level: 1 })).toBeInTheDocument();
  const crumbs = within(screen.getByRole("navigation", { name: "breadcrumb" }));
  expect(crumbs.getByRole("link", { name: "Kody Koala" })).toBeInTheDocument();
  expect(screen.queryByText("Settings index")).toBeNull();
  expect(container.querySelector(".bg-muted")).toBeNull();
});
