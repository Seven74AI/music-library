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

/** Minimal XMLHttpRequest stand-in; tests drive progress and completion by hand. */
class FakeXhr {
  static instances: FakeXhr[] = [];
  method = "";
  url = "";
  body: FormData | null = null;
  status = 0;
  responseText = "";
  aborted = false;
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.instances.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

function lastXhr() {
  const xhr = FakeXhr.instances.at(-1);
  expect(xhr).toBeDefined();
  return xhr!;
}

function EditorStub() {
  const { trackId, versionId } = useParams();
  return (
    <p>
      Editor {trackId}/{versionId}
    </p>
  );
}

function renderForm(
  overrides: Partial<typeof track> = {},
  props: { generationEnabled?: boolean } = {},
) {
  return render(
    <MemoryRouter initialEntries={["/library/t1/karaoke/new"]}>
      <Routes>
        <Route
          path="/library/:trackId/karaoke/new"
          element={<CreateKaraokeForm track={{ ...track, ...overrides }} {...props} />}
        />
        <Route path="/library/:trackId/karaoke/:versionId" element={<EditorStub />} />
      </Routes>
    </MemoryRouter>,
  );
}

function lastCreateBody() {
  const call = fetchMock.mock.calls.find(([url]) => url === "/resources/karaoke/create");
  expect(call).toBeDefined();
  return new URLSearchParams(String((call![1] as RequestInit).body));
}

const source = (name: RegExp | string) => screen.getByRole("button", { name });
const createButton = () => screen.getByRole("button", { name: /create karaoke/i });

beforeEach(() => {
  fetchMock.mockReset();
  FakeXhr.instances = [];
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});
afterEach(() => vi.unstubAllGlobals());

test("paste source: submits typed text with default language en and opens the editor", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v1" }));
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Paste lyrics"));
  await user.type(screen.getByLabelText(/lyrics text/i), "hello world");
  await user.click(createButton());

  expect(await screen.findByText("Editor t1/v1")).toBeInTheDocument();
  const body = lastCreateBody();
  expect(body.get("trackId")).toBe("t1");
  expect(body.get("language")).toBe("en");
  expect(body.get("textSource")).toBe("paste");
  expect(body.get("text")).toBe("hello world");
});

test("selecting French is sent as language fr", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v1" }));
  const user = userEvent.setup();
  renderForm();
  await user.click(screen.getByLabelText(/french/i));
  await user.click(source("Paste lyrics"));
  await user.type(screen.getByLabelText(/lyrics text/i), "bonjour");
  await user.click(createButton());
  await screen.findByText("Editor t1/v1");
  expect(lastCreateBody().get("language")).toBe("fr");
});

test("source buttons use plain names, not tool names", () => {
  renderForm();
  for (const name of [
    "Paste lyrics",
    "Use this track's lyrics",
    "Transcribe from audio",
    "Find lyrics online",
  ]) {
    expect(source(name)).toBeInTheDocument();
  }
  expect(screen.queryByText(/whisper/i)).toBeNull();
  expect(screen.queryByText(/az\/genius/i)).toBeNull();
  expect(screen.queryByText(/^en$/)).toBeNull();
});

test("track lyrics source prefills textarea from Track.lyrics", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v1" }));
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Use this track's lyrics"));
  expect(screen.getByLabelText(/lyrics text/i)).toHaveValue("stored line 1\nstored line 2");
  await user.click(createButton());
  await screen.findByText("Editor t1/v1");
  const body = lastCreateBody();
  expect(body.get("textSource")).toBe("track-lyrics");
  expect(body.get("text")).toBe("stored line 1\nstored line 2");
});

test("track lyrics source is disabled and says why when the track has no lyrics", () => {
  renderForm({ lyrics: null as never });
  const button = source("Use this track's lyrics");
  expect(button).toBeDisabled();
  expect(button).toHaveAccessibleDescription("This track has no lyrics.");
});

test("transcribe source hides textarea and submits no text", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v1" }));
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Transcribe from audio"));
  expect(screen.queryByLabelText(/lyrics text/i)).toBeNull();
  await user.click(createButton());
  await screen.findByText("Editor t1/v1");
  const body = lastCreateBody();
  expect(body.get("textSource")).toBe("whisper");
  expect(body.has("text")).toBe(false);
});

