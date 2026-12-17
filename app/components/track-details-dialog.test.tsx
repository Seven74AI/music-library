/**
 * @vitest-environment jsdom
 */
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { TrackDetailsDialog } from "./track-details-dialog";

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

// The Video tab itself is tested in video-tab.test.tsx; here only its wiring into the dialog.
const videoTab = vi.hoisted(() => ({
  abort: vi.fn(),
  setUploading: (_uploading: boolean) => {},
}));
vi.mock("./track-details-dialog/video-tab", () => ({
  VideoTab: ({
    onUploadingChange,
    abortUploadRef,
    disabled,
  }: {
    onUploadingChange: (uploading: boolean) => void;
    abortUploadRef: { current: (() => void) | null };
    disabled: boolean;
  }) => {
    abortUploadRef.current = videoTab.abort;
    videoTab.setUploading = onUploadingChange;
    return (
      <button type="button" disabled={disabled} onClick={() => onUploadingChange(true)}>
        Start fake upload
      </button>
    );
  },
}));

// The Cover tab itself is tested in cover-tab.test.tsx; here only its wiring into the dialog.
const coverTab = vi.hoisted(() => ({ mounts: 0 }));
vi.mock("./track-details-dialog/cover-tab", async () => {
  const { useEffect } = await import("react");
  function CountMount() {
    useEffect(() => {
      coverTab.mounts += 1;
    }, []);
    return null;
  }
  return {
    CoverTab: ({
      trackId,
      title,
      artist,
      onCoverChanged,
    }: {
      trackId: string;
      title: string;
      artist: string;
      onCoverChanged: (trackId: string) => void;
    }) => (
      <>
        <CountMount />
        <p>
          Cover tab for {trackId}: {title} by {artist}
        </p>
        <button type="button" onClick={() => onCoverChanged(trackId)}>
          Fake cover change
        </button>
        <button type="button" onClick={() => onCoverChanged("other-track")}>
          Fake stale cover change
        </button>
      </>
    ),
  };
});

const mockLoad = vi.fn();
const mockSubmit = vi.fn();
const mockRevalidate = vi.fn();
let fetcherState: "idle" | "loading" = "idle";
let fetcherData:
  | {
      track: unknown;
      isCurator?: boolean;
      notesCount?: number;
      currentUserId?: string;
    }
  | undefined = undefined;

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useFetcher: () => ({
      get state() {
        return fetcherState;
      },
      get data() {
        return fetcherData;
      },
      load: mockLoad,
      submit: mockSubmit,
    }),
    useRevalidator: () => ({ state: "idle", revalidate: mockRevalidate }),
  };
});

beforeEach(() => {
  mockLoad.mockReset();
  mockSubmit.mockReset();
  mockRevalidate.mockReset();
  coverTab.mounts = 0;
  fetcherState = "idle";
  fetcherData = undefined;
});

const curatorTrack = {
  id: "track-1",
  title: "Test Song",
  artist: { id: "artist-1", name: "Test Artist" },
  albumRecord: null,
  duration: 180,
  createdAt: "2025-01-01T00:00:00.000Z",
  releaseDate: null,
  originalDate: null,
  coverImage: null,
  service: { displayName: "YouTube" },
  serviceUrl: null,
  genres: [],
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

function renderDialog(
  open = false,
  props: {
    initialTab?: "details" | "basic" | "extended" | "video" | "cover" | "history" | "notes";
    initialDraft?: Record<string, unknown> | null;
  } = {},
) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <TrackDetailsDialog trackId="track-1" open={open} onOpenChange={vi.fn()} {...props} />
        ),
      },
    ],
    { initialEntries: ["/"] },
  );

  return render(<RouterProvider router={router} />);
}

test("does not fetch when closed", () => {
  renderDialog(false);
  expect(mockLoad).not.toHaveBeenCalled();
});

test("fetches track details when opened", () => {
  renderDialog(true);
  expect(mockLoad).toHaveBeenCalledWith("/resources/track-details?trackId=track-1");
});

