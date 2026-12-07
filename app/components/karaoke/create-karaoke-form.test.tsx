/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useParams } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CreateKaraokeForm } from "./create-karaoke-form.tsx";

const track = { id: "t1", title: "Song", artist: "Band", lyrics: "stored line 1\nstored line 2" };

const fetchMock = vi.fn();

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

/** XMLHttpRequest stand-in: the test drives progress and the response by hand. */
class FakeXHR {
  static instances: FakeXHR[] = [];
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 0;
  responseText = "";
  url = "";
  body: FormData | null = null;
  open(_method: string, url: string) {
    this.url = url;
  }
  send(body: FormData) {
    this.body = body;
    FakeXHR.instances.push(this);
  }
  progress(loaded: number, total: number) {
    act(() => this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent));
  }
  respond(body: unknown, status = 200) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    act(() => this.onload?.());
  }
}

function EditorStub() {
  const { versionId } = useParams();
  return <p>Editor for {versionId}</p>;
}

function renderForm(overrides: Partial<typeof track> = {}, generationEnabled = true) {
  return render(
    <MemoryRouter initialEntries={["/library/t1/karaoke/new"]}>
      <Routes>
        <Route
          path="/library/:trackId/karaoke/new"
          element={
            <CreateKaraokeForm
              track={{ ...track, ...overrides }}
              generationEnabled={generationEnabled}
            />
          }
        />
        <Route path="/library/:trackId/karaoke/:versionId" element={<EditorStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

const source = (name: RegExp) => screen.getByRole("button", { name });
const lyricsBox = () => screen.getByLabelText(/lyrics text/i);

function lastCreateBody() {
  const calls = fetchMock.mock.calls.filter(([url]) => url === "/resources/karaoke/create");
  const call = calls[calls.length - 1];
  expect(call).toBeDefined();
  return new URLSearchParams(String((call![1] as RequestInit).body));
}

function fetchCalls(url: string) {
  return fetchMock.mock.calls.filter(([u]) => u === url).length;
}

beforeEach(() => {
  fetchMock.mockReset();
  FakeXHR.instances = [];
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
});
afterEach(() => vi.unstubAllGlobals());

test("plain source names and a back link; paste journey sends the text and opens the editor", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v1" }));
  const user = userEvent.setup();
  const { container } = renderForm();

  expect(screen.getByRole("link", { name: /back to song/i })).toHaveAttribute(
    "href",
    "/library/t1",
  );
  for (const name of [
    /paste lyrics/i,
    /use this track's lyrics/i,
    /transcribe from audio/i,
    /find lyrics online/i,
  ])
    expect(source(name)).toBeInTheDocument();
  const pageText = container.textContent ?? "";
  for (const banned of [/whisper/i, /az\/genius/i, /generating draft/i, /\bready\b/i, /\ben\b/])
    expect(pageText).not.toMatch(banned);
  // Touch targets: inputs and language choices grow to 44 px on coarse pointers.
  expect(screen.getByLabelText(/youtube link/i).className).toContain("pointer-coarse:h-11");
  expect(screen.getByLabelText(/french/i).closest("label")!.className).toContain(
    "pointer-coarse:min-h-11",
  );

  expect(screen.getByRole("button", { name: /create karaoke/i })).toBeDisabled();
  await user.click(screen.getByLabelText(/french/i));
  await user.click(source(/paste lyrics/i));
  await user.type(lyricsBox(), "hello world");
  await user.click(screen.getByRole("button", { name: /create karaoke/i }));

  expect(await screen.findByText("Editor for v1")).toBeInTheDocument();
  const body = lastCreateBody();
  expect(body.get("trackId")).toBe("t1");
  expect(body.get("language")).toBe("fr");
  expect(body.get("textSource")).toBe("paste");
  expect(body.get("text")).toBe("hello world");
});

test("typed lyrics are never replaced without asking; source fills and transcription keep the text", async () => {
  fetchMock.mockImplementation((url: string) =>
    url === "/resources/karaoke/fetch-lyrics"
      ? json({ success: true, lyrics: "fetched lyrics" })
      : json({ success: true, versionId: "v2" }),
  );
  const user = userEvent.setup();
  renderForm();

  await user.click(source(/paste lyrics/i));
  await user.type(lyricsBox(), "my own words");

  // Cancel keeps the typed text and the previous source.
  await user.click(source(/use this track's lyrics/i));
  let dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText(/replace your lyrics/i)).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(lyricsBox()).toHaveValue("my own words");
  expect(source(/paste lyrics/i)).toHaveAttribute("aria-pressed", "true");

  // Replace proceeds.
  await user.click(source(/use this track's lyrics/i));
  dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: /replace/i }));
  await waitFor(() => expect(lyricsBox()).toHaveValue("stored line 1\nstored line 2"));

  // Text filled by a source is replaced without asking.
  await user.click(source(/find lyrics online/i));
  await waitFor(() => expect(lyricsBox()).toHaveValue("fetched lyrics"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  const call = fetchMock.mock.calls.find(([u]) => u === "/resources/karaoke/fetch-lyrics")!;
  expect(new URLSearchParams(String((call[1] as RequestInit).body)).get("trackId")).toBe("t1");

  // Transcribe hides the box but keeps the text; Paste brings it back.
  await user.click(source(/transcribe from audio/i));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByLabelText(/lyrics text/i)).toBeNull();
  await user.click(source(/paste lyrics/i));
  expect(lyricsBox()).toHaveValue("fetched lyrics");

  // Transcription sends no text.
  await user.click(source(/transcribe from audio/i));
  await user.click(screen.getByRole("button", { name: /create karaoke/i }));
  await screen.findByText("Editor for v2");
  expect(lastCreateBody().get("textSource")).toBe("whisper");
  expect(lastCreateBody().has("text")).toBe(false);
});

test("a failed online lookup keeps the text and offers Try again and Paste instead", async () => {
  fetchMock.mockImplementation(() => json({ success: false, error: "No lyrics found." }, 404));
  const user = userEvent.setup();
  renderForm();

  await user.click(source(/paste lyrics/i));
  await user.type(lyricsBox(), "keep me");
  await user.click(source(/find lyrics online/i));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: /replace/i }),
  );

  const alert = await screen.findByRole("alert");
  expect(lyricsBox()).toHaveValue("keep me");
  // Try again would replace edited text, so it asks first; Cancel keeps it and fetches nothing.
  await user.click(within(alert).getByRole("button", { name: /try again/i }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: /cancel/i }),
  );
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(fetchCalls("/resources/karaoke/fetch-lyrics")).toBe(1);
  expect(lyricsBox()).toHaveValue("keep me");
  await user.click(within(screen.getByRole("alert")).getByRole("button", { name: /try again/i }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: /replace/i }),
  );
  await waitFor(() => expect(fetchCalls("/resources/karaoke/fetch-lyrics")).toBe(2));

  await user.click(
    within(await screen.findByRole("alert")).getByRole("button", { name: /paste instead/i }),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(source(/paste lyrics/i)).toHaveAttribute("aria-pressed", "true");
  expect(lyricsBox()).toHaveValue("keep me");
});

