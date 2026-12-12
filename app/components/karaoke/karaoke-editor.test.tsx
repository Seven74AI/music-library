/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, useLoaderData, useLocation } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  KaraokeEditor,
  linesFollowScroll,
  revealChipScroll,
  type KaraokeEditorVersion,
  type KaraokeVersionSummary,
} from "./karaoke-editor.tsx";
import {
  AudioPlayerContext,
  type AudioPlayerContextType,
} from "#app/components/audio-player-context.tsx";
import { computePeaks } from "#app/features/track-video/audio-peaks.client.ts";
import { formatVersionDate } from "./karaoke-format.ts";

const resolveMock = vi.hoisted(() => vi.fn());
vi.mock("#app/features/offline-storage/resolve-playback-url.client.ts", () => ({
  resolveTrackPlaybackSource: resolveMock,
}));

vi.mock("#app/features/track-video/audio-peaks.client.ts", () => ({
  computePeaks: vi.fn(() => Promise.reject(new Error("no audio in tests"))),
}));

const fetchMock = vi.fn();

/** Select a word chip (opens the compact selected-word editor). */
async function selectWord(user: ReturnType<typeof userEvent.setup>, id: string) {
  await user.click(screen.getByRole("button", { name: new RegExp(`^Select word ${id}:`) }));
}

/** Open a header sheet ("Re-time…" or "Versions") and return its region. */
async function openSheet(user: ReturnType<typeof userEvent.setup>, which: "Re-time…" | "Versions") {
  await user.click(screen.getByRole("button", { name: which }));
  return screen.findByRole("region", {
    name: which === "Versions" ? "Version history" : "Re-time",
  });
}

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

const version: KaraokeEditorVersion = {
  id: "v1",
  status: "draft",
  language: "en",
  source: "paste",
  lyricsText: "hello big\nbye",
  jobStatus: "completed",
  video: { fileName: "clip.mp4" },
  lines: [
    [
      { word: "hello", start: 1, end: 1.5 },
      { word: "big", start: 1.6, end: 2 },
    ],
    [{ word: "bye", start: 3, end: 3.5 }],
  ],
};

const versions: KaraokeVersionSummary[] = [
  {
    id: "v1",
    status: "draft",
    createdAt: "2026-01-02T00:00:00.000Z",
    language: "en",
    source: "paste",
    author: "You",
  },
  {
    id: "v0",
    status: "ready",
    createdAt: "2026-01-01T00:00:00.000Z",
    language: "en",
    source: "whisper",
    author: "Ann",
  },
  {
    id: "v2",
    status: "draft",
    createdAt: "2025-12-31T00:00:00.000Z",
    language: "en",
    source: "paste",
    author: "Unknown",
  },
];

/** Restore buttons are named by the version's local, friendly date. */
const restoreName = (v: KaraokeVersionSummary) =>
  `Restore version from ${formatVersionDate(v.createdAt)}`;

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

/** Mimics the editor route: loader picks the version per `:versionId`, keyed by id + job status. */
function EditorRoute({
  currentVersionId,
  editLockedBy,
}: {
  currentVersionId: string | null;
  editLockedBy?: string | null;
}) {
  const v = useLoaderData() as KaraokeEditorVersion;
  return (
    <>
      <Link to="/library/t1">← track</Link>
      <KaraokeEditor
        key={`${v.id}:${v.jobStatus}`}
        trackId="t1"
        version={v}
        versions={versions}
        currentVersionId={currentVersionId}
        editLockedBy={editLockedBy}
      />
      <Where />
    </>
  );
}

/**
 * Data router harness (useBlocker needs one). `db` holds versions by id; ids not in it
 * load as a copy of v1 (e.g. the new version after Save), with job status null like a
 * manual edit.
 */
function renderEditor(
  overrides: Partial<KaraokeEditorVersion> = {},
  currentVersionId: string | null = "v0",
  db: Record<string, KaraokeEditorVersion> = {},
  {
    editLockedBy = null,
    appPlayer,
  }: {
    editLockedBy?: string | null;
    /** Render inside the app's player provider with this (stub) value. */
    appPlayer?: AudioPlayerContextType;
  } = {},
) {
  const first = { ...version, ...overrides };
  db.v1 ??= first;
  const loadVersion = (id: string) => db[id] ?? { ...first, id, jobStatus: null };
  const router = createMemoryRouter(
    [
      {
        id: "editor",
        path: "/library/:trackId/karaoke/:versionId",
        loader: ({ params }) => loadVersion(params.versionId!),
        element: <EditorRoute currentVersionId={currentVersionId} editLockedBy={editLockedBy} />,
      },
      { path: "/library/:trackId", element: <Where /> },
    ],
    {
      initialEntries: ["/library/t1/karaoke/v1"],
      hydrationData: { loaderData: { editor: first } },
    },
  );
  const page = <RouterProvider router={router} />;
  return {
    ...render(
      appPlayer ? (
        <AudioPlayerContext.Provider value={appPlayer}>{page}</AudioPlayerContext.Provider>
      ) : (
        page
      ),
    ),
    router,
  };
}

function bodyOf(url: string) {
  const call = fetchMock.mock.calls.find(([u]) => u === url);
  expect(call).toBeDefined();
  return new URLSearchParams(String((call![1] as RequestInit).body));
}

async function savedLines(user: ReturnType<typeof userEvent.setup>): Promise<any> {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  return JSON.parse(bodyOf("/resources/karaoke/save-edit").get("lines")!);
}

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  fetchMock.mockReset();
  resolveMock.mockReset();
  resolveMock.mockResolvedValue("https://cdn.example/t1.mp3");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});

test("renders lines as compact word chips, with a single selected-word editor", async () => {
  const user = userEvent.setup();
  renderEditor();
  expect(screen.getAllByTestId("word-chip")).toHaveLength(3);
  // The old per-word box (inputs + 8 buttons for every word) is gone.
  expect(screen.queryByLabelText("Word 1.1")).toBeNull();
  expect(screen.queryAllByRole("button", { name: /^Merge with next/ })).toEqual([]);
  expect(screen.queryAllByRole("button", { name: /^Delete word/ })).toEqual([]);

  await selectWord(user, "1.2");
  expect((screen.getByLabelText("Word 1.2") as HTMLInputElement).value).toBe("big");
  expect((screen.getByLabelText("Start 1.2") as HTMLInputElement).value).toBe("00:01.60");
  expect(screen.getAllByTestId("selected-word-editor")).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: /^Delete word/ })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: /^Add word after/ })).toHaveLength(1);

  // Controls sit in labelled Timing · Word · Line groups and say what they do in visible text.
  const editor = screen.getByTestId("selected-word-editor");
  const group = (name: string) => within(editor).getByRole("group", { name });
  const visible = (name: string, el: HTMLElement) =>
    within(el).getByRole("button", { name }).textContent?.trim();
  expect(within(group("Timing")).getByText("Start")).toBeInTheDocument();
  expect(within(group("Timing")).getByText("End")).toBeInTheDocument();
  expect(visible("Start earlier 1.2", group("Timing"))).toBe("− 50 ms");
  expect(visible("End later 1.2", group("Timing"))).toBe("+ 50 ms");
  expect(within(group("Word")).getByLabelText("Word 1.2")).toBeInTheDocument();
  expect(visible("Add word before 1.2", group("Word"))).toBe("+ Before");
  expect(visible("Add word after 1.2", group("Word"))).toBe("+ After");
  expect(visible("Merge with next 1.2", group("Word"))).toBe("Merge with next");
  expect(visible("Delete word 1.2", group("Word"))).toBe("Delete");
  expect(visible("Break line here 1.2", group("Line"))).toMatch(/Break line$/);
  expect(visible("Move to previous line 1.2", group("Line"))).toMatch(/To previous line$/);
  expect(visible("Move to next line 1.2", group("Line"))).toMatch(/To next line$/);
  // Timing tooltips name the shortcut.
  const tip = (name: string) => within(editor).getByRole("button", { name }).title;
  expect(tip("Start earlier 1.2")).toContain("([)");
  expect(tip("Start later 1.2")).toContain("(])");
  expect(tip("End earlier 1.2")).toContain("(Shift+[)");
  expect(tip("End later 1.2")).toContain("(Shift+])");
  expect(screen.getByLabelText("Start 1.2").title).toMatch(/\bS\b/);
  expect(screen.getByLabelText("End 1.2").title).toMatch(/\bE\b/);
});

test("the video takes no space until it loads, can be hidden, and is removed on error", async () => {
  const user = userEvent.setup();
  const { container } = renderEditor();
  const video = container.querySelector("video")!;
  expect(video.getAttribute("src")).toBe("/resources/video/t1");
  expect(video).toHaveClass("hidden");
  expect(screen.queryByRole("button", { name: /^(hide|show) video$/i })).toBeNull();

  fireEvent.loadedMetadata(video);
  expect(video).not.toHaveClass("hidden");
  await user.click(screen.getByRole("button", { name: "Hide video" }));
  expect(video).toHaveClass("hidden");
  await user.click(screen.getByRole("button", { name: "Show video" }));
  expect(video).not.toHaveClass("hidden");

  fireEvent.error(video);
  expect(container.querySelector("video")).toBeNull();
  expect(screen.queryByRole("button", { name: /^(hide|show) video$/i })).toBeNull();
});