test("stacks the dialog above the now-playing sheet", () => {
  renderDialog(true);

  const dialog = screen.getByRole("dialog");
  expect(dialog.className).toMatch(/\bz-\[80\]/);
  expect(dialog.className).not.toMatch(/\bz-53\b/);

  const overlay = document.querySelector("[data-testid='track-details-overlay']");
  expect(overlay).toBeTruthy();
  expect(overlay?.className).toMatch(/\bz-\[80\]/);
  expect(overlay?.className).not.toMatch(/\bz-53\b/);
});

test("shows a skeleton, not a spinner, while fetching", () => {
  fetcherState = "loading";
  renderDialog(true);

  const skeleton = screen.getByRole("status", { name: "Loading track" });
  expect(skeleton.getAttribute("aria-busy")).toBe("true");
  expect(skeleton.querySelectorAll(".skeleton-shimmer").length).toBeGreaterThan(0);
  expect(document.querySelector(".animate-spin")).toBeNull();
  // Nothing in the skeleton takes focus.
  expect(skeleton.querySelector("button, a, input, [tabindex]")).toBeNull();
});

test("shows track details when loaded", () => {
  fetcherData = {
    track: {
      id: "track-1",
      title: "Test Song",
      artist: { id: "artist-1", name: "Test Artist" },
      duration: 180,
      createdAt: "2025-01-01T00:00:00.000Z",
      releaseDate: "2009-10-25T06:57:33.000Z",
      originalDate: null,
      coverImage: { objectKey: "covers/test.jpg" },
      service: { displayName: "YouTube" },
      serviceUrl: "https://youtube.com/watch?v=abc",
      genres: [],
      albumRecord: null,
    },
  };

  renderDialog(true);

  expect(screen.getByText("Test Song")).toBeDefined();
  expect(screen.getByText("Test Artist")).toBeDefined();
  // Duration is formatted
  expect(screen.getByText("Duration: 3:00")).toBeDefined();
  expect(screen.getByText("Source: YouTube")).toBeDefined();
  expect(
    screen.getByText(`Date added: ${new Date("2009-10-25T06:57:33.000Z").toLocaleDateString()}`),
  ).toBeDefined();
});

test("shows Open on YouTube button when serviceUrl is present", () => {
  fetcherData = {
    track: {
      id: "track-1",
      title: "Test",
      artist: { id: "a", name: "A" },
      duration: null,
      createdAt: "2025-01-01T00:00:00.000Z",
      coverImage: null,
      service: null,
      serviceUrl: "https://youtube.com/watch?v=abc",
      genres: [],
      albumRecord: null,
    },
  };

  renderDialog(true);

  expect(screen.getByText("Open on YouTube")).toBeDefined();
});

test("opens the notes tab for curators when initialTab is notes", () => {
  fetcherData = {
    track: curatorTrack,
    isCurator: true,
    notesCount: 2,
    currentUserId: "user-1",
  };

  renderDialog(true, { initialTab: "notes" });

  expect(screen.getByRole("tab", { name: /notes/i }).getAttribute("data-state")).toBe("active");
  expect(screen.getByText("Add a note")).toBeDefined();
});

test("curators start on Details, and the old Basic and Extended tabs open Details with their draft", () => {
  fetcherData = {
    track: curatorTrack,
    isCurator: true,
    notesCount: 2,
    currentUserId: "user-1",
  };

  const { unmount } = renderDialog(true);
  expect(screen.getByRole("tab", { name: "Details" }).getAttribute("data-state")).toBe("active");
  unmount();

  for (const initialTab of ["basic", "extended"] as const) {
    const view = renderDialog(true, { initialTab, initialDraft: { label: "Draft Label" } });
    expect(screen.getByRole("tab", { name: "Details" }).getAttribute("data-state")).toBe("active");
    expect(screen.getByRole("textbox", { name: /^Label changed/ })).toHaveValue("Draft Label");
    view.unmount();
  }
});