test("find lyrics online calls fetch-lyrics and prefills textarea", async () => {
  fetchMock.mockImplementation((url: string) =>
    url === "/resources/karaoke/fetch-lyrics"
      ? json({ success: true, lyrics: "fetched lyrics" })
      : json({ success: true, versionId: "v1" }),
  );
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Find lyrics online"));
  await waitFor(() => expect(screen.getByLabelText(/lyrics text/i)).toHaveValue("fetched lyrics"));
  const call = fetchMock.mock.calls.find(([u]) => u === "/resources/karaoke/fetch-lyrics")!;
  expect(new URLSearchParams(String((call[1] as RequestInit).body)).get("trackId")).toBe("t1");
  await user.click(createButton());
  await screen.findByText("Editor t1/v1");
  expect(lastCreateBody().get("textSource")).toBe("az-genius");
});

test("lyrics search failure offers Try again and Paste instead, keeping the text", async () => {
  let attempts = 0;
  fetchMock.mockImplementation(() => {
    attempts += 1;
    return attempts === 1
      ? json({ success: false, error: "No lyrics found for this track." }, 404)
      : json({ success: true, lyrics: "second try" });
  });
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Paste lyrics"));
  await user.type(screen.getByLabelText(/lyrics text/i), "mine");
  // Typed text + replacing source asks first.
  await user.click(source("Find lyrics online"));
  await user.click(await screen.findByRole("button", { name: "Replace" }));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("No lyrics found for this track.");
  expect(screen.getByLabelText(/lyrics text/i)).toHaveValue("mine");

  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  // Text is still typed by the user, so Try again also asks before replacing.
  await user.click(await screen.findByRole("button", { name: "Replace" }));
  await waitFor(() => expect(screen.getByLabelText(/lyrics text/i)).toHaveValue("second try"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(attempts).toBe(2);
});

test("Paste instead selects Paste lyrics and clears the alert", async () => {
  fetchMock.mockImplementation(() => Promise.reject(new TypeError("offline")));
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Find lyrics online"));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Couldn't find lyrics online.");
  await user.click(within(alert).getByRole("button", { name: "Paste instead" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(source("Paste lyrics")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText(/lyrics text/i)).toBeInTheDocument();
});

test("replace guard: Cancel keeps typed text and the previous source", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Paste lyrics"));
  await user.type(screen.getByLabelText(/lyrics text/i), "my words");
  await user.click(source("Use this track's lyrics"));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText("Replace your lyrics?")).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByLabelText(/lyrics text/i)).toHaveValue("my words");
  expect(source("Paste lyrics")).toHaveAttribute("aria-pressed", "true");
});

test("replace guard: Replace fills the new source", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Paste lyrics"));
  await user.type(screen.getByLabelText(/lyrics text/i), "my words");
  await user.click(source("Transcribe from audio"));
  await user.click(await screen.findByRole("button", { name: "Replace" }));
  expect(source("Transcribe from audio")).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByLabelText(/lyrics text/i)).toBeNull();
});