test("header opens Re-time and Version history sheets; the pinned player holds audio, preview and timeline", async () => {
  const user = userEvent.setup();
  const { container } = renderEditor();
  // Neither is an inline section of the page.
  expect(screen.queryByRole("region", { name: "Re-time" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Version history" })).toBeNull();

  const player = screen.getByRole("region", { name: "Player" });
  expect(player).toHaveClass("sticky");
  expect(player.querySelector("audio")).toBe(container.querySelector("audio"));
  expect(within(player).getByTestId("karaoke-waveform")).toBeInTheDocument();
  expect(within(player).getByRole("button", { name: "10 s" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await user.click(within(player).getByRole("button", { name: "Song" }));
  expect(within(player).getByRole("button", { name: "Song" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Selecting a word fills the preview inside the player; the list stays outside it.
  await selectWord(user, "2.1");
  expect(within(player).getByTestId("preview-lines")).toHaveTextContent("bye");
  expect(within(player).queryAllByTestId("word-chip")).toHaveLength(0);

  const realign = await openSheet(user, "Re-time…");
  expect(within(realign).getByLabelText("Lyrics text")).toHaveValue("hello big\nbye");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Re-time" })).toBeNull());

  // Header: plain language/source names, no version id or raw codes; the status badge
  // sits in the pinned player's top row instead.
  const header = screen.getByTestId("karaoke-header");
  expect(within(header).getByText("English · Pasted lyrics")).toBeInTheDocument();
  expect(within(header).queryByText("Draft")).toBeNull();
  expect(within(player).getByText("Draft")).toBeInTheDocument();
  expect(header.textContent).not.toMatch(/\bv1\b|\bdraft\b|\ben\b|\bpaste\b/);

  // Version history: local friendly dates and plain words.
  const history = await openSheet(user, "Versions");
  const [newer, older] = within(history).getAllByRole("listitem");
  expect(within(history).getAllByRole("listitem")).toHaveLength(3);
  expect(
    within(newer!).getByRole("link", { name: formatVersionDate(versions[0]!.createdAt) }),
  ).toBeInTheDocument();
  expect(newer).toHaveTextContent("Draft · English · Pasted lyrics");
  expect(older).toHaveTextContent("Ready · English · Transcription");
  expect(history.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}|\bwhisper\b|\bpaste\b|\bdraft\b/);
});

test("selecting a chip seeks the audio to the word start", async () => {
  const user = userEvent.setup();
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  const setter = vi.fn();
  Object.defineProperty(audio, "currentTime", {
    configurable: true,
    get: () => 0,
    set: setter,
  });
  await selectWord(user, "1.2");
  expect(setter).toHaveBeenCalledWith(1.6);
  expect(screen.getByRole("button", { name: /^Select word 1.2:/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("the pinned player's top row shows status, save state, Save and Mark ready; only unsaved edits can be saved", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  const user = userEvent.setup();
  renderEditor();
  const player = screen.getByRole("region", { name: "Player" });
  const bar = within(player).getByTestId("karaoke-save-bar");
  expect(player.firstElementChild).toBe(bar);
  expect(within(bar).getByText("Draft")).toBeInTheDocument();
  const state = within(bar).getByRole("status");
  const save = within(bar).getByRole("button", { name: "Save" });
  const markReady = within(bar).getByRole("button", { name: "Mark ready" });

  // Fresh open: nothing to save; neither Save nor Ctrl+S posts, and Ctrl+S never opens the browser's dialog.
  expect(state).toHaveTextContent("Saved");
  expect(save).toHaveAttribute("aria-disabled", "true");
  expect(markReady).toBeEnabled();
  expect(within(bar).queryByText("Save first")).toBeNull();
  await user.click(save);
  expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(false);
  expect(fireEvent.keyDown(document.body, { key: "s", metaKey: true })).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();

  // Edit, undo, redo: the save state, Save and Mark ready follow.
  await selectWord(user, "1.1");
  await user.type(screen.getByLabelText("Word 1.1"), "!");
  expect(state).toHaveTextContent("Unsaved edits");
  expect(save).toBeEnabled();
  expect(save).not.toHaveAttribute("aria-disabled");
  expect(markReady).toBeDisabled();
  expect(within(bar).getByText("Save first")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(state).toHaveTextContent("Saved");
  expect(save).toHaveAttribute("aria-disabled", "true");
  expect(within(bar).queryByText("Save first")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Redo" }));
  expect(state).toHaveTextContent("Unsaved edits");

  await user.click(save);
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v2"),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const body = bodyOf("/resources/karaoke/save-edit");
  expect(body.get("versionId")).toBe("v1");
  expect(body.get("text")).toBe("hello! big\nbye");
  expect((JSON.parse(body.get("lines")!) as KaraokeEditorVersion["lines"])[0]![0]!.word).toBe(
    "hello!",
  );
});

test("Ctrl/⌘+S saves the latest lines once from anywhere, even mid-typing in a time field, and keeps my place", async () => {
  let finish!: () => void;
  fetchMock
    .mockImplementationOnce(() => json({ success: true, versionId: "v2" }))
    .mockImplementationOnce(() => json({ success: true, versionId: "v3" }))
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = () => resolve(new Response(JSON.stringify({ success: true, versionId: "v4" })));
        }),
    );
  const user = userEvent.setup();
  const { container } = renderEditor();
  const where = () => screen.getByTestId("where").textContent;
  const postedLines = (n: number): any =>
    JSON.parse(
      new URLSearchParams(String((fetchMock.mock.calls[n]![1] as RequestInit).body)).get("lines")!,
    );

  // A typed Start time that is not committed yet (no blur, no Enter) is saved too.
  await selectWord(user, "2.1");
  const start = screen.getByLabelText("Start 2.1");
  await user.clear(start);
  await user.type(start, "3.25");
  expect(start).toHaveFocus();
  stubAudioTime(container.querySelector("audio")!, 40);
  Object.defineProperty(window, "scrollY", { configurable: true, value: 337 });
  await user.keyboard("{Control>}s{/Control}");
  await waitFor(() => expect(where()).toBe("/library/t1/karaoke/v2"));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(postedLines(0)[1][0]).toEqual({ word: "bye", start: 3.25, end: 3.5 });
  // Same place as the Save button keeps: selection, scroll and audio time.
  expect(chip("2.1")).toHaveAttribute("aria-pressed", "true");
  expect(window.scrollTo).toHaveBeenCalledWith(0, 337);
  const setter = stubAudioTime(container.querySelector("audio")!, 0);
  fireEvent.loadedMetadata(container.querySelector("audio")!);
  expect(setter).toHaveBeenCalledWith(40);
  expect(screen.queryByRole("alertdialog")).toBeNull();

  // ⌘+S while typing in a Word input.
  await selectWord(user, "1.1");
  await user.type(screen.getByLabelText("Word 1.1"), "x");
  await user.keyboard("{Meta>}s{/Meta}");
  await waitFor(() => expect(where()).toBe("/library/t1/karaoke/v3"));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(postedLines(1)[0][0].word).toBe("hellox");

  // From the page body; repeats while the save is in flight post nothing.
  await deleteWord(user, "2.1");
  (document.activeElement as HTMLElement).blur();
  expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(false);
  expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(false);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  finish();
  await waitFor(() => expect(where()).toBe("/library/t1/karaoke/v4"));
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(postedLines(2)).toHaveLength(1);
});

test("a Save click right after typing a time saves it in one click", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  const user = userEvent.setup();
  renderEditor();
  await selectWord(user, "2.1");
  const start = screen.getByLabelText("Start 2.1");
  await user.clear(start);
  await user.type(start, "3.25"); // typed, not committed: nothing unsaved yet
  expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v2"),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const lines = JSON.parse(
    bodyOf("/resources/karaoke/save-edit").get("lines")!,
  ) as KaraokeEditorVersion["lines"];
  expect(lines[1]![0]).toEqual({ word: "bye", start: 3.25, end: 3.5 });
});

test("Ctrl/⌘+S: a clean version keeps the field focused; sheets, dialogs and generating post nothing; from a chip a failed save keeps the edits", async () => {
  fetchMock.mockImplementation(() => json({ success: false, error: "boom" }, 500));
  const user = userEvent.setup();
  const ctrlS = (target: Element, init: Partial<KeyboardEventInit> = {}) =>
    fireEvent.keyDown(target, { key: "s", ctrlKey: true, ...init });
  const { unmount } = renderEditor();

  // Clean: nothing posts and the caret stays in the field.
  await selectWord(user, "1.1");
  const word = screen.getByLabelText("Word 1.1");
  await user.click(word);
  await user.keyboard("{Control>}s{/Control}");
  expect(word).toHaveFocus();
  // A non-Latin layout (Cyrillic "ы" on the S key) is still Ctrl+S, never the browser dialog.
  expect(ctrlS(word, { key: "ы", code: "KeyS" })).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();

  await user.type(word, "!");
  // An editor sheet open: prevented, nothing posted.
  await user.click(screen.getByRole("button", { name: "Shortcuts" }));
  await screen.findByRole("region", { name: "Keyboard shortcuts" });
  expect(ctrlS(document.activeElement ?? document.body)).toBe(false);
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Keyboard shortcuts" })).toBeNull(),
  );
  // A dialog that is not the editor's (e.g. app-level) holding focus: prevented, nothing posted.
  const appDialog = document.createElement("div");
  appDialog.setAttribute("role", "dialog");
  appDialog.innerHTML = "<button>OK</button>";
  document.body.append(appDialog);
  appDialog.querySelector("button")!.focus();
  expect(ctrlS(appDialog.querySelector("button")!)).toBe(false);
  appDialog.remove();
  expect(fetchMock).not.toHaveBeenCalled();

  // Focus on a word chip: saves; the failure shows in the player and the edits stay.
  chip("1.1").focus();
  expect(ctrlS(chip("1.1"))).toBe(false);
  const alert = await screen.findByRole("alert");
  expect(screen.getByRole("region", { name: "Player" })).toContainElement(alert);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v1");
  expect(chip("1.1")).toHaveTextContent("hello!");
  expect(within(screen.getByTestId("karaoke-save-bar")).getByRole("status")).toHaveTextContent(
    "Unsaved edits",
  );
  unmount();

  // While generating: prevented, nothing posted.
  renderEditor({ jobStatus: "processing" });
  expect(ctrlS(document.body)).toBe(false);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("edit word text, nudge and set times are serialized", async () => {
  const user = userEvent.setup();
  renderEditor();
  await selectWord(user, "1.1");
  const word = screen.getByLabelText("Word 1.1");
  await user.clear(word);
  await user.type(word, "yo");
  await user.click(screen.getByRole("button", { name: "Start later 1.1" }));
  await user.click(screen.getByRole("button", { name: "End earlier 1.1" }));
  await selectWord(user, "2.1");
  const end = screen.getByLabelText("End 2.1");
  await user.clear(end);
  await user.type(end, "4.25");
  const lines = await savedLines(user);
  expect(lines[0][0]).toEqual({ word: "yo", start: 1.05, end: 1.45 });
  expect(lines[1][0]).toEqual({ word: "bye", start: 3, end: 4.25 });
  expect(bodyOf("/resources/karaoke/save-edit").get("text")).toBe("yo big\nbye");
});

test("shift from here to the end and shift line move many words, one undo step per press", async () => {
  const user = userEvent.setup();
  renderEditor();
  const undoBtn = screen.getByRole("button", { name: "Undo" });
  const start = (id: string) => (screen.getByLabelText(`Start ${id}`) as HTMLInputElement).value;
  const end = (id: string) => (screen.getByLabelText(`End ${id}`) as HTMLInputElement).value;
  await selectWord(user, "1.1");
  const line = within(screen.getByTestId("selected-word-editor")).getByRole("group", {
    name: "Line",
  });
  expect(within(line).getByText("Shift line")).toBeInTheDocument();
  expect(within(line).getByText("Shift from here to the end")).toBeInTheDocument();
  expect(within(line).getByRole("button", { name: "Shift to end later 1.1" }).textContent).toBe(
    "+ 50 ms",
  );

  // Four presses from the song's first word: every word is 200 ms later, the word stays selected.
  for (let i = 0; i < 4; i++) {
    await user.click(screen.getByRole("button", { name: "Shift to end later 1.1" }));
  }
  expect(start("1.1")).toBe("00:01.20");
  expect(end("1.1")).toBe("00:01.70");
  await selectWord(user, "2.1");
  expect(start("2.1")).toBe("00:03.20");
  expect(end("2.1")).toBe("00:03.70");

  // Four undos restore every original time, one press each.
  for (let i = 0; i < 4; i++) await user.click(undoBtn);
  expect(undoBtn).toBeDisabled();
  await selectWord(user, "2.1");
  expect(start("2.1")).toBe("00:03.00");
  await selectWord(user, "1.2");
  expect(start("1.2")).toBe("00:01.60");

  // Shift line moves only that line, keeping each word's length; the word stays selected.
  await user.click(screen.getByRole("button", { name: "Shift line later 1.2" }));
  await user.click(screen.getByRole("button", { name: "Shift line later 1.2" }));
  await user.click(screen.getByRole("button", { name: "Shift line earlier 1.2" }));
  expect(start("1.2")).toBe("00:01.65");
  const lines = await savedLines(user);
  expect(lines).toEqual([
    [
      { word: "hello", start: 1.05, end: 1.55 },
      { word: "big", start: 1.65, end: 2.05 },
    ],
    [{ word: "bye", start: 3, end: 3.5 }],
  ]);
});

test("add, delete and merge words", async () => {
  const user = userEvent.setup();
  renderEditor();
  await selectWord(user, "1.1");
  await user.click(screen.getByRole("button", { name: "Merge with next 1.1" }));
  expect((screen.getByLabelText("Word 1.1") as HTMLInputElement).value).toBe("hellobig");
  await user.click(screen.getByRole("button", { name: "Add word after 1.1" }));
  await user.type(screen.getByLabelText("New word text"), "there{Enter}");
  await selectWord(user, "2.1");
  await user.click(screen.getByRole("button", { name: "Delete word 2.1" }));
  const lines = await savedLines(user);
  // "hellobig" ends at 2; "there" fills up to 1 s after it. The emptied line is gone.
  expect(lines).toEqual([
    [
      { word: "hellobig", start: 1, end: 2 },
      { word: "there", start: 2, end: 3 },
    ],
  ]);
});

test("line journeys: join, break, add a timed word, move a mid-line word, delete a line's only word", async () => {
  const user = userEvent.setup();
  renderEditor({
    lines: [
      [{ word: "a", start: 1, end: 1.5 }],
      [
        { word: "b", start: 2, end: 2.5 },
        { word: "c", start: 3, end: 3.5 },
        { word: "d", start: 4, end: 4.5 },
      ],
    ],
  });
  const lineWords = () =>
    screen.getAllByTestId("karaoke-line").map((box) =>
      within(box)
        .queryAllByTestId("word-chip")
        .map((c) => c.textContent),
    );
  const undoBtn = screen.getByRole("button", { name: "Undo" });
  expect(screen.queryAllByRole("button", { name: /^Add line/ })).toEqual([]);
  expect(screen.getByRole("button", { name: "Join line 2 with next" })).toBeDisabled();

  // Join, then one undo restores both lines.
  await user.click(screen.getByRole("button", { name: "Join line 1 with next" }));
  expect(lineWords()).toEqual([["a", "b", "c", "d"]]);
  await user.click(undoBtn);
  expect(lineWords()).toEqual([["a"], ["b", "c", "d"]]);

  // Break line here splits before the selected word.
  await selectWord(user, "2.2");
  await user.click(screen.getByRole("button", { name: "Break line here 2.2" }));
  expect(lineWords()).toEqual([["a"], ["b"], ["c", "d"]]);
  await user.click(undoBtn);

  // Add word after "a": typed text, timed into the gap, selected.
  await selectWord(user, "1.1");
  await user.click(screen.getByRole("button", { name: "Add word after 1.1" }));
  const input = screen.getByLabelText("New word text");
  expect(input).toHaveFocus();
  expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
  await user.type(input, "x{Enter}");
  expect(lineWords()).toEqual([
    ["a", "x"],
    ["b", "c", "d"],
  ]);
  expect(chip("1.2")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Start 1.2")).toHaveValue("00:01.50");
  expect(screen.getByLabelText("End 1.2")).toHaveValue("00:02.00");
  expect(screen.queryByLabelText("New word text")).toBeNull();
  expect(chip("1.2")).toHaveFocus();
  // Escape cancels without adding and returns focus to the button that opened the field.
  await user.click(screen.getByRole("button", { name: "Add word before 1.2" }));
  await user.type(screen.getByLabelText("New word text"), "nope{Escape}");
  expect(screen.queryByLabelText("New word text")).toBeNull();
  expect(screen.getByRole("button", { name: "Add word before 1.2" })).toHaveFocus();
  expect(lineWords()).toEqual([
    ["a", "x"],
    ["b", "c", "d"],
  ]);
  await user.click(undoBtn);

  // Move a mid-line word up: it carries the words before it, stays selected; undo restores.
  await selectWord(user, "2.2");
  await user.click(screen.getByRole("button", { name: "Move to previous line 2.2" }));
  expect(lineWords()).toEqual([["a", "b", "c"], ["d"]]);
  expect(chip("1.3")).toHaveAttribute("aria-pressed", "true");
  await user.click(undoBtn);
  expect(lineWords()).toEqual([["a"], ["b", "c", "d"]]);

  // Deleting a line's only word leaves no empty line.
  await selectWord(user, "1.1");
  await user.click(screen.getByRole("button", { name: "Delete word 1.1" }));
  expect(lineWords()).toEqual([["b", "c", "d"]]);
  expect(screen.queryAllByRole("button", { name: /^Remove line/ })).toEqual([]);
});

test("an empty version offers Add first word at the playhead; a pre-existing empty line can be removed", async () => {
  const user = userEvent.setup();
  const { container } = renderEditor({ lines: [[]] });
  stubAudioTime(container.querySelector("audio")!, 12.3);
  expect(screen.queryByRole("button", { name: "Join line 1 with next" })).toBeDisabled();
  const add = screen.getByRole("button", { name: "Add first word" });
  expect(add).toBeDisabled();
  await user.type(screen.getByLabelText("First word text"), "hi");
  await user.click(add);
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Start 1.1")).toHaveValue("00:12.30");
  expect(screen.queryByLabelText("First word text")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Remove line 2" }));
  const lines = await savedLines(user);
  expect(lines).toEqual([[{ word: "hi", start: 12.3, end: 13.3 }]]);
});

test("invalid timings block save client-side, select and reveal the bad word, and clear on the next edit", async () => {
  const scrollIntoView = vi.fn();
  // jsdom has no scrollIntoView.
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
  try {
    const user = userEvent.setup();
    renderEditor();
    await selectWord(user, "2.1");
    const start = screen.getByLabelText("Start 2.1");
    await user.clear(start);
    await user.type(start, "0.5");
    // Move the selection away so Save has to bring the bad word back.
    await selectWord(user, "1.1");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/non-decreasing/i);
    expect(fetchMock).not.toHaveBeenCalled();
    // The message sits in line 2's box, next to the selected, revealed and focused word.
    const line2 = screen.getAllByTestId("karaoke-line")[1]!;
    expect(line2).toContainElement(alert);
    expect(within(screen.getByRole("region", { name: "Player" })).queryByRole("alert")).toBeNull();
    expect(chip("2.1")).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(scrollIntoView.mock.contexts).toContain(chip("2.1")));
    expect(chip("2.1")).toHaveFocus();

    // Any edit clears the message; Save shows (and reveals) it again.
    await user.type(screen.getByLabelText("Word 2.1"), "!");
    expect(screen.queryByRole("alert")).toBeNull();
    scrollIntoView.mockClear();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/non-decreasing/i);
    await waitFor(() => expect(scrollIntoView.mock.contexts).toContain(chip("2.1")));
    // Undo also clears it.
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  }
});

test("a whole-song validation issue shows in the player and selects nothing", async () => {
  const user = userEvent.setup();
  // More lines than the schema allows: the issue has no line to point at.
  const many = Array.from({ length: 502 }, (_, i) => [{ word: "w", start: i, end: i + 0.5 }]);
  renderEditor({ lines: many });
  // Still too many lines, now unsaved.
  await user.click(screen.getByRole("button", { name: "Join line 1 with next" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  const alert = await screen.findByRole("alert");
  expect(within(screen.getByRole("region", { name: "Player" })).getByRole("alert")).toBe(alert);
  expect(
    screen.getAllByTestId("word-chip").filter((c) => c.getAttribute("aria-pressed") === "true"),
  ).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a line-level validation issue shows in that line's box, posts nothing and selects nothing", async () => {
  const user = userEvent.setup();
  // More words in line 2 than the schema allows: the issue names the line, not a word.
  const long = Array.from({ length: 201 }, (_, i) => ({ word: "w", start: 5 + i, end: 5.5 + i }));
  renderEditor({ lines: [version.lines[0]!, long] });
  // Joined, line 1 now has too many words: still invalid, now unsaved.
  await user.click(screen.getByRole("button", { name: "Join line 1 with next" }));
  // Ctrl+S runs the same validation as Save.
  (document.activeElement as HTMLElement).blur();
  expect(fireEvent.keyDown(document.body, { key: "s", ctrlKey: true })).toBe(false);
  const alert = await screen.findByRole("alert");
  expect(screen.getAllByTestId("karaoke-line")[0]).toContainElement(alert);
  expect(within(screen.getByRole("region", { name: "Player" })).queryByRole("alert")).toBeNull();
  expect(
    screen.getAllByTestId("word-chip").filter((c) => c.getAttribute("aria-pressed") === "true"),
  ).toEqual([]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("someone else's edit lock is shown on open, naming the holder; the actions still post and explain why they may be refused", async () => {
  fetchMock.mockImplementation(() =>
    json({ success: false, error: "Ann is editing this karaoke" }, 409),
  );
  const user = userEvent.setup();
  const { unmount } = renderEditor({}, "v0", {}, { editLockedBy: "Ann" });
  const player = screen.getByRole("region", { name: "Player" });
  const lockStatus = within(player)
    .getAllByRole("status")
    .find((el) => /^Ann is editing/.test(el.textContent ?? ""));
  expect(lockStatus).toBeDefined();
  // Names the holder; lists every refused action.
  for (const action of ["Save", "Mark ready", "Re-time", "Transcribe from audio", "Restore"]) {
    expect(lockStatus).toHaveTextContent(action);
  }

  const save = screen.getByRole("button", { name: "Save" });
  const markReady = screen.getByRole("button", { name: "Mark ready" });
  // Save is only aria-disabled (nothing unsaved yet), so it stays focusable; both say why they may be refused.
  expect(save).toHaveAttribute("aria-disabled", "true");
  expect(save).toBeEnabled();
  expect(markReady).toBeEnabled();
  for (const button of [save, markReady]) {
    expect(button.title).toMatch(/Ann/);
    expect(button).toHaveAccessibleDescription(lockStatus!.textContent!);
  }
  const realign = await openSheet(user, "Re-time…");
  for (const name of ["Re-time", "Transcribe from audio"]) {
    const button = within(realign).getByRole("button", { name });
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("title");
    expect(button).toHaveAccessibleDescription(lockStatus!.textContent!);
  }
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Re-time" })).toBeNull());
  const history = await openSheet(user, "Versions");
  const restore = within(history).getByRole("button", { name: restoreName(versions[2]!) });
  expect(restore).toBeEnabled();
  expect(restore).toHaveAccessibleDescription(lockStatus!.textContent!);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Version history" })).toBeNull());

  // The lock may have expired, so Save still posts unsaved edits; a 409 still shows as the alert.
  await deleteWord(user, "2.1");
  expect(save).toBeEnabled();
  await user.click(save);
  expect(await within(player).findByRole("alert")).toHaveTextContent(/Ann/);
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Unsaved edits: Mark ready gives its own reason, not the lock's; clean again, the lock's is back.
  expect(screen.getByRole("button", { name: "Mark ready" })).not.toHaveAttribute(
    "aria-describedby",
  );
  expect(screen.getByRole("button", { name: "Mark ready" }).title).not.toMatch(/Ann/);
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(screen.getByRole("button", { name: "Mark ready" })).toHaveAccessibleDescription(
    lockStatus!.textContent!,
  );
  unmount();

  // No lock (or the viewer's own): no lock text, no extra title or description.
  renderEditor();
  expect(screen.queryByText(/is editing this karaoke/i)).toBeNull();
  for (const name of ["Save", "Mark ready"]) {
    const button = screen.getByRole("button", { name });
    expect(button).not.toHaveAttribute("title");
    expect(button).not.toHaveAttribute("aria-describedby");
  }
});

test("version history names authors, marks the current and the open version, restore posts", async () => {
  fetchMock.mockImplementation(() => json({ success: true, currentVersionId: "v2" }));
  const user = userEvent.setup();
  const { unmount } = renderEditor({}, "v1");
  // The open version that is also current shows both marks and no Restore.
  let history = await openSheet(user, "Versions");
  let [open] = within(history).getAllByRole("listitem");
  expect(within(open!).getByText("Current")).toBeInTheDocument();
  expect(within(open!).getByText("Viewing")).toBeInTheDocument();
  expect(within(open!).queryByRole("button", { name: /^Restore/ })).toBeNull();
  unmount();

  renderEditor();
  history = await openSheet(user, "Versions");
  const rows = within(history).getAllByRole("listitem");
  expect(rows).toHaveLength(3);
  open = rows[0];
  const [, current, other] = rows;
  // The open version: Viewing (the link is the current page), no Restore.
  expect(within(open!).getByText("Viewing")).toBeInTheDocument();
  expect(within(open!).getByRole("link")).toHaveAttribute("aria-current", "page");
  expect(within(open!).queryByRole("button", { name: /^Restore/ })).toBeNull();
  expect(within(open!).queryByText("Current")).toBeNull();
  // The current version: Current, no Restore.
  expect(within(current!).getByText("Current")).toBeInTheDocument();
  expect(within(current!).queryByText("Viewing")).toBeNull();
  expect(within(current!).getByRole("link")).not.toHaveAttribute("aria-current");
  expect(within(current!).queryByRole("button", { name: /^Restore/ })).toBeNull();
  // Every row names its author.
  expect(open).toHaveTextContent("by You");
  expect(current).toHaveTextContent("by Ann");
  expect(other).toHaveTextContent("by Unknown");
  await user.click(within(other!).getByRole("button", { name: restoreName(versions[2]!) }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(bodyOf("/resources/karaoke/restore").get("versionId")).toBe("v2");
  // The sheet closes so the outcome shows on the page.
  expect(await screen.findByText("Restored")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Version history" })).toBeNull();
});

test("mark ready posts and surfaces a 409", async () => {
  fetchMock.mockImplementation(() =>
    json({ success: false, error: "Version generation has not completed" }, 409),
  );
  const user = userEvent.setup();
  renderEditor();
  await user.click(screen.getByRole("button", { name: "Mark ready" }));
  // With a video, Mark ready posts at once: no confirm dialog.
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Version generation has not completed",
  );
  expect(bodyOf("/resources/karaoke/mark-ready").get("versionId")).toBe("v1");
});

test("the header says which video the version has, or that it cannot be sung without one", () => {
  const { unmount } = renderEditor();
  expect(screen.getByTestId("karaoke-video-state")).toHaveTextContent("clip.mp4");
  expect(screen.getByRole("button", { name: "Replace video" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Add video" })).toBeNull();
  unmount();

  const youtube = renderEditor({ video: { fileName: null } });
  expect(screen.getByTestId("karaoke-video-state")).toHaveTextContent("YouTube video");
  youtube.unmount();

  const none = renderEditor({ video: null });
  expect(screen.getByTestId("karaoke-video-state")).toHaveTextContent(
    "No video — this version cannot be sung yet",
  );
  expect(screen.getByRole("button", { name: "Add video" })).toBeEnabled();
  none.unmount();

  renderEditor({ video: null, jobStatus: "processing", lines: [] });
  expect(screen.getByRole("button", { name: "Add video" })).toBeDisabled();
});

test("Add video: a failed YouTube attach stays in the sheet; an upload makes a new version and opens it", async () => {
  fetchMock.mockImplementation((url: string) => {
    if (url === "/resources/karaoke/attach-youtube")
      return json({ success: false, error: "Could not fetch the YouTube video." }, 502);
    if (url === "/api/upload-video") return json({ success: true, videoFile: { id: "vf1" } });
    if (url === "/resources/karaoke/attach-video") return json({ success: true, versionId: "v5" });
    return json({ success: false }, 500);
  });
  const user = userEvent.setup();
  renderEditor({ video: null });
  await user.click(screen.getByRole("button", { name: "Add video" }));
  const sheet = await screen.findByRole("region", { name: "Add video" });

  await user.type(
    within(sheet).getByLabelText("YouTube URL"),
    "https://www.youtube.com/watch?v=abc",
  );
  await user.click(within(sheet).getByRole("button", { name: "Attach YouTube" }));
  expect(await within(sheet).findByRole("alert")).toBeInTheDocument();
  expect(bodyOf("/resources/karaoke/attach-youtube").get("trackId")).toBe("t1");
  expect(fetchMock.mock.calls.some(([u]) => u === "/resources/karaoke/attach-video")).toBe(false);
  expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v1");

  await user.upload(
    within(sheet).getByLabelText("Upload video"),
    new File(["x"], "clip.mp4", { type: "video/mp4" }),
  );
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v5"),
  );
  const upload = fetchMock.mock.calls.find(([u]) => u === "/api/upload-video")!;
  const form = (upload[1] as RequestInit).body as FormData;
  expect(form.get("trackId")).toBe("t1");
  expect((form.get("videoFile") as File).name).toBe("clip.mp4");
  const attach = bodyOf("/resources/karaoke/attach-video");
  expect(attach.get("versionId")).toBe("v1");
  expect(attach.get("videoFileId")).toBe("vf1");
  expect(screen.queryByRole("region", { name: "Add video" })).toBeNull();
});

test("Replace video with unsaved edits asks to save or discard first; Cancel and closing the sheet keep the edits", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  const user = userEvent.setup();
  renderEditor();
  await deleteWord(user, "2.1");

  await user.click(screen.getByRole("button", { name: "Replace video" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("Save or discard your edits first?");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getAllByTestId("word-chip")).toHaveLength(2);
  expect(screen.queryByRole("region", { name: "Replace video" })).toBeNull();

  // Discard opens the sheet; the edits go only once a new version opens.
  await user.click(screen.getByRole("button", { name: "Replace video" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Discard edits and replace video",
    }),
  );
  expect(await screen.findByRole("region", { name: "Replace video" })).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Replace video" })).toBeNull());
  expect(screen.getAllByTestId("word-chip")).toHaveLength(2);
  expect(fetchMock).not.toHaveBeenCalled();

  // Save saves the edits as a new version.
  await user.click(screen.getByRole("button", { name: "Replace video" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }),
  );
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v2"),
  );
  expect(JSON.parse(bodyOf("/resources/karaoke/save-edit").get("lines")!)).toHaveLength(1);
});

test("Mark ready without a video asks first and posts only on Mark ready anyway", async () => {
  fetchMock.mockImplementation(() => json({ success: true, currentVersionId: "v1" }));
  const user = userEvent.setup();
  renderEditor({ video: null });
  const markReady = () => screen.getByRole("button", { name: "Mark ready" });

  await user.click(markReady());
  let dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("Mark ready without a video?");
  expect(dialog).toHaveTextContent("It cannot be sung until it has one.");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(fetchMock).not.toHaveBeenCalled();

  // Add video opens the video sheet instead.
  await user.click(markReady());
  dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Add video" }));
  expect(await screen.findByRole("region", { name: "Add video" })).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Add video" })).toBeNull());

  await user.click(markReady());
  dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Mark ready anyway" }));
  expect(await screen.findByText("Marked ready")).toBeInTheDocument();
  expect(bodyOf("/resources/karaoke/mark-ready").get("versionId")).toBe("v1");
});

test("mark ready is disabled while generating, and editing is replaced by a status that says how long the job has run", () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    vi.setSystemTime(new Date("2026-06-01T12:01:05.000Z"));
    renderEditor({
      jobStatus: "processing",
      lines: [],
      jobStartedAt: "2026-06-01T12:00:00.000Z",
    });
    const status = screen.getByText(/generating word timings/i);
    expect(status).toHaveAttribute("role", "status");
    const elapsed = screen.getByTestId("generation-elapsed");
    // The status shows the running time; the per-second tick is hidden from screen readers,
    // which read it to the minute so the live status is not re-announced every second.
    expect(status).toContainElement(elapsed);
    expect(elapsed).toHaveTextContent("Running for 1 min 5 s.");
    expect(elapsed).toHaveAttribute("aria-hidden", "true");
    expect(within(status).getByText("Running for 1 min.")).toHaveClass("sr-only");
    act(() => vi.advanceTimersByTime(1000));
    expect(elapsed).toHaveTextContent("Running for 1 min 6 s.");
    expect(within(status).getByText("Running for 1 min.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open Re-time…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mark ready" })).toBeDisabled();
  } finally {
    vi.useRealTimers();
  }
  cleanup();
  // No job start known: no elapsed time.
  renderEditor({ jobStatus: "processing", lines: [] });
  expect(screen.getByText(/generating word timings/i)).toBeInTheDocument();
  expect(screen.queryByTestId("generation-elapsed")).toBeNull();
});

test("mark ready is disabled with unsaved changes", async () => {
  const user = userEvent.setup();
  renderEditor();
  await selectWord(user, "2.1");
  await user.click(screen.getByRole("button", { name: "Delete word 2.1" }));
  expect(screen.getByRole("button", { name: "Mark ready" })).toBeDisabled();
});

test("re-time posts the text; transcribe from audio posts an explicit empty text", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v3", jobId: "j1" }));
  const user = userEvent.setup();
  renderEditor();
  await openSheet(user, "Re-time…");
  const text = screen.getByLabelText("Lyrics text");
  await user.clear(text);
  await user.type(text, "new words");
  await user.click(screen.getByRole("button", { name: "Re-time" }));
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v3"),
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  const body = bodyOf("/resources/karaoke/re-align");
  expect(body.get("versionId")).toBe("v1");
  expect(body.get("text")).toBe("new words");

  fetchMock.mockClear();
  await openSheet(user, "Re-time…");
  await user.click(screen.getByRole("button", { name: "Transcribe from audio" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(screen.queryByRole("alertdialog")).toBeNull();
  const body2 = bodyOf("/resources/karaoke/re-align");
  expect(body2.has("text")).toBe(true);
  expect(body2.get("text")).toBe("");
});

test("preview audio uses the resolved playback URL", async () => {
  const { container } = renderEditor();
  await waitFor(() =>
    expect(container.querySelector("audio")?.getAttribute("src")).toBe(
      "https://cdn.example/t1.mp3",
    ),
  );
  expect(resolveMock).toHaveBeenCalledWith("t1");
});

test("preview audio surfaces an error when the source cannot be resolved", async () => {
  resolveMock.mockResolvedValue(null);
  renderEditor();
  expect(await screen.findByRole("alert")).toHaveTextContent(/could not load audio/i);
  // Nothing to play: the transport's Play and Back 2 s are disabled.
  const transport = screen.getByRole("group", { name: "Transport" });
  expect(within(transport).getByRole("button", { name: "Play" })).toBeDisabled();
  expect(within(transport).getByRole("button", { name: "Back 2 s" })).toBeDisabled();
  // The timeline says it is unavailable instead of loading forever.
  const status = screen.getByTestId("timeline-status");
  expect(status).toHaveAttribute("role", "status");
  expect(status).toHaveTextContent(/unavailable/i);
  expect(status).not.toHaveTextContent(/loading/i);
  expect(screen.getByTestId("karaoke-waveform")).not.toHaveAttribute("aria-busy");
});

test("re-time, transcribe from audio and restore are disabled while generating", async () => {
  const user = userEvent.setup();
  renderEditor({ jobStatus: "dispatched", lines: [] });
  expect(screen.queryByTestId("karaoke-waveform")).toBeNull();
  const realign = await openSheet(user, "Re-time…");
  expect(within(realign).getByRole("button", { name: "Re-time" })).toBeDisabled();
  expect(within(realign).getByRole("button", { name: "Transcribe from audio" })).toBeDisabled();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Re-time" })).toBeNull());
  const history = await openSheet(user, "Versions");
  expect(within(history).getByRole("button", { name: restoreName(versions[2]!) })).toBeDisabled();
});

test("with no lines, Mark ready is disabled and Add first word starts a line at the playhead", async () => {
  const user = userEvent.setup();
  const { container } = renderEditor({ lines: [] });
  stubAudioTime(container.querySelector("audio")!, 7.5);
  expect(screen.getByRole("button", { name: "Mark ready" })).toBeDisabled();
  expect(screen.getByText("No lines yet.")).toBeInTheDocument();
  // The prompt explains how to get lines and opens the Re-time sheet.
  const lines = screen.getByRole("region", { name: "Lines" });
  expect(lines).toHaveTextContent(/Re-time/);
  expect(lines).toHaveTextContent(/Transcribe from audio/);
  await user.click(within(lines).getByRole("button", { name: "Open Re-time…" }));
  const realign = await screen.findByRole("region", { name: "Re-time" });
  expect(
    within(realign).getByRole("button", { name: "Transcribe from audio" }),
  ).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Re-time" })).toBeNull());
  await user.type(screen.getByLabelText("First word text"), "hi");
  await user.click(screen.getByRole("button", { name: "Add first word" }));
  expect(screen.getAllByTestId("word-chip").map((c) => c.textContent)).toEqual(["hi"]);
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByLabelText("Start 1.1")).toHaveValue("00:07.50");
  expect(screen.queryByText("No lines yet.")).toBeNull();
  expect(screen.queryByRole("button", { name: "Open Re-time…" })).toBeNull();
});

test("time inputs show mm:ss.cc, commit typed times on blur or Enter, and revert invalid text", async () => {
  const user = userEvent.setup();
  renderEditor({
    lines: [
      [
        { word: "hello", start: 1.234, end: 1.5 },
        { word: "big", start: 1.6, end: 2 },
      ],
      [{ word: "bye", start: 3, end: 3.5 }],
    ],
  });
  const markReady = screen.getByRole("button", { name: "Mark ready" });
  await selectWord(user, "1.1");
  const start = screen.getByLabelText("Start 1.1") as HTMLInputElement;
  const end = screen.getByLabelText("End 1.1") as HTMLInputElement;
  expect(start.value).toBe("00:01.23");
  // Leaving the displayed (rounded) text untouched is not an edit.
  await user.click(start);
  await user.tab();
  expect(markReady).toBeEnabled();

  for (const bad of ["", "abc", "1:75", "-1"]) {
    await user.clear(start);
    if (bad) await user.type(start, bad);
    await user.tab();
    expect(start.value).toBe("00:01.23");
  }
  // Extra precision that rounds back to the current value is not an edit either.
  await user.clear(start);
  await user.type(start, "1.2341");
  await user.tab();
  expect(start.value).toBe("00:01.23");
  expect(markReady).toBeEnabled();
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();

  await user.clear(start);
  await user.type(start, "00:01.25");
  expect(markReady).toBeEnabled(); // not per keystroke
  await user.tab();
  expect(start.value).toBe("00:01.25");
  expect(markReady).toBeDisabled();

  await user.clear(end);
  await user.type(end, "0:1.4{Enter}");
  expect(end.value).toBe("00:01.40");
  await user.clear(end);
  await user.type(end, "1.45{Enter}"); // bare seconds are accepted too
  expect(end.value).toBe("00:01.45");

  const lines = await savedLines(user);
  expect(lines[0][0]).toEqual({ word: "hello", start: 1.25, end: 1.45 });
});

test("the timeline says it is loading until the audio and waveform are ready", async () => {
  let resolvePeaks!: (p: number[]) => void;
  vi.mocked(computePeaks).mockReturnValueOnce(
    new Promise<number[]>((resolve) => {
      resolvePeaks = resolve;
    }),
  );
  const { container } = renderEditor();
  const scroller = screen.getByTestId("karaoke-waveform");
  const status = () => screen.queryByTestId("timeline-status");
  // No duration yet: dragging cannot work, and the timeline says so.
  expect(status()).toHaveAttribute("role", "status");
  expect(status()).toHaveTextContent(/audio/i);
  expect(status()).toHaveTextContent(/drag/i);
  expect(scroller).toHaveAttribute("aria-busy", "true");

  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 10 });
  fireEvent.durationChange(audio);
  // Duration known, waveform still decoding (dragging already works).
  expect(status()).toHaveTextContent(/waveform/i);
  expect(status()).not.toHaveTextContent(/drag/i);
  expect(scroller).toHaveAttribute("aria-busy", "true");

  resolvePeaks([0.2, 0.8]);
  await waitFor(() => expect(status()).toBeNull());
  expect(scroller).not.toHaveAttribute("aria-busy");
  expect(screen.getByRole("img", { name: "Waveform timeline" })).toHaveAttribute("data-peaks", "2");
});

test("a waveform decoding failure ends the loading status and leaves an empty (no-bar) waveform", async () => {
  // computePeaks rejects by default (see the module mock).
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 10 });
  fireEvent.durationChange(audio);
  await waitFor(() => expect(screen.queryByTestId("timeline-status")).toBeNull());
  expect(screen.getByTestId("karaoke-waveform")).not.toHaveAttribute("aria-busy");
  // The failed peaks keep the placeholder "no waveform data" state: a single, bar-less peak.
  expect(screen.getByRole("img", { name: "Waveform timeline" }).getAttribute("data-peaks")).toBe(
    "1",
  );
});

test("zoomed timeline follows the playhead only while playing and reveals a selected word", async () => {
  const user = userEvent.setup();
  const long: KaraokeEditorVersion = {
    ...version,
    lines: [[{ word: "intro", start: 1, end: 1.5 }], [{ word: "late", start: 80, end: 80.4 }]],
  };
  // jsdom has no layout: give the timeline a 1000 px view and a real scroll position.
  const scroll = mockTimelineLayout();
  const { container } = renderEditor(long);
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(audio);
  // 10 s zoom on 1000 px → 100 px/s; the 2nd-line word sits at x 8000..8040.
  const spacer = screen.getByTestId("karaoke-waveform").firstElementChild as HTMLElement;
  expect(spacer.style.width).toBe("10000px"); // scroll width = 100 s × 100 px/s

  let now = 9.9; // x 990: inside the right-edge margin
  Object.defineProperty(audio, "currentTime", {
    configurable: true,
    get: () => now,
    set: (v: number) => {
      now = v;
    },
  });
  fireEvent.timeUpdate(audio);
  expect(scroll.left).toBe(0); // paused: the view never moves on its own

  fireEvent.play(audio);
  fireEvent.timeUpdate(audio);
  await waitFor(() => expect(scroll.left).toBe(890)); // playhead re-anchored ~10 % from the left

  fireEvent.pause(audio);
  now = 50;
  fireEvent.timeUpdate(audio);
  expect(scroll.left).toBe(890);

  await selectWord(user, "2.1");
  await waitFor(() => expect(scroll.left).toBe(8020 - 500)); // selected word centred
});

/** jsdom has no layout: give the timeline a 1000 px view and a real scroll position. */
function mockTimelineLayout() {
  const scroll = { left: 0 };
  const isTimeline = (el: HTMLElement) => el.dataset.testid === "karaoke-waveform";
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isTimeline(this) ? 1000 : 0;
  });
  vi.spyOn(Element.prototype, "scrollLeft", "get").mockImplementation(function (this: Element) {
    return isTimeline(this as HTMLElement) ? scroll.left : 0;
  });
  vi.spyOn(Element.prototype, "scrollLeft", "set").mockImplementation(function (
    this: Element,
    v: number,
  ) {
    if (isTimeline(this as HTMLElement)) scroll.left = v;
  });
  return scroll;
}

test("at Song zoom, clicking a line seeks to its start and zooms to 10 s centred on it; a gap only seeks", async () => {
  const user = userEvent.setup();
  const scroll = mockTimelineLayout();
  const { container } = renderEditor({
    lines: [
      [{ word: "intro", start: 1, end: 2 }],
      [
        { word: "late", start: 50, end: 51 },
        { word: "line", start: 51, end: 52 },
      ],
    ],
  });
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(audio);
  const seekTo = stubAudioTime(audio, 0);
  const zoomButton = (name: string) => screen.getByRole("button", { name });
  await user.click(zoomButton("Song"));
  expect(zoomButton("Song")).toHaveAttribute("aria-pressed", "true");
  const canvas = screen.getByRole("img", { name: "Waveform timeline" });

  // Song zoom on 1000 px → 10 px/s. x 300 (30 s) is in the gap between the lines.
  fireEvent.pointerDown(canvas, { clientX: 300, pointerId: 1 });
  fireEvent.pointerUp(canvas, { clientX: 300, pointerId: 1 });
  expect(seekTo).toHaveBeenLastCalledWith(30);
  expect(zoomButton("Song")).toHaveAttribute("aria-pressed", "true");

  // x 515 (51.5 s) is inside the second line (50..52 s): no drag, a line click.
  fireEvent.pointerDown(canvas, { clientX: 515, pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: 540, pointerId: 1 });
  fireEvent.pointerUp(canvas, { clientX: 540, pointerId: 1 });
  expect(seekTo).toHaveBeenLastCalledWith(50);
  expect(zoomButton("10 s")).toHaveAttribute("aria-pressed", "true");
  // 10 s zoom → 100 px/s; the line spans x 5000..5200, centred in the 1000 px view.
  expect(scroll.left).toBe(5100 - 500);
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled(); // nothing was dragged
});

test("Ctrl/⌘+wheel over the timeline steps the zoom; a plain wheel is left alone", () => {
  mockTimelineLayout();
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(audio);
  const scroller = screen.getByTestId("karaoke-waveform");
  const pressed = () =>
    within(screen.getByRole("group", { name: "Timeline zoom" }))
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-pressed") === "true")?.textContent;
  const reachedWindow = vi.fn();
  window.addEventListener("wheel", reachedWindow);
  const wheel = (init: WheelEventInit) => {
    now += 200;
    return fireEvent.wheel(scroller, init);
  };
  try {
    expect(pressed()).toBe("10 s");
    // A plain wheel is not intercepted (scrolls as usual, counts as hand scrolling).
    expect(wheel({ deltaY: -100 })).toBe(true);
    expect(pressed()).toBe("10 s");
    expect(reachedWindow).toHaveBeenCalledTimes(1);

    // Down zooms out, stopping at Song; no browser page zoom, no hand-scroll signal.
    expect(wheel({ deltaY: 100, ctrlKey: true })).toBe(false); // default prevented
    expect(pressed()).toBe("30 s");
    wheel({ deltaY: 100, metaKey: true });
    expect(pressed()).toBe("Song");
    wheel({ deltaY: 100, ctrlKey: true });
    expect(pressed()).toBe("Song");
    expect(reachedWindow).toHaveBeenCalledTimes(1);

    // Up zooms in; steps within 150 ms of the last are ignored.
    wheel({ deltaY: -100, ctrlKey: true });
    expect(pressed()).toBe("30 s");
    now += 50 - 200; // next wheel lands 50 ms after the last step
    wheel({ deltaY: -100, ctrlKey: true });
    expect(pressed()).toBe("30 s");
    wheel({ deltaY: -100, ctrlKey: true });
    expect(pressed()).toBe("10 s");
    wheel({ deltaY: -100, ctrlKey: true });
    expect(pressed()).toBe("10 s");
  } finally {
    window.removeEventListener("wheel", reachedWindow);
  }
});

/** A 2D context stub that records the blocks (rounded rects) and texts of the latest draw. */
function recordCanvas() {
  const blocks: { x: number; y: number; w: number; h: number }[] = [];
  const texts: { text: string; y: number }[] = [];
  const reset = () => {
    blocks.length = 0;
    texts.length = 0;
  };
  const ctx = new Proxy(
    {
      roundRect: (x: number, y: number, w: number, h: number) => blocks.push({ x, y, w, h }),
      fillText: (text: string, _x: number, y: number) => texts.push({ text, y }),
      // Every draw starts by clearing the canvas.
      clearRect: reset,
    } as Record<string | symbol, unknown>,
    {
      get: (target, key) => (key in target ? target[key] : () => {}),
      set: (target, key, value) => {
        target[key] = value;
        return true;
      },
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => ctx as unknown as CanvasRenderingContext2D,
  );
  return { blocks, texts };
}

test("the timeline draws a m:ss ruler, tall word blocks at 10 s and one block per line at Song zoom", async () => {
  const user = userEvent.setup();
  mockTimelineLayout();
  const canvas = recordCanvas();
  const { container } = renderEditor({
    lines: [
      [
        { word: "hello", start: 1, end: 1.5 },
        { word: "big", start: 1.6, end: 2 },
      ],
      [],
      [{ word: "bye", start: 65, end: 66 }],
    ],
  });
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(audio);
  // 10 s zoom: 100 px/s → a label every second; word blocks are ≥48 px tall below the ruler.
  const labels = () => canvas.texts.filter((t) => /^\d+:\d\d$/.test(t.text)).map((t) => t.text);
  expect(labels().slice(0, 3)).toEqual(["0:00", "0:01", "0:02"]);
  expect(canvas.blocks).toHaveLength(2); // "bye" is off-screen
  for (const block of canvas.blocks) {
    expect(block.h).toBeGreaterThanOrEqual(48);
    expect(block.y).toBeGreaterThanOrEqual(16);
  }

  await user.click(screen.getByRole("button", { name: "Song" }));
  // Song zoom: 10 px/s → a label every 10 s; one block per non-empty line.
  expect(labels()).toContain("1:00");
  expect(labels()).not.toContain("0:05");
  expect(canvas.blocks).toHaveLength(2);
  expect(canvas.texts.map((t) => t.text)).toEqual(expect.arrayContaining(["hello big", "bye"]));
});

test("selection clears after deleting the selected word", async () => {
  const user = userEvent.setup();
  renderEditor();
  await selectWord(user, "1.1");
  expect(screen.getAllByTestId("selected-word-editor")).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: /^Delete word/ }));
  expect(screen.queryAllByTestId("selected-word-editor")).toHaveLength(0);
  expect(screen.getAllByTestId("word-chip")).toHaveLength(2);
  for (const chip of screen.getAllByRole("button", { name: /^Select word/ })) {
    expect(chip).toHaveAttribute("aria-pressed", "false");
  }
});

/** Stub the audio clock: reads return `now`, writes are recorded. */
function stubAudioTime(audio: HTMLAudioElement, now: number) {
  const setter = vi.fn();
  Object.defineProperty(audio, "currentTime", { configurable: true, get: () => now, set: setter });
  return setter;
}

async function deleteWord(user: ReturnType<typeof userEvent.setup>, id: string) {
  await selectWord(user, id);
  await user.click(screen.getByRole("button", { name: `Delete word ${id}` }));
}

test("save keeps my place: audio time, selected word and scroll survive the remount", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  const user = userEvent.setup();
  const { container } = renderEditor();
  await selectWord(user, "1.2");
  await user.click(screen.getByRole("button", { name: "Start later 1.2" })); // unsaved edit
  stubAudioTime(container.querySelector("audio")!, 40);
  Object.defineProperty(window, "scrollY", { configurable: true, value: 337 });

  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v2"),
  );
  // The v2 editor is a fresh instance with the selection carried over.
  expect(screen.getByRole("button", { name: /^Select word 1.2:/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(window.scrollTo).toHaveBeenCalledWith(0, 337);
  // The time is applied once the new audio element has metadata, then only once.
  const setter = stubAudioTime(container.querySelector("audio")!, 0);
  fireEvent.loadedMetadata(container.querySelector("audio")!);
  expect(setter).toHaveBeenCalledWith(40);
  fireEvent.loadedMetadata(container.querySelector("audio")!);
  expect(setter).toHaveBeenCalledTimes(1);
  // No leave prompt for Save's own navigation.
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("save drops the selection when the saved version has no such word, but keeps time and scroll", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  const user = userEvent.setup();
  const short = { ...version, id: "v2", jobStatus: null, lines: [version.lines[0]!] };
  const { container } = renderEditor({}, "v0", { v2: short });
  await selectWord(user, "2.1");
  await user.click(screen.getByRole("button", { name: "Start later 2.1" })); // unsaved edit
  stubAudioTime(container.querySelector("audio")!, 12);
  Object.defineProperty(window, "scrollY", { configurable: true, value: 90 });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v2"),
  );
  expect(screen.queryAllByTestId("selected-word-editor")).toHaveLength(0);
  expect(window.scrollTo).toHaveBeenCalledWith(0, 90);
  const setter = stubAudioTime(container.querySelector("audio")!, 0);
  fireEvent.loadedMetadata(container.querySelector("audio")!);
  expect(setter).toHaveBeenCalledWith(12);
});

test("a failed save stays put with edits intact", async () => {
  fetchMock.mockImplementation(() => json({ success: false, error: "boom" }, 500));
  const user = userEvent.setup();
  renderEditor();
  await deleteWord(user, "2.1");
  await user.click(screen.getByRole("button", { name: "Save" }));
  // The outcome shows in the pinned player, in view however far the page is scrolled.
  const alert = await screen.findByRole("alert");
  expect(screen.getByRole("region", { name: "Player" })).toContainElement(alert);
  expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v1");
  expect(screen.getAllByTestId("word-chip")).toHaveLength(2);
  expect(window.scrollTo).not.toHaveBeenCalled();
});

test("leaving with unsaved edits asks first; Stay keeps edits, Leave navigates", async () => {
  const user = userEvent.setup();
  renderEditor();
  await deleteWord(user, "2.1");

  await user.click(screen.getByRole("link", { name: "← track" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText(/leave without saving/i)).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Stay" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v1");
  expect(screen.getAllByTestId("word-chip")).toHaveLength(2);

  // A history link to another version is guarded too.
  const history = await openSheet(user, "Versions");
  await user.click(within(history).getAllByRole("link")[1]!);
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Leave" }),
  );
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v0"),
  );
});

test("leaving without edits navigates directly", async () => {
  const user = userEvent.setup();
  renderEditor();
  await user.click(screen.getByRole("link", { name: "← track" }));
  await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/library/t1"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("tab close/reload is guarded only while there are unsaved edits", async () => {
  const user = userEvent.setup();
  renderEditor();
  const fire = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };
  expect(fire()).toBe(false);
  await deleteWord(user, "2.1");
  expect(fire()).toBe(true);
});

test("same-path navigations (restore) are never blocked by unsaved edits", async () => {
  fetchMock.mockImplementation(() => json({ success: true, currentVersionId: "v1" }));
  const user = userEvent.setup();
  renderEditor();
  await deleteWord(user, "2.1");
  const history = await openSheet(user, "Versions");
  await user.click(within(history).getByRole("button", { name: restoreName(versions[2]!) }));
  expect(await screen.findByText("Restored")).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getAllByTestId("word-chip")).toHaveLength(2);
});

test("re-time and transcribe from audio with unsaved edits confirm first; Cancel keeps edits", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v3", jobId: "j1" }));
  const user = userEvent.setup();
  renderEditor();
  await deleteWord(user, "2.1");

  await openSheet(user, "Re-time…");
  await user.click(screen.getByRole("button", { name: "Transcribe from audio" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
  );
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getAllByTestId("word-chip")).toHaveLength(2);

  await openSheet(user, "Re-time…");
  await user.click(screen.getByRole("button", { name: "Re-time" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: /discard edits and re-time/i,
    }),
  );
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v3"),
  );
  expect(bodyOf("/resources/karaoke/re-align").get("text")).toBe("hello big\nbye");
  // The editor's own navigation does not trigger the leave prompt.
  expect(screen.queryByRole("alertdialog")).toBeNull();

  // Confirming transcribe from audio posts an explicit empty text and navigates, also unprompted.
  fetchMock.mockClear();
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v4", jobId: "j2" }));
  await deleteWord(user, "2.1");
  await openSheet(user, "Re-time…");
  await user.click(screen.getByRole("button", { name: "Transcribe from audio" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: /discard edits and transcribe from audio/i,
    }),
  );
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v4"),
  );
  const retranscribe = bodyOf("/resources/karaoke/re-align");
  expect(retranscribe.get("versionId")).toBe("v3");
  expect(retranscribe.get("text")).toBe("");
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("a finished generation job reloads the editor with the new lines", async () => {
  const db: Record<string, KaraokeEditorVersion> = {
    v1: { ...version, jobStatus: "processing", lines: [] },
  };
  const { router } = renderEditor({ jobStatus: "processing", lines: [] }, "v0", db);
  expect(screen.queryAllByTestId("word-chip")).toHaveLength(0);
  db.v1 = { ...version, jobStatus: "completed" };
  await router.revalidate();
  await waitFor(() => expect(screen.getAllByTestId("word-chip")).toHaveLength(3));
});

/** Press a key the way a user does when focus is outside text fields. */
function press(key: string, init: Partial<KeyboardEventInit> = {}) {
  const target = document.activeElement ?? document.body;
  fireEvent.keyDown(target, { key, ...init });
  fireEvent.keyUp(target, { key, ...init });
}

/** A controllable audio clock: `clock.now` is read back, and seeks move it and are recorded. */
function audioClock(audio: HTMLAudioElement, now = 0) {
  const clock = { now, seeks: [] as number[], paused: true };
  Object.defineProperty(audio, "currentTime", {
    configurable: true,
    get: () => clock.now,
    set: (v: number) => {
      clock.seeks.push(v);
      clock.now = v;
    },
  });
  Object.defineProperty(audio, "paused", { configurable: true, get: () => clock.paused });
  return clock;
}

const chip = (id: string) =>
  screen.getByRole("button", { name: new RegExp(`^Select word ${id}:`) });

test("keyboard: Space plays/pauses, arrows walk words across lines, S/E/[ ] { } time the word, typing never triggers shortcuts", async () => {
  const user = userEvent.setup();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const { container } = renderEditor();
  const clock = audioClock(container.querySelector("audio")!, 1.2);

  press(" ");
  expect(play).toHaveBeenCalledTimes(1);
  // Holding Space: auto-repeat keydowns don't toggle again, but still block scrolling.
  expect(fireEvent.keyDown(document.body, { key: " ", repeat: true })).toBe(false);
  expect(play).toHaveBeenCalledTimes(1);
  clock.paused = false;
  press(" ");
  expect(pause).toHaveBeenCalledTimes(1);
  clock.paused = true;

  // No selection: → picks the first word still running at the playhead.
  press("ArrowRight");
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
  expect(clock.seeks.at(-1)).toBe(1);
  press("ArrowRight");
  press("ArrowRight"); // across the line break
  expect(chip("2.1")).toHaveAttribute("aria-pressed", "true");
  expect(clock.seeks.at(-1)).toBe(3);
  press("ArrowRight"); // last word: stays
  expect(chip("2.1")).toHaveAttribute("aria-pressed", "true");
  press("ArrowLeft");
  expect(chip("1.2")).toHaveAttribute("aria-pressed", "true");
  expect(clock.seeks.at(-1)).toBe(1.6);
  press("ArrowLeft", { altKey: true }); // Alt+← is browser Back: not ours
  expect(chip("1.2")).toHaveAttribute("aria-pressed", "true");

  const start = () => (screen.getByLabelText("Start 1.2") as HTMLInputElement).value;
  const end = () => (screen.getByLabelText("End 1.2") as HTMLInputElement).value;
  clock.now = 1.7;
  press("s");
  clock.now = 1.9;
  press("e");
  expect([start(), end()]).toEqual(["00:01.70", "00:01.90"]);
  press("[");
  expect(start()).toBe("00:01.65");
  press("]");
  press("]");
  expect(start()).toBe("00:01.75");
  press("{");
  expect(end()).toBe("00:01.85");
  press("}");
  expect(end()).toBe("00:01.90");
  for (let i = 0; i < 20; i++) press("[");
  expect(start()).toBe("00:01.00"); // clamped at the previous word's start
  for (let i = 0; i < 40; i++) press("}");
  expect(end()).toBe("00:03.00"); // clamped at the next line's first start
  press("e", { ctrlKey: true }); // Ctrl+key is the browser's
  clock.now = 2.5;
  press("e", { metaKey: true });
  expect(end()).toBe("00:03.00");

  // Keys typed into the Word input, a time input or the Lyrics textarea edit text only.
  const word = screen.getByLabelText("Word 1.2");
  await user.type(word, " se[[]{{}t?");
  expect(word).toHaveValue("big se[]{}t?");
  await user.type(screen.getByLabelText("End 1.2"), "t");
  await user.click(screen.getByRole("button", { name: "Re-time…" }));
  const lyrics = await screen.findByLabelText("Lyrics text");
  await user.type(lyrics, " t?");
  expect(lyrics).toHaveValue("hello big\nbye t?");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("region", { name: "Re-time" })).toBeNull());
  expect(play).toHaveBeenCalledTimes(1);
  expect(start()).toBe("00:01.00");
  expect(screen.getByRole("button", { name: "Tap mode" })).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByRole("region", { name: "Keyboard shortcuts" })).toBeNull();

  // ? and the Shortcuts button list every binding.
  (document.activeElement as HTMLElement | null)?.blur();
  press("?");
  const help = await screen.findByRole("region", { name: "Keyboard shortcuts" });
  for (const keys of [
    "Space",
    "← / →",
    "↑ / ↓",
    "L",
    "Shift+L",
    "S",
    "E",
    "[ / ]",
    "Shift+[ / Shift+]",
    "T",
    "?",
  ]) {
    expect(within(help).getByText(keys, { selector: "kbd" })).toBeInTheDocument();
  }
  expect(within(help).getByText(/Ctrl\+Y/)).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Keyboard shortcuts" })).toBeNull(),
  );
  await user.click(screen.getByRole("button", { name: "Shortcuts" }));
  expect(await screen.findByRole("region", { name: "Keyboard shortcuts" })).toBeInTheDocument();
});

test("tap mode re-times a 6-word line with S taps, without the mouse or seeking", async () => {
  const draft = ["one", "two", "three", "four", "five", "six"].map((word, i) => ({
    word,
    start: 10 + i,
    end: 10.4 + i,
  }));
  const { container } = renderEditor({ lines: [draft] });
  const clock = audioClock(container.querySelector("audio")!, 0);
  press("ArrowRight");
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
  const tapHint = "Tap mode: press S as each word starts";
  const player = screen.getByRole("region", { name: "Player" });
  expect(within(player).queryByText(tapHint)).toBeNull();
  press("t");
  expect(screen.getByRole("button", { name: "Tap mode" })).toHaveAttribute("aria-pressed", "true");
  // The player says what tap mode does in visible text, not only a tooltip.
  expect(within(player).getByText(tapHint)).toBeInTheDocument();
  const seeks = clock.seeks.length;
  const taps = [2, 2.5, 3, 3.6, 4.1, 4.7];
  taps.forEach((t, i) => {
    expect(chip(`1.${i + 1}`)).toHaveAttribute("aria-pressed", "true");
    clock.now = t;
    press("s");
  });
  expect(chip("1.6")).toHaveAttribute("aria-pressed", "true"); // last word: selection stays
  expect(clock.seeks).toHaveLength(seeks);
  const lines = await savedLines(userEvent.setup());
  expect(lines[0].map((w: { start: number }) => w.start)).toEqual(taps);
  // Each word ends no later than the next tap, so the preview's active word follows the taps.
  lines[0].slice(0, -1).forEach((w: { end: number }, i: number) => {
    expect(w.end).toBeLessThanOrEqual(taps[i + 1]!);
  });
});

test("undo/redo: delete, merge, line break, typing and a timeline drag are one step each; history ends with Save", async () => {
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  const user = userEvent.setup();
  // A 1000 px timeline at 10 s zoom: 100 px per second.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.dataset.testid === "karaoke-waveform" ? 1000 : 0;
  });
  vi.spyOn(Element.prototype, "scrollLeft", "get").mockReturnValue(0);
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(audio);
  const undoBtn = screen.getByRole("button", { name: "Undo" });
  const redoBtn = screen.getByRole("button", { name: "Redo" });
  const markReady = screen.getByRole("button", { name: "Mark ready" });
  const chips = () => screen.getAllByTestId("word-chip").map((c) => c.textContent);
  const lineCount = () => screen.getAllByRole("button", { name: /^Join line/ }).length;
  expect(undoBtn).toBeDisabled();
  expect(redoBtn).toBeDisabled();
  press("z", { ctrlKey: true }); // nothing to undo: no-op
  expect(chips()).toEqual(["hello", "big", "bye"]);

  await deleteWord(user, "2.1");
  expect(chips()).toEqual(["hello", "big"]);
  expect(markReady).toBeDisabled();
  (document.activeElement as HTMLElement).blur();
  press("z", { ctrlKey: true });
  expect(chips()).toEqual(["hello", "big", "bye"]);
  expect(markReady).toBeEnabled(); // back to the loaded lines: nothing unsaved
  expect(undoBtn).toBeDisabled();
  expect(redoBtn).toBeEnabled();
  press("z", { metaKey: true, shiftKey: true });
  expect(chips()).toEqual(["hello", "big"]);
  expect(redoBtn).toBeDisabled();
  await user.click(undoBtn);
  expect(chips()).toEqual(["hello", "big", "bye"]);
  (document.activeElement as HTMLElement).blur();
  press("y", { ctrlKey: true });
  expect(chips()).toEqual(["hello", "big"]);
  await user.click(undoBtn);

  await selectWord(user, "1.1");
  await user.click(screen.getByRole("button", { name: "Merge with next 1.1" }));
  expect(chips()).toEqual(["hellobig", "bye"]);
  await user.click(undoBtn);
  expect(chips()).toEqual(["hello", "big", "bye"]);

  await selectWord(user, "1.2");
  await user.click(screen.getByRole("button", { name: "Break line here 1.2" }));
  expect(lineCount()).toBe(3);
  await user.click(undoBtn);
  expect(lineCount()).toBe(2);
  await user.click(redoBtn);
  expect(lineCount()).toBe(3);
  await user.click(undoBtn);

  // Typing into one Word input is one step, not one per key.
  await selectWord(user, "1.1");
  await user.type(screen.getByLabelText("Word 1.1"), "yo");
  expect(chips()[0]).toBe("helloyo");
  await user.click(undoBtn);
  expect(chips()[0]).toBe("hello");

  // A drag of "bye"'s start edge (x 300) over several frames is a single step.
  await selectWord(user, "2.1");
  const canvas = screen.getByRole("img", { name: "Waveform timeline" });
  fireEvent.pointerDown(canvas, { clientX: 300, pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: 310, pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: 320, pointerId: 1 });
  fireEvent.pointerUp(canvas, { clientX: 320, pointerId: 1 });
  expect(screen.getByLabelText("Start 2.1")).toHaveValue("00:03.20");
  await user.click(undoBtn);
  expect(screen.getByLabelText("Start 2.1")).toHaveValue("00:03.00");
  expect(undoBtn).toBeDisabled();
  await user.click(redoBtn);
  expect(screen.getByLabelText("Start 2.1")).toHaveValue("00:03.20");

  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByTestId("where").textContent).toBe("/library/t1/karaoke/v2"),
  );
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();
});

