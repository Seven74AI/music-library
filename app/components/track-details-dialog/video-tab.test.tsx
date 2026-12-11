/**
 * @vitest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { VideoTab } from "./video-tab";

const fetchMock = vi.fn();

class FakeXhr {
  static instances: FakeXhr[] = [];
  url = "";
  body: FormData | null = null;
  status = 0;
  responseText = "";
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.instances.push(this);
  }
  open(_method: string, url: string) {
    this.url = url;
  }
  send(body: FormData) {
    this.body = body;
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  FakeXhr.instances = [];
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});
afterEach(() => vi.unstubAllGlobals());

const STORED = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

function postedTo(url: string) {
  const call = fetchMock.mock.calls.find(([u]) => u === url);
  expect(call).toBeDefined();
  return new URLSearchParams(String((call![1] as RequestInit).body));
}

test("without a video: use the track's own YouTube video, then upload a file with progress", async () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  fetchMock.mockImplementation(() => json({ success: true }));
  render(<VideoTab trackId="t1" videoFile={null} youtubeVideoUrl={STORED} onChanged={onChanged} />);

  expect(screen.getByText("No video")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /remove video/i })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /use this track's youtube video/i }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(postedTo("/resources/tracks/t1/attach-video-youtube").get("url")).toBe(STORED);

  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["v"], "clip.mp4", { type: "video/mp4" }),
  );
  const xhr = FakeXhr.instances.at(-1)!;
  expect(xhr.url).toBe("/api/upload-video");
  expect(xhr.body?.get("trackId")).toBe("t1");
  xhr.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 } as ProgressEvent);
  expect(await screen.findByText(/Uploading video… 50%/)).toBeInTheDocument();
  xhr.respond(200, { success: true });
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
});

test("the own-YouTube button is absent without a usable link; a failed attach shows an alert", async () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  fetchMock.mockImplementation(() => json({ success: false, error: "Track not found" }, 404));
  render(<VideoTab trackId="t1" videoFile={null} youtubeVideoUrl={null} onChanged={onChanged} />);

  expect(
    screen.queryByRole("button", { name: /use this track's youtube video/i }),
  ).not.toBeInTheDocument();

  await user.type(screen.getByLabelText(/youtube url/i), STORED);
  await user.click(screen.getByRole("button", { name: /^attach$/i }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(onChanged).not.toHaveBeenCalled();
  expect(screen.getByLabelText(/youtube url/i)).toHaveValue(STORED);
});

test("with a video: shows its state and removes it through the remove route", async () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  fetchMock.mockImplementation(() => json({ success: true }));
  render(
    <VideoTab
      trackId="t1"
      videoFile={{ fileName: "clip.mp4", fileSize: 2 * 1024 * 1024, format: "mp4" }}
      youtubeVideoUrl={null}
      onChanged={onChanged}
    />,
  );

  expect(screen.getByText(/video attached · MP4 · 2\.0 MB/i)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /remove video/i }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledWith(
    "/resources/tracks/t1/remove-video",
    expect.objectContaining({ method: "POST" }),
  );
});
