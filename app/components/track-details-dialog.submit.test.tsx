/**
 * @vitest-environment jsdom
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, data, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { returnActionErrorsAsData } from "#app/utils/action-errors-as-data.ts";
import { TrackDetailsDialog } from "./track-details-dialog";

const { toastMock } = vi.hoisted(() => ({
  toastMock: vi.fn(() => ({
    id: "toast-1",
    dismiss: vi.fn(),
    update: vi.fn(),
  })),
}));

vi.mock("#app/components/ui/use-toast.ts", () => ({
  toast: toastMock,
  useToast: () => ({ toasts: [], dismiss: vi.fn() }),
}));

vi.mock("#app/hooks/use-lock", () => ({
  useLock: () => ({
    lock: null,
    isLocked: false,
    isLockedByOther: false,
    isLoading: false,
    error: null,
    acquire: vi.fn(),
    release: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("#app/components/artist-autocomplete", () => ({
  ArtistAutocomplete: () => <div>Artist field</div>,
}));

vi.mock("#app/components/genre-selector", () => ({
  GenreSelector: () => <div>Genre field</div>,
}));

const track = {
  id: "track-1",
  title: "Test Song",
  artist: { id: "artist-1", name: "Test Artist" },
  albumRecord: null,
  duration: 180,
  createdAt: "2025-01-01T00:00:00.000Z",
  releaseDate: null,
  originalDate: null,
  coverImage: null,
  service: null,
  serviceUrl: null,
  genres: [] as Array<{ id: string; name: string }>,
  year: null,
  trackNumber: null,
  albumArtist: null,
  bpm: null,
  label: null,
  isrc: null,
  originalYear: null,
  totalTracks: null,
  totalDiscs: null,
  lyrics: null,
};

type Submission = {
  contentType: string | null;
  body: unknown;
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  toastMock.mockClear();
  toastMock.mockImplementation(() => ({
    id: "toast-1",
    dismiss: vi.fn(),
    update: vi.fn(),
  }));
});

async function readSubmission(request: Request): Promise<Submission> {
  const contentType = request.headers.get("content-type");
  const raw = await request.text();
  try {
    return { contentType, body: JSON.parse(raw) as unknown };
  } catch {
    return { contentType, body: raw };
  }
}

test("submits a track edit as JSON with the note as its comment, and clears the note once saved", async () => {
  const user = userEvent.setup();
  let submission: Submission | null = null;
  const edit = deferred<{ edit: { id: string } }>();
  // The details reload after the save returns what was saved.
  let savedTrack: object = track;

  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={vi.fn()} />,
      },
      {
        path: "/resources/track-details",
        loader: () => ({
          track: savedTrack,
          isCurator: true,
          notesCount: 0,
          currentUserId: "user-1",
        }),
      },
      {
        path: "/api/metadata/tracks/:trackId/edit",
        action: async ({ request }) => {
          submission = await readSubmission(request);
          const result = await edit.promise;
          savedTrack = { ...track, title: "Updated Title", label: "New Label" };
          return result;
        },
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  const title = await screen.findByRole("textbox", { name: /^Title/ });
  await user.clear(title);
  await user.type(title, "Updated Title");
  // A Release field and an Essentials field go out in the same request.
  await user.type(screen.getByRole("textbox", { name: /^Label/ }), "New Label");
  const saveBar = screen.getByTestId("details-save-bar");
  await user.click(within(saveBar).getByRole("button", { name: "Add a note" }));
  const note = within(saveBar).getByRole("textbox", { name: "Why this change? (optional)" });
  expect(note).toHaveFocus();
  await user.type(note, "  Correct the title  ");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => {
    expect(submission).not.toBeNull();
  });
  // The note goes with the save: no comment dialog opens over the editor.
  expect(screen.getAllByRole("dialog")).toHaveLength(1);

  expect(submission!.contentType).toContain("application/json");
  expect(submission!.body).toEqual(
    expect.objectContaining({
      title: "Updated Title",
      artistId: "artist-1",
      genreIds: [],
      label: "New Label",
      comment: "Correct the title",
    }),
  );
  expect(toastMock).not.toHaveBeenCalled();
  expect(screen.queryByText(/Application Error/i)).toBeNull();
  expect(router.state.location.pathname).toBe("/");

  edit.resolve({ edit: { id: "edit-1" } });

  await waitFor(() => {
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Changes saved successfully" }),
    );
  });
  expect(await screen.findByText("Updated Title")).toBeTruthy();
  expect(screen.queryByText(/Application Error/i)).toBeNull();
  expect(router.state.location.pathname).toBe("/");
  await waitFor(() => expect(within(saveBar).getByRole("status")).toHaveTextContent("No changes"));

  // The next change starts without the note just sent.
  await user.type(screen.getByRole("textbox", { name: /^Lyrics/ }), "La la");
  expect(within(saveBar).queryByRole("textbox", { name: /Why this change/ })).toBeNull();
  await user.click(within(saveBar).getByRole("button", { name: "Add a note" }));
  expect(within(saveBar).getByRole("textbox", { name: /Why this change/ })).toHaveValue("");
});

test("a save without a note sends no comment and opens no comment dialog", async () => {
  const user = userEvent.setup();
  let submission: Submission | null = null;
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={vi.fn()} />,
      },
      {
        path: "/resources/track-details",
        loader: () => ({ track, isCurator: true, notesCount: 0, currentUserId: "user-1" }),
      },
      {
        path: "/api/metadata/tracks/:trackId/edit",
        action: async ({ request }) => {
          submission = await readSubmission(request);
          return { edit: { id: "edit-1" } };
        },
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  await user.type(await screen.findByRole("textbox", { name: /^Label/ }), "New Label");
  // A note opened but left blank is not sent either.
  await user.click(screen.getByRole("button", { name: "Add a note" }));
  await user.type(screen.getByRole("textbox", { name: /Why this change/ }), "   ");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(submission).not.toBeNull());
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.queryByLabelText(/^Comment/)).toBeNull();
  expect(submission!.body).toEqual(expect.objectContaining({ label: "New Label" }));
  expect(submission!.body).not.toHaveProperty("comment");
});

test("Save changes in the close prompt saves, then closes the editor once the save lands", async () => {
  const user = userEvent.setup();
  let submission: Submission | null = null;
  const edit = deferred<{ edit: { id: string } }>();
  const onOpenChange = vi.fn();
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={onOpenChange} />,
      },
      {
        path: "/resources/track-details",
        loader: () => ({ track, isCurator: true, notesCount: 0, currentUserId: "user-1" }),
      },
      {
        path: "/api/metadata/tracks/:trackId/edit",
        action: async ({ request }) => {
          submission = await readSubmission(request);
          return edit.promise;
        },
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  await user.type(await screen.findByRole("textbox", { name: /^Label/ }), "New Label");
  await user.click(screen.getByRole("button", { name: "Add a note" }));
  await user.type(screen.getByRole("textbox", { name: /Why this change/ }), "Label from sleeve");
  await user.keyboard("{Escape}");
  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  await user.click(within(prompt).getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(submission).not.toBeNull());
  expect(submission!.body).toEqual(
    expect.objectContaining({ label: "New Label", comment: "Label from sleeve" }),
  );
  expect(onOpenChange).not.toHaveBeenCalled();

  edit.resolve({ edit: { id: "edit-1" } });
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
});

test("closing right after a save, before the details reload lands, closes without asking", async () => {
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const reload = deferred<unknown>();
  let loads = 0;
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={onOpenChange} />,
      },
      {
        path: "/resources/track-details",
        loader: () => {
          loads += 1;
          const payload = { track, isCurator: true, notesCount: 0, currentUserId: "user-1" };
          // The first load and the revalidation after the action answer at once; the dialog's
          // own reload after the save waits.
          return loads <= 2 ? payload : reload.promise.then(() => payload);
        },
      },
      {
        path: "/api/metadata/tracks/:trackId/edit",
        action: () => ({ edit: { id: "edit-1" } }),
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  await user.type(await screen.findByRole("textbox", { name: /^Label/ }), "New Label");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(loads).toBe(3));
  // The just-saved Label still differs from the stale details, but it is not unsaved.
  expect(screen.getByRole("textbox", { name: /^Label/ })).toHaveValue("New Label");

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(onOpenChange).toHaveBeenCalledWith(false);
  reload.resolve(null);
});

test("a failed save from the close prompt keeps the editor open with Retry", async () => {
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={onOpenChange} />,
      },
      {
        path: "/resources/track-details",
        loader: () => ({ track, isCurator: true, notesCount: 0, currentUserId: "user-1" }),
      },
      {
        path: "/api/metadata/tracks/:trackId/edit",
        action: async () =>
          returnActionErrorsAsData(async () => {
            throw data({ error: "Locked" }, { status: 409 });
          }, "Couldn't save"),
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  await user.type(await screen.findByRole("textbox", { name: /^Label/ }), "New Label");
  await user.keyboard("{Escape}");
  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  await user.click(within(prompt).getByRole("button", { name: "Save changes" }));

  const saveBar = screen.getByTestId("details-save-bar");
  await within(saveBar).findByRole("button", { name: "Retry" });
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: /^Label/ })).toHaveValue("New Label");
});

test("submits a track restore as JSON", async () => {
  const user = userEvent.setup();
  let submission: Submission | null = null;

  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={vi.fn()} />,
      },
      {
        path: "/resources/track-details",
        loader: () => ({
          track,
          isCurator: true,
          notesCount: 0,
          currentUserId: "user-1",
        }),
      },
      {
        path: "/api/metadata/tracks/:trackId/history",
        loader: () => ({
          history: [
            {
              id: "edit-new",
              editedAt: "2025-06-01T00:00:00.000Z",
              editedBy: { id: "user-1", username: "kody", name: "Kody" },
              comment: "Latest",
              changes: { title: { from: "Old", to: "Test Song" } },
            },
            {
              id: "edit-old",
              editedAt: "2025-01-01T00:00:00.000Z",
              editedBy: { id: "user-1", username: "kody", name: "Kody" },
              comment: "Original",
              changes: { title: { from: null, to: "Old" } },
            },
          ],
        }),
      },
      {
        path: "/api/metadata/tracks/:trackId/restore/:editId",
        action: async ({ request, params }) => {
          submission = await readSubmission(request);
          submission.body = { ...(submission.body as object), editId: params.editId };
          return { edit: { id: "edit-restored" } };
        },
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  await screen.findByRole("textbox", { name: /^Title/ });
  await user.click(screen.getByRole("tab", { name: "History" }));
  await user.click(await screen.findByRole("button", { name: "Restore" }));
  await user.type(screen.getByLabelText(/^Comment/), "Reverting a bad edit");
  await user.click(screen.getByRole("button", { name: "Submit" }));

  await waitFor(() => {
    expect(submission).not.toBeNull();
  });

  expect(submission!.contentType).toContain("application/json");
  expect(submission!.body).toEqual({
    comment: "Reverting a bad edit",
    editId: "edit-old",
  });
  expect(screen.queryByText(/Application Error/i)).toBeNull();
  expect(router.state.location.pathname).toBe("/");
});

test("a failed edit keeps the changes and Retry resends them with the current note", async () => {
  const user = userEvent.setup();
  const submissions: Submission[] = [];
  let fail = true;

  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={vi.fn()} />,
      },
      {
        path: "/resources/track-details",
        loader: () => ({ track, isCurator: true, notesCount: 0, currentUserId: "user-1" }),
      },
      {
        path: "/api/metadata/tracks/:trackId/edit",
        // The edit route fails by throwing `data({ error }, { status })` (validation, the edit
        // lock, not found); its clientAction turns that into returned data.
        action: async ({ request }) =>
          returnActionErrorsAsData(async () => {
            submissions.push(await readSubmission(request));
            if (fail) {
              throw data(
                { error: "Locked", message: "Ana is currently editing this track" },
                { status: 409 },
              );
            }
            return { edit: { id: "edit-1" } };
          }, "Couldn't save"),
      },
    ],
    { initialEntries: ["/"] },
  );

  render(<RouterProvider router={router} />);

  await user.type(await screen.findByRole("textbox", { name: /^Label/ }), "New Label");
  await user.click(screen.getByRole("button", { name: "Add a note" }));
  await user.type(screen.getByRole("textbox", { name: /Why this change/ }), "Fix the label");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  const saveBar = screen.getByTestId("details-save-bar");
  const retry = await within(saveBar).findByRole("button", { name: "Retry" });
  expect(within(saveBar).getByRole("status")).toHaveTextContent("Couldn't save. Try again.");
  expect(screen.queryByText(/Application Error/i)).toBeNull();
  expect(screen.getByRole("textbox", { name: /^Label/ })).toHaveValue("New Label");

  fail = false;
  await user.click(retry);
  await waitFor(() => expect(submissions).toHaveLength(2));
  // No comment prompt: the retry carries the note still on the save bar.
  expect(screen.queryByLabelText(/^Comment/)).toBeNull();
  expect(submissions[1]!.body).toEqual(submissions[0]!.body);
  expect(submissions[1]!.body).toEqual(
    expect.objectContaining({ label: "New Label", comment: "Fix the label" }),
  );
  await waitFor(() => expect(within(saveBar).queryByRole("button", { name: "Retry" })).toBeNull());
});