test("a timeline drag clamped to no change records no undo step", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.dataset.testid === "karaoke-waveform" ? 1000 : 0;
  });
  vi.spyOn(Element.prototype, "scrollLeft", "get").mockReturnValue(0);
  const { container } = renderEditor({
    lines: [[{ word: "a", start: 1, end: 2 }], [{ word: "b", start: 2, end: 3 }]],
  });
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(audio);
  // "a"'s end edge (x 200) dragged right is held at "b"'s start.
  const canvas = screen.getByRole("img", { name: "Waveform timeline" });
  fireEvent.pointerDown(canvas, { clientX: 200, pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: 230, pointerId: 1 });
  fireEvent.pointerUp(canvas, { clientX: 230, pointerId: 1 });
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("the word list is a single tab stop; arrows move focus within it", async () => {
  const user = userEvent.setup();
  renderEditor();
  const lines = screen.getByRole("region", { name: "Lines" });
  const tabStops = () =>
    within(lines)
      .getAllByRole("button")
      .filter((b) => b.tabIndex >= 0);
  expect(tabStops()).toEqual([chip("1.1")]);

  // Tabbing from the player lands on the list once, then leaves it.
  screen.getByRole("button", { name: "10 s" }).focus();
  await user.tab();
  expect(document.activeElement).toBe(chip("1.1"));
  await user.tab();
  expect(document.activeElement).not.toHaveAttribute("data-word-chip");

  await selectWord(user, "1.2");
  expect(document.activeElement).toBe(chip("1.2"));
  await user.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(chip("2.1"));
  expect(chip("2.1")).toHaveAttribute("aria-pressed", "true");
  const chipStops = tabStops().filter((b) => b.hasAttribute("data-word-chip"));
  expect(chipStops).toEqual([chip("2.1")]);
  // Only the selected line's Join is a tab stop.
  await selectWord(user, "1.1");
  const join1 = screen.getByRole("button", { name: "Join line 1 with next" });
  expect(join1.tabIndex).toBe(0);
  expect(join1).toBeEnabled();
  expect(screen.getByRole("button", { name: "Join line 2 with next" }).tabIndex).toBe(-1);
});

