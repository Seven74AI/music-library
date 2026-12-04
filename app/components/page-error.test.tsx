/**
 * @vitest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, data, Outlet, RouterProvider } from "react-router";
import { expect, test } from "vitest";
import { consoleError, consoleWarn } from "#tests/setup/setup-test-env.ts";
import { PageErrorBoundary } from "./page-error.tsx";

test("a failed page load shows an inline message with Retry that keeps the shell mounted", async () => {
  consoleError.mockImplementation(() => {});
  consoleWarn.mockImplementation(() => {});
  const user = userEvent.setup();

  let failing = true;
  const router = createMemoryRouter(
    [
      {
        path: "/",
        // Stands in for the app shell: navigation and the player live out here.
        Component: () => (
          <div>
            <nav aria-label="Main">Navigation</nav>
            <Outlet />
          </div>
        ),
        children: [
          {
            index: true,
            loader: () => {
              if (failing) throw data({ error: "Boom" }, { status: 500 });
              return null;
            },
            Component: () => <p>Page loaded</p>,
            ErrorBoundary: PageErrorBoundary,
          },
        ],
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  const message = await screen.findByTestId("page-error");
  expect(message).toHaveAttribute("role", "status");
  // Calm copy: no status code, no server text.
  expect(message).not.toHaveTextContent(/500|Boom|!/);
  expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();

  failing = false;
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Page loaded")).toBeInTheDocument();
  expect(screen.queryByTestId("page-error")).not.toBeInTheDocument();
});

test("a 4xx response keeps its own treatment instead of the retry message", async () => {
  consoleError.mockImplementation(() => {});
  consoleWarn.mockImplementation(() => {});

  const router = createMemoryRouter(
    [
      {
        path: "/",
        loader: () => {
          throw data({ error: "Invalid cursor" }, { status: 400 });
        },
        Component: () => <p>Loaded</p>,
        ErrorBoundary: PageErrorBoundary,
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  expect(await screen.findByText(/Invalid cursor/)).toBeInTheDocument();
  expect(screen.queryByTestId("page-error")).not.toBeInTheDocument();
});
