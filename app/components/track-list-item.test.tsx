/**
 * @vitest-environment jsdom
 *
 * TrackListItem UI tests. Queue action *behavior* (order, queue sheet visibility) lives in
 * audio-player-queue.integration.test.tsx — these tests only cover menu wiring and visibility.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { publishRestoredDialogs } from "#app/features/curator/session-restore.ts";
import { type FullTrack } from "#app/types/frontend/shared";
import { TrackListItem } from "./track-list-item";

type MockUser = {
  id: string;
  roles: Array<{
    name: string;
    permissions: Array<{ action: string; entity: string; access: string }>;
  }>;
};

const signedInListener: MockUser = {
  id: "user-1",
  roles: [{ name: "user", permissions: [] }],
};

const userState = vi.hoisted(() => ({
  current: undefined as MockUser | null | undefined,
}));

const { mockSubmit } = vi.hoisted(() => ({
  mockSubmit: vi.fn(),
}));

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return {
    ...actual,
    useOptionalUser: () => userState.current,
  };
});

const mockPlayTrack = vi.fn();
const mockPauseTrack = vi.fn();
const mockResumeTrack = vi.fn();
const mockPlayNextTrack = vi.fn();
const mockAddToUpNext = vi.fn();
const mockAddToQueue = vi.fn();
const mockToast = vi.fn();

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    useFetcher: () => ({
      state: "idle" as const,
      data: undefined,
      submit: mockSubmit,
    }),
  };
});

let mockPlayerState: {
  currentTrack: FullTrack | null;
  currentIndex: number;
  isPlayerVisible: boolean;
  isPlaying: boolean;
} = {
  currentTrack: null,
  currentIndex: 0,
  isPlayerVisible: false,
  isPlaying: false,
};

vi.mock("./audio-player-provider", () => ({
  AudioPlayerProvider: ({ children }: { children: ReactNode }) => children,
  useAudioPlayer: () => ({
    currentTrack: mockPlayerState.currentTrack,
    currentIndex: mockPlayerState.currentIndex,
    isPlayerVisible: mockPlayerState.isPlayerVisible,
    isPlaying: mockPlayerState.isPlaying,
    playTrack: mockPlayTrack,
    pauseTrack: mockPauseTrack,
    resumeTrack: mockResumeTrack,
    playNextTrack: mockPlayNextTrack,
    addToUpNext: mockAddToUpNext,
    addToQueue: mockAddToQueue,
  }),
}));

vi.mock("#app/components/ui/use-toast.ts", () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}));

let mockIsMobile = false;
vi.mock("#app/utils/use-mobile.ts", () => ({
  useIsMobile: () => mockIsMobile,
}));

type MockPartyRoom = {
  room: { status: string } | null;
  canAddTracks: boolean;
};

const partyState = vi.hoisted(() => ({
  current: null as MockPartyRoom | null,
}));

vi.mock("#app/features/party-room/party-room-provider.tsx", () => ({
  useOptionalPartyRoom: () => partyState.current,
}));

const mockOfflineRemoveTrack = vi.fn();
const mockOfflineDownloadTrack = vi.fn();
const mockOfflineGetRecord = vi.fn();
const mockOfflineHasTrack = vi.fn();

vi.mock("#app/features/offline-storage/offline-storage.client.ts", () => ({
  getOfflineStorage: () => ({
    removeTrack: (...args: unknown[]) => mockOfflineRemoveTrack(...args),
    downloadTrack: (...args: unknown[]) => mockOfflineDownloadTrack(...args),
    getRecord: (...args: unknown[]) => mockOfflineGetRecord(...args),
    hasTrack: (...args: unknown[]) => mockOfflineHasTrack(...args),
  }),
}));

vi.mock("./track-details-dialog", () => ({
  TrackDetailsDialog: ({
    trackId,
    open,
    initialTab,
    initialDraft,
    onOpenChange,
  }: {
    trackId: string;
    open: boolean;
    initialTab?: string;
    initialDraft?: Record<string, unknown> | null;
    onOpenChange: (open: boolean) => void;
  }) =>
    open ? (
      initialTab === "notes" ? (
        <div role="dialog" aria-label={`Notes for ${trackId} on ${initialTab}`} />
      ) : (
        <div
          role="dialog"
          aria-label="Track details dialog"
          data-initial-tab={initialTab}
          data-has-draft={initialDraft ? "true" : "false"}
        >
          <span>editor for {trackId}</span>
          <button type="button" onClick={() => onOpenChange(false)}>
            Close details
          </button>
          <div role="tablist">
            <button type="button" role="tab">
              Basic
            </button>
            <button type="button" role="tab">
              Extended
            </button>
            <button type="button" role="tab">
              History
            </button>
            <button type="button" role="tab">
              Notes
            </button>
          </div>
        </div>
      )
    ) : null,
}));

vi.mock("./add-to-playlist-menu", () => ({
  AddToPlaylistMenu: ({ playlists }: { playlists?: Array<{ id: string; title: string }> }) => (
    <div data-testid="add-to-playlist-menu">
      {playlists?.map((playlist) => (
        <div key={playlist.id}>{playlist.title}</div>
      ))}
    </div>
  ),
}));

// jsdom doesn't implement matchMedia — stub it so useIsMobile() works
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

const mockTrack = {
  id: "track-1",
  title: "Test Song",
  artist: { id: "artist-1", name: "Test Artist" },
  duration: 180,
  coverImage: null,
  thumbnailUrl: null,
  serviceUrl: "https://youtube.com/watch?v=test",
  service: { displayName: "YouTube", logoUrl: null },
  audioFiles: [],
  isInUserLibrary: true,
};

const playableTrack = {
  ...mockTrack,
  audioFiles: [{ id: "af-1", format: "mp3", objectKey: "audio/test.mp3" }],
};

const mockUserTrack = {
  createdAt: new Date("2024-01-01").toISOString(),
};

function renderTrackListItem(props: Partial<ComponentProps<typeof TrackListItem>> = {}) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <TrackListItem track={mockTrack} userTrack={mockUserTrack} index={0} {...props} />,
      },
      { path: "/albums/:albumId", element: <div>Album page</div> },
    ],
    { initialEntries: ["/"] },
  );
  return render(<RouterProvider router={router} />);
}

function userWithRole(name: string): MockUser {
  return { id: `${name}-1`, roles: [{ name, permissions: [] }] };
}

beforeEach(() => {
  userState.current = signedInListener;
  // The read-only details dialog stubs focus to avoid a jsdom focus loop, and
  // Radix can leave <body> with pointer-events: none after that dialog closes.
  document.body.style.pointerEvents = "auto";
  document.body.style.overflow = "";
  document.body.removeAttribute("data-scroll-locked");
  mockIsMobile = false;
  mockSubmit.mockReset();
  mockPlayerState = {
    currentTrack: null,
    currentIndex: 0,
    isPlayerVisible: false,
    isPlaying: false,
  };
  mockPlayTrack.mockReset();
  mockPauseTrack.mockReset();
  mockResumeTrack.mockReset();
  mockPlayNextTrack.mockReset();
  mockAddToUpNext.mockReset();
  mockAddToQueue.mockReset();
  mockToast.mockReset();
  partyState.current = null;
});

test("shows Archiving for missing audio, or the deleted-video label when deleted", () => {
  const archiving = renderTrackListItem();
  expect(screen.getByText("Archiving")).toBeDefined();
  archiving.unmount();

  renderTrackListItem({ isDeleted: true });
  expect(screen.queryByText("Archiving")).toBeNull();
  expect(screen.getByText(/Deleted from YouTube/)).toBeDefined();
});

test("drives the Archiving chip and its download title from the ArchiveJob status", async () => {
  const user = userEvent.setup();
  // Queued or running job, no audio: the chip, with its tooltip, and the row does not play.
  for (const status of ["pending", "processing"]) {
    const view = renderTrackListItem({ track: { ...mockTrack, archiveJob: { status } } });
    expect(screen.getByText("Archiving")).toHaveAttribute("title", "Audio is being downloaded");
    await user.click(screen.getByText("Test Song"));
    expect(mockPlayTrack).not.toHaveBeenCalled();
    view.unmount();
  }

  // No job, no audio: the chip stays, without the download title, and the row does not play.
  const noJob = renderTrackListItem({ track: { ...mockTrack, archiveJob: null } });
  expect(screen.getByText("Archiving")).not.toHaveAttribute("title");
  expect(screen.queryByText("Audio unavailable")).toBeNull();
  await user.click(screen.getByText("Test Song"));
  expect(mockPlayTrack).not.toHaveBeenCalled();
  noJob.unmount();

  // Failed job, no audio (gh-805): "Audio unavailable" replaces "Archiving", no retry in the row,
  // and the row does not play.
  const failed = renderTrackListItem({ track: { ...mockTrack, archiveJob: { status: "failed" } } });
  expect(screen.getByText("Audio unavailable")).toBeDefined();
  expect(screen.queryByText("Archiving")).toBeNull();
  expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  await user.click(screen.getByText("Test Song"));
  expect(mockPlayTrack).not.toHaveBeenCalled();
  failed.unmount();

  // A failed job on a deleted video, or once the file has landed: no unavailable chip.
  const deletedFailed = renderTrackListItem({
    isDeleted: true,
    track: { ...mockTrack, archiveJob: { status: "failed" } },
  });
  expect(screen.queryByText("Audio unavailable")).toBeNull();
  deletedFailed.unmount();
  const landedFailed = renderTrackListItem({
    track: { ...playableTrack, archiveJob: { status: "failed" } },
  });
  expect(screen.queryByText("Audio unavailable")).toBeNull();
  landedFailed.unmount();

  // Completed job but still no audio file: no Archiving chip.
  const completed = renderTrackListItem({
    track: { ...mockTrack, archiveJob: { status: "completed" } },
  });
  expect(screen.queryByText("Archiving")).toBeNull();
  completed.unmount();

  // Caller gives no job state (search, playlists): legacy chip, no download title.
  const legacy = renderTrackListItem({ track: mockTrack });
  expect(screen.getByText("Archiving")).not.toHaveAttribute("title");
  legacy.unmount();

  // Downloaded: no chip even if the job row still says pending.
  renderTrackListItem({ track: { ...playableTrack, archiveJob: { status: "pending" } } });
  expect(screen.queryByText("Archiving")).toBeNull();
});

test("shows the album under the artist without starting playback", async () => {
  const user = userEvent.setup();
  renderTrackListItem({
    track: {
      ...playableTrack,
      album: { id: "album-1", name: "Test Album" },
    },
  });

  await user.click(screen.getByRole("link", { name: "Test Album" }));

  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("adds an unsaved track to the library", async () => {
  const user = userEvent.setup();
  renderTrackListItem({
    track: { ...playableTrack, isInUserLibrary: false },
    showAddToLibrary: true,
  });

  await user.click(screen.getByRole("button", { name: "Add to library" }));

  expect(mockSubmit).toHaveBeenCalledWith(
    { trackId: "track-1", action: "add" },
    { method: "post", action: "/resources/track-library" },
  );
  expect(mockPlayTrack).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Add to library" })).toBeNull();
});

test("hides add to library when the track is already saved", () => {
  renderTrackListItem({
    track: { ...playableTrack, isInUserLibrary: true },
    showAddToLibrary: true,
  });

  expect(screen.queryByRole("button", { name: "Add to library" })).toBeNull();
});

test("renders itemActions when provided and omits them otherwise", () => {
  const withActions = renderTrackListItem({
    itemActions: ({ trackId, isInLibrary, isDeleted }) => (
      <span data-testid="custom-action">
        {trackId}-{isInLibrary ? "lib" : "nolib"}-{isDeleted ? "del" : "ok"}
      </span>
    ),
  });

  const el = screen.getByTestId("custom-action");
  expect(el).toBeDefined();
  expect(el.textContent).toBe("track-1-lib-ok");
  withActions.unmount();

  renderTrackListItem();
  expect(screen.getByText("Test Song")).toBeDefined();
  expect(screen.queryByTestId("custom-action")).toBeNull();
});

test("itemActions receives the right props for deleted and undefined-library tracks", () => {
  let captured: { trackId: string; isInLibrary: boolean; isDeleted: boolean } | null = null;

  const deleted = renderTrackListItem({
    track: { ...mockTrack, isInUserLibrary: false },
    index: 2,
    isDeleted: true,
    itemActions: (props) => {
      captured = props;
      return <span data-testid="deleted-action">deleted</span>;
    },
  });
  expect(screen.getByTestId("deleted-action")).toBeDefined();
  expect(captured).toEqual({
    trackId: "track-1",
    isInLibrary: false,
    isDeleted: true,
  });
  deleted.unmount();

  captured = null;
  renderTrackListItem({
    track: { ...mockTrack, isInUserLibrary: undefined },
    itemActions: (props) => {
      captured = props;
      return <span data-testid="nolib-action">nolib</span>;
    },
  });
  expect(screen.getByTestId("nolib-action")).toBeDefined();
  expect(captured!.isInLibrary).toBe(false);
  expect(captured!.isDeleted).toBe(false);
});

test("shows Add to Playlist when playlists is an empty array", async () => {
  const user = userEvent.setup();

  renderTrackListItem({ playlists: [] });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText("Add to Playlist")).toBeDefined();
});

test("shows play and queue actions disabled while the audio is pending or failed (gh-841)", async () => {
  const user = userEvent.setup();

  for (const status of ["pending", "failed"]) {
    const view = renderTrackListItem({ track: { ...mockTrack, archiveJob: { status } } });
    await user.hover(screen.getByText("Test Song"));
    expect(screen.getByRole("button", { name: /^Play Test Song/ })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    for (const label of ["Play next", "Add to up next", "Add to queue"]) {
      const item = screen.getByRole("menuitem", { name: label });
      expect(item).toHaveAttribute("aria-disabled", "true");
      await user.click(item);
    }
    expect(mockPlayTrack).not.toHaveBeenCalled();
    expect(mockPlayNextTrack).not.toHaveBeenCalled();
    expect(mockAddToUpNext).not.toHaveBeenCalled();
    expect(mockAddToQueue).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    view.unmount();
  }
});

test("hides queue actions for a deleted video, no job, or a completed job without audio", async () => {
  const user = userEvent.setup();

  const deleted = renderTrackListItem({ isDeleted: true });
  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.queryByText("Play next")).toBeNull();
  expect(screen.queryByText("Add to queue")).toBeNull();
  await user.keyboard("{Escape}");
  deleted.unmount();

  for (const archiveJob of [null, { status: "completed" }]) {
    const view = renderTrackListItem({ track: { ...mockTrack, archiveJob } });
    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.queryByText("Play next")).toBeNull();
    expect(screen.queryByText("Add to up next")).toBeNull();
    expect(screen.queryByText("Add to queue")).toBeNull();
    await user.keyboard("{Escape}");
    view.unmount();
  }
});

test("shows queue actions when track has audio files", async () => {
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText("Play next")).toBeDefined();
  expect(screen.getByText("Add to up next")).toBeDefined();
  expect(screen.getByText("Add to queue")).toBeDefined();
});

test("labels personal queue actions for a listener in an open room", async () => {
  partyState.current = { room: { status: "open" }, canAddTracks: false };
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText("Play next in your queue")).toBeDefined();
  expect(screen.getByText("Add to up next in your queue")).toBeDefined();
  expect(screen.getByText("Add to your queue")).toBeDefined();
  expect(screen.queryByText("Play next")).toBeNull();
  expect(screen.queryByText("Add to up next")).toBeNull();
  expect(screen.queryByText("Add to queue")).toBeNull();
  expect(screen.queryByText("Add to room queue")).toBeNull();
});

test("labels personal queue actions in the mobile sheet for a listener in an open room", async () => {
  mockIsMobile = true;
  partyState.current = { room: { status: "open" }, canAddTracks: false };
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByRole("button", { name: "Play next in your queue" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Add to up next in your queue" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Add to your queue" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Play next" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add to up next" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add to queue" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add to room queue" })).toBeNull();
});

test("keeps Add to room queue and current personal labels for a DJ in an open room", async () => {
  partyState.current = { room: { status: "open" }, canAddTracks: true };
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText("Add to room queue")).toBeDefined();
  expect(screen.getByText("Play next")).toBeDefined();
  expect(screen.getByText("Add to up next")).toBeDefined();
  expect(screen.getByText("Add to queue")).toBeDefined();
  expect(screen.queryByText("Play next in your queue")).toBeNull();
  expect(screen.queryByText("Add to your queue")).toBeNull();
});

test("keeps the current personal queue labels when the user is not in a room", async () => {
  partyState.current = { room: null, canAddTracks: false };
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText("Play next")).toBeDefined();
  expect(screen.getByText("Add to up next")).toBeDefined();
  expect(screen.getByText("Add to queue")).toBeDefined();
  expect(screen.queryByText("Play next in your queue")).toBeNull();
  expect(screen.queryByText("Add to up next in your queue")).toBeNull();
  expect(screen.queryByText("Add to your queue")).toBeNull();
  expect(screen.queryByText("Add to room queue")).toBeNull();
});

test("keeps the current personal queue labels when the room is not open", async () => {
  partyState.current = { room: { status: "ended" }, canAddTracks: false };
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText("Play next")).toBeDefined();
  expect(screen.getByText("Add to up next")).toBeDefined();
  expect(screen.getByText("Add to queue")).toBeDefined();
  expect(screen.queryByText("Play next in your queue")).toBeNull();
  expect(screen.queryByText("Add to room queue")).toBeNull();
});

test("mobile more-actions button opens sheet without starting playback", async () => {
  mockIsMobile = true;
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));

  expect(screen.getByText("View track details")).toBeDefined();
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("mobile actions sheet Play next does not start row playback", async () => {
  mockIsMobile = true;
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByText("Play next"));

  expect(mockPlayNextTrack).toHaveBeenCalled();
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("mobile actions sheet overlay dismiss does not start playback", async () => {
  mockIsMobile = true;
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText("View track details")).toBeDefined();

  // Portaled overlay click must not React-bubble into the row's onClick=play
  // (sheets are siblings of the row for this reason — see track-list-item.tsx).
  const overlay = document.querySelector(".fixed.inset-0.z-53");
  expect(overlay).not.toBeNull();
  await user.click(overlay!);

  expect(screen.queryByText("View track details")).toBeNull();
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("compact variant hides track number column", () => {
  renderTrackListItem({ variant: "compact", index: 4 });

  expect(screen.queryByLabelText("Track number 5")).toBeNull();
  expect(screen.getByText("Test Song")).toBeDefined();
});

test("showQuickAddToPlaylist renders add button and opens playlist menu on desktop", async () => {
  const user = userEvent.setup();

  renderTrackListItem({
    showQuickAddToPlaylist: true,
    playlists: [{ id: "pl-1", title: "My Playlist", description: null, _count: { tracks: 1 } }],
  });

  await user.click(screen.getByRole("button", { name: "Add to playlist" }));
  expect(screen.getByText("My Playlist")).toBeDefined();
});

test("signed-in user sees Report Issue in the desktop overflow menu", async () => {
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByRole("menuitem", { name: "Report Issue" })).toBeDefined();
});

test("signed-in user sees Report Issue in the mobile actions sheet", async () => {
  mockIsMobile = true;
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("button", { name: "Report Issue" }));
  expect(await screen.findByRole("dialog", { name: "Report Issue" })).toBeDefined();
  expect(screen.getByText(/Report a problem with "Test Song"/)).toBeDefined();
});

test("signed-out user does not see Report Issue", async () => {
  userState.current = undefined;
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.queryByRole("menuitem", { name: "Report Issue" })).toBeNull();
});

test("submitting Report Issue posts trackId, issueType, and description", async () => {
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Report Issue" }));
  expect(await screen.findByRole("dialog", { name: "Report Issue" })).toBeDefined();

  const issueType = document.querySelector("select");
  if (!(issueType instanceof HTMLSelectElement)) {
    throw new Error("Expected the report issue type select");
  }
  await user.selectOptions(issueType, "wrong_metadata");
  await user.type(screen.getByLabelText(/description/i), "The artist name is wrong");
  await user.click(screen.getByRole("button", { name: "Submit Report" }));

  expect(mockSubmit).toHaveBeenCalledTimes(1);
  const [formData, options] = mockSubmit.mock.calls[0] as [
    FormData,
    { method: string; action: string },
  ];
  expect(Object.fromEntries(formData.entries())).toEqual({
    trackId: "track-1",
    issueType: "wrong_metadata",
    description: "The artist name is wrong",
  });
  expect(options).toEqual({ method: "POST", action: "/api/curator/queue/report" });
});

test("hides Flag for review from listeners on the desktop overflow menu", async () => {
  userState.current = userWithRole("user");
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.queryByRole("menuitem", { name: /flag for review/i })).toBeNull();
});

test("hides Flag for review when signed out", async () => {
  userState.current = undefined;
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.queryByRole("menuitem", { name: /flag for review/i })).toBeNull();
});

test("curator can open Flag for review from the desktop overflow menu", async () => {
  userState.current = userWithRole("curator");
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("menuitem", { name: /flag for review/i }));

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("heading", { name: "Flag for Review" })).toBeDefined();
  expect(within(dialog).getByText(/Test Song/)).toBeDefined();
});

test("admin can open Flag for review from the desktop overflow menu", async () => {
  userState.current = userWithRole("admin");
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByRole("menuitem", { name: /flag for review/i })).toBeDefined();
});

test("curator can open Flag for review from the mobile actions sheet", async () => {
  mockIsMobile = true;
  userState.current = userWithRole("curator");
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("button", { name: /flag for review/i }));

  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("heading", { name: "Flag for Review" })).toBeDefined();
  expect(within(dialog).getByText(/Test Song/)).toBeDefined();
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("mobile actions sheet hides Flag for review from listeners", async () => {
  mockIsMobile = true;
  userState.current = userWithRole("user");
  const user = userEvent.setup();

  renderTrackListItem();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.queryByRole("button", { name: /flag for review/i })).toBeNull();
});

test("hides the notes badge when the track has no curator notes", () => {
  renderTrackListItem({ track: playableTrack, curatorNotesCount: 0 });

  expect(screen.queryByTitle("0 notes")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("shows the notes badge when the track has curator notes", () => {
  renderTrackListItem({ track: playableTrack, curatorNotesCount: 2 });

  expect(screen.getByTitle("2 notes")).toBeDefined();
  expect(screen.getByText("2")).toBeDefined();
});

test("clicking the notes badge opens track notes without starting playback", async () => {
  const user = userEvent.setup();
  renderTrackListItem({ track: playableTrack, curatorNotesCount: 1 });

  await user.click(screen.getByTitle("1 note"));

  expect(screen.getByRole("dialog", { name: "Notes for track-1 on notes" })).toBeDefined();
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("listener opens TrackDetailsDialog from the desktop menu and the mobile sheet without playing", async () => {
  const user = userEvent.setup();
  userState.current = userWithRole("user");

  const desktop = renderTrackListItem({ track: playableTrack });
  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("menuitem", { name: "View track details" }));

  expect(await screen.findByRole("dialog", { name: "Track details dialog" })).toBeDefined();
  expect(screen.getByText("editor for track-1")).toBeDefined();
  // The removed inline read-only panel rendered its own "Track Information" block.
  expect(screen.queryByText("Track Information")).toBeNull();
  expect(screen.queryByText("Artist: Test Artist")).toBeNull();
  expect(mockPlayTrack).not.toHaveBeenCalled();

  // Closing hands focus back to the row's menu button, not <body>.
  await user.click(screen.getByRole("button", { name: "Close details" }));
  expect(screen.queryByRole("dialog", { name: "Track details dialog" })).toBeNull();
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More actions" }));
  });
  desktop.unmount();

  mockIsMobile = true;
  renderTrackListItem({ track: playableTrack });
  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("button", { name: "View track details" }));

  expect(await screen.findByRole("dialog", { name: "Track details dialog" })).toBeDefined();
  expect(screen.queryByText("Track Information")).toBeNull();
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

for (const role of ["curator", "admin"]) {
  test(`${role} desktop row menu opens TrackDetailsDialog without playing`, async () => {
    const user = userEvent.setup();
    userState.current = userWithRole(role);

    renderTrackListItem({ track: playableTrack });

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "View track details" }));

    expect(await screen.findByRole("dialog", { name: "Track details dialog" })).toBeDefined();
    expect(screen.getByText("editor for track-1")).toBeDefined();
    expect(screen.getByRole("tab", { name: "Basic" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Extended" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "History" })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Notes" })).toBeDefined();
    expect(screen.queryByText("Track Information")).toBeNull();
    expect(mockPlayTrack).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "Extended" }));
    expect(mockPlayTrack).not.toHaveBeenCalled();
  });
}

test("curator mobile row menu opens TrackDetailsDialog without playing", async () => {
  mockIsMobile = true;
  const user = userEvent.setup();
  userState.current = userWithRole("curator");

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("button", { name: "View track details" }));

  expect(await screen.findByRole("dialog", { name: "Track details dialog" })).toBeDefined();
  expect(screen.getByText("editor for track-1")).toBeDefined();
  expect(screen.getByRole("tab", { name: "Basic" })).toBeDefined();
  expect(screen.getByRole("tab", { name: "Extended" })).toBeDefined();
  expect(screen.getByRole("tab", { name: "History" })).toBeDefined();
  expect(screen.getByRole("tab", { name: "Notes" })).toBeDefined();
  expect(screen.queryByText("Track Information")).toBeNull();
  expect(mockPlayTrack).not.toHaveBeenCalled();

  await user.click(screen.getByRole("tab", { name: "Notes" }));
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("a restored track-edit dialog reopens only for a curator, once", async () => {
  const user = userEvent.setup();
  const restored = [
    {
      dialogType: "track-edit" as const,
      entityId: "track-1",
      tab: "history",
      unsavedChanges: { title: "Draft title" },
    },
  ];

  userState.current = userWithRole("user");
  publishRestoredDialogs(restored);
  const listener = renderTrackListItem({ track: playableTrack });
  expect(screen.queryByRole("dialog", { name: "Track details dialog" })).toBeNull();
  listener.unmount();

  userState.current = userWithRole("curator");
  publishRestoredDialogs(restored);
  renderTrackListItem({ track: playableTrack });
  const restoredDialog = screen.getByRole("dialog", { name: "Track details dialog" });
  expect(restoredDialog.getAttribute("data-initial-tab")).toBe("history");
  expect(restoredDialog.getAttribute("data-has-draft")).toBe("true");
  expect(mockPlayTrack).not.toHaveBeenCalled();

  // After closing, a fresh "View track details" starts on Details with no draft.
  await user.click(screen.getByRole("button", { name: "Close details" }));
  expect(screen.queryByRole("dialog", { name: "Track details dialog" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(screen.getByRole("menuitem", { name: "View track details" }));
  const reopened = await screen.findByRole("dialog", { name: "Track details dialog" });
  expect(reopened.getAttribute("data-initial-tab")).toBe("details");
  expect(reopened.getAttribute("data-has-draft")).toBe("false");
  publishRestoredDialogs([]);
});

test("mobile actions sheet is one bottom sheet that swaps to the playlist list", async () => {
  mockIsMobile = true;
  const user = userEvent.setup();

  renderTrackListItem({
    track: playableTrack,
    playlists: [{ id: "pl-1", title: "My Playlist", description: null, _count: { tracks: 1 } }],
    showAudioFileDownload: true,
  });

  const opener = screen.getByRole("button", { name: "More actions" });
  await user.click(opener);

  const sheet = screen.getByTestId("track-actions-sheet");
  expect(sheet.className).toContain("flex-col");
  expect(sheet.className).toContain("h-[60vh]");
  expect(sheet.className).toContain("rounded-t-[22px]");
  expect(screen.getByRole("dialog", { name: /Track actions/ })).toBeInTheDocument();

  const scroller = screen.getByTestId("track-actions-scroll");
  expect(sheet.contains(scroller)).toBe(true);
  for (const name of ["Add to up next", "Add to queue", "Download"]) {
    const row = screen.getByRole("button", { name });
    expect(scroller.contains(row)).toBe(true);
    expect(row.className).toContain("h-[52px]");
  }

  // Add to playlist swaps the view inside the same sheet: no second dialog opens.
  await user.click(screen.getByRole("button", { name: "Add to Playlist" }));
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "Add to playlist" })).toBeInTheDocument();
  expect(screen.getByTestId("add-to-playlist-menu")).toBeInTheDocument();
  expect(screen.queryByTestId("track-actions-scroll")).toBeNull();

  // Back returns to the actions; Escape closes and returns focus to the ⋯ button.
  await user.click(screen.getByRole("button", { name: "Back to track actions" }));
  expect(screen.getByTestId("track-actions-scroll")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(opener).toHaveFocus();
});

test("showQuickAddToPlaylist opens playlist sheet directly on mobile", async () => {
  mockIsMobile = true;
  const user = userEvent.setup();

  renderTrackListItem({
    showQuickAddToPlaylist: true,
    playlists: [{ id: "pl-1", title: "My Playlist", description: null, _count: { tracks: 1 } }],
  });

  await user.click(screen.getByRole("button", { name: "Add to playlist" }));
  expect(screen.getByRole("dialog", { name: "Add to playlist" })).toBeInTheDocument();
  expect(screen.getByText("My Playlist")).toBeDefined();
});

function playIconName(button: HTMLElement) {
  const href = button.querySelector("use")?.getAttribute("href") ?? "";
  return href.slice(href.lastIndexOf("#") + 1);
}

test("shows Pause on the current row only while audio is playing", () => {
  mockPlayerState = {
    currentTrack: playableTrack,
    currentIndex: 0,
    isPlayerVisible: true,
    isPlaying: true,
  };

  renderTrackListItem({ track: playableTrack });

  const pause = screen.getByRole("button", { name: "Pause track" });
  expect(playIconName(pause)).toBe("pause");
  expect(screen.queryByRole("button", { name: "Play Test Song" })).toBeNull();
});

test("clicking Pause on the current playing row pauses instead of restarting playback", async () => {
  const user = userEvent.setup();
  mockPlayerState = {
    currentTrack: playableTrack,
    currentIndex: 0,
    isPlayerVisible: true,
    isPlaying: true,
  };

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "Pause track" }));

  expect(mockPauseTrack).toHaveBeenCalledTimes(1);
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("clicking Play on a paused current row resumes instead of restarting playback", async () => {
  const user = userEvent.setup();
  mockPlayerState = {
    currentTrack: playableTrack,
    currentIndex: 0,
    isPlayerVisible: true,
    isPlaying: false,
  };

  renderTrackListItem({ track: playableTrack });

  await user.click(screen.getByRole("button", { name: "Play Test Song" }));

  expect(mockResumeTrack).toHaveBeenCalledTimes(1);
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("offers Play on a paused current track", () => {
  mockPlayerState = {
    currentTrack: playableTrack,
    currentIndex: 0,
    isPlayerVisible: true,
    isPlaying: false,
  };

  renderTrackListItem({ track: playableTrack });

  const play = screen.getByRole("button", { name: "Play Test Song" });
  expect(playIconName(play)).toBe("play");
  expect(screen.queryByRole("button", { name: "Pause track" })).toBeNull();
  expect(screen.getByRole("listitem", { name: /Test Song/ }).className).toContain("bg-primary/5");
});

test("offers Play on a paused current track when the list does not use playback index", () => {
  mockPlayerState = {
    currentTrack: playableTrack,
    currentIndex: 4,
    isPlayerVisible: true,
    isPlaying: false,
  };

  renderTrackListItem({ track: playableTrack, index: 0, usePlaybackIndex: false });

  expect(screen.getByRole("button", { name: "Play Test Song" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Pause track" })).toBeNull();
});

test("keeps Play on a hovered row while a different track is playing", async () => {
  mockPlayerState = {
    currentTrack: { ...playableTrack, id: "track-other", title: "Other Song" },
    currentIndex: 1,
    isPlayerVisible: true,
    isPlaying: true,
  };
  const user = userEvent.setup();

  renderTrackListItem({ track: playableTrack, index: 0 });

  await user.hover(screen.getByRole("listitem", { name: /Test Song/ }));

  const play = screen.getByRole("button", { name: "Play Test Song" });
  expect(playIconName(play)).toBe("play");
  expect(screen.queryByRole("button", { name: "Pause track" })).toBeNull();
});

test("listRole presentation omits row aria-label (outer listitem owns the name)", () => {
  renderTrackListItem({ listRole: "presentation" });
  // Generated covers are `<img alt="">`, which also have the presentation role.
  const rows = screen.getAllByRole("presentation").filter((el) => el.tagName !== "IMG");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.getAttribute("aria-label")).toBeNull();
});

test("listRole listitem exposes contextual row aria-label", () => {
  renderTrackListItem({ listRole: "listitem", index: 2 });
  expect(
    screen.getByRole("listitem", {
      name: "Track 3: Test Song by Test Artist",
    }),
  ).toBeDefined();
});

test("renders the matching storage badge for each offlineStorageKind", () => {
  const downloaded = renderTrackListItem({ offlineStorageKind: "downloaded" });
  expect(screen.getByText("Downloaded")).toBeDefined();
  expect(screen.queryByText("Auto-cached")).toBeNull();
  downloaded.unmount();

  const cached = renderTrackListItem({ offlineStorageKind: "auto-cached" });
  expect(screen.getByText("Auto-cached")).toBeDefined();
  expect(screen.queryByText("Downloaded")).toBeNull();
  cached.unmount();

  renderTrackListItem();
  expect(screen.queryByText("Downloaded")).toBeNull();
  expect(screen.queryByText("Auto-cached")).toBeNull();
});

test("offline download badge click does not start playback", async () => {
  const user = userEvent.setup();
  renderTrackListItem({ offlineStorageKind: "downloaded", track: playableTrack });

  await user.click(screen.getByText("Downloaded"));
  expect(mockPlayTrack).not.toHaveBeenCalled();
});

test("calls onOfflineDownloadChange after a successful offline remove from the menu", async () => {
  const user = userEvent.setup();
  const onOfflineDownloadChange = vi.fn();
  mockOfflineGetRecord.mockResolvedValue({ isPinned: true, isQueueCached: false });
  mockOfflineHasTrack.mockResolvedValue(true);
  mockOfflineRemoveTrack.mockResolvedValue(undefined);

  renderTrackListItem({
    track: playableTrack,
    offlineDownloadTrack: playableTrack,
    onOfflineDownloadChange,
  });

  await waitFor(() => {
    expect(screen.getByRole("button", { name: "More actions" })).toBeDefined();
  });

  await user.click(screen.getByRole("button", { name: "More actions" }));
  await user.click(await screen.findByRole("menuitem", { name: "Remove offline download" }));

  await waitFor(() => {
    expect(onOfflineDownloadChange).toHaveBeenCalledTimes(1);
  });
});

test("current track row shows brand-ink title, Now playing text and bars that follow playback", () => {
  mockPlayerState = {
    ...mockPlayerState,
    currentTrack: playableTrack as FullTrack,
    isPlaying: true,
  };
  const { unmount } = renderTrackListItem({ track: playableTrack });

  expect(screen.getByText("Test Song").className).toContain("text-brand-ink");
  expect(screen.getByText("Now playing")).toBeDefined();
  const bars = screen.getByTestId("now-playing-bars");
  expect(bars.getAttribute("aria-hidden")).toBe("true");
  expect(bars.getAttribute("data-playing")).toBe("true");
  unmount();

  // Paused: the bars stay and freeze.
  mockPlayerState = { ...mockPlayerState, isPlaying: false };
  const paused = renderTrackListItem({ track: playableTrack });
  expect(screen.getByTestId("now-playing-bars").getAttribute("data-playing")).toBe("false");
  paused.unmount();

  // Another track playing: no brand ink, no bars, no announcement.
  mockPlayerState = {
    ...mockPlayerState,
    currentTrack: { ...playableTrack, id: "other" } as FullTrack,
  };
  renderTrackListItem({ track: playableTrack });
  expect(screen.getByText("Test Song").className).not.toContain("text-brand-ink");
  expect(screen.queryByTestId("now-playing-bars")).toBeNull();
  expect(screen.queryByText("Now playing")).toBeNull();
});

test("offline: tracks without audio on the device dim and say so on tap, stored ones play", async () => {
  const user = userEvent.setup();
  const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  mockPlayTrack.mockClear();
  mockToast.mockClear();

  // Not downloaded and not cached: dimmed, announces, starts nothing.
  mockOfflineHasTrack.mockResolvedValue(false);
  const missing = renderTrackListItem({ track: playableTrack });
  await waitFor(() =>
    expect(missing.container.querySelector("[data-offline-unavailable]")).toHaveClass("opacity-50"),
  );
  await user.click(screen.getByText("Test Song"));
  expect(mockToast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Not available offline." }),
  );
  expect(mockPlayTrack).not.toHaveBeenCalled();
  missing.unmount();

  // Downloaded or cached: full opacity, plays normally.
  mockToast.mockClear();
  mockOfflineHasTrack.mockResolvedValue(true);
  const stored = renderTrackListItem({ track: playableTrack });
  await waitFor(() => expect(mockOfflineHasTrack).toHaveBeenCalledWith("track-1"));
  expect(stored.container.querySelector("[data-offline-unavailable]")).toBeNull();
  await user.click(screen.getByText("Test Song"));
  expect(mockPlayTrack).toHaveBeenCalledTimes(1);
  expect(mockToast).not.toHaveBeenCalled();
  stored.unmount();

  // Online: storage is never consulted and nothing dims.
  onLine.mockReturnValue(true);
  mockOfflineHasTrack.mockClear();
  const online = renderTrackListItem({ track: playableTrack });
  expect(online.container.querySelector("[data-offline-unavailable]")).toBeNull();
  expect(mockOfflineHasTrack).not.toHaveBeenCalled();
  onLine.mockRestore();
});