test("linesFollowScroll keeps a line fully between the pinned player and the window bottom", () => {
  // Player bottom at 200, window 800 high.
  expect(linesFollowScroll(300, 340, 200, 800)).toBeNull(); // in view
  expect(linesFollowScroll(200, 800, 200, 800)).toBeNull(); // exactly fits
  expect(linesFollowScroll(780, 820, 200, 800)).toBe(780 - 208); // below: top just under the player
  expect(linesFollowScroll(180, 220, 200, 800)).toBe(-28); // under the player: scroll up
  expect(linesFollowScroll(-500, -460, 200, 800)).toBe(-708); // far above
});

/** jsdom has no layout: place line boxes (by index) and the pinned player in the viewport. */
function fakeLayout(lineTops: number[], playerBottom: number) {
  const rect = (top: number, bottom: number) =>
    ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top }) as DOMRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const index = this.getAttribute("data-line-index");
    if (index !== null) {
      const top = lineTops[Number(index)]!;
      return rect(top, top + 40);
    }
    if (this.getAttribute("aria-label") === "Player") return rect(0, playerBottom);
    return rect(0, 0);
  });
}

test("while playing, Lines marks the playing word and line and follows them below the player until a hand scroll", async () => {
  const user = userEvent.setup();
  fakeLayout([900, 1000], 200); // both lines below jsdom's 768 px window
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  const clock = audioClock(audio, 1.2); // inside "hello" (1.1)
  const scroll = vi.mocked(window.scrollTo);
  const marker = (l: number) =>
    within(screen.getAllByTestId("karaoke-line")[l]!).queryByTestId("playing-line-marker");
  const playingChips = () =>
    screen
      .getAllByTestId("word-chip")
      .filter((c) => c.hasAttribute("data-playing"))
      .map((c) => c.textContent);

  // Paused: the playing word is marked, but the list never moves on its own.
  fireEvent.timeUpdate(audio);
  expect(playingChips()).toEqual(["hello"]);
  expect(marker(0)).toHaveTextContent("Playing");
  expect(marker(1)).toBeNull();
  // The preview uses the same playing look (not the selected indigo fill).
  const previewWord = within(screen.getByTestId("preview-lines")).getByText("hello");
  expect(previewWord).toHaveAttribute("data-playing");
  expect(previewWord).not.toHaveClass("bg-primary");
  expect(scroll).not.toHaveBeenCalled();

  // Playing: line 1 (top 900) is below the window, so it scrolls just under the player.
  clock.paused = false;
  fireEvent.play(audio);
  await waitFor(() => expect(scroll).toHaveBeenCalledWith({ top: 900 - 208 }));

  // Selected wins over playing; the line marker stays.
  await selectWord(user, "1.1");
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
  expect(playingChips()).toEqual([]);
  expect(marker(0)).not.toBeNull();

  // Between lines: nothing is playing.
  clock.now = 2.5;
  fireEvent.timeUpdate(audio);
  expect(playingChips()).toEqual([]);
  expect(screen.queryByTestId("playing-line-marker")).toBeNull();

  // A touch drag on the pinned player (timeline editing) is not a hand scroll of the page.
  fireEvent.touchMove(screen.getByRole("img", { name: "Waveform timeline" }));
  scroll.mockClear();
  clock.now = 1.2;
  fireEvent.timeUpdate(audio);
  await waitFor(() => expect(scroll).toHaveBeenCalledWith({ top: 900 - 208 }));
  clock.now = 2.5;
  fireEvent.timeUpdate(audio);

  // A hand scroll pauses following: line 2 starts playing, nothing scrolls.
  scroll.mockClear();
  fireEvent.wheel(window, { deltaY: 120 });
  clock.now = 3.2;
  fireEvent.timeUpdate(audio);
  expect(playingChips()).toEqual(["bye"]);
  expect(marker(1)).not.toBeNull();
  expect(scroll).not.toHaveBeenCalled();

  // The next play resumes it.
  fireEvent.pause(audio);
  fireEvent.play(audio);
  await waitFor(() => expect(scroll).toHaveBeenCalledWith({ top: 1000 - 208 }));

  // Paused again: a seek to another line never scrolls.
  fireEvent.pause(audio);
  scroll.mockClear();
  await selectWord(user, "1.2");
  clock.now = 1.7;
  fireEvent.timeUpdate(audio);
  expect(marker(0)).not.toBeNull();
  expect(scroll).not.toHaveBeenCalled();
});