test("the save bar sits outside the scrolling form, and Details edits survive a tab switch", async () => {
  const user = userEvent.setup();
  fetcherData = curatorPayload("track-1", "Test Song", "Test Artist");
  renderDialog(true);

  const dialog = screen.getByRole("dialog");
  expect(dialog.className).toContain("flex-col");
  expect(dialog.className).toContain("overflow-hidden");
  const saveBar = screen.getByTestId("details-save-bar");
  const scroller = screen.getByRole("heading", { name: "Essentials" }).closest(".overflow-y-auto");
  expect(scroller).not.toBeNull();
  expect(scroller!.contains(saveBar)).toBe(false);

  await user.type(screen.getByRole("textbox", { name: /^Label/ }), "Fresh Label");
  await user.click(screen.getByRole("tab", { name: "History" }));
  await user.click(screen.getByRole("tab", { name: "Details" }));
  expect(screen.getByRole("textbox", { name: /^Label changed/ })).toHaveValue("Fresh Label");
  expect(within(saveBar).getByRole("status")).toHaveTextContent("1 unsaved change");
});

function curatorPayload(id: string, title: string, artistName: string) {
  return {
    track: {
      ...curatorTrack,
      id,
      title,
      artist: { id: `artist-${id}`, name: artistName },
    },
    isCurator: true,
    notesCount: 0,
    currentUserId: "user-1",
  };
}

test("loads the next track instead of keeping the previous track in the editor", async () => {
  fetcherData = curatorPayload("track-1", "First Title", "First Artist");
  let updateTrackId = (_trackId: string) => {};
  let refresh = () => {};

  function Harness() {
    const [trackId, setTrackId] = useState("track-1");
    const [, bump] = useState(0);
    updateTrackId = setTrackId;
    refresh = () => bump((count) => count + 1);
    return <TrackDetailsDialog trackId={trackId} open onOpenChange={vi.fn()} />;
  }

  const router = createMemoryRouter([{ path: "/", element: <Harness /> }], {
    initialEntries: ["/"],
  });
  render(<RouterProvider router={router} />);

  expect(screen.getByDisplayValue("First Title")).toBeDefined();
  expect(screen.getByDisplayValue("First Artist")).toBeDefined();
  expect(mockLoad).not.toHaveBeenCalled();

  await act(async () => {
    updateTrackId("track-2");
  });

  expect(mockLoad).toHaveBeenCalledWith("/resources/track-details?trackId=track-2");
  expect(screen.queryByText("First Title")).toBeNull();
  expect(screen.queryByDisplayValue("First Title")).toBeNull();
  expect(screen.queryByDisplayValue("First Artist")).toBeNull();

  fetcherData = curatorPayload("track-2", "Second Title", "Second Artist");
  await act(async () => {
    refresh();
  });

  expect(screen.getByDisplayValue("Second Title")).toBeDefined();
  expect(screen.getByDisplayValue("Second Artist")).toBeDefined();
});

test("does not show YouTube button when serviceUrl is null", () => {
  fetcherData = {
    track: {
      id: "track-1",
      title: "Test",
      artist: { id: "a", name: "A" },
      duration: null,
      createdAt: "2025-01-01T00:00:00.000Z",
      coverImage: null,
      service: null,
      serviceUrl: null,
      genres: [],
      albumRecord: null,
    },
  };

  renderDialog(true);

  expect(screen.queryByText("Open on YouTube")).toBeNull();
});

