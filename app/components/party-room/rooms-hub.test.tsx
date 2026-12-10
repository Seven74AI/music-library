/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomsHub } from "#app/components/party-room/rooms-hub.tsx";
import { toast } from "#app/components/ui/use-toast.ts";

vi.mock("#app/components/ui/use-toast.ts", () => ({
  toast: vi.fn(),
}));

// jsdom has no matchMedia; the karaoke song picker asks for the viewport.
vi.mock("#app/utils/use-mobile.ts", () => ({ useIsMobile: () => false }));

const baseParty = {
  room: null as null | Record<string, unknown>,
  loading: false,
  error: null as string | null,
  apiUnavailable: false,
  qrLoadError: null as string | null,
  isHost: false,
  canAddTracks: false,
  canTransport: false,
  canManage: false,
  showBecomeHost: false,
  showReclaimHost: false,
  refresh: vi.fn(),
  create: vi.fn(),
  join: vi.fn(),
  leave: vi.fn(),
  end: vi.fn(),
  becomeHostNow: vi.fn(),
  reclaimHostNow: vi.fn(),
  setDefaultJoinRole: vi.fn(),
  addTrack: vi.fn(),
  addPlaylist: vi.fn(),
  reorderUpcoming: vi.fn(),
  setRole: vi.fn(),
  kick: vi.fn(),
  transport: vi.fn(),
  clearError: vi.fn(),
};

let mockParty = { ...baseParty };

vi.mock("#app/features/party-room/party-room-provider.tsx", () => ({
  useOptionalPartyRoom: () => mockParty,
  usePartyRoom: () => mockParty,
  useRoomPlaybackPosition: () => null,
}));

function renderHub() {
  const router = createMemoryRouter([{ path: "/", element: <RoomsHub /> }], {
    initialEntries: ["/"],
  });
  return render(<RouterProvider router={router} />);
}

function openRoom(overrides: Record<string, unknown> = {}) {
  const me = {
    id: "p1",
    displayName: "Kody",
    role: "host",
    userId: "u1",
    isGuest: false,
    lastHeartbeatAt: null,
    isOriginalHost: true,
  };
  mockParty = {
    ...baseParty,
    room: {
      id: "r1",
      code: "AB3K9Q",
      status: "open",
      roomVersion: 1,
      defaultJoinRole: "listener",
      currentHostParticipantId: "p1",
      me,
      participants: [
        me,
        {
          id: "p2",
          displayName: "Alex",
          role: "dj",
          userId: "u2",
          isGuest: false,
          lastHeartbeatAt: new Date().toISOString(),
          isOriginalHost: false,
        },
      ],
      queue: [],
      playback: { isPlaying: false, currentIndex: 0, currentTrackId: null },
      joinUrl: "https://example.com/rooms/AB3K9Q",
      qrDataUrl: "data:image/png;base64,qr",
      ...overrides,
    },
  };
}

describe("RoomsHub join copy", () => {
  beforeEach(() => {
    mockParty = { ...baseParty, room: null };
    vi.mocked(toast).mockClear();
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("toasts Link copied when copying the join link", async () => {
    openRoom();
    renderHub();
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({ title: "Link copied" });
    });
  });

  it("toasts Code copied when copying the room code", async () => {
    openRoom();
    renderHub();
    fireEvent.click(screen.getByRole("button", { name: /copy code/i }));
    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({ title: "Code copied" });
    });
  });

  it("labels the DJ role as DJ", () => {
    openRoom();
    renderHub();
    const alex = screen.getByText("Alex").closest("li");
    expect(alex).toHaveTextContent("DJ");
    expect(alex).not.toHaveTextContent("Dj");
  });

  it("shows already_in_room on the open room without hiding the code", () => {
    openRoom();
    mockParty = {
      ...mockParty,
      error: "Leave your current room before joining another",
    };
    renderHub();
    expect(screen.getByRole("heading", { name: "AB3K9Q" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Leave your current room before joining another",
    );
  });

  it("says when the join QR image cannot be loaded", () => {
    openRoom({ qrDataUrl: null });
    mockParty = {
      ...mockParty,
      qrLoadError: "The join QR code could not be loaded.",
    };
    renderHub();
    expect(screen.getByRole("status")).toHaveTextContent("The join QR code could not be loaded.");
  });

  it("says when the QR image element fails to load", () => {
    openRoom();
    renderHub();
    fireEvent.error(screen.getByRole("img", { name: /qr code to join room AB3K9Q/i }));
    expect(screen.getByRole("status")).toHaveTextContent("The join QR code could not be loaded.");
  });
});

describe("RoomsHub karaoke song picker", () => {
  const picker = () => screen.queryByRole("button", { name: "Add a karaoke song" });

  it("shows only in karaoke rooms, and only to seats that can add tracks", () => {
    openRoom({ kind: "karaoke" });
    mockParty = { ...mockParty, canAddTracks: true };
    const { unmount } = renderHub();
    expect(picker()).toBeInTheDocument();
    unmount();

    openRoom({ kind: "party" });
    mockParty = { ...mockParty, canAddTracks: true };
    const party = renderHub();
    expect(picker()).not.toBeInTheDocument();
    party.unmount();

    // A listener in a karaoke room cannot add tracks.
    openRoom({ kind: "karaoke" });
    mockParty = { ...mockParty, canAddTracks: false };
    renderHub();
    expect(picker()).not.toBeInTheDocument();
  });
});

describe("RoomsHub guest karaoke lyrics", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the lyrics panel to a non-speaker seat and keeps the queue and picker usable", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ versionId: "v1", lines: [[{ word: "Sing", start: 1, end: 2 }]] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    openRoom({
      kind: "karaoke",
      // Alex (p2) is the speaker; this device is a DJ seat.
      currentHostParticipantId: "p2",
      me: {
        id: "p1",
        displayName: "Kody",
        role: "dj",
        userId: "u1",
        isGuest: false,
        lastHeartbeatAt: null,
        isOriginalHost: false,
      },
      queue: [
        {
          id: "q0",
          position: 0,
          trackId: "track-q0",
          track: {
            id: "track-q0",
            title: "Night Drive",
            artistName: "Artist",
            duration: 180,
            coverObjectKey: null,
            hasAudio: true,
            karaoke: { hasReady: true, versionId: "v1" },
          },
          addedByParticipantId: "p2",
          addedByDisplayName: "Alex",
          createdAt: new Date().toISOString(),
        },
      ],
      playback: { isPlaying: true, currentIndex: 0, currentTrackId: "track-q0" },
    });
    mockParty = { ...mockParty, canAddTracks: true };
    renderHub();

    const panel = await screen.findByRole("region", { name: "Karaoke lyrics" });
    expect(panel).toHaveTextContent("Sing");
    expect(fetchMock).toHaveBeenCalledWith("/resources/rooms/karaoke/track-q0", expect.anything());
    expect(screen.getByRole("heading", { name: "Room queue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a karaoke song" })).toBeEnabled();
  });
});
