/**
 * @vitest-environment jsdom
 */
import { useState } from "react";
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, test, vi } from "vitest";
import { HistoryTab } from "./history-tab.tsx";

test("edit preview shows artist and album names instead of ids", async () => {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <HistoryTab trackId="track-1" onRestore={vi.fn()} />,
      },
      {
        path: "/api/metadata/tracks/:trackId/history",
        loader: () => ({
          history: [
            {
              id: "edit-1",
              editedAt: "2026-01-01T00:00:00.000Z",
              editedBy: { id: "user-1", username: "kody", name: "Kody" },
              comment: "Fixed the credit",
              changes: {
                artistId: { from: "artist-old", to: "artist-new" },
                albumId: { from: null, to: "album-new" },
              },
              labels: {
                artistId: { from: "Bill Evans", to: "Miles Davis" },
                albumId: { from: "(empty)", to: "Kind of Blue" },
              },
            },
          ],
        }),
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  expect(await screen.findByText(/Bill Evans/)).toBeInTheDocument();
  expect(screen.getByText(/Miles Davis/)).toBeInTheDocument();
  expect(screen.getByText(/Kind of Blue/)).toBeInTheDocument();
  expect(screen.queryByText(/artist-old/)).not.toBeInTheDocument();
  expect(screen.queryByText(/artist-new/)).not.toBeInTheDocument();
  expect(screen.queryByText(/album-new/)).not.toBeInTheDocument();
});

test("renders titles containing a capital T literally and still formats date fields", async () => {
  const title = "TrueMendous - That Don't Mean (OFFICIAL VIDEO) (Prod. Pitch 92)";
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <HistoryTab trackId="track-1" onRestore={vi.fn()} />,
      },
      {
        path: "/api/metadata/tracks/:trackId/history",
        loader: () => ({
          history: [
            {
              id: "edit-1",
              editedAt: "2026-01-01T00:00:00.000Z",
              editedBy: { id: "user-1", username: "kody", name: "Kody" },
              comment: null,
              changes: {
                title: { from: title, to: "T.N.T." },
                releaseDate: { from: "2021-06-15T00:00:00.000Z", to: null },
              },
            },
          ],
        }),
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  expect(await screen.findByText(`${title} → T.N.T.`)).toBeInTheDocument();
  expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
  const expected = new Date("2021-06-15T00:00:00.000Z").toLocaleDateString();
  expect(screen.getByText(`${expected} → (empty)`)).toBeInTheDocument();
});

test("reloads history when the track id changes and hides the previous track", async () => {
  const urls: string[] = [];
  let setTrackId = (_trackId: string) => {};

  function Harness() {
    const [trackId, setId] = useState("track-1");
    setTrackId = setId;
    return <HistoryTab trackId={trackId} onRestore={vi.fn()} />;
  }

  const router = createMemoryRouter(
    [
      { path: "/", element: <Harness /> },
      {
        path: "/api/metadata/tracks/:trackId/history",
        loader: ({ params, request }) => {
          urls.push(new URL(request.url).pathname);
          const trackId = params.trackId;
          return {
            history: [
              {
                id: `edit-${trackId}`,
                editedAt: "2026-01-01T00:00:00.000Z",
                editedBy: { id: "user-1", username: "kody", name: "Kody" },
                comment: trackId === "track-1" ? "First track note" : "Second track note",
                changes: {
                  title: {
                    from: trackId === "track-1" ? "Opening Song" : "Later Song",
                    to: "Renamed",
                  },
                },
              },
            ],
          };
        },
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  expect(await screen.findByText(/First track note/)).toBeInTheDocument();
  expect(screen.getByText(/Opening Song/)).toBeInTheDocument();

  await act(async () => {
    setTrackId("track-2");
  });

  expect(screen.queryByText(/First track note/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Opening Song/)).not.toBeInTheDocument();
  expect(await screen.findByText(/Second track note/)).toBeInTheDocument();
  expect(screen.getByText(/Later Song/)).toBeInTheDocument();
  expect(urls.filter((url) => url.includes("/tracks/track-2/history"))).toEqual([
    "/api/metadata/tracks/track-2/history",
  ]);
});

test("a video change reads as one, with its facts and no Restore button", async () => {
  const user = { id: "user-1", username: "kody", name: "Kody" };
  const router = createMemoryRouter(
    [
      { path: "/", element: <HistoryTab trackId="track-1" onRestore={vi.fn()} /> },
      {
        path: "/api/metadata/tracks/:trackId/history",
        loader: () => ({
          history: [
            {
              id: "edit-0",
              editedAt: "2026-01-03T00:00:00.000Z",
              editedBy: user,
              comment: "Fix title",
              changes: { title: { from: "Old", to: "New" } },
            },
            {
              id: "edit-1",
              editedAt: "2026-01-02T00:00:00.000Z",
              editedBy: user,
              comment: "MP4 · 48.2 MB",
              videoChange: "removed",
              changes: {},
            },
            {
              id: "edit-2",
              editedAt: "2026-01-01T00:00:00.000Z",
              editedBy: user,
              comment: "Typo",
              videoChange: null,
              changes: { title: { from: "Older", to: "Old" } },
            },
          ],
        }),
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  expect(await screen.findByText("Video removed")).toBeInTheDocument();
  expect(screen.getByText("MP4 · 48.2 MB")).toBeInTheDocument();
  // Only the older metadata edit can be restored; the video row and the latest row cannot.
  expect(screen.getAllByRole("button", { name: /restore/i })).toHaveLength(1);
});

test("a cover change reads as one and has Restore, even as the newest row", async () => {
  const user = { id: "user-1", username: "kody", name: "Kody" };
  const onRestore = vi.fn();
  const router = createMemoryRouter(
    [
      { path: "/", element: <HistoryTab trackId="track-1" onRestore={onRestore} /> },
      {
        path: "/api/metadata/tracks/:trackId/history",
        loader: () => ({
          history: [
            {
              id: "edit-0",
              editedAt: "2026-01-03T00:00:00.000Z",
              editedBy: user,
              comment: "Uploaded image",
              coverChange: "replaced",
              changes: {},
            },
            {
              id: "edit-1",
              editedAt: "2026-01-02T00:00:00.000Z",
              editedBy: user,
              comment: null,
              coverChange: "removed",
              changes: {},
            },
            {
              id: "edit-2",
              editedAt: "2026-01-01T00:00:00.000Z",
              editedBy: user,
              comment: "From the track's YouTube video",
              coverChange: "attached",
              changes: {},
            },
          ],
        }),
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  expect(await screen.findByText("Cover replaced")).toBeInTheDocument();
  expect(screen.getByText("Uploaded image")).toBeInTheDocument();
  expect(screen.getByText("Cover removed")).toBeInTheDocument();
  expect(screen.getByText("Cover attached")).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /restore/i })).toHaveLength(3);
});
