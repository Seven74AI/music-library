/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { toast } from "#app/components/ui/use-toast.ts";
import { broadcastCuratorMessage } from "#app/features/curator/sync.client";
import { CoverTab, type CoverTabState } from "./cover-tab.tsx";

vi.mock("#app/components/ui/use-toast.ts", () => ({ toast: vi.fn() }));
// The thumbnail's offline cache is not under test: show which cover it would draw.
vi.mock("#app/components/track-thumbnail", () => ({
  TrackThumbnail: ({
    coverImage,
    alt,
  }: {
    coverImage: { objectKey: string } | null;
    alt: string;
  }) => <div role="img" aria-label={alt} data-object-key={coverImage?.objectKey ?? "generated"} />,
}));
vi.mock("#app/features/curator/sync.client", () => ({ broadcastCuratorMessage: vi.fn() }));
const revalidate = vi.hoisted(() => vi.fn());
vi.mock("react-router", async (orig) => ({
  ...(await orig<typeof import("react-router")>()),
  useRevalidator: () => ({ revalidate, state: "idle" }),
}));

const MB = 1024 * 1024;
const NONE: CoverTabState = {
  hasCover: false,
  coverObjectKey: null,
  width: null,
  height: null,
  format: null,
  ownYoutubeUrl: null,
  attachRunning: false,
  maxBytes: 10 * MB,
};
const ATTACHED: CoverTabState = {
  ...NONE,
  hasCover: true,
  coverObjectKey: "images/tracks/t1/cover/a.jpg",
  width: 1000,
  height: 1000,
  format: "jpeg",
};
const OWN_YT = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

type Deferred = { resolve: (status: number, json: unknown) => void };

/** The server, faked: GET answers `server.state` (or fails), POSTs wait for the test. */
const server = {
  state: NONE as CoverTabState,
  failState: false,
  gets: 0,
  posts: [] as Array<{ fields: Record<string, string> } & Deferred>,
};

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), "http://localhost");
  expect(url.pathname).toBe("/api/tracks/t1/cover");
  if (!init?.method || init.method === "GET") {
    server.gets++;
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
  body: FormData | null = null;
  open = vi.fn((_method: string, url: string) => {
    this.url = url;
  });
  setRequestHeader = vi.fn();
  abort = vi.fn();
  send = vi.fn((body: FormData) => {
    this.body = body;
  });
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

const onCoverChanged = vi.fn();

function renderTab(props: { disabled?: boolean } = {}) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <CoverTab
            trackId="t1"
            title="Midnight City"
            artist="M83"
            onCoverChanged={onCoverChanged}
            {...props}
          />
        ),
      },
    ],
    { initialEntries: ["/"] },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

let queryClient: QueryClient;

function lastToast() {
  return vi.mocked(toast).mock.calls.at(-1)?.[0]?.description;
}