test("replace guard: no dialog when text is untouched; Paste lyrics never asks", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Use this track's lyrics"));
  await user.click(source("Transcribe from audio"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await user.click(source("Paste lyrics"));
  await user.type(screen.getByLabelText(/lyrics text/i), "typed");
  await user.click(source("Paste lyrics"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByLabelText(/lyrics text/i)).toHaveValue("typed");
});

test("YouTube attach shows progress, then the video with Remove; id is sent on create", async () => {
  let resolveAttach: (r: Response) => void = () => {};
  fetchMock.mockImplementation((url: string) => {
    if (url === "/resources/karaoke/attach-youtube")
      return new Promise<Response>((r) => {
        resolveAttach = r;
      });
    return json({ success: true, versionId: "v1" });
  });
  const user = userEvent.setup();
  renderForm();
  await user.type(
    screen.getByLabelText(/youtube url/i),
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  await user.click(screen.getByRole("button", { name: /attach youtube/i }));
  expect(screen.getByRole("status")).toHaveTextContent("Attaching video…");
  expect(screen.getByRole("progressbar", { name: "Attaching video" })).toBeInTheDocument();
  await act(async () => {
    resolveAttach(
      new Response(JSON.stringify({ success: true, videoFile: { id: "vf1" } }), { status: 200 }),
    );
  });
  expect(await screen.findByText("YouTube video")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  const attach = fetchMock.mock.calls.find(([u]) => u === "/resources/karaoke/attach-youtube")!;
  const attachBody = new URLSearchParams(String((attach[1] as RequestInit).body));
  expect(attachBody.get("trackId")).toBe("t1");
  expect(attachBody.get("url")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");

  await user.click(source("Transcribe from audio"));
  await user.click(createButton());
  await screen.findByText("Editor t1/v1");
  expect(lastCreateBody().get("videoFileId")).toBe("vf1");
});

test("YouTube attach failure shows an alert under the video group", async () => {
  fetchMock.mockImplementation(() =>
    json({ success: false, error: "Couldn't get that video. Upload the file instead." }, 502),
  );
  const user = userEvent.setup();
  renderForm();
  await user.type(screen.getByLabelText(/youtube url/i), "https://www.youtube.com/watch?v=x");
  await user.click(screen.getByRole("button", { name: /attach youtube/i }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/upload the file instead/i);
});

test("upload posts to upload-video with progress, then shows the file and records its id", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v1" }));
  const user = userEvent.setup();
  renderForm();
  expect(screen.getByText("Video")).toBeInTheDocument();
  expect(
    screen.getByText("Needed to sing. You can add it later in the editor."),
  ).toBeInTheDocument();
  expect(screen.queryByText(/optional/i)).toBeNull();

  const file = new File(["x"], "clip.mp4", { type: "video/mp4" });
  await user.upload(screen.getByLabelText(/upload video/i), file);
  const xhr = lastXhr();
  expect(xhr.method).toBe("POST");
  expect(xhr.url).toBe("/api/upload-video");
  expect(xhr.body!.get("trackId")).toBe("t1");
  expect((xhr.body!.get("videoFile") as File).name).toBe("clip.mp4");

  expect(screen.getByRole("status")).toHaveTextContent("Uploading clip.mp4…");
  act(() => xhr.progress(40, 100));
  expect(screen.getByRole("progressbar", { name: "Uploading clip.mp4" })).toHaveAttribute(
    "aria-valuenow",
    "40",
  );
  expect(screen.getByText("40%")).toBeInTheDocument();

  await act(async () => xhr.respond(200, { success: true, videoFile: { id: "vf2" } }));
  expect(screen.getByText("clip.mp4")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();

  await user.click(source("Transcribe from audio"));
  await user.click(createButton());
  await screen.findByText("Editor t1/v1");
  expect(lastCreateBody().get("videoFileId")).toBe("vf2");
});

test("Remove clears the uploaded video so no videoFileId is sent", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v1" }));
  const user = userEvent.setup();
  renderForm();
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "clip.mp4", { type: "video/mp4" }),
  );
  await act(async () => lastXhr().respond(200, { success: true, videoFile: { id: "vf2" } }));
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.queryByText("clip.mp4")).toBeNull();
  await user.click(source("Transcribe from audio"));
  await user.click(createButton());
  await screen.findByText("Editor t1/v1");
  expect(lastCreateBody().has("videoFileId")).toBe(false);
});

test("Remove during upload aborts it", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "clip.mp4", { type: "video/mp4" }),
  );
  const xhr = lastXhr();
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(xhr.aborted).toBe(true);
  expect(screen.queryByText(/uploading/i)).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("upload failure shows an alert under the video group", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "clip.mp4", { type: "video/mp4" }),
  );
  await act(async () => lastXhr().onerror?.());
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't upload the video. Try again.",
  );
});