test("a track without lyrics says why its lyrics source is disabled", () => {
  renderForm({ lyrics: "  " });
  const button = source(/use this track's lyrics/i);
  expect(button).toBeDisabled();
  const reasonId = button.getAttribute("aria-describedby");
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)).toHaveTextContent(/no lyrics/i);
});

test("with generation off, a notice shows and every control is disabled", () => {
  renderForm({}, false);
  expect(screen.getByRole("status")).toHaveTextContent(/cannot be created/i);
  for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
  expect(screen.getByLabelText(/upload video/i)).toBeDisabled();
  expect(screen.getByLabelText(/youtube link/i)).toBeDisabled();
  // The way back stays usable.
  expect(screen.getByRole("link", { name: /back to song/i })).toBeInTheDocument();
});

test("video: upload shows progress then the file with Remove; replacing asks; YouTube attaches and is sent", async () => {
  let finishYoutube: () => void = () => {};
  fetchMock.mockImplementation((url: string) => {
    if (url === "/resources/karaoke/attach-youtube")
      return new Promise((resolve) => {
        finishYoutube = () =>
          resolve(
            new Response(JSON.stringify({ success: true, videoFile: { id: "vf1" } }), {
              headers: { "content-type": "application/json" },
            }),
          );
      });
    return json({ success: true, versionId: "v3" });
  });
  const user = userEvent.setup();
  renderForm();
  expect(
    screen.getByText("Needed to sing. You can add it later in the editor."),
  ).toBeInTheDocument();

  // A failed upload attaches nothing.
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "bad.mp4", { type: "video/mp4" }),
  );
  FakeXHR.instances[0]!.respond({ success: false, error: "File is 999999999 bytes" }, 413);
  const tooBig = await screen.findByRole("alert");
  expect(tooBig).toHaveTextContent(/too big/i);
  expect(tooBig).not.toHaveTextContent(/bytes/);
  expect(screen.queryByRole("button", { name: /remove/i })).toBeNull();

  // Upload with progress.
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "clip.mp4", { type: "video/mp4" }),
  );
  const xhr = FakeXHR.instances[1]!;
  expect(xhr.url).toBe("/api/upload-video");
  expect(xhr.body!.get("trackId")).toBe("t1");
  expect((xhr.body!.get("videoFile") as File).name).toBe("clip.mp4");
  xhr.progress(42, 100);
  expect(screen.getByRole("progressbar")).toBeInTheDocument();
  expect(screen.getByText(/42%/)).toBeInTheDocument();
  xhr.respond({ success: true, videoFile: { id: "vf2" } });
  expect(await screen.findByText("clip.mp4")).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();

  // Attaching again asks; Cancel keeps the current video.
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["y"], "other.mp4", { type: "video/mp4" }),
  );
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText(/replace the video/i)).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(FakeXHR.instances).toHaveLength(2);
  expect(screen.getByText("clip.mp4")).toBeInTheDocument();
  expect(screen.getByLabelText<HTMLInputElement>(/upload video/i).value).toBe("");

  // Remove detaches it.
  await user.click(screen.getByRole("button", { name: /remove clip\.mp4/i }));
  expect(screen.queryByText("clip.mp4")).toBeNull();

  // YouTube: indeterminate progress, then "YouTube video" with Remove.
  await user.type(
    screen.getByLabelText(/youtube link/i),
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  await user.click(screen.getByRole("button", { name: /attach youtube/i }));
  expect(await screen.findByText(/attaching video/i)).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toBeInTheDocument();
  await act(async () => finishYoutube());
  expect(await screen.findByText("YouTube video")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /remove youtube video/i })).toBeInTheDocument();
  const attach = fetchMock.mock.calls.find(([u]) => u === "/resources/karaoke/attach-youtube")!;
  expect(new URLSearchParams(String((attach[1] as RequestInit).body)).get("url")).toBe(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );

  await user.click(source(/transcribe from audio/i));
  await user.click(screen.getByRole("button", { name: /create karaoke/i }));
  await screen.findByText("Editor for v3");
  expect(lastCreateBody().get("videoFileId")).toBe("vf1");
});

