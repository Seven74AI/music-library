/**
 * @vitest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import AlbumRoute from "./albums.$albumId.tsx";

type MockUser = {
  id: string;
  roles: Array<{
    name: string;
    permissions: Array<{ action: string; entity: string; access: string }>;
  }>;
};

const userState = vi.hoisted(() => ({
  current: undefined as MockUser | null | undefined,
}));

const dialogAlbum = vi.hoisted(() => ({
  current: null as { coverImageId?: string | null } | null,
}));

const player = vi.hoisted(() => ({
  currentTrack: null,
  currentIndex: -1,
  isPlaying: false,
  isBuffering: false,
  playTrack: vi.fn(),
  pauseTrack: vi.fn(),
  resumeTrack: vi.fn(),
  playNextTrack: vi.fn(),
  playNextTracks: vi.fn(),
  addToUpNext: vi.fn(),
  addToQueue: vi.fn(),
}));

const toastMock = vi.hoisted(() => vi.fn());

vi.mock("#app/components/audio-player-provider.tsx", () => ({
  useAudioPlayer: () => player,
}));

vi.mock("#app/components/ui/use-toast.ts", () => ({
  toast: toastMock,
}));

vi.mock("#app/components/track-list-item.tsx", () => ({
  TrackListItem: ({ track }: { track: { title: string } }) => (
    <div role="listitem">{track.title}</div>
  ),
}));

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return {
    ...actual,
    useOptionalUser: () => userState.current,
  };
});

vi.mock("#app/components/album-edit-dialog.tsx", () => ({
  AlbumEditDialog: (props: { album: { coverImageId?: string | null } }) => {
    dialogAlbum.current = props.album;
    return null;
  },
}));

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

const loaderData = {
  album: {
    id: "album-1",
    name: "Flagged Album",
    year: 2020,
    createdAt: new Date("2024-01-01"),
    artist: { id: "artist-1", name: "Album Artist" },
    coverImageId: null as string | null,
    coverImage: null as { objectKey: string } | null,
    tracks: [] as AlbumTrack[],
  },
  playlists: [],
};

type AlbumTrack = {
  id: string;
  title: string;
  duration: number | null;
  createdAt: Date;
  serviceUrl: string | null;
  artist: { id: string; name: string };
  coverImage: { objectKey: string } | null;
  service: null;
  audioFiles: Array<{ id: string; format: string | null; objectKey: string }>;
  isInUserLibrary: boolean;
  userTrackCreatedAt: string;
};

function albumTrack(id: string, playable = true): AlbumTrack {
  return {
    id,
    title: `Song ${id}`,
    duration: 180,
    createdAt: new Date("2024-01-01"),
    serviceUrl: null,
    artist: { id: "artist-1", name: "Album Artist" },
    coverImage: null,
    service: null,
    audioFiles: playable ? [{ id: `af-${id}`, format: "mp3", objectKey: `audio/${id}.mp3` }] : [],
    isInUserLibrary: false,
    userTrackCreatedAt: "2024-01-01T00:00:00.000Z",
  };
}

function withTracks(tracks: AlbumTrack[]): typeof loaderData {
  return { ...loaderData, album: { ...loaderData.album, tracks } };
}

function queuedIds(spy: ReturnType<typeof vi.fn>) {
  return spy.mock.calls.map(([track]) => (track as { id: string }).id);
}

function userWith(role: string, canEdit: boolean): MockUser {
  return {
    id: `${role}-1`,
    roles: [
      {
        name: role,
        permissions: canEdit ? [{ action: "update", entity: "album", access: "any" }] : [],
      },
    ],
  };
}

function renderAlbum(data: typeof loaderData = loaderData) {
  const router = createMemoryRouter(
    [
      {
        path: "/albums/:albumId",
        element: (
          <AlbumRoute
            loaderData={data as never}
            params={{ albumId: "album-1" }}
            matches={[] as never}
          />
        ),
      },
      {
        path: "/api/curator/notes",
        loader: () => ({ notes: [] }),
      },
    ],
    { initialEntries: ["/albums/album-1"] },
  );
  return render(<RouterProvider router={router} />);
}

beforeEach(() => {
  userState.current = undefined;
  dialogAlbum.current = null;
  player.playNextTrack.mockClear();
  player.playNextTracks.mockClear();
  player.addToUpNext.mockClear();
  player.addToQueue.mockClear();
  toastMock.mockClear();
});

test("passes the CoverImage id into the editor, not the object key", () => {
  userState.current = userWith("curator", true);
  renderAlbum({
    ...loaderData,
    album: {
      ...loaderData.album,
      coverImageId: "cover-real-id",
      coverImage: { objectKey: "images/albums/not-the-id.jpg" },
    },
  });

  expect(dialogAlbum.current?.coverImageId).toBe("cover-real-id");
});

test("loads the album cover through the image proxy", () => {
  renderAlbum({
    ...loaderData,
    album: {
      ...loaderData.album,
      coverImage: { objectKey: "images/albums/flagged.jpg" },
    },
  });

  expect(screen.getByRole("img", { name: "Flagged Album" })).toHaveAttribute(
    "src",
    "/resources/images?src=images%2Falbums%2Fflagged.jpg&w=384&h=384&fit=cover&format=webp",
  );
});

test("shows a placeholder when the album has no cover", () => {
  renderAlbum();

  expect(screen.queryByRole("img", { name: "Flagged Album" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1, name: "Flagged Album" })).toBeInTheDocument();
});

test("shows curator notes on the album page", () => {
  userState.current = userWith("curator", true);
  renderAlbum();

  expect(screen.getByRole("heading", { name: "Curator notes" })).toBeDefined();
  expect(screen.getByLabelText("Add a note")).toBeDefined();
});

test("hides curator notes from listeners", () => {
  userState.current = userWith("user", false);
  renderAlbum();

  expect(screen.queryByLabelText("Add a note")).toBeNull();
});

test("shows Flag for review next to Edit Album for curators", async () => {
  userState.current = userWith("curator", true);
  const user = userEvent.setup();
  renderAlbum();

  expect(screen.getByRole("button", { name: /edit album/i })).toBeDefined();
  await user.click(screen.getByRole("button", { name: /flag for review/i }));

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("heading", { name: "Flag for Review" })).toBeDefined();
  expect(within(dialog).getByText(/Flagged Album/)).toBeDefined();
});

test("shows Flag for review for admins", () => {
  userState.current = userWith("admin", true);
  renderAlbum();

  expect(screen.getByRole("button", { name: /edit album/i })).toBeDefined();
  expect(screen.getByRole("button", { name: /flag for review/i })).toBeDefined();
});

test("hides Flag for review from listeners who can edit", () => {
  userState.current = userWith("user", true);
  renderAlbum();

  expect(screen.getByRole("button", { name: /edit album/i })).toBeDefined();
  expect(screen.queryByRole("button", { name: /flag for review/i })).toBeNull();
});

test("hides Flag for review from listeners", () => {
  userState.current = userWith("user", false);
  renderAlbum();

  expect(screen.queryByRole("button", { name: /edit album/i })).toBeNull();
  expect(screen.queryByRole("button", { name: /flag for review/i })).toBeNull();
});

test("shows bulk queue actions to any viewer only when the album has tracks", async () => {
  const user = userEvent.setup();
  const { unmount } = renderAlbum();

  expect(screen.queryByRole("button", { name: "Add to up next" })).toBeNull();
  expect(screen.queryByRole("button", { name: "More queue actions" })).toBeNull();
  unmount();

  renderAlbum(withTracks([albumTrack("t1")]));

  expect(screen.getByRole("button", { name: "Add to up next" })).toBeDefined();
  await user.click(screen.getByRole("button", { name: "More queue actions" }));
  const menu = await screen.findByRole("menu");
  expect(
    within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["Play next", "Add to up next", "Add to queue"]);
});

test("queues the album's playable tracks in order after confirming, skipping tracks without audio", async () => {
  const user = userEvent.setup();
  renderAlbum(withTracks([albumTrack("t1"), albumTrack("t2", false), albumTrack("t3")]));

  await user.click(screen.getByRole("button", { name: "Add to up next" }));
  let dialog = await screen.findByRole("alertdialog");
  expect(
    within(dialog).getByText(/add to up next all playable tracks from "Flagged Album"\?/),
  ).toBeDefined();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(player.addToUpNext).not.toHaveBeenCalled();
  expect(toastMock).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Add to up next" }));
  dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Add to up next" }));

  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(queuedIds(player.addToUpNext)).toEqual(["t1", "t3"]);
  expect(toastMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      description: "2 track(s) add to up next (1 skipped — no audio)",
      variant: "success",
    }),
  );

  await user.click(screen.getByRole("button", { name: "More queue actions" }));
  await user.click(await screen.findByRole("menuitem", { name: "Add to queue" }));
  dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Add to queue" }));

  expect(queuedIds(player.addToQueue)).toEqual(["t1", "t3"]);
  expect(toastMock).toHaveBeenLastCalledWith(
    expect.objectContaining({ description: "2 track(s) add to queue (1 skipped — no audio)" }),
  );
  expect(player.playNextTracks).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "More queue actions" }));
  await user.click(await screen.findByRole("menuitem", { name: "Play next" }));
  dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: "Play next" }));

  // One batch call in album order: from an idle player the provider cues t1
  // as current and queues t3 after it, instead of keeping only one track (#604).
  expect(player.playNextTracks).toHaveBeenCalledTimes(1);
  const [batch] = player.playNextTracks.mock.calls[0] as [Array<{ id: string }>];
  expect(batch.map((track) => track.id)).toEqual(["t1", "t3"]);
  expect(player.playNextTrack).not.toHaveBeenCalled();
  expect(toastMock).toHaveBeenLastCalledWith(
    expect.objectContaining({ description: "2 track(s) play next (1 skipped — no audio)" }),
  );
});
