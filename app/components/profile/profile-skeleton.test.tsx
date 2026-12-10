/**
 * @vitest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub, Link, Outlet, useLoaderData } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PagePendingOutlet } from "#app/components/track-detail-skeleton.tsx";
import { isProfilePath, isProfilePending } from "./profile-skeleton.tsx";

describe("which navigations show the profile skeleton", () => {
  test("only a GET load of a different profile", () => {
    const loading = (pathname: string, formMethod?: "GET" | "POST") =>
      ({ state: "loading", location: { pathname }, formMethod }) as never;

    expect(isProfilePath("/users/kody")).toBe(true);
    expect(isProfilePath("/users/kody/")).toBe(true);
    for (const path of ["/users", "/users/", "/users/kody/extra", "/library/abc"]) {
      expect(isProfilePath(path)).toBe(false);
      expect(isProfilePending(loading(path), "/home")).toBe(false);
    }

    // Link to a profile, and profile to profile.
    expect(isProfilePending(loading("/users/kody"), "/users")).toBe(true);
    expect(isProfilePending(loading("/users/b"), "/users/a")).toBe(true);
    expect(isProfilePending(loading("/users/b", "GET"), "/search")).toBe(true);
    // Same profile: `?as=visitor`, `?period=` and revalidation keep the page.
    expect(isProfilePending(loading("/users/a"), "/users/a")).toBe(false);
    expect(isProfilePending(loading("/users/a/"), "/users/a")).toBe(false);
    // Submission redirect.
    expect(isProfilePending(loading("/users/b", "POST"), "/users/a")).toBe(false);
    // Settled navigations.
    expect(isProfilePending({ state: "idle", location: undefined } as never, "/users/a")).toBe(
      false,
    );
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function ProfilePage() {
  const { name } = useLoaderData() as { name: string };
  return <h1>{name}</h1>;
}

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("the shell shows the profile skeleton while a profile loads, then the profile", async () => {
  const user = userEvent.setup();
  const pending = deferred<{ name: string }>();
  const App = createRoutesStub([
    {
      path: "/",
      Component: () => (
        <PagePendingOutlet>
          <Outlet />
        </PagePendingOutlet>
      ),
      children: [
        {
          path: "users",
          Component: () => (
            <>
              <h1>People</h1>
              <Link to="/users/kody">Kody</Link>
            </>
          ),
        },
        { path: "users/:username", Component: ProfilePage, loader: () => pending.promise },
      ],
    },
  ]);
  const { container } = render(<App initialEntries={["/users"]} />);

  await user.click(await screen.findByRole("link", { name: "Kody" }));

  const skeleton = await screen.findByRole("status", { name: "Loading profile" });
  expect(skeleton).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByRole("status", { name: "Loading track" })).toBeNull();
  expect(skeleton.querySelector("[data-skeleton-photo]")).toHaveClass("rounded-full");
  expect(skeleton.querySelector("[data-skeleton-sections]")?.children).toHaveLength(3);
  expect(skeleton.querySelector("[data-skeleton-rail]")).not.toBeNull();
  expect(skeleton.querySelectorAll("a, button, input, [tabindex]")).toHaveLength(0);
  expect(skeleton.querySelector(".animate-spin")).toBeNull();
  // The previous page stays mounted, hidden and out of focus.
  expect(screen.getByText("People").closest("[inert]")).toHaveClass("invisible");

  pending.resolve({ name: "Kody" });

  expect(await screen.findByRole("heading", { level: 1, name: "Kody" })).toBeVisible();
  expect(screen.queryByRole("status", { name: "Loading profile" })).toBeNull();
  expect(container.querySelector("[inert], .invisible")).toBeNull();
});