test("curators get a Video tab third; closing during an upload asks first and Stop upload aborts it", async () => {
  const user = userEvent.setup();
  videoTab.abort.mockReset();
  fetcherData = curatorPayload("track-1", "Test Song", "Test Artist");
  const onOpenChange = vi.fn();
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={onOpenChange} />,
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);

  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "Details",
    "Video",
    "Cover",
    "History",
    "Notes",
  ]);
  await user.click(screen.getByRole("tab", { name: "Video" }));
  await user.click(screen.getByRole("button", { name: "Start fake upload" }));

  // The upload survives a tab switch: the Video tab stays mounted, only hidden.
  await user.click(screen.getByRole("tab", { name: "History" }));
  expect(screen.getByText("Start fake upload")).toBeInTheDocument();

  await user.keyboard("{Escape}");
  const confirm = await screen.findByRole("alertdialog", { name: "Stop uploading?" });
  expect(within(confirm).getByRole("button", { name: "Keep uploading" })).toHaveFocus();
  await user.click(within(confirm).getByRole("button", { name: "Keep uploading" }));
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(videoTab.abort).not.toHaveBeenCalled();

  // The file finishes sending while the question is open: it can no longer be stopped.
  await user.keyboard("{Escape}");
  await screen.findByRole("alertdialog", { name: "Stop uploading?" });
  act(() => videoTab.setUploading(false));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  act(() => videoTab.setUploading(true));

  await user.keyboard("{Escape}");
  const again = await screen.findByRole("alertdialog", { name: "Stop uploading?" });
  await user.click(within(again).getByRole("button", { name: "Stop upload" }));
  expect(videoTab.abort).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

function renderEditor() {
  fetcherData = curatorPayload("track-1", "Test Song", "Test Artist");
  const onOpenChange = vi.fn();
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackDetailsDialog trackId="track-1" open onOpenChange={onOpenChange} />,
      },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
  return { onOpenChange };
}

test("closing with no unsaved changes closes at once, without asking", async () => {
  const user = userEvent.setup();
  const { onOpenChange } = renderEditor();

  await user.keyboard("{Escape}");
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("closing with unsaved changes asks first; Keep editing keeps the edits and the editor", async () => {
  const user = userEvent.setup();
  const { onOpenChange } = renderEditor();

  const title = screen.getByRole("textbox", { name: /^Title/ });
  await user.clear(title);
  await user.type(title, "New Title");
  await user.type(screen.getByRole("spinbutton", { name: /^BPM/ }), "120");
  await user.type(screen.getByRole("textbox", { name: /^Label/ }), "New Label");

  await user.keyboard("{Escape}");
  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  expect(prompt).toHaveTextContent(
    "You changed the title, label and BPM of “Test Song”. They aren't saved yet.",
  );
  expect(
    within(prompt)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Save changes", "Discard changes", "Keep editing"]);
  expect(within(prompt).getByRole("button", { name: "Keep editing" })).toHaveFocus();

  await user.click(within(prompt).getByRole("button", { name: "Keep editing" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: /^Label changed/ })).toHaveValue("New Label");
  expect(mockSubmit).not.toHaveBeenCalled();
});

test("Discard changes in the close prompt drops the edits and closes the editor", async () => {
  const user = userEvent.setup();
  const { onOpenChange } = renderEditor();

  await user.type(screen.getByRole("textbox", { name: /^Label/ }), "New Label");
  await user.click(screen.getByRole("button", { name: "Close" }));
  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  expect(prompt).toHaveTextContent("You changed the label of “Test Song”.");

  await user.click(within(prompt).getByRole("button", { name: "Discard changes" }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: /^Label/ })).toHaveValue("");
});

test("Save changes in the close prompt checks the fields like the save bar and stays open when one is invalid", async () => {
  const user = userEvent.setup();
  const { onOpenChange } = renderEditor();

  await user.clear(screen.getByRole("textbox", { name: /^Title/ }));
  await user.keyboard("{Escape}");
  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  await user.click(within(prompt).getByRole("button", { name: "Save changes" }));

  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByText("Add a title.")).toBeInTheDocument();
  await vi.waitFor(() => expect(screen.getByRole("textbox", { name: /^Title/ })).toHaveFocus());
});

test("Save changes in the close prompt sends the edit and does not close before it lands", async () => {
  const user = userEvent.setup();
  const { onOpenChange } = renderEditor();

  await user.type(screen.getByRole("textbox", { name: /^Label/ }), "New Label");
  await user.keyboard("{Escape}");
  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  await user.click(within(prompt).getByRole("button", { name: "Save changes" }));

  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit.mock.calls[0]![0]).toEqual(expect.objectContaining({ label: "New Label" }));
  expect(mockSubmit.mock.calls[0]![0]).not.toHaveProperty("comment");
  expect(onOpenChange).not.toHaveBeenCalled();
  // No second dialog for a history comment.
  expect(screen.queryByRole("dialog", { name: /comment/i })).toBeNull();
});