test("Play line and L play one line then pause; Shift+L loops it until the editor pauses", async () => {
  const user = userEvent.setup();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  // The preview video follows the audio too; count the audio's calls only.
  const calls = (spy: typeof play | typeof pause) =>
    spy.mock.contexts.filter((c) => c === audio).length;
  const clock = audioClock(audio, 0);
  const started = () => {
    clock.paused = false;
    fireEvent.play(audio);
  };
  const stopped = () => {
    clock.paused = true;
    fireEvent.pause(audio);
  };

  // The button: line 2 ("bye", 3–3.5) plays from its start and pauses at its end.
  const playLine2 = screen.getByRole("button", { name: "Play line 2" });
  expect(playLine2).toHaveAttribute("title", expect.stringMatching(/\bL\b.*Shift\+L/));
  expect(playLine2.tabIndex).toBe(-1); // only the selected line's button is a tab stop
  await user.click(playLine2);
  expect(clock.seeks.at(-1)).toBe(3);
  expect(calls(play)).toBe(1);
  started();
  clock.now = 3.4;
  fireEvent.timeUpdate(audio);
  expect(calls(pause)).toBe(0);
  clock.now = 3.5;
  fireEvent.timeUpdate(audio);
  expect(calls(pause)).toBe(1);
  stopped();

  // L with 1.2 selected plays line 1 (1–2); the end is caught between timeupdates too.
  await selectWord(user, "1.2");
  expect(screen.getByRole("button", { name: "Play line 1" }).tabIndex).toBe(0);
  press("l");
  expect(clock.seeks.at(-1)).toBe(1);
  expect(calls(play)).toBe(2);
  fireEvent.keyDown(document.body, { key: "l", repeat: true });
  expect(calls(play)).toBe(2); // held: acts once
  started();
  clock.now = 2.01;
  await waitFor(() => expect(calls(pause)).toBe(2));
  stopped();

  // Another seek ends the range: play line 1, then click a chip of line 2.
  press("l");
  started();
  await selectWord(user, "2.1");
  clock.now = 3.2;
  fireEvent.timeUpdate(audio);
  expect(calls(pause)).toBe(2);
  stopped();

  // Shift+L loops line 2 back to its start at the end, until a pause.
  press("L", { shiftKey: true });
  started();
  const seeks = clock.seeks.length;
  clock.now = 3.55;
  fireEvent.timeUpdate(audio);
  expect(clock.seeks.slice(seeks)).toEqual([3]);
  clock.now = 3.6;
  fireEvent.timeUpdate(audio);
  expect(clock.seeks.slice(seeks)).toEqual([3, 3]);
  expect(calls(pause)).toBe(2);
  stopped(); // the editor pauses: the loop ends
  started();
  clock.now = 3.7;
  fireEvent.timeUpdate(audio);
  expect(clock.seeks.slice(seeks)).toEqual([3, 3]);
  expect(calls(pause)).toBe(2);
});

