/**
 * @vitest-environment jsdom
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import KaraokePage from "./karaoke.tsx";

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
});

type Item = {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  coverImage: null;
  language: string | null;
  languageLabel: string | null;
  status: string | null;
  canStart: boolean;
  reason: string | null;
  badge: string;
  editorVersionId: string | null;
};

function item(overrides: Partial<Item> & Pick<Item, "trackId" | "title">): Item {
  return {
    id: `k-${overrides.trackId}`,
    artist: "Some Artist",
    coverImage: null,
    language: "en",
    languageLabel: "English",
    status: "ready",
    canStart: true,
    reason: null,
    badge: "Ready",
    editorVersionId: `v-${overrides.trackId}`,
    ...overrides,
  };
}

const ROWS = [
  item({ trackId: "t1", title: "Singable Song" }),
  item({
    trackId: "t2",
    title: "Draft Song",
    status: "draft",
    canStart: false,
    reason: "Draft",
    badge: "Draft",
  }),
  item({
    trackId: "t3",
    title: "Silent Song",
    canStart: false,
    reason: "No video",
    badge: "No video",
  }),
];

function renderPage(
  data: { items: Item[]; hasAnyKaraoke: boolean },
  search: () => unknown = () => ({
    results: [{ id: "t9", type: "track", title: "Picked Song", artistName: "Pick Artist" }],
  }),
  startRoom: (args: { request: Request }) => unknown = () => ({ success: true, code: "ABC123" }),
) {
  const requests: string[] = [];
  const Stub = createRoutesStub([
    {
      path: "/karaoke",
      HydrateFallback: () => null,
      loader: ({ request }) => {
        requests.push(request.url);
        return { language: "all", status: "all", q: "", nextCursor: null, ...data };
      },
      Component: KaraokePage as never,
    },
    {
      path: "/api/search",
      loader: search,
    },
    { path: "/resources/karaoke/start-room", action: startRoom },
    { path: "/rooms/:code", Component: () => <p>Room page</p> },
  ]);
  render(<Stub initialEntries={["/karaoke"]} />);
  return { requests };
}

test("rows show words, not codes, and lead to singing and editing", async () => {
  const user = userEvent.setup();
  const { requests } = renderPage({ items: ROWS, hasAnyKaraoke: true });

  const list = await screen.findByRole("list", { name: "Karaoke tracks" });
  const rows = within(list).getAllByRole("listitem");
  expect(rows).toHaveLength(3);
  expect(within(rows[0]!).getByRole("link", { name: "Singable Song" })).toHaveAttribute(
    "href",
    "/library/t1",
  );
  expect(within(rows[0]!).getByText("Some Artist · English")).toBeInTheDocument();
  expect(within(rows[0]!).getByText("Ready")).toBeInTheDocument();
  expect(within(rows[1]!).getByText("Draft")).toBeInTheDocument();
  expect(within(rows[2]!).getByText("No video")).toBeInTheDocument();

  // Chips read in words and show which one is chosen.
  const language = screen.getByRole("group", { name: "Language" });
  const status = screen.getByRole("group", { name: "Status" });
  expect(
    within(language)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["All", "English", "French"]);
  expect(
    within(status)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["All", "Ready to sing", "Drafts"]);
  expect(within(language).getByRole("button", { name: "All" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(within(language).getByRole("button", { name: "English" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  // No raw codes, placeholder dashes or the old button label.
  for (const raw of ["en", "fr", "ready", "draft", "—"]) {
    expect(screen.queryByText(raw)).toBeNull();
  }
  expect(document.body.textContent).not.toContain("Start room");
  expect(document.body.textContent).not.toContain("—");

  // A singable row can Sing; a disabled Sing points at its visible reason.
  expect(screen.getByRole("button", { name: "Sing Singable Song" })).toBeEnabled();
  const draftSing = screen.getByRole("button", { name: "Sing Draft Song" });
  expect(draftSing).toBeDisabled();
  const reasonId = draftSing.getAttribute("aria-describedby");
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)).toHaveTextContent("Draft");

  // ⋯ lists the three actions.
  await user.click(screen.getByRole("button", { name: "More actions for Draft Song" }));
  const menu = await screen.findByRole("menu");
  expect(within(menu).getByRole("menuitem", { name: "Edit karaoke" })).toHaveAttribute(
    "href",
    "/library/t2/karaoke/v-t2",
  );
  expect(within(menu).getByRole("menuitem", { name: "New karaoke version" })).toHaveAttribute(
    "href",
    "/library/t2/karaoke/new",
  );
  expect(within(menu).getByRole("menuitem", { name: "Open track" })).toHaveAttribute(
    "href",
    "/library/t2",
  );
  await user.keyboard("{Escape}");

  // A chip writes its choice to the URL.
  await user.click(within(status).getByRole("button", { name: "Ready to sing" }));
  await waitFor(() => expect(requests.at(-1)).toContain("status=ready"));
});

test("an empty library offers one action that picks a track for a new karaoke", async () => {
  const user = userEvent.setup();
  renderPage({ items: [], hasAnyKaraoke: false });

  expect(await screen.findByText("No karaoke yet.")).toBeInTheDocument();
  const buttons = screen.getAllByRole("button");
  expect(buttons).toHaveLength(1);
  expect(buttons[0]).toHaveAccessibleName("Add karaoke to a track");

  await user.click(buttons[0]!);
  const dialog = await screen.findByRole("dialog", { name: "Add karaoke to a track" });
  expect(within(dialog).getByText("Type a title or artist.")).toBeInTheDocument();
  await user.type(within(dialog).getByRole("searchbox", { name: "Search tracks" }), "pick");
  expect(await within(dialog).findByRole("link", { name: /Picked Song/ })).toHaveAttribute(
    "href",
    "/library/t9/karaoke/new",
  );
});

test("the track picker says when search fails", async () => {
  const user = userEvent.setup();
  renderPage({ items: [], hasAnyKaraoke: false }, () =>
    Response.json({ results: [], error: "Invalid search query" }, { status: 400 }),
  );

  await user.click(await screen.findByRole("button", { name: "Add karaoke to a track" }));
  const dialog = await screen.findByRole("dialog", { name: "Add karaoke to a track" });
  await user.type(within(dialog).getByRole("searchbox", { name: "Search tracks" }), "x");
  expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
});

test("Sing starts a room and opens it", async () => {
  const user = userEvent.setup();
  const posted: string[] = [];
  renderPage({ items: ROWS, hasAnyKaraoke: true }, undefined, async ({ request }) => {
    posted.push(String((await request.formData()).get("trackId")));
    return { success: true, code: "ABC123" };
  });

  await user.click(await screen.findByRole("button", { name: "Sing Singable Song" }));
  expect(await screen.findByText("Room page")).toBeInTheDocument();
  expect(posted).toEqual(["t1"]);
});

test("a Sing that fails says so", async () => {
  const user = userEvent.setup();
  renderPage({ items: ROWS, hasAnyKaraoke: true }, undefined, () => ({
    success: false,
    error: "x",
  }));

  await user.click(await screen.findByRole("button", { name: "Sing Singable Song" }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.queryByText("Room page")).toBeNull();
});

test("filters that match nothing offer Clear filters", async () => {
  renderPage({ items: [], hasAnyKaraoke: true });

  expect(await screen.findByText("Nothing matches.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Clear filters" })).toHaveAttribute("href", "/karaoke");
});