beforeEach(() => {
  server.state = NONE;
  server.failState = false;
  server.gets = 0;
  server.posts = [];
  FakeXhr.all = [];
  fetchMock.mockClear();
  revalidate.mockClear();
  onCoverChanged.mockClear();
  vi.mocked(broadcastCuratorMessage).mockClear();
  queryClient = new QueryClient();
  vi.spyOn(queryClient, "invalidateQueries");
  vi.mocked(toast).mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("no cover: shows the generated cover, and getting it from YouTube attaches and refreshes", async () => {
  const user = userEvent.setup();
  server.state = { ...NONE, ownYoutubeUrl: OWN_YT };
  renderTab();
  expect(screen.getByTestId("cover-tab-skeleton")).toBeInTheDocument();
  expect(await screen.findByText("No cover yet.")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAttribute("data-object-key", "generated");
  expect(screen.getByRole("heading", { name: "Add a cover" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove cover" })).toBeNull();
  expect(screen.getByText("Up to 10 MB.")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Get cover from YouTube" }));
  await waitFor(() => expect(server.posts).toHaveLength(1));
  expect(server.posts[0]!.fields).toEqual({ intent: "attach-own-youtube-cover" });
  expect(screen.getByRole("status")).toHaveTextContent("Getting the cover from YouTube…");
  expect(screen.getByRole("button", { name: "Choose image" })).toBeDisabled();

  server.state = { ...ATTACHED, ownYoutubeUrl: OWN_YT };
  await act(async () => server.posts[0]!.resolve(200, { ok: true, change: "attached" }));
  expect(await screen.findByText("Cover attached")).toBeInTheDocument();
  expect(screen.getByText("JPEG · 1000 × 1000")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAttribute("data-object-key", ATTACHED.coverObjectKey);
  expect(screen.getByRole("heading", { name: "Replace cover" })).toBeInTheDocument();
  expect(lastToast()).toBe("Cover added.");
  // Tells the dialog (it reloads its details: header thumbnail), reloads the route data, the
  // library rows and the other tabs.
  expect(onCoverChanged).toHaveBeenCalledExactlyOnceWith("t1");
  expect(revalidate).toHaveBeenCalledTimes(1);
  expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["user-tracks"] });
  expect(broadcastCuratorMessage).toHaveBeenCalledWith({
    type: "ENTITY_UPDATED",
    entityType: "track",
    entityId: "t1",
  });
});

test("YouTube failures show in their row and leave the cover", async () => {
  const user = userEvent.setup();
  server.state = { ...ATTACHED, ownYoutubeUrl: OWN_YT };
  renderTab();
  const own = await screen.findByRole("button", { name: "Get cover from YouTube" });

  const uploadRow = screen.getByRole("button", { name: "Choose image" }).closest(".rounded-lg")!;
  for (const [status, code] of [
    [502, "youtube_unavailable"],
    [502, "youtube_failed"],
    [409, "attach_running"],
    [403, undefined],
    [500, undefined],
  ] as const) {
    await user.click(own);
    await waitFor(() => expect(server.posts).toHaveLength(1));
    await act(async () => server.posts.shift()!.resolve(status, { ok: false, code }));
    const row = own.closest("div")!;
    expect(await within(row).findByRole("alert")).toBeInTheDocument();
    expect(within(uploadRow as HTMLElement).queryByRole("alert")).toBeNull();
    expect(own).toBeEnabled();
  }
  expect(screen.getByText("Cover attached")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAttribute("data-object-key", ATTACHED.coverObjectKey);
  expect(toast).not.toHaveBeenCalled();
  expect(revalidate).not.toHaveBeenCalled();
  expect(onCoverChanged).not.toHaveBeenCalled();
  expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
  expect(broadcastCuratorMessage).not.toHaveBeenCalled();
});

test("upload: checked first, shows progress, then replaces the cover", async () => {
  const user = userEvent.setup({ applyAccept: false });
  server.state = { ...ATTACHED, maxBytes: 10 };
  renderTab();
  await screen.findByText("Cover attached");
  expect(screen.queryByRole("button", { name: "Get cover from YouTube" })).toBeNull();
  const input = screen.getByTestId("cover-tab-file-input");

  await user.upload(input, new File(["x".repeat(20)], "big.png", { type: "image/png" }));
  const uploadRow = input.closest(".rounded-lg") as HTMLElement;
  expect(within(uploadRow).getByRole("alert")).toBeInTheDocument();
  await user.upload(input, new File(["12345"], "notes.txt", { type: "text/plain" }));
  expect(within(uploadRow).getByRole("alert")).toBeInTheDocument();
  // Both refused before anything is sent.
  expect(FakeXhr.all).toHaveLength(0);

  await user.upload(input, new File(["12345"], "cover.png", { type: "image/png" }));
  const xhr = FakeXhr.all[0]!;
  expect(xhr.url).toBe("/api/tracks/t1/cover-upload");
  expect((xhr.body!.get("coverFile") as File).name).toBe("cover.png");
  expect(screen.queryByRole("alert")).toBeNull();
  act(() => xhr.progress(2, 5));
  expect(screen.getByText("Uploading… 40%")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove cover" })).toBeDisabled();
  act(() => xhr.upload.onload?.());
  expect(screen.getByRole("status")).toHaveTextContent("Processing cover…");

  server.state = { ...ATTACHED, coverObjectKey: "images/tracks/t1/cover/b.jpg" };
  await act(async () => xhr.respond(200, { ok: true, change: "replaced" }));
  await waitFor(() =>
    expect(screen.getByRole("img")).toHaveAttribute(
      "data-object-key",
      "images/tracks/t1/cover/b.jpg",
    ),
  );
  expect(lastToast()).toBe("Cover replaced.");
  expect(onCoverChanged).toHaveBeenCalledExactlyOnceWith("t1");
  expect(revalidate).toHaveBeenCalledTimes(1);

  // A server refusal shows in the upload row.
  await user.upload(input, new File(["12345"], "cover.png", { type: "image/png" }));
  await act(async () => FakeXhr.all[1]!.respond(400, { ok: false, code: "invalid_image" }));
  expect(await within(uploadRow).findByRole("alert")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAttribute(
    "data-object-key",
    "images/tracks/t1/cover/b.jpg",
  );
});

test("remove asks first; Cancel removes nothing; confirming shows the generated cover", async () => {
  const user = userEvent.setup();
  server.state = ATTACHED;
  renderTab();
  await user.click(await screen.findByRole("button", { name: "Remove cover" }));
  const dialog = screen.getByRole("alertdialog", { name: "Remove this cover?" });
  expect(dialog).toHaveTextContent("“Midnight City” will show a generated cover instead.");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(server.posts).toHaveLength(0);

  // A failure is shown under the cover.
  await user.click(screen.getByRole("button", { name: "Remove cover" }));
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove cover" }),
  );
  await waitFor(() => expect(server.posts).toHaveLength(1));
  expect(server.posts[0]!.fields).toEqual({ intent: "remove" });
  await act(async () => server.posts.shift()!.resolve(500, { ok: false }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByText("Cover attached")).toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Remove cover" }));
  await user.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove cover" }),
  );
  await waitFor(() => expect(server.posts).toHaveLength(1));
  server.state = NONE;
  await act(async () =>
    server.posts.shift()!.resolve(200, { ok: true, change: "removed", cover: null }),
  );
  expect(await screen.findByText("No cover yet.")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAttribute("data-object-key", "generated");
  expect(lastToast()).toBe("Cover removed.");
  expect(onCoverChanged).toHaveBeenCalledExactlyOnceWith("t1");
  expect(revalidate).toHaveBeenCalledTimes(1);
});

test("a change that lands after the tab unmounted still tells the dialog and the other tabs", async () => {
  const user = userEvent.setup();
  server.state = { ...NONE, ownYoutubeUrl: OWN_YT };
  const { unmount } = renderTab();
  await user.click(await screen.findByRole("button", { name: "Get cover from YouTube" }));
  await waitFor(() => expect(server.posts).toHaveLength(1));
  unmount();
  await act(async () => server.posts[0]!.resolve(200, { ok: true, change: "attached" }));
  await waitFor(() => expect(onCoverChanged).toHaveBeenCalledExactlyOnceWith("t1"));
  expect(lastToast()).toBe("Cover added.");
  expect(broadcastCuratorMessage).toHaveBeenCalledWith({
    type: "ENTITY_UPDATED",
    entityType: "track",
    entityId: "t1",
  });
});

test("another attach running: everything is disabled and the state is polled until it clears", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  server.state = { ...ATTACHED, ownYoutubeUrl: OWN_YT, attachRunning: true };
  renderTab();
  expect(await screen.findByRole("status")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Get cover from YouTube" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Choose image" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Remove cover" })).toBeDisabled();
  const gets = server.gets;

  server.state = { ...ATTACHED, ownYoutubeUrl: OWN_YT };
  await act(async () => {
    vi.advanceTimersByTime(5000);
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "Remove cover" })).toBeEnabled());
  expect(server.gets).toBe(gets + 1);
});

test("someone else's edit lock disables every change; a failed load offers Try again", async () => {
  const user = userEvent.setup();
  server.state = { ...ATTACHED, ownYoutubeUrl: OWN_YT };
  const { unmount } = renderTab({ disabled: true });
  await screen.findByText("Cover attached");
  for (const name of ["Get cover from YouTube", "Choose image", "Remove cover"]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
  }
  unmount();

  server.failState = true;
  renderTab();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  server.failState = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Cover attached")).toBeInTheDocument();
});