test("a seek from outside the editor or a failed play ends a Play line range", async () => {
  const user = userEvent.setup();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  const calls = (spy: typeof play | typeof pause) =>
    spy.mock.contexts.filter((c) => c === audio).length;
  const clock = audioClock(audio, 0);

  // Shift+L on line 1, then the audio is seeked elsewhere: the loop is gone.
  await selectWord(user, "1.1");
  press("L", { shiftKey: true });
  clock.paused = false;
  fireEvent.play(audio);
  fireEvent.seeking(audio); // the range's own seek (to 1) keeps it
  clock.now = 2.6;
  fireEvent.seeking(audio);
  const seeks = clock.seeks.length;
  clock.now = 3.6;
  fireEvent.timeUpdate(audio);
  expect(clock.seeks.length).toBe(seeks);
  expect(calls(pause)).toBe(0);
  clock.paused = true;
  fireEvent.pause(audio);

  // A play that fails leaves no range for a later play to stop at.
  play.mockRejectedValueOnce(new Error("no source"));
  press("l");
  await waitFor(() => expect(calls(play)).toBe(2));
  await Promise.resolve();
  clock.paused = false;
  fireEvent.play(audio);
  clock.now = 2.5;
  fireEvent.timeUpdate(audio);
  expect(calls(pause)).toBe(0);
});