test("create errors show as sentences by the field, never as field: message, and the form stays editable", async () => {
  fetchMock.mockImplementationOnce(() =>
    json({ success: false, errors: { text: ["text is required"], mystery: ["bad"] } }, 400),
  );
  fetchMock.mockImplementationOnce(() =>
    json({ success: false, error: "Karaoke cannot be created right now." }, 503),
  );
  const user = userEvent.setup();
  renderForm();
  await user.click(source(/paste lyrics/i));
  await user.type(lyricsBox(), "words");
  await user.click(screen.getByRole("button", { name: /create karaoke/i }));

  await waitFor(() => expect(lyricsBox()).toHaveAttribute("aria-invalid", "true"));
  const textError = document.getElementById(lyricsBox().getAttribute("aria-describedby")!);
  expect(textError?.textContent).toBeTruthy();
  expect(textError?.textContent).not.toMatch(/^text:|text is required/);
  const formAlert = screen.getByRole("alert");
  expect(formAlert.textContent).not.toMatch(/mystery/);

  await user.click(screen.getByRole("button", { name: /create karaoke/i }));
  expect(await screen.findByText(/cannot be created/i)).toBeInTheDocument();
  expect(screen.queryByText(/editor for/i)).toBeNull();
  expect(lyricsBox()).toBeEnabled();
});

