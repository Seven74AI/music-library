/**
 * @vitest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub, data, Link, Outlet, useLoaderData } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  isTrackDetailPath,
  isTrackDetailPending,
  TrackDetailPendingOutlet,
} from "./track-detail-skeleton.tsx";

describe("which navigations show the track skeleton", () => {
  test("only a GET load of a different track detail page", () => {
    const loading = (pathname: string, formMethod?: "GET" | "POST") =>
      ({ state: "loading", location: { pathname }, formMethod }) as never;

    expect(isTrackDetailPath("/library/abc")).toBe(true);
    expect(isTrackDetailPath("/library/abc/")).toBe(true);
    for (const path of ["/library", "/library/", "/library/a/karaoke/new", "/albums/a"]) {
      expect(isTrackDetailPath(path)).toBe(false);
      expect(isTrackDetailPending(loading(path), "/home")).toBe(false);
    }

    // Link to a track, and track to track.
    expect(isTrackDetailPending(loading("/library/abc"), "/albums/x")).toBe(true);
    expect(isTrackDetailPending(loading("/library/b"), "/library/a")).toBe(true);
    expect(isTrackDetailPending(loading("/library/b", "GET"), "/search")).toBe(true);
    // Same track (revalidation, ?query or hash change).
    expect(isTrackDetailPending(loading("/library/a"), "/library/a")).toBe(false);
    expect(isTrackDetailPending(loading("/library/a/"), "/library/a")).toBe(false);
    expect(isTrackDetailPending(loading("/library/a"), "/library/a/")).toBe(false);
    // Submission redirect.
    expect(isTrackDetailPending(loading("/library/b", "POST"), "/library/a")).toBe(false);
    // First server-rendered load and settled navigations.
    expect(
      isTrackDetailPending({ state: "idle", location: undefined } as never, "/library/a"),
    ).toBe(false);
    expect(
      isTrackDetailPending(
        { state: "submitting", location: { pathname: "/library/b" } } as never,
        "/x",
      ),
    ).toBe(false);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function TrackPage() {
  const { title } = useLoaderData() as { title: string };
  return <h1>{title}</h1>;
}

function renderApp(trackLoader: () => Promise<unknown>) {
  const App = createRoutesStub([
    {
      path: "/",
      Component: () => (
        <>
          <nav>
            <Link to="/search">Search</Link>
          </nav>
          <TrackDetailPendingOutlet>
            <Outlet />
          </TrackDetailPendingOutlet>
        </>
      ),
      children: [
        {
          path: "other",
          Component: () => (
            <>
              <h1>Album page</h1>
              <Link to="/library/t1">Open track</Link>
            </>
          ),
        },
        {
          path: "library/:trackId",
          Component: TrackPage,
          loader: trackLoader,
          ErrorBoundary: () => <p>Track not found</p>,
        },
      ],
    },
  ]);
  return render(<App initialEntries={["/other"]} />);
}

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("track detail skeleton", () => {
  test("replaces the previous page while the track loads, then gives way to the track", async () => {
    const user = userEvent.setup();
    const pending = deferred<{ title: string }>();
    const { container } = renderApp(() => pending.promise);

    await user.click(await screen.findByRole("link", { name: "Open track" }));

    const skeleton = await screen.findByRole("status", { name: "Loading track" });
    expect(skeleton).toHaveAttribute("aria-busy", "true");
    expect(skeleton.querySelector("[data-skeleton-cover]")).toHaveClass("h-48", "w-48");
    expect(skeleton.querySelector("[data-skeleton-actions]")).not.toBeNull();
    expect(skeleton.querySelector("[data-skeleton-rail]")?.children).toHaveLength(3);
    expect(skeleton.querySelectorAll("a, button, input, [tabindex]")).toHaveLength(0);
    expect(skeleton.querySelector(".animate-spin")).toBeNull();
    expect(skeleton).not.toHaveTextContent(/still loading/i);
    // The previous page stays mounted but hidden; navigation stays outside the replaced region.
    const previousPage = screen.getByText("Album page").closest("[inert]");
    expect(previousPage).toHaveClass("invisible");
    expect(previousPage).toHaveAttribute("aria-hidden", "true");
    // The window never scrolls, so a cancelled load leaves the previous page's position alone.
    expect(window.scrollTo).not.toHaveBeenCalled();
    expect(skeleton.contains(screen.getByRole("link", { name: "Search" }))).toBe(false);

    pending.resolve({ title: "Real Song" });

    expect(await screen.findByRole("heading", { level: 1, name: "Real Song" })).toBeVisible();
    expect(screen.queryByRole("status", { name: "Loading track" })).toBeNull();
    expect(container.querySelector("[inert], .invisible")).toBeNull();
  });

  test("a missing track ends on its error page, not on the skeleton", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    renderApp(() => pending.promise);

    await user.click(await screen.findByRole("link", { name: "Open track" }));
    expect(await screen.findByRole("status", { name: "Loading track" })).toBeInTheDocument();

    pending.reject(data(null, { status: 404 }));

    expect(await screen.findByText("Track not found")).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("status", { name: "Loading track" })).toBeNull());
  });
});