test("Save changes in a prompt opened from another tab shows Details and focuses the invalid field", async () => {
  const user = userEvent.setup();
  const { onOpenChange } = renderEditor();

  await user.clear(screen.getByRole("textbox", { name: /^Title/ }));
  await user.click(screen.getByRole("tab", { name: "History" }));
  await user.keyboard("{Escape}");
  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  await user.click(within(prompt).getByRole("button", { name: "Save changes" }));

  expect(mockSubmit).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByRole("tab", { name: "Details" })).toHaveAttribute("data-state", "active");
  await vi.waitFor(() => expect(screen.getByRole("textbox", { name: /^Title/ })).toHaveFocus());
});

test("a note left when every field is changed back is not sent with a later change", async () => {
  const user = userEvent.setup();
  renderEditor();

  const label = screen.getByRole("textbox", { name: /^Label/ });
  await user.type(label, "New Label");
  await user.click(screen.getByRole("button", { name: "Add a note" }));
  await user.type(screen.getByRole("textbox", { name: /Why this change/ }), "Old reason");
  await user.clear(label);
  expect(screen.queryByRole("textbox", { name: /Why this change/ })).toBeNull();

  await user.type(label, "Other Label");
  expect(screen.queryByRole("textbox", { name: /Why this change/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit.mock.calls[0]![0]).toEqual(expect.objectContaining({ label: "Other Label" }));
  expect(mockSubmit.mock.calls[0]![0]).not.toHaveProperty("comment");
});

test("closing during an upload with unsaved changes asks to stop the upload first, then to save", async () => {
  const user = userEvent.setup();
  videoTab.abort.mockReset();
  const { onOpenChange } = renderEditor();

  await user.type(screen.getByRole("textbox", { name: /^Label/ }), "New Label");
  await user.click(screen.getByRole("tab", { name: "Video" }));
  await user.click(screen.getByRole("button", { name: "Start fake upload" }));

  await user.keyboard("{Escape}");
  const stop = await screen.findByRole("alertdialog", { name: "Stop uploading?" });
  expect(screen.queryByRole("alertdialog", { name: "Save your changes?" })).toBeNull();
  await user.click(within(stop).getByRole("button", { name: "Stop upload" }));
  expect(videoTab.abort).toHaveBeenCalledTimes(1);

  const prompt = await screen.findByRole("alertdialog", { name: "Save your changes?" });
  expect(onOpenChange).not.toHaveBeenCalled();
  await user.click(within(prompt).getByRole("button", { name: "Discard changes" }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("the skeleton and the curator editor are the phone sheet; the listener panel stays the centred dialog", () => {
  fetcherState = "loading";
  const { unmount } = renderDialog(true);
  expect(screen.getByRole("dialog").classList.contains("track-editor-sheet")).toBe(true);
  expect(screen.getByTestId("track-editor-handle")).toBeDefined();
  unmount();

  fetcherState = "idle";
  fetcherData = curatorPayload("track-1", "Test Song", "Test Artist");
  const curator = renderDialog(true);
  expect(screen.getByRole("dialog").classList.contains("track-editor-sheet")).toBe(true);
  curator.unmount();

  fetcherData = { ...curatorPayload("track-1", "Test Song", "Test Artist"), isCurator: false };
  renderDialog(true);
  const dialog = screen.getByRole("dialog");
  expect(dialog.classList.contains("track-editor-sheet")).toBe(false);
  expect(screen.queryByTestId("track-editor-handle")).toBeNull();
  expect(
    screen.getByTestId("track-details-overlay").classList.contains("track-editor-backdrop"),
  ).toBe(false);
});

test("listeners never see a Video tab", () => {
  fetcherData = { ...curatorPayload("track-1", "Test Song", "Test Artist"), isCurator: false };
  renderDialog(true, { initialTab: "video" });
  expect(screen.queryByRole("tab", { name: "Video" })).toBeNull();
  expect(screen.queryByText("Start fake upload")).toBeNull();
});

test("curators can open the Cover tab directly; listeners never see it", () => {
  fetcherData = curatorPayload("track-1", "Test Song", "Test Artist");
  const { unmount } = renderDialog(true, { initialTab: "cover" });
  expect(screen.getByRole("tab", { name: "Cover" })).toHaveAttribute("data-state", "active");
  expect(screen.getByText("Cover tab for track-1: Test Song by Test Artist")).toBeInTheDocument();
  // Kept mounted (hidden) on a tab switch, so a running upload's result is not lost.
  act(() => screen.getByRole("tab", { name: "History" }).focus());
  fireEvent.mouseDown(screen.getByRole("tab", { name: "History" }));
  expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute("data-state", "active");
  expect(screen.getByText(/Cover tab for track-1/)).toBeInTheDocument();
  unmount();

  fetcherData = { ...curatorPayload("track-1", "Test Song", "Test Artist"), isCurator: false };
  renderDialog(true, { initialTab: "cover" });
  expect(screen.queryByRole("tab", { name: "Cover" })).toBeNull();
  expect(screen.queryByText(/Cover tab for/)).toBeNull();
});

test("a cover change reloads the dialog's details so the header thumbnail shows it", async () => {
  const user = userEvent.setup();
  fetcherData = curatorPayload("track-1", "Test Song", "Test Artist");
  renderDialog(true, { initialTab: "cover" });
  mockLoad.mockClear();

  await user.click(screen.getByRole("button", { name: "Fake cover change" }));
  expect(mockLoad).toHaveBeenCalledExactlyOnceWith("/resources/track-details?trackId=track-1");

  // A change for a track the dialog no longer shows does not load it into the header.
  mockLoad.mockClear();
  await user.click(screen.getByRole("button", { name: "Fake stale cover change" }));
  expect(mockLoad).not.toHaveBeenCalled();
});

test("restoring a cover row refreshes the library rows and route data and reloads the Cover tab", () => {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const details = curatorPayload("track-1", "Test Song", "Test Artist");
  fetcherData = details;
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <TrackDetailsDialog trackId="track-1" open onOpenChange={vi.fn()} initialTab="cover" />
        ),
      },
    ],
    { initialEntries: ["/"] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(coverTab.mounts).toBe(1);

  // The mocked fetchers share one payload, so a restore result rides on the details one; a tab
  // switch re-renders the dialog so its effects see it.
  const restoreAndRerender = (edit: { id: string; coverChange: string | null }, tab: string) => {
    fetcherData = { ...details, edit } as never;
    act(() => screen.getByRole("tab", { name: tab }).focus());
    fireEvent.mouseDown(screen.getByRole("tab", { name: tab }));
  };

  restoreAndRerender({ id: "edit-1", coverChange: null }, "History");
  expect(mockRevalidate).not.toHaveBeenCalled();
  expect(invalidate).not.toHaveBeenCalled();
  expect(coverTab.mounts).toBe(1);

  restoreAndRerender({ id: "edit-2", coverChange: "replaced" }, "Cover");
  expect(mockRevalidate).toHaveBeenCalledTimes(1);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["user-tracks"] });
  expect(screen.getByText(/Cover tab for track-1/)).toBeInTheDocument();
  expect(coverTab.mounts).toBe(2);
});

const rowTrack = {
  title: "Offline Song",
  artist: { name: "Offline Artist" },
  duration: 245,
  album: { name: "Offline Album" },
};

function renderDialogWithFallback() {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <TrackDetailsDialog
            trackId="track-1"
            open
            onOpenChange={vi.fn()}
            fallbackTrack={rowTrack}
          />
        ),
      },
    ],
    { initialEntries: ["/"] },
  );
  return render(<RouterProvider router={router} />);
}