test("choosing a new video asks first; Cancel keeps the current one", async () => {
  const user = userEvent.setup();
  renderForm();
  const input = screen.getByLabelText(/upload video/i) as HTMLInputElement;
  await user.upload(input, new File(["x"], "clip.mp4", { type: "video/mp4" }));
  await act(async () => lastXhr().respond(200, { success: true, videoFile: { id: "vf2" } }));

  await user.upload(input, new File(["y"], "other.mp4", { type: "video/mp4" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText("Replace the video?")).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(FakeXhr.instances).toHaveLength(1);
  expect(screen.getByText("clip.mp4")).toBeInTheDocument();
  expect(input.value).toBe("");
});

test("choosing a new video and confirming Replace uploads it", async () => {
  const user = userEvent.setup();
  renderForm();
  const input = screen.getByLabelText(/upload video/i);
  await user.upload(input, new File(["x"], "clip.mp4", { type: "video/mp4" }));
  await act(async () => lastXhr().respond(200, { success: true, videoFile: { id: "vf2" } }));
  await user.upload(input, new File(["y"], "other.mp4", { type: "video/mp4" }));
  await user.click(await screen.findByRole("button", { name: "Replace" }));
  expect(FakeXhr.instances).toHaveLength(2);
  await act(async () => lastXhr().respond(200, { success: true, videoFile: { id: "vf3" } }));
  expect(screen.getByText("other.mp4")).toBeInTheDocument();
});

test("field errors show as sentences under each field, never as field: message", async () => {
  fetchMock.mockImplementation(() =>
    json(
      {
        success: false,
        errors: {
          text: ["String must contain at least 1 character(s)"],
          language: ["Invalid enum value"],
          textSource: ["Required"],
        },
      },
      400,
    ),
  );
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Paste lyrics"));
  await user.type(screen.getByLabelText(/lyrics text/i), " x");
  await user.click(createButton());
  expect(await screen.findByText("Add the lyrics before you create.")).toBeInTheDocument();
  expect(screen.getByText("Choose a language.")).toBeInTheDocument();
  expect(screen.getByText("Choose a lyrics source.")).toBeInTheDocument();
  expect(screen.getByLabelText(/lyrics text/i)).toHaveAccessibleDescription(
    "Add the lyrics before you create.",
  );
  expect(screen.queryByText(/text:|language:|textSource:/)).toBeNull();
  expect(screen.queryByText(/invalid enum/i)).toBeNull();
});

test("unknown field errors go to one plain general alert", async () => {
  fetchMock.mockImplementation(() =>
    json({ success: false, errors: { videoFileId: ["Invalid"] } }, 400),
  );
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Transcribe from audio"));
  await user.click(createButton());
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't create karaoke. Try again.");
  expect(screen.queryByText(/videoFileId/)).toBeNull();
});

test("a plain create error is surfaced and the form stays editable", async () => {
  fetchMock.mockImplementation(() => json({ success: false, error: "Track not found" }, 404));
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Transcribe from audio"));
  await user.click(createButton());
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't create karaoke. Try again.");
  expect(screen.queryByText(/^Editor/)).toBeNull();
  expect(source("Paste lyrics")).toBeEnabled();
});

test("a 503 from Create switches the form to the generation-off state", async () => {
  fetchMock.mockImplementation(() =>
    json({ success: false, error: "Karaoke generation is disabled" }, 503),
  );
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Transcribe from audio"));
  await user.click(createButton());
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Karaoke can't be created right now. Generation is switched off.",
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(source("Paste lyrics")).toBeDisabled();
  expect(createButton()).toBeDisabled();
});

test("while a video uploads, sources, YouTube attach and Create are disabled", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.click(source("Transcribe from audio"));
  await user.type(screen.getByLabelText(/youtube url/i), "https://www.youtube.com/watch?v=x");
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "clip.mp4", { type: "video/mp4" }),
  );
  expect(source("Find lyrics online")).toBeDisabled();
  expect(source("Paste lyrics")).toBeDisabled();
  expect(screen.getByRole("button", { name: /attach youtube/i })).toBeDisabled();
  expect(createButton()).toBeDisabled();
  expect(screen.getByRole("button", { name: "Remove" })).toBeEnabled();
});

test("Remove during a replacement upload keeps the earlier video", async () => {
  const user = userEvent.setup();
  renderForm();
  const input = screen.getByLabelText(/upload video/i);
  await user.upload(input, new File(["x"], "clip.mp4", { type: "video/mp4" }));
  await act(async () => lastXhr().respond(200, { success: true, videoFile: { id: "vf2" } }));
  await user.upload(input, new File(["y"], "other.mp4", { type: "video/mp4" }));
  await user.click(await screen.findByRole("button", { name: "Replace" }));
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(lastXhr().aborted).toBe(true);
  expect(screen.getByText("clip.mp4")).toBeInTheDocument();
  // Remove on the attached video still clears it.
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.queryByText("clip.mp4")).toBeNull();
});

test("a too-large upload says so without raw byte counts", async () => {
  const user = userEvent.setup();
  renderForm();
  await user.upload(
    screen.getByLabelText(/upload video/i),
    new File(["x"], "clip.mp4", { type: "video/mp4" }),
  );
  await act(async () =>
    lastXhr().respond(413, {
      success: false,
      error: "Video exceeds maximum size of 524288000 bytes",
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("This video is too large.");
  expect(screen.queryByText(/524288000/)).toBeNull();
});

test("submit is blocked until a text source is chosen", () => {
  renderForm();
  expect(createButton()).toBeDisabled();
});

test("generation off: notice shows and every control is disabled", () => {
  renderForm({}, { generationEnabled: false });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Karaoke can't be created right now. Generation is switched off.",
  );
  for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
  expect(screen.getByLabelText(/upload video/i)).toBeDisabled();
  expect(screen.getByLabelText(/youtube url/i)).toBeDisabled();
});

test("buttons, inputs and language options are at least 44 px tall", () => {
  renderForm();
  for (const button of screen.getAllByRole("button")) expect(button).toHaveClass("min-h-11");
  expect(screen.getByLabelText(/upload video/i)).toHaveClass("min-h-11");
  expect(screen.getByLabelText(/youtube url/i)).toHaveClass("min-h-11");
  for (const radio of screen.getAllByRole("radio")) {
    expect(radio.closest("label")).toHaveClass("min-h-11");
  }
});
