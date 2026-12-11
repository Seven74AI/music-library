/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { toast } from "#app/components/ui/use-toast.ts";
import { invalidateTrackVideoPresence } from "#app/features/track-video/video-presence.ts";
import { VideoTab, type VideoTabState } from "./video-tab.tsx";

vi.mock("#app/components/ui/use-toast.ts", () => ({ toast: vi.fn() }));
vi.mock("#app/features/track-video/video-presence.ts", () => ({
  invalidateTrackVideoPresence: vi.fn(),
}));

const MB = 1024 * 1024;
const NONE: VideoTabState = {
  hasVideo: false,
  format: null,
  fileSize: null,
  karaokeVersionCount: 0,
  attachRunning: false,
  ownYoutubeUrl: null,
  maxBytes: 500 * MB,
};
const ATTACHED: VideoTabState = { ...NONE, hasVideo: true, format: "mp4", fileSize: 48.2 * MB };

type Deferred = { resolve: (status: number, json: unknown) => void };

/** The server, faked: GET answers `server.state` (or fails), POSTs wait for the test. */
const server = {
  state: NONE as VideoTabState,
  failState: false,
  posts: [] as Array<{ fields: Record<string, string> } & Deferred>,
};

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://localhost");
  expect(url.pathname).toBe("/api/tracks/t1/video");
  if (!init?.method || init.method === "GET") {
    if (server.failState) return new Response("nope", { status: 500 });
    return Response.json(server.state);
  }
  const fields = Object.fromEntries(new URLSearchParams(String(init.body)));
  return new Promise<Response>((resolve) => {
    server.posts.push({
      fields,
      resolve: (status, json) => resolve(Response.json(json, { status })),
    });
  });
});

class FakeXhr {
  static all: FakeXhr[] = [];
  upload: {
    onprogress: ((event: ProgressEvent) => void) | null;
    onload: (() => void) | null;
  } = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 0;
  responseText = "";
  url = "";
  open = vi.fn((_method: string, url: string) => {
    this.url = url;
  });
  setRequestHeader = vi.fn();
  abort = vi.fn();
  send = vi.fn();
  constructor() {
    FakeXhr.all.push(this);
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }
  respond(status: number, json: unknown) {
    this.upload.onload?.();
    this.status = status;
    this.responseText = JSON.stringify(json);
    this.onload?.();
  }
}

function renderTab(props: { disabled?: boolean } = {}) {
  const onUploadingChange = vi.fn();
  const abortUploadRef = { current: null as (() => void) | null };
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <VideoTab
            trackId="t1"
            title="Midnight City"
            onUploadingChange={onUploadingChange}
            abortUploadRef={abortUploadRef}
            {...props}
          />
        ),
      },
    ],
    { initialEntries: ["/"] },
  );
  const { unmount } = render(<RouterProvider router={router} />);
  return { onUploadingChange, abortUploadRef, unmount };
}

function lastToast() {
  return vi.mocked(toast).mock.calls.at(-1)?.[0]?.description;
}