test("↑/↓ select the first word of the previous / next line, skipping empty lines; the typing guard applies", async () => {
  const user = userEvent.setup();
  const { container } = renderEditor({
    lines: [
      [
        { word: "a", start: 1, end: 1.5 },
        { word: "b", start: 1.6, end: 2 },
      ],
      [],
      [{ word: "c", start: 3, end: 3.5 }],
      [{ word: "d", start: 4, end: 4.5 }],
    ],
  });
  const clock = audioClock(container.querySelector("audio")!, 0);
  // An empty line keeps a plain label.
  expect(screen.queryByRole("button", { name: "Play line 2" })).toBeNull();
  expect(screen.getAllByTestId("karaoke-line")[1]).toHaveTextContent("Line 2");

  // No selection: nothing happens and the page may scroll.
  expect(fireEvent.keyDown(document.body, { key: "ArrowDown" })).toBe(true);
  expect(screen.getAllByTestId("word-chip").filter((c) => c.ariaPressed === "true")).toEqual([]);

  await selectWord(user, "1.2");
  await user.keyboard("{ArrowDown}");
  expect(chip("3.1")).toHaveAttribute("aria-pressed", "true"); // the empty line 2 is skipped
  expect(clock.seeks.at(-1)).toBe(3);
  expect(document.activeElement).toBe(chip("3.1")); // focus follows the chip
  press("ArrowDown");
  expect(chip("4.1")).toHaveAttribute("aria-pressed", "true");
  expect(fireEvent.keyDown(document.body, { key: "ArrowDown" })).toBe(false); // last line: stays
  expect(chip("4.1")).toHaveAttribute("aria-pressed", "true");
  press("ArrowUp", { altKey: true });
  expect(chip("4.1")).toHaveAttribute("aria-pressed", "true");
  press("ArrowUp");
  press("ArrowUp");
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
  expect(clock.seeks.at(-1)).toBe(1);
  press("ArrowUp"); // first line: stays
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");

  // Typing in the Word input: arrows stay in the field.
  await user.click(screen.getByLabelText("Word 1.1"));
  await user.keyboard("{ArrowDown}");
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
});

/** Give the audio element a known duration and announce its metadata. */
function loadDuration(audio: HTMLAudioElement, seconds: number) {
  Object.defineProperty(audio, "duration", { configurable: true, get: () => seconds });
  fireEvent.loadedMetadata(audio);
}

test("the transport replaces the native audio bar: play/pause, Back 2 s, progress bar, mm:ss.cc time and speed", async () => {
  const user = userEvent.setup();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  const video = container.querySelector("video")!;
  // The audio element stays the clock but shows no native bar.
  expect(audio).not.toHaveAttribute("controls");
  const transport = screen.getByRole("group", { name: "Transport" });
  const button = (name: string) => within(transport).getByRole("button", { name });
  const time = within(transport).getByTestId("transport-time");
  const slider = within(transport).getByRole("slider", { name: "Seek" });
  expect(time).toHaveTextContent("00:00.00 / --:--.--");
  expect(slider).toHaveAttribute("aria-disabled", "true");
  // One readout: the progress bar's own m:ss row is left out.
  expect(within(transport).queryByTestId("player-seek-elapsed")).toBeNull();
  await waitFor(() => expect(button("Play")).toBeEnabled());

  const clock = audioClock(audio, 0);
  loadDuration(audio, 168);
  expect(time).toHaveTextContent("00:00.00 / 02:48.00");
  expect(slider).not.toHaveAttribute("aria-disabled");
  clock.now = 64.5;
  fireEvent.timeUpdate(audio);
  expect(time).toHaveTextContent("01:04.50 / 02:48.00");
  expect(slider).toHaveAttribute("aria-valuetext", "1:04 of 2:48");

  // Play / Pause drive the audio element and follow its state.
  await user.click(button("Play"));
  expect(play.mock.contexts.filter((c) => c === audio)).toHaveLength(1);
  clock.paused = false;
  fireEvent.play(audio);
  await user.click(button("Pause"));
  expect(pause.mock.contexts.filter((c) => c === audio)).toHaveLength(1);
  clock.paused = true;
  fireEvent.pause(audio);
  expect(button("Play")).toBeInTheDocument();

  // Back 2 s goes back two seconds, never below 0.
  await user.click(button("Back 2 s"));
  expect(clock.seeks.at(-1)).toBe(62.5);
  clock.now = 1.2;
  await user.click(button("Back 2 s"));
  expect(clock.seeks.at(-1)).toBe(0);

  // Speed chips set the audio clock's rate (kept across a metadata reload); the video follows.
  const speed = within(transport).getByRole("group", { name: "Speed" });
  const chipFor = (name: string) => within(speed).getByRole("button", { name });
  expect(chipFor("1×")).toHaveAttribute("aria-pressed", "true");
  fireEvent.loadedMetadata(video);
  await user.click(chipFor("0.75×"));
  expect(chipFor("0.75×")).toHaveAttribute("aria-pressed", "true");
  expect(chipFor("1×")).toHaveAttribute("aria-pressed", "false");
  expect([audio.playbackRate, audio.defaultPlaybackRate]).toEqual([0.75, 0.75]);
  expect(video.playbackRate).toBe(0.75);
  audio.playbackRate = 1;
  loadDuration(audio, 168);
  expect(audio.playbackRate).toBe(0.75);
  await user.click(chipFor("0.5×"));
  fireEvent.timeUpdate(audio);
  expect([audio.playbackRate, video.playbackRate]).toEqual([0.5, 0.5]);
});

test("the progress bar keeps its own keys: arrows seek without moving the word selection; only Space and Ctrl/⌘+S run", async () => {
  const user = userEvent.setup();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  fetchMock.mockImplementation(() => json({ success: true, versionId: "v2" }));
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  const clock = audioClock(audio, 0);
  loadDuration(audio, 168);

  await selectWord(user, "1.1");
  await user.click(screen.getByRole("button", { name: "Start later 1.1" })); // unsaved edit
  const start = () => (screen.getByLabelText("Start 1.1") as HTMLInputElement).value;
  expect(start()).toBe("00:01.05");

  const slider = screen.getByRole("slider", { name: "Seek" });
  slider.focus();
  press("ArrowRight");
  expect(clock.seeks.at(-1)).toBe(6); // the word start (1) + 5 s
  expect(chip("1.1")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /^Select word 1.2:/ })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  clock.now = 7;
  press("s");
  expect(start()).toBe("00:01.05");
  // Space still plays/pauses (and is prevented, so the page does not scroll).
  expect(fireEvent.keyDown(slider, { key: " " })).toBe(false);
  expect(fireEvent.keyUp(slider, { key: " " })).toBe(false);
  expect(play).toHaveBeenCalledTimes(1);
  press("z", { ctrlKey: true }); // undo is not run from the progress bar
  expect(start()).toBe("00:01.05");
  press("s", { ctrlKey: true });
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith("/resources/karaoke/save-edit", expect.anything()),
  );
});

test("the preview always reserves three rows, so the player keeps its height on first play", async () => {
  const { container } = renderEditor();
  const preview = screen.getByTestId("preview-lines");
  const rows = () => Array.from(preview.querySelectorAll("[data-preview-row]"));
  expect(rows()).toHaveLength(3);
  expect(rows().every((row) => row.getAttribute("aria-hidden") === "true")).toBe(true);

  const audio = container.querySelector("audio")!;
  audioClock(audio, 1.2);
  fireEvent.play(audio);
  fireEvent.timeUpdate(audio);
  expect(rows()).toHaveLength(3);
  const [first, second, third] = rows();
  expect(first).toHaveTextContent(/hello\s*big/);
  expect(first).not.toHaveAttribute("aria-hidden");
  expect(second).toHaveTextContent("bye");
  expect(third).toHaveAttribute("aria-hidden", "true");
});

test("playing the editor audio pauses the app's player when it is playing, and nothing more", async () => {
  const appPlayer = {
    isPlaying: true,
    isBuffering: false,
    pauseTrack: vi.fn(),
  } as unknown as AudioPlayerContextType & { isPlaying: boolean };
  const { container } = renderEditor({}, "v0", {}, { appPlayer });
  const audio = container.querySelector("audio")!;
  fireEvent.play(audio);
  expect(appPlayer.pauseTrack).toHaveBeenCalledTimes(1);
  fireEvent.pause(audio);
  appPlayer.isPlaying = false;
  fireEvent.play(audio);
  expect(appPlayer.pauseTrack).toHaveBeenCalledTimes(1);
  // Buffering counts as busy too.
  fireEvent.pause(audio);
  (appPlayer as { isBuffering: boolean }).isBuffering = true;
  fireEvent.play(audio);
  expect(appPlayer.pauseTrack).toHaveBeenCalledTimes(2);
});