test("Create stays disabled after success until the editor opens, so it cannot store twice", async () => {
  let finishCreate: () => void = () => {};
  fetchMock.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishCreate = () =>
          resolve(
            new Response(JSON.stringify({ success: true, versionId: "v9" }), {
              headers: { "content-type": "application/json" },
            }),
          );
      }),
  );
  const user = userEvent.setup();
  renderForm();
  await user.click(source(/transcribe from audio/i));
  await user.click(screen.getByRole("button", { name: /create karaoke/i }));
  expect(screen.getByRole("button", { name: /creating/i })).toBeDisabled();
  await act(async () => finishCreate());
  await screen.findByText("Editor for v9");
  expect(fetchCalls("/resources/karaoke/create")).toBe(1);
});

test("video errors: a rejected link asks for a proper link; an unusable video says so", async () => {
  fetchMock.mockImplementation((_url: string, init: RequestInit) => {
    const url = new URLSearchParams(String(init.body)).get("url");
    return url === "https://example.com/x"
      ? json({ success: false, error: "Only canonical URLs", kind: "invalid_url" }, 400)
      : json({ success: false, error: "File has no video stream", kind: "invalid_media" }, 400);
  });
  const user = userEvent.setup();
  renderForm();
  const link = screen.getByLabelText(/youtube link/i);

  await user.type(link, "https://example.com/x");
  await user.click(screen.getByRole("button", { name: /attach youtube/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/use a youtube link like/i);

  await user.clear(link);
  await user.type(link, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await user.click(screen.getByRole("button", { name: /attach youtube/i }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(/this youtube video cannot be used/i),
  );

  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "notes.mp4", { type: "video/mp4" }),
  );
  FakeXHR.instances[0]!.respond(
    { success: false, error: "File is not a readable video", kind: "invalid_media" },
    400,
  );
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(/this file cannot be used as a video/i),
  );
  expect(screen.queryByText(/couldn't upload/i)).toBeNull();
});

test("a YouTube error that is not about the link does not blame the link", async () => {
  fetchMock.mockImplementation(() =>
    json({ success: false, error: "Service 'yt' not found", kind: "service_not_found" }, 400),
  );
  const user = userEvent.setup();
  renderForm();
  await user.type(
    screen.getByLabelText(/youtube link/i),
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  await user.click(screen.getByRole("button", { name: /attach youtube/i }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(/couldn't attach the youtube video/i);
  expect(alert).not.toHaveTextContent(/use a youtube link/i);
  expect(alert).not.toHaveTextContent(/service/i);
});

test("a partial YouTube link left in the field does not block Create", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v5" }));
  const user = userEvent.setup();
  renderForm();
  await user.type(screen.getByLabelText(/youtube link/i), "youtube.com/watch?v=abc");
  await user.click(source(/transcribe from audio/i));
  await user.click(screen.getByRole("button", { name: /create karaoke/i }));
  await screen.findByText("Editor for v5");
  expect(lastCreateBody().has("videoFileId")).toBe(false);
});