beforeEach(() => {
  server.state = NONE;
  server.failState = false;
  server.posts = [];
  FakeXhr.all = [];
  fetchMock.mockClear();
  vi.mocked(toast).mockClear();
  vi.mocked(invalidateTrackVideoPresence).mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("YouTube link: refused on the field before any request, then fetched, processed and attached in place", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  renderTab();
  expect(screen.getByTestId("video-tab-skeleton")).toBeInTheDocument();
  expect(await screen.findByText("No video yet.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Add a video" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Use this track's YouTube video" })).toBeNull();
  expect(screen.getByText("Up to 500 MB.")).toBeInTheDocument();

  const field = screen.getByLabelText("YouTube link");
  const attach = screen.getByRole("button", { name: "Attach" });
  expect(attach).toBeDisabled();
  await user.type(field, "https://vimeo.com/1");
  await user.click(attach);
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(field).toHaveAccessibleDescription(/YouTube link/);
  expect(server.posts).toHaveLength(0);

  await user.clear(field);
  await user.type(field, "https://youtu.be/dQw4w9WgXcQ");
  await user.click(attach);
  await waitFor(() => expect(server.posts).toHaveLength(1));
  expect(server.posts[0]!.fields).toEqual({
    intent: "attach-youtube",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  expect(screen.getByText("Getting the video from YouTube…")).toBeInTheDocument();
  // No known amount: the bar is indeterminate, not stuck at 0%.
  const working = screen.getByRole("progressbar", { name: "Working" });
  expect(working).toHaveAttribute("data-state", "indeterminate");
  expect(working).not.toHaveAttribute("aria-valuenow");
  // While it runs the other ways are disabled.
  expect(screen.getByRole("button", { name: "Choose file" })).toBeDisabled();
  await act(async () => {
    vi.advanceTimersByTime(2500);
  });
  expect(screen.getByRole("status")).toHaveTextContent("Processing video…");

  server.state = ATTACHED;
  await act(async () => server.posts[0]!.resolve(200, { ok: true, change: "attached" }));
  expect(await screen.findByText("Video attached")).toBeInTheDocument();
  expect(screen.getByText("MP4 · 48.2 MB")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Replace video" })).toBeInTheDocument();
  expect(lastToast()).toBe("Video attached.");
  expect(invalidateTrackVideoPresence).toHaveBeenCalledWith("t1");
  expect(screen.getByLabelText("YouTube link")).toHaveValue("");
});

test("own YouTube video: a failure shows in its row, leaves the video, and the row works again", async () => {
  const user = userEvent.setup();
  server.state = { ...ATTACHED, ownYoutubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" };
  renderTab();
  const own = await screen.findByRole("button", { name: "Use this track's YouTube video" });

  for (const [status, code, says] of [
    [502, "youtube_unavailable", /isn't available/],
    [409, "karaoke_locked", /editing this track's karaoke/],
    [409, "attach_running", /already being attached/],
    [403, undefined, /curator role/],
    [500, undefined, /Couldn't attach the video/],
  ] as const) {
    await user.click(own);
    await waitFor(() => expect(server.posts).toHaveLength(1));
    expect(server.posts[0]!.fields).toEqual({ intent: "attach-own-youtube" });
    await act(async () => server.posts.shift()!.resolve(status, { ok: false, code }));
    const row = own.closest("div")!;
    expect(await within(row).findByRole("alert")).toHaveTextContent(says);
    expect(own).toBeEnabled();
  }
  expect(screen.getByText("Video attached")).toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();
});

test("upload: checked for size first, shows progress, Cancel stops it, then it processes and replaces", async () => {
  const user = userEvent.setup();
  server.state = { ...ATTACHED, maxBytes: 10 };
  const { onUploadingChange, abortUploadRef } = renderTab();
  await screen.findByText("Video attached");
  const input = screen.getByTestId("video-tab-file-input");

  await user.upload(input, new File(["x".repeat(20)], "big.mp4", { type: "video/mp4" }));
  expect(screen.getByRole("alert")).toHaveTextContent("over 10 B");
  expect(FakeXhr.all).toHaveLength(0);

  await user.upload(input, new File(["12345"], "clip.mp4", { type: "video/mp4" }));
  const first = FakeXhr.all[0]!;
  expect(first.url).toBe("/api/tracks/t1/video-upload");
  expect(screen.queryByRole("alert")).toBeNull();
  act(() => first.progress(2, 5));
  expect(screen.getByText("Uploading… 40%")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove video" })).toBeDisabled();
  expect(screen.getByLabelText("YouTube link")).toBeDisabled();
  expect(onUploadingChange).toHaveBeenLastCalledWith(true);

  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(first.abort).toHaveBeenCalled();
  expect(onUploadingChange).toHaveBeenLastCalledWith(false);
  expect(screen.queryByText(/Uploading…/)).toBeNull();
  expect(screen.getByRole("button", { name: "Remove video" })).toBeEnabled();

  // The dialog's Stop upload goes through the same abort.
  await user.upload(input, new File(["12345"], "clip.mp4", { type: "video/mp4" }));
  act(() => abortUploadRef.current?.());
  expect(FakeXhr.all[1]!.abort).toHaveBeenCalled();

  await user.upload(input, new File(["12345"], "clip.mp4", { type: "video/mp4" }));
  const third = FakeXhr.all[2]!;
  act(() => third.upload.onload?.());
  expect(screen.getByRole("status")).toHaveTextContent("Processing video…");
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  expect(onUploadingChange).toHaveBeenLastCalledWith(false);
  await act(async () => third.respond(200, { ok: true, change: "replaced" }));
  await waitFor(() => expect(lastToast()).toBe("Video replaced."));
  expect(toast).toHaveBeenCalledTimes(1);
});

test("remove asks first, warns about karaoke, and Cancel or Escape remove nothing", async () => {
  const user = userEvent.setup();
  server.state = { ...ATTACHED, karaokeVersionCount: 2 };
  renderTab();
  await user.click(await screen.findByRole("button", { name: "Remove video" }));
  let dialog = screen.getByRole("alertdialog", { name: "Remove this video?" });
  expect(dialog).toHaveTextContent("“Midnight City” will have no video.");
  expect(dialog).toHaveTextContent(/karaoke versions will show “No video”/);
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Remove video" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(server.posts).toHaveLength(0);

  await user.click(screen.getByRole("button", { name: "Remove video" }));
  dialog = screen.getByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Remove video" }));
  expect(within(dialog).getByRole("button", { name: "Removing…" })).toBeDisabled();
  expect(server.posts[0]!.fields).toEqual({ intent: "remove" });
  server.state = NONE;
  await act(async () => server.posts[0]!.resolve(200, { ok: true, change: "removed" }));
  expect(await screen.findByText("No video yet.")).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(lastToast()).toBe("Video removed.");
  expect(invalidateTrackVideoPresence).toHaveBeenCalledWith("t1");
});

test("without a karaoke version no warning; a failed remove says so and keeps the video", async () => {
  const user = userEvent.setup();
  server.state = ATTACHED;
  renderTab();
  await user.click(await screen.findByRole("button", { name: "Remove video" }));
  const dialog = screen.getByRole("alertdialog");
  expect(dialog).not.toHaveTextContent(/karaoke/);
  await user.click(within(dialog).getByRole("button", { name: "Remove video" }));
  await act(async () => server.posts[0]!.resolve(500, { ok: false }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn't remove the video/);
  expect(screen.getByText("Video attached")).toBeInTheDocument();
});

test("a failed load offers Try again; another curator's attach or the edit lock disables everything", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  server.failState = true;
  renderTab();
  expect(await screen.findByText("Couldn't load the video details.")).toBeInTheDocument();
  server.failState = false;
  server.state = { ...ATTACHED, attachRunning: true, ownYoutubeUrl: "https://x" };
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("Video attached");
  for (const name of ["Remove video", "Use this track's YouTube video", "Choose file"]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
  }

  // Asked again every 5 s until it clears.
  server.state = { ...ATTACHED, ownYoutubeUrl: "https://x" };
  await act(async () => {
    vi.advanceTimersByTime(5000);
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose file" })).toBeEnabled());
});

test("someone else holding the track's edit lock: nothing can be changed", async () => {
  server.state = ATTACHED;
  renderTab({ disabled: true });
  await screen.findByText("Video attached");
  expect(screen.getByRole("button", { name: "Remove video" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Choose file" })).toBeDisabled();
  expect(screen.getByLabelText("YouTube link")).toBeDisabled();
});

test("once sent, an upload cannot be stopped, and closing the tab still announces its result", async () => {
  const user = userEvent.setup();
  const { abortUploadRef, unmount } = renderTab();
  await screen.findByText("No video yet.");
  await user.upload(
    screen.getByTestId("video-tab-file-input"),
    new File(["12345"], "clip.mp4", { type: "video/mp4" }),
  );
  const xhr = FakeXhr.all[0]!;
  act(() => xhr.upload.onload?.());
  act(() => abortUploadRef.current?.());
  expect(xhr.abort).not.toHaveBeenCalled();
  expect(screen.getByRole("status")).toHaveTextContent("Processing video…");

  // The dialog closes while the server processes it.
  unmount();
  expect(xhr.abort).not.toHaveBeenCalled();
  act(() => xhr.respond(200, { ok: true, change: "attached" }));
  expect(lastToast()).toBe("Video attached.");
  expect(invalidateTrackVideoPresence).toHaveBeenCalledWith("t1");
});