test("offline: shows the row's artist, album and duration without loading", () => {
  const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  try {
    renderDialogWithFallback();
    const dialog = screen.getByRole("dialog");
    expect(mockLoad).not.toHaveBeenCalled();
    expect(within(dialog).getByText("Artist: Offline Artist")).toBeDefined();
    expect(within(dialog).getByText("Album: Offline Album")).toBeDefined();
    expect(within(dialog).getByText("Duration: 4:05")).toBeDefined();
    expect(within(dialog).queryByRole("tab")).toBeNull();
    // The offline fallback stays the centred dialog, not the phone sheet.
    expect(dialog.classList.contains("track-editor-sheet")).toBe(false);
    expect(screen.queryByTestId("track-editor-handle")).toBeNull();
  } finally {
    onLine.mockRestore();
  }
});

test("a failed details load shows the row's fields instead of spinning", () => {
  let rerenderDialog = () => {};
  function Harness() {
    const [, setTick] = useState(0);
    rerenderDialog = () => setTick((tick) => tick + 1);
    return (
      <TrackDetailsDialog trackId="track-1" open onOpenChange={vi.fn()} fallbackTrack={rowTrack} />
    );
  }
  const router = createMemoryRouter([{ path: "/", element: <Harness /> }], {
    initialEntries: ["/"],
  });
  render(<RouterProvider router={router} />);
  expect(mockLoad).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status", { name: "Loading track" })).toBeDefined();

  // The load runs, then settles with no details: the request failed.
  fetcherState = "loading";
  act(() => rerenderDialog());
  fetcherState = "idle";
  act(() => rerenderDialog());

  const dialog = screen.getByRole("dialog");
  expect(screen.queryByRole("status", { name: "Loading track" })).toBeNull();
  expect(within(dialog).queryByText("Couldn't load this track.")).toBeNull();
  expect(within(dialog).getByText("Artist: Offline Artist")).toBeDefined();
  expect(within(dialog).getByText("Duration: 4:05")).toBeDefined();
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

test("a failed details load with no row to fall back on offers Retry", async () => {
  const user = userEvent.setup();
  let rerenderDialog = () => {};
  function Harness() {
    const [, setTick] = useState(0);
    rerenderDialog = () => setTick((tick) => tick + 1);
    return <TrackDetailsDialog trackId="track-1" open onOpenChange={vi.fn()} />;
  }
  const router = createMemoryRouter([{ path: "/", element: <Harness /> }], {
    initialEntries: ["/"],
  });
  render(<RouterProvider router={router} />);
  expect(mockLoad).toHaveBeenCalledTimes(1);

  fetcherState = "loading";
  act(() => rerenderDialog());
  fetcherState = "idle";
  act(() => rerenderDialog());

  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Couldn't load this track.")).toBeDefined();
  expect(within(dialog).queryByText("Unable to load track details")).toBeNull();

  await user.click(within(dialog).getByRole("button", { name: "Retry" }));
  expect(mockLoad).toHaveBeenCalledTimes(2);
  expect(mockLoad).toHaveBeenLastCalledWith("/resources/track-details?trackId=track-1");
  // The skeleton shows again while the retry runs.
  expect(screen.getByRole("status", { name: "Loading track" })).toBeDefined();
  expect(within(dialog).queryByText("Couldn't load this track.")).toBeNull();

  // The retry fails too: the error and Retry come back.
  fetcherState = "loading";
  act(() => rerenderDialog());
  fetcherState = "idle";
  act(() => rerenderDialog());
  expect(within(dialog).getByText("Couldn't load this track.")).toBeDefined();
  expect(mockLoad).toHaveBeenCalledTimes(2);
});