test("a seek from the progress bar or Back 2 s ends a Play line range", async () => {
  const user = userEvent.setup();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  const pauses = () => pause.mock.contexts.filter((c) => c === audio).length;
  const clock = audioClock(audio, 0);
  loadDuration(audio, 168);
  await waitFor(() => expect(screen.getByRole("button", { name: "Back 2 s" })).toBeEnabled());

  // Play line 1 (1 s to 2 s), then seek with the progress bar: no pause at the line end.
  await selectWord(user, "1.1");
  press("l");
  clock.paused = false;
  fireEvent.play(audio);
  const slider = screen.getByRole("slider", { name: "Seek" });
  slider.focus();
  press("ArrowRight");
  expect(clock.seeks.at(-1)).toBe(6);
  clock.now = 2.1;
  fireEvent.timeUpdate(audio);
  expect(pauses()).toBe(0);

  // Again, ended by Back 2 s.
  chip("1.1").focus();
  press("l");
  expect(clock.seeks.at(-1)).toBe(1);
  await user.click(screen.getByRole("button", { name: "Back 2 s" }));
  expect(clock.seeks.at(-1)).toBe(0);
  clock.now = 2.1;
  fireEvent.timeUpdate(audio);
  expect(pauses()).toBe(0);
});

test("Lines: a pause of more than 2 s widens the gap; on a wide window the one selected-word editor sits beside Lines", async () => {
  const user = userEvent.setup();
  const lines = [
    [{ word: "a", start: 1, end: 1.5 }],
    [],
    [{ word: "b", start: 4, end: 4.5 }],
    [{ word: "c", start: 5, end: 5.5 }],
  ];
  const { unmount } = renderEditor({ lines });
  const gapped = () =>
    screen.getAllByTestId("karaoke-line").map((row) => row.hasAttribute("data-gap-before"));
  // Measured from the previous sung line's end; empty lines never get the gap.
  expect(gapped()).toEqual([false, false, true, false]);
  // Narrow (and jsdom): the editor opens under the selected word's line.
  await selectWord(user, "3.1");
  expect(
    within(screen.getAllByTestId("karaoke-line")[2]!).getByTestId("selected-word-editor"),
  ).toBeInTheDocument();
  unmount();

  const matchMedia = vi.fn((query: string) => ({
    matches: query === "(min-width: 1280px)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("matchMedia", matchMedia);
  renderEditor({ lines });
  await selectWord(user, "3.1");
  const editors = screen.getAllByTestId("selected-word-editor");
  expect(editors).toHaveLength(1);
  for (const row of screen.getAllByTestId("karaoke-line")) {
    expect(within(row).queryByTestId("selected-word-editor")).toBeNull();
  }
  // It still edits the selected word, and the selected line's Join stays a tab stop.
  expect(within(editors[0]!).getByLabelText("Word 3.1")).toHaveValue("b");
  expect(screen.getByRole("button", { name: "Join line 3 with next" }).tabIndex).toBe(0);
});

/** A phone-width window: `(max-width: 767px)` matches, the wide-window query does not. */
function stubPhone() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(max-width: 767px)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

test("phone: a compact pinned player (Play, Back 2 s, save state, Save, one preview row, progress), a tools row and the timeline behind Show timeline", async () => {
  stubPhone();
  const user = userEvent.setup();
  const { container } = renderEditor();
  const player = screen.getByRole("region", { name: "Player" });
  const saveBar = within(player).getByTestId("karaoke-save-bar");
  for (const name of ["Play", "Back 2 s", "Save"]) {
    expect(within(saveBar).getByRole("button", { name })).toBeInTheDocument();
  }
  expect(within(saveBar).getByRole("status")).toHaveTextContent("Saved");
  expect(within(player).getByRole("slider", { name: "Seek" })).toBeInTheDocument();
  expect(within(player).getByTestId("transport-time")).toBeInTheDocument();
  expect(screen.getByTestId("preview-lines").querySelectorAll("[data-preview-row]")).toHaveLength(
    1,
  );
  // Status, editing tools, speed and Mark ready move to the tools row under the player.
  const tools = screen.getByTestId("karaoke-tools");
  expect(within(tools).getByText("Draft")).toBeInTheDocument();
  for (const name of ["Undo", "Redo", "Shortcuts", "1×", "Mark ready"]) {
    expect(within(tools).getByRole("button", { name })).toBeInTheDocument();
  }
  expect(within(player).queryByRole("button", { name: "Mark ready" })).toBeNull();
  // The video starts hidden on a phone.
  fireEvent.loadedMetadata(container.querySelector("video")!);
  expect(within(tools).getByRole("button", { name: "Show video" })).toBeInTheDocument();
  expect(container.querySelector("video")).toHaveClass("hidden");

  // The timeline is hidden until Show timeline.
  expect(screen.queryByTestId("karaoke-waveform")).toBeNull();
  const toggle = within(tools).getByRole("button", { name: "Show timeline" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);
  expect(within(player).getByTestId("karaoke-waveform")).toBeInTheDocument();
  expect(within(player).getByRole("button", { name: "10 s" })).toBeInTheDocument();
  const hide = within(tools).getByRole("button", { name: "Hide timeline" });
  expect(hide).toHaveAttribute("aria-expanded", "true");
  await user.click(hide);
  expect(screen.queryByTestId("karaoke-waveform")).toBeNull();
});

test("phone: the selected word opens a non-modal bottom sheet with one group at a time; Set start/end to playhead act like S and E; Close deselects", async () => {
  stubPhone();
  const user = userEvent.setup();
  const { container } = renderEditor();
  const clock = audioClock(container.querySelector("audio")!, 0);
  expect(screen.queryByTestId("word-sheet")).toBeNull();
  await selectWord(user, "1.2");
  const sheet = screen.getByRole("region", { name: "Edit word 1.2" });
  expect(sheet).toHaveAttribute("data-testid", "word-sheet");
  expect(screen.queryByRole("dialog")).toBeNull();
  // Not under the line: the one editor lives in the sheet.
  for (const row of screen.getAllByTestId("karaoke-line")) {
    expect(within(row).queryByTestId("selected-word-editor")).toBeNull();
  }
  // Timing shows first; Word and Line wait for the switch.
  const switchTo = (name: string) => within(sheet).getByRole("button", { name });
  expect(switchTo("Timing")).toHaveAttribute("aria-pressed", "true");
  expect(within(sheet).getByRole("group", { name: "Timing" })).toBeInTheDocument();
  expect(within(sheet).queryByRole("group", { name: "Word" })).toBeNull();

  const start = () => (within(sheet).getByLabelText("Start 1.2") as HTMLInputElement).value;
  const end = () => (within(sheet).getByLabelText("End 1.2") as HTMLInputElement).value;
  clock.now = 1.7;
  await user.click(switchTo("Set start to playhead"));
  clock.now = 1.9;
  await user.click(switchTo("Set end to playhead"));
  expect([start(), end()]).toEqual(["00:01.70", "00:01.90"]);
  // S still advances in tap mode only; here the selection stays.
  expect(chip("1.2")).toHaveAttribute("aria-pressed", "true");

  await user.click(switchTo("Word"));
  expect(switchTo("Word")).toHaveAttribute("aria-pressed", "true");
  expect(within(sheet).queryByRole("group", { name: "Timing" })).toBeNull();
  expect(within(sheet).getByLabelText("Word 1.2")).toHaveValue("big");
  await user.click(switchTo("Line"));
  expect(within(sheet).getByRole("button", { name: "Break line here 1.2" })).toBeInTheDocument();

  await user.click(switchTo("Close"));
  expect(screen.queryByTestId("word-sheet")).toBeNull();
  expect(chip("1.2")).toHaveAttribute("aria-pressed", "false");
});

test("phone: in tap mode, Tap times a 6-word line word by word without seeking", async () => {
  stubPhone();
  const user = userEvent.setup();
  const draft = ["one", "two", "three", "four", "five", "six"].map((word, i) => ({
    word,
    start: 10 + i,
    end: 10.4 + i,
  }));
  const { container } = renderEditor({ lines: [draft] });
  const clock = audioClock(container.querySelector("audio")!, 0);
  await selectWord(user, "1.1");
  const sheet = () => screen.getByTestId("word-sheet");
  expect(within(sheet()).queryByRole("button", { name: "Tap" })).toBeNull();
  await user.click(within(sheet()).getByRole("button", { name: "Tap mode" }));
  expect(within(sheet()).getByRole("button", { name: "Tap mode" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const seeks = clock.seeks.length;
  const taps = [2, 2.5, 3, 3.6, 4.1, 4.7];
  for (const [i, t] of taps.entries()) {
    expect(chip(`1.${i + 1}`)).toHaveAttribute("aria-pressed", "true");
    clock.now = t;
    await user.click(within(sheet()).getByRole("button", { name: "Tap" }));
  }
  expect(chip("1.6")).toHaveAttribute("aria-pressed", "true"); // last word: selection stays
  expect(clock.seeks).toHaveLength(seeks);
  const lines = await savedLines(user);
  expect(lines[0].map((w: { start: number }) => w.start)).toEqual(taps);
});

test("phone: header sheets open as bottom sheets and hide the word sheet; on desktop they stay right sheets", async () => {
  const user = userEvent.setup();
  const { unmount } = renderEditor();
  await openSheet(user, "Versions");
  expect(screen.queryByTestId("editor-bottom-sheet")).toBeNull();
  unmount();

  stubPhone();
  renderEditor();
  await selectWord(user, "1.1");
  expect(screen.getByTestId("word-sheet")).toBeInTheDocument();
  const region = await openSheet(user, "Versions");
  expect(screen.getByTestId("editor-bottom-sheet")).toContainElement(region);
  expect(screen.getAllByTestId("version-row")).toHaveLength(3);
  // At most one sheet: the word sheet steps aside while another is open.
  expect(screen.queryByTestId("word-sheet")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByTestId("editor-bottom-sheet")).toBeNull());
  expect(screen.getByTestId("word-sheet")).toBeInTheDocument();

  for (const [button, name] of [
    ["Re-time…", "Re-time"],
    ["Shortcuts", "Keyboard shortcuts"],
  ] as const) {
    await user.click(screen.getByRole("button", { name: button }));
    const sheet = await screen.findByTestId("editor-bottom-sheet");
    expect(within(sheet).getByRole("region", { name })).toBeInTheDocument();
    expect(screen.queryByTestId("word-sheet")).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("editor-bottom-sheet")).toBeNull());
  }
});

test("revealChipScroll centres a chip hidden under the player or the word sheet between them", () => {
  // Player bottom 180, sheet top 500: a chip at 300–340 is in view.
  expect(revealChipScroll(300, 340, 180, 500)).toBeNull();
  // Under the sheet: scroll down so its centre lands at 340.
  expect(revealChipScroll(600, 640, 180, 500)).toBe(280);
  // Under the player: scroll up.
  expect(revealChipScroll(100, 140, 180, 500)).toBe(-220);
});

test("a touch on the timeline seeks only when the finger lifts: a pan (pointercancel) drops it; a block still drags", async () => {
  mockTimelineLayout();
  const { container } = renderEditor();
  const audio = container.querySelector("audio")!;
  Object.defineProperty(audio, "duration", { configurable: true, value: 100 });
  fireEvent.durationChange(audio);
  const seekTo = stubAudioTime(audio, 0);
  const canvas = screen.getByRole("img", { name: "Waveform timeline" });
  // The browser may pan unless the touch starts on a block.
  expect(canvas.style.touchAction).toBe("pan-x pan-y");
  const touch = { pointerType: "touch", pointerId: 1 };

  // 10 s zoom on 1000 px → 100 px/s; x 250 (2.5 s) is empty space.
  fireEvent.pointerDown(canvas, { ...touch, clientX: 250 });
  expect(seekTo).not.toHaveBeenCalled();
  fireEvent.pointerCancel(canvas, touch); // the browser took it for a pan
  fireEvent.pointerUp(canvas, { ...touch, clientX: 250 });
  expect(seekTo).not.toHaveBeenCalled();
  fireEvent.pointerDown(canvas, { ...touch, clientX: 250 });
  fireEvent.pointerUp(canvas, { ...touch, clientX: 250 });
  expect(seekTo).toHaveBeenLastCalledWith(2.5);

  // A touch starting on a block (hello, x 100..150) stops the browser's pan and drags the word.
  const start = new TouchEvent("touchstart", { cancelable: true, bubbles: true });
  Object.defineProperty(start, "touches", { value: [{ clientX: 120, clientY: 50 }] });
  canvas.dispatchEvent(start);
  expect(start.defaultPrevented).toBe(true);
  const empty = new TouchEvent("touchstart", { cancelable: true, bubbles: true });
  Object.defineProperty(empty, "touches", { value: [{ clientX: 250, clientY: 50 }] });
  canvas.dispatchEvent(empty);
  expect(empty.defaultPrevented).toBe(false);
  fireEvent.pointerDown(canvas, { ...touch, clientX: 120 });
  fireEvent.pointerMove(canvas, { ...touch, clientX: 140 });
  fireEvent.pointerUp(canvas, { ...touch, clientX: 140 });
  const lines = await savedLines(userEvent.setup());
  // Moved right by 0.2 s, clamped so the 0.5 s word ends at the next word's start (1.6).
  expect(lines[0][0].start).toBeCloseTo(1.1);
});
