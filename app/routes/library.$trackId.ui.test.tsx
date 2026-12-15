/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, Outlet, RouterProvider, useLoaderData } from "react-router";
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { toast } from "#app/components/ui/use-toast.ts";
import { markTrackVideoRemoved } from "#app/features/track-video/video-presence.ts";
import TrackRoute, {
  chooseRelatedTracks,
  ErrorBoundary,
  mainGenreName,
  orderedGenreNames,
  playbackContextForTrack,
} from "./library.$trackId.tsx";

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

const player = vi.hoisted(() => ({
  playTrack: vi.fn(),
  playNextTrack: vi.fn(),
  addToUpNext: vi.fn(),
  addToQueue: vi.fn(),
  playUserPlaylist: vi.fn(),
  isLoadingNext: false,
}));

/** Viewport for `useIsMobile` (matchMedia "(max-width: 767px)"). */
const viewport = vi.hoisted(() => ({ mobile: false }));
const partyRoom = vi.hoisted(() => ({ room: null as { status: string } | null }));

vi.mock("#app/features/party-room/party-room-provider.tsx", () => ({
  useOptionalPartyRoom: () => (partyRoom.room ? { room: partyRoom.room } : null),
}));

const download = vi.hoisted(() => ({
  downloadAudioFile: vi.fn(),
  isDownloading: false,
  label: "Download",
}));

vi.mock("#app/utils/user.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/user.ts")>();
  return {
    ...actual,
    useOptionalUser: () => userState.current,
  };
});

vi.mock("#app/components/audio-player-provider.tsx", () => ({
  useAudioPlayer: () => player,
}));

vi.mock("#app/hooks/use-track-audio-file-download.ts", () => ({
  useTrackAudioFileDownload: () => download,
}));

vi.mock("#app/components/ui/use-toast.ts", () => ({
  toast: vi.fn(),
}));

vi.mock("#app/components/track-details-dialog.tsx", () => ({
  TrackDetailsDialog: ({ open, trackId }: { open: boolean; trackId: string }) =>
    open ? <div role="dialog">Edit {trackId}</div> : null,
}));

vi.mock("#app/components/track-list-item.tsx", () => ({
  TrackListItem: ({
    track,
    playlistContext,
  }: {
    track: { title: string };
    playlistContext?: { type: string };
  }) => (
    <div>
      <span>{track.title}</span>
      <span>{playlistContext?.type}</span>
    </div>
  ),
}));

beforeAll(() => {
  const proto = HTMLElement.prototype as HTMLElement & {
    hasPointerCapture?: (pointerId: number) => boolean;
    setPointerCapture?: (pointerId: number) => void;
    releasePointerCapture?: (pointerId: number) => void;
  };
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  // jsdom has no scrollIntoView; the Lyrics badge calls it.
  Element.prototype.scrollIntoView ??= () => {};

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: viewport.mobile && query.includes("max-width"),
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

type LoaderData = {
  track: {
    id: string;
    title: string;
    artist: { id: string; name: string };
    albumRecord: { id: string; name: string; coverImage?: { objectKey: string } | null } | null;
    duration: number | null;
    genres: Array<{ id: string; name: string }>;
    year: number | null;
    originalYear?: number | null;
    trackNumber: number | null;
    totalTracks: number | null;
    albumArtist: string | null;
    bpm: number | null;
    label: string | null;
    isrc: string | null;
    releaseDate: string | null;
    lyrics: string | null;
    createdAt: string;
    updatedAt: string;
    coverImage: { objectKey: string } | null;
    serviceUrl: string | null;
    service: { displayName: string } | null;
    audioFiles: Array<{
      id: string;
      format: string | null;
      objectKey: string;
      fileSize: number | null;
      bitrate: number | null;
      sampleRate: number | null;
    }>;
  };
  isInUserLibrary: boolean;
  canDownload?: boolean;
  hasAudioFile?: boolean;
  archiveJobStatus?: string | null;
  audioProcessing?: boolean;
  audioUnavailable?: boolean;
  audioRetryable?: boolean;
  hasVideo?: boolean;
  karaokeVersionId?: string | null;
  hasCurrentKaraoke?: boolean;
  canSingKaraoke?: boolean;
  karaokeBlockedReason?: string | null;
  playlists: Array<{
    id: string;
    title: string;
    description: string | null;
    _count: { tracks: number };
  }>;
  containingPlaylists: Array<{
    id: string;
    title: string;
    description: string | null;
    createdAt: string;
    updatedAt: string;
    _count: { tracks: number };
    tracks: Array<{ track: { id: string; coverImage: { objectKey: string } | null } }>;
  }>;
  history?: {
    playCount: number;
    lastPlayedAt: string | null;
    addedAt: string | null;
  } | null;
  related: {
    source: "album" | "artist";
    id: string;
    name: string;
    tracks: Array<{
      id: string;
      title: string;
      artist: { id: string; name: string };
      duration: number | null;
      createdAt: string;
      serviceUrl: string | null;
      coverImage: { objectKey: string } | null;
      service: { displayName: string; logoUrl: string | null } | null;
      audioFiles: Array<{ id: string; format: string | null; objectKey: string }>;
      isInUserLibrary: boolean;
    }>;
  } | null;
};

function relatedTrack(id: string, title: string) {
  return {
    id,
    title,
    artist: { id: "artist-1", name: "M83" },
    duration: 180,
    createdAt: "2024-02-01T00:00:00.000Z",
    serviceUrl: null,
    coverImage: null,
    service: null,
    audioFiles: [{ id: `${id}-audio`, format: "mp3", objectKey: `${id}.mp3` }],
    isInUserLibrary: true,
  };
}

function makeData(overrides: Partial<LoaderData> = {}): LoaderData {
  const track = {
    id: "track-1",
    title: "Midnight City",
    artist: { id: "artist-1", name: "M83" },
    albumRecord: { id: "album-1", name: "Hurry Up, We're Dreaming" },
    duration: 245,
    genres: [
      { id: "g2", name: "Synth-pop" },
      { id: "g1", name: "Electronic" },
    ],
    year: 2011,
    trackNumber: 3,
    totalTracks: 22,
    albumArtist: "Anthony Gonzalez",
    bpm: 128,
    label: "Naïve",
    isrc: "USAAA1234567",
    releaseDate: "2011-10-17T00:00:00.000Z",
    lyrics: "Waiting in the car\nThe city is my church",
    createdAt: "2024-01-02T00:00:00.000Z",
    updatedAt: "2024-01-03T00:00:00.000Z",
    coverImage: { objectKey: "covers/midnight.jpg" },
    serviceUrl: "https://youtube.com/watch?v=abc",
    service: { displayName: "YouTube" },
    audioFiles: [
      {
        id: "audio-mp3",
        format: "mp3",
        objectKey: "audio/midnight.mp3",
        fileSize: 5 * 1024 * 1024,
        bitrate: 320,
        sampleRate: 44100,
      },
      {
        id: "audio-flac",
        format: "flac",
        objectKey: "audio/midnight.flac",
        fileSize: 10 * 1024 * 1024,
        bitrate: 900,
        sampleRate: 44100,
      },
    ],
    ...overrides.track,
  };

  const containingPlaylists = overrides.containingPlaylists ?? [
    {
      id: "pl-1",
      title: "Night Drive",
      description: null,
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-02-01T00:00:00.000Z",
      _count: { tracks: 12 },
      tracks: [{ track: { id: "track-1", coverImage: { objectKey: "covers/track-1.jpg" } } }],
    },
  ];
  return {
    isInUserLibrary: false,
    // The loader always returns the listener's history.
    history: {
      playCount: 0,
      lastPlayedAt: null,
      addedAt: null,
    },
    playlists: [
      {
        id: "pl-1",
        title: "Night Drive",
        description: null,
        _count: { tracks: 12 },
      },
    ],
    containingPlaylists,
    related: {
      source: "album",
      id: "album-1",
      name: "Hurry Up, We're Dreaming",
      tracks: [relatedTrack("track-2", "Another Song")],
    },
    ...overrides,
    track,
  };
}

function userWith(role: string): MockUser {
  return {
    id: `${role}-1`,
    roles: [{ name: role, permissions: [] }],
  };
}

function renderTrack(
  data: LoaderData = makeData(),
  {
    libraryAction = () => ({ status: "success" }),
    startRoomAction = () => ({ success: true, code: "ROOM42" }),
  }: {
    libraryAction?: (args: { request: Request }) => unknown;
    startRoomAction?: (args: { request: Request }) => unknown;
  } = {},
) {
  const router = createMemoryRouter(
    [
      {
        path: "/library/:trackId",
        element: (
          <TrackRoute
            loaderData={data as never}
            params={{ trackId: data.track.id }}
            matches={[] as never}
          />
        ),
      },
      { path: "/artists/:artistId", element: <div>Artist page</div> },
      { path: "/albums/:albumId", element: <div>Album page</div> },
      { path: "/playlists/:playlistId", element: <div>Playlist page</div> },
      { path: "/resources/track-library", action: libraryAction },
      { path: "/api/curator/notes", loader: () => ({ notes: [] }) },
      { path: "/library/:trackId/karaoke/:versionId", element: <div>Karaoke page</div> },
      { path: "/resources/karaoke/start-room", action: startRoomAction },
      { path: "/rooms/:code", element: <div>Karaoke room</div> },
    ],
    { initialEntries: [`/library/${data.track.id}`] },
  );
  return { router, ...render(<RouterProvider router={router} />) };
}

beforeEach(() => {
  viewport.mobile = false;
  userState.current = userWith("user");
  player.playTrack.mockReset();
  player.playNextTrack.mockReset();
  player.addToUpNext.mockReset();
  player.addToQueue.mockReset();
  player.playUserPlaylist.mockReset();
  player.isLoadingNext = false;
  download.downloadAudioFile.mockReset();
  download.isDownloading = false;
  download.label = "Download";
  vi.mocked(toast).mockClear();
});

/** Page copy never shouts (EXPERIENCE.md > Voice and Tone). */
function expectNoExclamation() {
  expect(document.body.textContent).not.toContain("!");
}

/** Every image in the page header (real artwork and generated cover) is decorative. */
function expectDecorativeHeaderArtwork() {
  const header = screen.getByRole("heading", { level: 1 }).parentElement!.parentElement!;
  const images = Array.from(header.querySelectorAll("img"));
  expect(images.length).toBeGreaterThan(0);
  for (const image of images) expect(image).toHaveAttribute("alt", "");
  return images;
}

test("play on the track page stays on this track", () => {
  expect(playbackContextForTrack("track-1")).toEqual({ type: "track", trackId: "track-1" });
});

test("related tracks prefer the album and fall back to the artist", () => {
  expect(
    chooseRelatedTracks({
      album: { id: "album-1", name: "Album" },
      artist: { id: "artist-1", name: "Artist" },
      albumTracks: ["album-sibling"],
      artistTracks: ["artist-sibling"],
    }),
  ).toEqual({
    source: "album",
    id: "album-1",
    name: "Album",
    tracks: ["album-sibling"],
  });

  expect(
    chooseRelatedTracks({
      album: { id: "album-1", name: "Album" },
      artist: { id: "artist-1", name: "Artist" },
      albumTracks: [],
      artistTracks: ["artist-sibling"],
    }),
  ).toEqual({
    source: "artist",
    id: "artist-1",
    name: "Artist",
    tracks: ["artist-sibling"],
  });

  expect(
    chooseRelatedTracks({
      album: null,
      artist: { id: "artist-1", name: "Artist" },
      albumTracks: [],
      artistTracks: [],
    }),
  ).toBeNull();
});

test("orderedGenreNames lists genre relation names and mainGenreName picks the first alphabetically", () => {
  expect(orderedGenreNames([{ name: "Synth-pop" }, { name: "Electronic" }])).toEqual([
    "Synth-pop",
    "Electronic",
  ]);
  expect(orderedGenreNames([])).toEqual([]);

  expect(mainGenreName([{ name: "Synth-pop" }, { name: "Electronic" }])).toBe("Electronic");
  expect(mainGenreName([{ name: "Rock" }, { name: "Pop" }])).toBe("Pop");
  expect(mainGenreName([])).toBeNull();
});

test("shows the track as a playable music page", async () => {
  const user = userEvent.setup();
  renderTrack();

  expect(screen.getByRole("heading", { level: 1, name: "Midnight City" })).toBeInTheDocument();
  // The artwork does not repeat the <h1> as alt text.
  const artwork = expectDecorativeHeaderArtwork();
  expect(artwork.map((image) => image.getAttribute("src"))).toContain(
    "/resources/images?src=covers%2Fmidnight.jpg&w=384&h=384&fit=cover&format=webp",
  );
  expect(screen.getByRole("link", { name: "M83" })).toHaveAttribute("href", "/artists/artist-1");
  for (const albumLink of screen.getAllByRole("link", { name: "Hurry Up, We're Dreaming" })) {
    expect(albumLink).toHaveAttribute("href", "/albums/album-1");
  }
  // Meta line: artist · album, then duration · year · main genre. No format, no other genres.
  expect(metaLines()).toEqual(["M83·Hurry Up, We're Dreaming", "4:05·2011·Electronic"]);
  expect(screen.queryByText("FLAC")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Back" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Track Information" })).not.toBeInTheDocument();

  // Playable: Play works and carries no reason.
  const play = screen.getByRole("button", { name: "Play" });
  expect(play).not.toHaveAttribute("aria-describedby");
  expect(screen.queryByText("No audio for this track yet.")).not.toBeInTheDocument();
  expect(screen.queryByText("Add it to your library to play it.")).not.toBeInTheDocument();
  expectNoExclamation();

  await user.click(play);
  expect(player.playTrack).toHaveBeenCalledWith(
    expect.objectContaining({ id: "track-1", title: "Midnight City" }),
    { type: "track", trackId: "track-1" },
  );

  await user.click(screen.getByRole("button", { name: "Download" }));
  expect(download.downloadAudioFile).toHaveBeenCalledOnce();

  // Queue actions confirm with a plain sentence, never a "Success" title.
  for (const [item, description] of [
    ["Play next", "“Midnight City” will play next."],
    ["Add to up next", "“Midnight City” added to up next."],
    ["Add to queue", "“Midnight City” added to queue."],
  ] as const) {
    vi.mocked(toast).mockClear();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: item }));
    expect(toast).toHaveBeenCalledExactlyOnceWith({ description, variant: "success" });
  }
});

/** Text of the header meta lines; line 1 holds the artist link. */
function metaLines() {
  const first = screen.getByRole("link", { name: "M83" }).parentElement!;
  const lines = [first.textContent];
  if (first.nextElementSibling) lines.push(first.nextElementSibling.textContent);
  return lines;
}

test("meta line keeps one genre and drops facts that do not exist", () => {
  const full = renderTrack(
    makeData({
      track: {
        ...makeData().track,
        year: 1977,
        genres: [
          { id: "g1", name: "Rock" },
          { id: "g2", name: "Pop" },
        ],
      },
    }),
  );
  expect(metaLines()).toEqual(["M83·Hurry Up, We're Dreaming", "4:05·1977·Pop"]);
  expect(metaLines()[1]).not.toContain("Rock");
  full.unmount();

  renderTrack(
    makeData({
      track: { ...makeData().track, albumRecord: null, duration: null, year: null, genres: [] },
    }),
  );
  expect(metaLines()).toEqual(["M83"]);
  expect(screen.queryByText(/Unknown/)).not.toBeInTheDocument();
});

test("shows a placeholder when the track has no cover", () => {
  renderTrack(
    makeData({
      track: {
        ...makeData().track,
        coverImage: null,
      },
    }),
  );

  expect(screen.queryByRole("img", { name: "Midnight City" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1, name: "Midnight City" })).toBeInTheDocument();
  // The generated cover is decorative too.
  expectDecorativeHeaderArtwork();
});

test("lists other tracks by the artist when the track has no album", async () => {
  const user = userEvent.setup();
  renderTrack(
    makeData({
      track: {
        ...makeData().track,
        albumRecord: null,
      },
      related: {
        source: "artist",
        id: "artist-1",
        name: "M83",
        tracks: [relatedTrack("track-9", "Wait")],
      },
    }),
  );

  await user.click(screen.getByRole("button", { name: "Play" }));
  expect(player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ id: "track-1" }), {
    type: "track",
    trackId: "track-1",
  });
  expect(screen.getByRole("heading", { name: "More from M83" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "See all" })).toHaveAttribute(
    "href",
    "/artists/artist-1",
  );
  expect(screen.getByText("Wait")).toBeInTheDocument();
});

test("a disabled Play says why and offers one way forward", async () => {
  const user = userEvent.setup();
  const noAudio = renderTrack(
    makeData({
      hasAudioFile: false,
      track: { ...makeData().track, audioFiles: [], serviceUrl: null, service: null },
    }),
  );

  // No audio file at all: the reason names it and offers Report issue.
  let play = screen.getByRole("button", { name: "Play" });
  expect(play).toBeDisabled();
  await user.click(play);
  expect(player.playTrack).not.toHaveBeenCalled();
  expect(play).toHaveAccessibleDescription("No audio for this track yet.");
  expect(screen.queryByText(/Audio is not available/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add to library" })).not.toBeInTheDocument();
  expectNoExclamation();
  await user.click(screen.getByRole("button", { name: "Report issue" }));
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  noAudio.unmount();

  // Audio exists but the listener cannot reach it: the reason offers Add to library.
  renderTrack(
    makeData({
      isInUserLibrary: false,
      canDownload: false,
      hasAudioFile: true,
      containingPlaylists: [],
      track: { ...makeData().track, audioFiles: [] },
    }),
  );
  play = screen.getByRole("button", { name: "Play" });
  expect(play).toBeDisabled();
  expect(play).toHaveAccessibleDescription("Add it to your library to play it.");
  expect(screen.queryByRole("button", { name: "Report issue" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Add to library" }));
  // The add is optimistic: once saved, the offer goes away.
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: /Add to library|Adding/ })).not.toBeInTheDocument(),
  );
});

test("a failed add says so without a title, offers Retry and the add again", async () => {
  const user = userEvent.setup();
  const submissions: FormData[] = [];
  let release: () => void = () => {};
  renderTrack(
    makeData({
      isInUserLibrary: false,
      canDownload: false,
      hasAudioFile: true,
      containingPlaylists: [],
      track: { ...makeData().track, audioFiles: [] },
    }),
    {
      libraryAction: async ({ request }) => {
        submissions.push(await request.formData());
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { status: "error", message: "Failed" };
      },
    },
  );

  await user.click(screen.getByRole("button", { name: "Add to library" }));
  // While pending the reason line keeps the offer, disabled, with a real ellipsis.
  expect(await screen.findByRole("button", { name: "Adding…" })).toBeDisabled();
  await waitFor(() => expect(submissions).toHaveLength(1));
  // The page owns the failure toast, so the server is told not to flash one.
  expect(submissions[0]?.get("toast")).toBe("client");
  expect(submissions[0]?.get("trackId")).toBe("track-1");

  await act(async () => release());
  await waitFor(() => expect(toast).toHaveBeenCalledOnce());
  const raised = vi.mocked(toast).mock.calls[0]![0] as unknown as {
    title?: unknown;
    description: string;
    variant: string;
    action: { props: { onClick: () => void } };
  };
  expect(raised.title).toBeUndefined();
  expect(raised.description).toBe("Couldn't add it. Try again.");
  expect(raised.variant).toBe("error");

  // Add to library is offered again, next to Play and in ⋯.
  expect(await screen.findByRole("button", { name: "Add to library" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByRole("menuitem", { name: "Add to library" })).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(toast).toHaveBeenCalledOnce();

  // Retry re-submits the add.
  await act(async () => raised.action.props.onClick());
  await waitFor(() => expect(submissions).toHaveLength(2));
  expect(submissions[1]?.get("trackId")).toBe("track-1");
  // While that retry is in flight, another Retry does not submit again.
  await act(async () => raised.action.props.onClick());
  expect(submissions).toHaveLength(2);
  await act(async () => release());
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
});

const PROCESSING_LINE =
  "Audio is processing. This track will be playable when the download finishes.";

function processingData(overrides: Partial<LoaderData> = {}) {
  return makeData({
    isInUserLibrary: true,
    hasAudioFile: false,
    archiveJobStatus: "pending",
    audioProcessing: true,
    ...overrides,
    track: { ...makeData().track, audioFiles: [], ...overrides.track },
  });
}

/** The track page fed by a real route loader, so revalidation re-reads `current`. */
function renderTrackWithLoader(initial: LoaderData) {
  const state = { current: initial, loads: 0, unmount: () => {} };
  function LoadedTrack() {
    const data = useLoaderData() as LoaderData;
    return (
      <TrackRoute
        loaderData={data as never}
        params={{ trackId: data.track.id }}
        matches={[] as never}
      />
    );
  }
  const router = createMemoryRouter(
    [
      {
        path: "/library/:trackId",
        loader: () => {
          state.loads += 1;
          return state.current;
        },
        element: <LoadedTrack />,
        HydrateFallback: () => null,
      },
      { path: "/api/curator/notes", loader: () => ({ notes: [] }) },
    ],
    { initialEntries: [`/library/${initial.track.id}`] },
  );
  state.unmount = render(<RouterProvider router={router} />).unmount;
  return state;
}

function setVisibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
}

test("a track whose audio is processing says so instead of No audio, with Play described by it", async () => {
  const user = userEvent.setup();
  const view = renderTrack(processingData());

  const line = screen.getByText(PROCESSING_LINE);
  expect(line).toHaveAttribute("role", "status");
  const play = screen.getByRole("button", { name: "Play" });
  expect(play).toBeDisabled();
  expect(play).toHaveAccessibleDescription(PROCESSING_LINE);
  await user.click(play);
  expect(player.playTrack).not.toHaveBeenCalled();
  expect(screen.queryByText("No audio for this track yet.")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Report issue" })).not.toBeInTheDocument();
  expectNoExclamation();
  view.unmount();

  // A job that is no longer running (failed or completed without a file) is plain "No audio".
  for (const archiveJobStatus of ["failed", "completed", null]) {
    const noJob = renderTrack(processingData({ archiveJobStatus, audioProcessing: false }));
    expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toHaveAccessibleDescription(
      "No audio for this track yet.",
    );
    expect(screen.getByRole("button", { name: "Report issue" })).toBeInTheDocument();
    noJob.unmount();
  }

  // Audio exists but is out of reach: the access reason wins, no processing line.
  renderTrack(
    makeData({
      isInUserLibrary: false,
      canDownload: false,
      hasAudioFile: true,
      archiveJobStatus: "completed",
      audioProcessing: false,
      containingPlaylists: [],
      track: { ...makeData().track, audioFiles: [] },
    }),
  );
  expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Play" })).toHaveAccessibleDescription(
    "Add it to your library to play it.",
  );
});

/** Stubs `fetch` for the audio-status resource; `next` decides each answer. */
function stubAudioStatus() {
  const status = {
    calls: 0,
    next: "processing" as "processing" | "ready" | "network-error" | "server-error",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname !== "/resources/track-audio-status") {
        return Promise.reject(new Error(`unexpected fetch ${url.pathname}`));
      }
      status.calls += 1;
      if (status.next === "network-error") return Promise.reject(new TypeError("offline"));
      if (status.next === "server-error") return Promise.resolve(new Response("", { status: 500 }));
      return Promise.resolve(Response.json({ audioProcessing: status.next === "processing" }));
    }),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return status;
}

test("a processing track polls while visible, then plays once the download lands, announcing Audio ready once", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => {
    vi.useRealTimers();
    setVisibility("visible");
  });
  const status = stubAudioStatus();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const state = renderTrackWithLoader(processingData());
  expect(await screen.findByText(PROCESSING_LINE)).toBeInTheDocument();
  expect(screen.queryByText("Audio ready.")).not.toBeInTheDocument();
  // The announcement region is already in the page, empty, before anything is announced.
  const statusRegions = screen.getAllByRole("status");
  const initialLoads = state.loads;

  // Hidden page: no check.
  setVisibility("hidden");
  await act(() => vi.advanceTimersByTimeAsync(31_000));
  expect(status.calls).toBe(0);

  // Becoming visible checks at once; still processing, so the loader is not asked again.
  setVisibility("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(status.calls).toBe(1);
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(status.calls).toBe(2);
  expect(state.loads).toBe(initialLoads);
  expect(screen.getByText(PROCESSING_LINE)).toBeInTheDocument();

  // Failed checks keep the page as it is and the next tick tries again.
  status.next = "network-error";
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  status.next = "server-error";
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(status.calls).toBe(4);
  expect(state.loads).toBe(initialLoads);
  expect(screen.getByText(PROCESSING_LINE)).toBeInTheDocument();

  // The worker stores the file: the next check revalidates and the line becomes a one-off
  // announcement in the region that was already there.
  status.next = "ready";
  state.current = makeData({
    isInUserLibrary: true,
    hasAudioFile: true,
    archiveJobStatus: "completed",
    audioProcessing: false,
  });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  await waitFor(() => expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument());
  const announcement = screen.getByText("Audio ready.");
  expect(statusRegions).toContain(announcement);
  expect(state.loads).toBe(initialLoads + 1);
  const play = screen.getByRole("button", { name: "Play" });
  expect(play).toBeEnabled();
  expect(play).not.toHaveAttribute("aria-describedby");
  await user.click(play);
  expect(player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ id: "track-1" }), {
    type: "track",
    trackId: "track-1",
  });

  // The announcement goes away, and checking has stopped.
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(screen.queryByText("Audio ready.")).not.toBeInTheDocument();
  const settledCalls = status.calls;
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(status.calls).toBe(settledCalls);
});

test("polling never runs for a playable track, a listener without access, or after leaving the page", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const status = stubAudioStatus();
  const playable = renderTrackWithLoader(makeData({ isInUserLibrary: true, hasAudioFile: true }));
  expect(await screen.findByRole("button", { name: "Play" })).toBeEnabled();
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(status.calls).toBe(0);
  expect(playable.loads).toBe(1);
  expect(screen.queryByText("Audio ready.")).not.toBeInTheDocument();
  expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument();
  playable.unmount();

  // Not in the library or a playlist: never told it "will be playable", never polled.
  const noAccess = renderTrackWithLoader(
    processingData({ isInUserLibrary: false, canDownload: false, containingPlaylists: [] }),
  );
  expect(await screen.findByRole("button", { name: "Play" })).toHaveAccessibleDescription(
    "No audio for this track yet.",
  );
  expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(status.calls).toBe(0);
  noAccess.unmount();

  // Leaving the page stops the poll.
  const processing = renderTrackWithLoader(processingData());
  expect(await screen.findByText(PROCESSING_LINE)).toBeInTheDocument();
  processing.unmount();
  await act(() => vi.advanceTimersByTimeAsync(45_000));
  expect(status.calls).toBe(0);
});

function unavailableData(overrides: Partial<LoaderData> = {}) {
  return processingData({
    archiveJobStatus: "failed",
    audioProcessing: false,
    audioUnavailable: true,
    audioRetryable: true,
    ...overrides,
  });
}

/** Stubs `fetch` for the retry resource; `next` decides each answer. */
function stubRetry() {
  const retry = {
    bodies: [] as string[],
    next: "retried" as "retried" | "refused" | "network-error",
    release: null as null | (() => void),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname !== "/resources/track-audio-retry" || init?.method !== "POST") {
        throw new Error(`unexpected fetch ${url.pathname}`);
      }
      retry.bodies.push(String(init.body));
      await new Promise<void>((resolve) => (retry.release = resolve));
      if (retry.next === "network-error") throw new TypeError("offline");
      if (retry.next === "refused") {
        return Response.json({ status: "error" }, { status: 409 });
      }
      return Response.json({ status: "retried" });
    }),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return retry;
}

test("a failed download says Audio unavailable, with Retry only for a listener who has the track", async () => {
  const user = userEvent.setup();
  const inLibrary = renderTrack(unavailableData());
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Audio unavailable.");
  expect(within(alert).getByRole("button", { name: "Retry download" })).toBeEnabled();
  const play = screen.getByRole("button", { name: "Play" });
  expect(play).toBeDisabled();
  expect(play.getAttribute("aria-describedby")).toBe(alert.id);
  await user.click(play);
  expect(player.playTrack).not.toHaveBeenCalled();
  expect(screen.queryByText("No audio for this track yet.")).not.toBeInTheDocument();
  expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument();
  expectNoExclamation();
  inLibrary.unmount();

  // Reachable only through a playlist: the line, but no Retry (OQ-5).
  const playlistOnly = renderTrack(unavailableData({ isInUserLibrary: false, canDownload: true }));
  expect(screen.getByRole("alert")).toHaveTextContent("Audio unavailable.");
  expect(screen.queryByRole("button", { name: "Retry download" })).not.toBeInTheDocument();
  playlistOnly.unmount();

  // In the library but a retry would be refused now (listener retried within the hour, cookie failure, downloads off):
  // the line alone.
  const notRetryable = renderTrack(unavailableData({ audioRetryable: false }));
  expect(screen.getByRole("alert")).toHaveTextContent("Audio unavailable.");
  expect(screen.queryByRole("button", { name: "Retry download" })).not.toBeInTheDocument();
  notRetryable.unmount();

  // No access at all: plain "No audio", no failed line.
  renderTrack(
    unavailableData({ isInUserLibrary: false, canDownload: false, containingPlaylists: [] }),
  );
  expect(screen.queryByText("Audio unavailable.")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Play" })).toHaveAccessibleDescription(
    "No audio for this track yet.",
  );
});

test("Retry download shows Retrying…, posts once, and the processing line takes over; a refused or failed retry says so and offers the button again", async () => {
  const user = userEvent.setup();
  const retry = stubRetry();
  const state = renderTrackWithLoader(unavailableData());
  const button = await screen.findByRole("button", { name: "Retry download" });

  // Refused (for example already retried elsewhere): the button comes back with an error.
  retry.next = "refused";
  await user.click(button);
  const retrying = screen.getByRole("button", { name: "Retrying…" });
  expect(retrying).toBeDisabled();
  await user.click(retrying);
  expect(retry.bodies).toHaveLength(1);
  await act(async () => retry.release?.());
  expect(await screen.findByText(/couldn.t retry/i)).toBeInTheDocument();
  expect(screen.getByRole("alert")).toContainElement(screen.getByText(/couldn.t retry/i));
  expect(screen.getByRole("button", { name: "Retry download" })).toBeEnabled();

  // A network failure behaves the same and never reaches the error boundary.
  retry.next = "network-error";
  await user.click(screen.getByRole("button", { name: "Retry download" }));
  await act(async () => retry.release?.());
  expect(await screen.findByRole("button", { name: "Retry download" })).toBeEnabled();
  expect(screen.getByText(/couldn.t retry/i)).toBeInTheDocument();

  // Success: the job is pending again, the loader says so, the processing line replaces this one.
  retry.next = "retried";
  const loadsBefore = state.loads;
  await user.click(screen.getByRole("button", { name: "Retry download" }));
  expect(new URLSearchParams(retry.bodies.at(-1)).get("trackId")).toBe("track-1");
  state.current = processingData();
  await act(async () => retry.release?.());
  expect(await screen.findByText(PROCESSING_LINE)).toBeInTheDocument();
  expect(state.loads).toBe(loadsBefore + 1);
  expect(screen.queryByText("Audio unavailable.")).not.toBeInTheDocument();
  expect(screen.queryByText(/couldn.t retry/i)).not.toBeInTheDocument();
  expect(retry.bodies).toHaveLength(3);
});

test("Play shows Preparing… with a real ellipsis while the next track loads", () => {
  player.isLoadingNext = true;
  renderTrack();
  expect(screen.getByRole("button", { name: "Preparing…" })).toBeDisabled();
  expect(document.body.textContent).not.toContain("...");
});

test("an unknown track keeps the app frame and offers a way back", async () => {
  const router = createMemoryRouter(
    [
      {
        path: "/library",
        element: (
          <main>
            <nav aria-label="Breadcrumb">Library</nav>
            <Outlet />
          </main>
        ),
        children: [
          {
            path: ":trackId",
            loader: () => {
              throw new Response("Track not found", { status: 404 });
            },
            Component: TrackRoute as never,
            ErrorBoundary,
            HydrateFallback: () => null,
          },
        ],
      },
    ],
    { initialEntries: ["/library/missing"] },
  );
  render(<RouterProvider router={router} />);

  expect(await screen.findByText("This track isn't in the library any more.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "My Library" })).toHaveAttribute("href", "/library");
  expect(screen.getByRole("link", { name: "Search" })).toHaveAttribute("href", "/search");
  expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
  expect(screen.queryByText(/404/)).not.toBeInTheDocument();
  expect(screen.queryByText("Track not found")).not.toBeInTheDocument();
  expectNoExclamation();
});

test("shows audio quality, details, lyrics, playlists, and album neighbors", async () => {
  const user = userEvent.setup();
  renderTrack();

  const rail = within(screen.getByRole("complementary", { name: "Track facts" }));
  const flac = rail.getByText("FLAC · 900 kbps · 44.1 kHz · 10.0 MB").closest("li");
  const mp3 = rail.getByText("MP3 · 320 kbps · 44.1 kHz · 5.0 MB").closest("li");
  expect(flac).not.toBeNull();
  expect(mp3).not.toBeNull();
  expect(flac).toHaveTextContent("Playback");
  expect(mp3).not.toHaveTextContent("Playback");

  expect(rail.getByText("Track 3 of 22")).toBeInTheDocument();
  expect(rail.getByText("Released 2011")).toBeInTheDocument();
  expect(rail.getByText("Naïve")).toBeInTheDocument();
  expect(rail.getByText("Anthony Gonzalez")).toBeInTheDocument();
  expect(rail.getByText("128")).toBeInTheDocument();
  expect(rail.getByText("USAAA1234567")).toBeInTheDocument();
  expect(screen.queryByText("Jan 2, 2024")).not.toBeInTheDocument();
  expect(screen.queryByText("Added")).not.toBeInTheDocument();
  expect(screen.getByText(/Waiting in the car/)).toBeInTheDocument();
  expect(screen.getByText(/The city is my church/)).toBeInTheDocument();

  const playlistCard = rail.getByTestId("playlist-card");
  expect(within(playlistCard).getByRole("heading", { name: "Night Drive" })).toBeInTheDocument();
  expect(playlistCard).toHaveAttribute("href", "/playlists/pl-1");
  expect(playlistCard).toHaveTextContent(/12 tracks · Updated/);
  expect(
    screen.getByRole("heading", { name: "More from Hurry Up, We're Dreaming" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Another Song")).toBeInTheDocument();
  expect(screen.getByText("album")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "See all" })).toHaveAttribute("href", "/albums/album-1");
  expect(screen.queryByText("Midnight City", { selector: "span" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Add to playlist" }));
  expect(await screen.findByRole("listitem", { name: /Night Drive/ })).toBeInTheDocument();
  await user.keyboard("{Escape}");

  await user.click(screen.getByRole("button", { name: "More actions" }));
  // The source moved to the Available-as badges (#623).
  expect(screen.queryByRole("menuitem", { name: /Open on/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole("menuitem", { name: "Play next" }));
  expect(player.playNextTrack).toHaveBeenCalledWith(expect.objectContaining({ id: "track-1" }));
});

test("In your playlists shows each playlist as a card with cover, count and play", async () => {
  const user = userEvent.setup();
  renderTrack();

  // Both copies render in jsdom: the mobile column one and the rail one.
  const sections = screen
    .getAllByRole("heading", { name: "In your playlists" })
    .map((heading) => heading.closest("section")!);
  expect(sections).toHaveLength(2);
  expect(sections[0]).toHaveClass("md:hidden");
  for (const section of sections) {
    const card = within(section).getByTestId("playlist-card");
    expect(card).toHaveAttribute("data-variant", "list");
    expect(card).toHaveAttribute("href", "/playlists/pl-1");
    expect(within(card).getByRole("heading", { name: "Night Drive" })).toBeInTheDocument();
    expect(card).toHaveTextContent(/12 tracks · Updated/);
    expect(within(card).getByRole("button", { name: "Play Night Drive" })).toBeInTheDocument();
  }
  expect(screen.queryByRole("link", { name: "Night Drive" })).not.toBeInTheDocument();

  const rail = within(screen.getByRole("complementary", { name: "Track facts" }));
  await user.click(rail.getByRole("button", { name: "Play Night Drive" }));
  expect(player.playUserPlaylist).toHaveBeenCalledWith("pl-1");
  expect(player.playTrack).not.toHaveBeenCalled();
});

/** Section order inside a column: h2 headings and the File info summary, in DOM order. */
function sectionNames(container: HTMLElement) {
  // A disclosure inside a card (Credits & tags "More details") is not a section.
  const nodes = Array.from(container.querySelectorAll("h2, summary")).filter(
    (node) => node.tagName !== "SUMMARY" || !node.closest("section"),
  );
  return nodes.map((node) => {
    const section = node.closest("section, details");
    const mobileOnly = section?.classList.contains("md:hidden") ?? false;
    return `${node.textContent}${mobileOnly ? " (mobile)" : ""}`;
  });
}

test("lays out the main column and the fact rail in the agreed order", () => {
  userState.current = userWith("curator");
  renderTrack();

  expect(screen.queryByRole("heading", { name: "Audio" })).not.toBeInTheDocument();
  expect(screen.queryByText("Audio is not available for this track yet.")).not.toBeInTheDocument();

  const railElement = screen.getByRole("complementary", { name: "Track facts" });
  expect(sectionNames(railElement)).toEqual([
    "Your history",
    "Release",
    "Credits & tags",
    "In your playlists",
    "File info",
  ]);

  // Mobile copies of the rail sections sit in the main column, interleaved in stacked order.
  const main = railElement.previousElementSibling as HTMLElement;
  expect(sectionNames(main)).toEqual([
    "Your history (mobile)",
    "Lyrics",
    "Release (mobile)",
    "Credits & tags (mobile)",
    "More from Hurry Up, We're Dreaming",
    "In your playlists (mobile)",
    "File info (mobile)",
    "Curator notes",
  ]);

  // File info is collapsed by default and holds the audio specs.
  const fileInfo = within(railElement).getByText("File info", { selector: "summary" });
  const details = fileInfo.closest("details")!;
  expect(details).not.toHaveAttribute("open");
  expect(within(details).getByText("FLAC · 900 kbps · 44.1 kHz · 10.0 MB")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Details" })).not.toBeInTheDocument();
});

test("a track with a video has a Video section after Your history on a phone and first in the main column from 768 px", async () => {
  const user = userEvent.setup();
  const noVideo = renderTrack();
  expect(screen.queryByRole("heading", { name: "Video" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Watch/ })).not.toBeInTheDocument();
  noVideo.unmount();

  renderTrack(makeData({ hasVideo: true }));
  const rail = screen.getByRole("complementary", { name: "Track facts" });
  const main = rail.previousElementSibling as HTMLElement;
  expect(sectionNames(main).slice(0, 3)).toEqual(["Your history (mobile)", "Video", "Lyrics"]);
  // Rendered once, and the rail is unchanged.
  expect(screen.getAllByRole("heading", { name: "Video" })).toHaveLength(1);
  expect(sectionNames(rail)[0]).toBe("Your history");

  // The poster does exactly what the page's Play does.
  await user.click(screen.getByRole("button", { name: "Watch the video for Midnight City" }));
  expect(player.playTrack).toHaveBeenCalledTimes(1);
  expect(player.playTrack.mock.calls[0]![1]).toEqual(playbackContextForTrack("track-1"));
});

test("when a watcher finds the video removed, the Video section goes away without a reload", () => {
  renderTrack(makeData({ hasVideo: true }));
  expect(screen.getByRole("heading", { name: "Video" })).toBeInTheDocument();
  // Another track's removal changes nothing here.
  act(() => markTrackVideoRemoved("some-other-track"));
  expect(screen.getByRole("heading", { name: "Video" })).toBeInTheDocument();
  act(() => markTrackVideoRemoved("track-1"));
  expect(screen.queryByRole("heading", { name: "Video" })).not.toBeInTheDocument();
});

test("a track with a video but no playable audio shows its Video section with Play disabled, and none in a Party Room", () => {
  onTestFinished(() => {
    partyRoom.room = null;
  });
  const data = makeData({ hasVideo: true, track: { ...makeData().track, audioFiles: [] } });
  const view = renderTrack(data);
  expect(screen.getByRole("heading", { name: "Video" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
  view.unmount();

  // Video sound is never offered in a room, so there is nothing to watch it with (C2).
  partyRoom.room = { status: "open" };
  renderTrack(data);
  expect(screen.queryByRole("heading", { name: "Video" })).not.toBeInTheDocument();
});

/** The one-sentence summary of the Your history card inside `container`. */
function historySentence(container: HTMLElement) {
  const section = within(container)
    .getByRole("heading", { name: "Your history" })
    .closest("section")!;
  // A sentence, not a facts grid: no `<dl>` and no "In {n} playlists" row.
  expect(section.querySelector("dl")).toBeNull();
  expect(section).not.toHaveTextContent(/In \d+ playlists?/);
  return section.querySelector("p")?.textContent;
}

test("Your history leads the rail and the mobile column as one sentence", () => {
  vi.useFakeTimers({ now: new Date("2024-06-10T12:00:00.000Z"), toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  renderTrack(
    makeData({
      isInUserLibrary: true,
      history: {
        playCount: 3,
        lastPlayedAt: "2024-06-10T09:00:00.000Z",
        addedAt: "2024-01-02T00:00:00.000Z",
      },
    }),
  );

  const rail = screen.getByRole("complementary", { name: "Track facts" });
  expect(sectionNames(rail)[0]).toBe("Your history");
  expect(historySentence(rail)).toBe(
    "Added to your library Jan 2, 2024 · Played 3 times · Last played 3h ago",
  );
  // The playlists stay listed once, in their own section below.
  expect(sectionNames(rail)).toContain("In your playlists");

  // Mobile: first section under the header, the same sentence.
  const main = rail.previousElementSibling as HTMLElement;
  expect(sectionNames(main)[0]).toBe("Your history (mobile)");
  expect(historySentence(main)).toBe(historySentence(rail));
});

test("Your history reads 'Played once' and leaves out facts without data", () => {
  const history = { playCount: 1, lastPlayedAt: null, addedAt: null };
  const one = renderTrack(
    makeData({
      history: {
        ...history,
        lastPlayedAt: "2024-03-05T23:30:00.000Z",
        addedAt: "2024-01-02T00:00:00.000Z",
      },
    }),
  );
  const rail = () => screen.getByRole("complementary", { name: "Track facts" });
  // A play older than a week reads as a date in the same format as Added.
  expect(historySentence(rail())).toBe(
    "Added to your library Jan 2, 2024 · Played once · Last played Mar 5, 2024",
  );
  one.unmount();

  // Played but not in the library: no Added, no "Not in your library yet".
  const played = renderTrack(makeData({ history: { ...history, playCount: 2 } }));
  expect(historySentence(rail())).toBe("Played 2 times");
  played.unmount();

  // In the library, never played.
  const added = renderTrack(
    makeData({ history: { ...history, playCount: 0, addedAt: "2024-01-02T00:00:00.000Z" } }),
  );
  expect(historySentence(rail())).toBe("Added to your library Jan 2, 2024 · Not played yet");
  added.unmount();
});

test("Your history keeps a friendly line for a track never added and never played", () => {
  renderTrack(
    makeData({
      containingPlaylists: [],
      history: { playCount: 0, lastPlayedAt: null, addedAt: null },
    }),
  );
  const rail = screen.getByRole("complementary", { name: "Track facts" });
  expect(sectionNames(rail)[0]).toBe("Your history");
  expect(historySentence(rail)).toBe("Not in your library yet · Not played yet");
  expect(screen.queryByText(/0 plays/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Added/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Last played/)).not.toBeInTheDocument();
});

test("leaves out empty sections and the rail on a sparse track without audio", () => {
  renderTrack(
    makeData({
      track: {
        ...makeData().track,
        albumRecord: null,
        year: null,
        genres: [],
        audioFiles: [],
        lyrics: null,
        trackNumber: null,
        totalTracks: null,
        albumArtist: null,
        bpm: null,
        label: null,
        isrc: null,
        releaseDate: null,
      },
      containingPlaylists: [],
      related: null,
    }),
  );

  expect(screen.getByRole("button", { name: "Play" })).toHaveAccessibleDescription(
    "No audio for this track yet.",
  );
  expect(screen.queryByText("File info")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Release" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Credits & tags" })).not.toBeInTheDocument();
  const rail = screen.getByRole("complementary", { name: "Track facts" });
  expect(sectionNames(rail)).toEqual(["Your history"]);
  const main = rail.previousElementSibling as HTMLElement;
  expect(sectionNames(main)).toEqual(["Your history (mobile)"]);
});

test("shows no File info without audio while the rail keeps the other facts", () => {
  renderTrack(
    makeData({ track: { ...makeData().track, audioFiles: [], lyrics: null }, related: null }),
  );

  const rail = screen.getByRole("complementary", { name: "Track facts" });
  expect(sectionNames(rail)).toEqual([
    "Your history",
    "Release",
    "Credits & tags",
    "In your playlists",
  ]);
  expect(screen.queryByText("File info")).not.toBeInTheDocument();
  // Only rail content: no empty flexible column beside the rail on desktop.
  expect(rail.parentElement!.className).not.toContain("md:grid-cols-");
});

const noReleaseFacts = {
  albumRecord: null,
  trackNumber: null,
  totalTracks: null,
  year: null,
  originalYear: null,
  releaseDate: null,
  label: null,
};
const noCreditFacts = { genres: [], bpm: null, albumArtist: null, isrc: null };

/** The rail card under the `name` heading, or null when it is not rendered. */
function railCard(name: string) {
  const rail = screen.getByRole("complementary", { name: "Track facts" });
  return within(rail).queryByRole("heading", { name })?.closest("section") ?? null;
}

/** Visible lines of a card, without its heading. */
function cardLines(card: HTMLElement) {
  return Array.from(card.querySelectorAll("a, li")).map((node) => node.textContent);
}

test("Release card shows the facts that exist and nothing when there are none", () => {
  const full = renderTrack(
    makeData({
      track: {
        ...makeData().track,
        albumRecord: {
          id: "album-1",
          name: "Hurry Up, We're Dreaming",
          coverImage: { objectKey: "covers/album.jpg" },
        },
        trackNumber: 3,
        totalTracks: 12,
        releaseDate: "2011-10-17T00:00:00.000Z",
        originalYear: 1975,
        label: "Naïve",
      },
    }),
  );
  let card = railCard("Release")!;
  expect(cardLines(card)).toEqual([
    "Hurry Up, We're Dreaming",
    "Track 3 of 12",
    "Released 2011 (original 1975)",
    "Naïve",
  ]);
  expect(within(card).getByRole("link", { name: "Hurry Up, We're Dreaming" })).toHaveAttribute(
    "href",
    "/albums/album-1",
  );
  // The album cover is decorative: generated cover plus the real artwork, both alt="".
  const covers = Array.from(card.querySelectorAll("img"));
  expect(covers.length).toBeGreaterThan(0);
  for (const cover of covers) expect(cover).toHaveAttribute("alt", "");
  expect(covers.some((cover) => cover.getAttribute("src")?.includes("covers%2Falbum.jpg"))).toBe(
    true,
  );
  full.unmount();

  const one = renderTrack(
    makeData({ track: { ...makeData().track, ...noReleaseFacts, trackNumber: 1 } }),
  );
  expect(cardLines(railCard("Release")!)).toEqual(["Track 1"]);
  one.unmount();

  const sameYear = renderTrack(
    makeData({
      track: {
        ...makeData().track,
        ...noReleaseFacts,
        releaseDate: "1975-06-01T00:00:00.000Z",
        originalYear: 1975,
      },
    }),
  );
  expect(cardLines(railCard("Release")!)).toEqual(["Released 1975"]);
  sameYear.unmount();

  // An original year alone is not a release fact.
  renderTrack(makeData({ track: { ...makeData().track, ...noReleaseFacts, originalYear: 1975 } }));
  expect(railCard("Release")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Release" })).not.toBeInTheDocument();
  expect(screen.queryByText(/Unknown/)).not.toBeInTheDocument();
});

test("Credits & tags shows slate genre chips, facts and ISRC behind a closed disclosure", async () => {
  const user = userEvent.setup();
  const full = renderTrack();
  const card = railCard("Credits & tags")!;

  const chips = within(within(card).getByRole("list", { name: "Genres" })).getAllByRole("listitem");
  expect(chips.map((chip) => chip.textContent)).toEqual(["Synth-pop", "Electronic"]);
  for (const chip of chips) {
    expect(chip).toHaveClass("rounded-full", "bg-secondary", "text-secondary-foreground");
    expect(chip.className).not.toMatch(/primary|indigo|brand/);
  }
  expect(within(card).getByText("BPM").nextElementSibling).toHaveTextContent("128");
  expect(within(card).getByText("Album artist").nextElementSibling).toHaveTextContent(
    "Anthony Gonzalez",
  );

  const summary = within(card).getByText("More details", { selector: "summary" });
  const disclosure = summary.closest("details")!;
  expect(disclosure).not.toHaveAttribute("open");
  expect(within(disclosure).getByText("ISRC").nextElementSibling).toHaveTextContent("USAAA1234567");
  // A native summary takes keyboard focus; jsdom does not activate it on Enter, so the
  // Enter key itself is covered by the track-detail-layout E2E.
  summary.focus();
  expect(summary).toHaveFocus();
  await user.click(summary);
  expect(disclosure).toHaveAttribute("open");
  full.unmount();

  const isrcOnly = renderTrack(
    makeData({ track: { ...makeData().track, ...noCreditFacts, isrc: "USAAA1234567" } }),
  );
  const isrcCard = railCard("Credits & tags")!;
  expect(within(isrcCard).queryByRole("list", { name: "Genres" })).not.toBeInTheDocument();
  expect(isrcCard.querySelector("dl:not(details dl)")).toBeNull();
  expect(within(isrcCard).getByText("More details", { selector: "summary" })).toBeInTheDocument();
  isrcOnly.unmount();

  // An album artist equal to the artist is not a credit.
  renderTrack(makeData({ track: { ...makeData().track, ...noCreditFacts, albumArtist: "M83" } }));
  expect(railCard("Credits & tags")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Credits & tags" })).not.toBeInTheDocument();
});

test("hides library actions when the track is already saved", async () => {
  const user = userEvent.setup();
  renderTrack(makeData({ isInUserLibrary: true }));

  expect(screen.queryByRole("button", { name: "Add to library" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove from library" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.queryByRole("menuitem", { name: "Add to library" })).not.toBeInTheDocument();
});

test("offers add to library in More actions when the track is not saved", async () => {
  const user = userEvent.setup();
  renderTrack(makeData({ isInUserLibrary: false, containingPlaylists: [], canDownload: false }));

  expect(screen.queryByRole("button", { name: "Add to library" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "In your playlists" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByRole("menuitem", { name: "Add to library" })).toBeInTheDocument();
});

test("shows curator tools on the track page", async () => {
  userState.current = userWith("curator");
  const user = userEvent.setup();
  renderTrack();

  expect(screen.getByRole("heading", { name: "Curator notes" })).toBeInTheDocument();
  expect(screen.getByLabelText("Add a note")).toBeInTheDocument();
  // No notes: one plain line, no dashed box, no icon.
  const empty = await screen.findByText("Nothing here yet.");
  expect(empty.closest(".border-dashed")).toBeNull();
  expect(document.querySelector(".border-dashed")).toBeNull();
  expectNoExclamation();

  const row = screen.getByTestId("track-detail-actions");
  expect(within(row).queryByRole("button", { name: /edit track/i })).not.toBeInTheDocument();
  expect(within(row).queryByRole("button", { name: /flag for review/i })).not.toBeInTheDocument();
  const curatorBlock = screen.getByRole("heading", { name: "Curator notes" }).closest("section");
  expect(curatorBlock).not.toBeNull();
  expect(within(curatorBlock!).getByRole("button", { name: /edit track/i })).toBeInTheDocument();
  expect(
    within(curatorBlock!).getByRole("button", { name: /flag for review/i }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /edit track/i }));
  expect(screen.getByText("Edit track-1")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /flag for review/i }));
  expect(await screen.findByRole("heading", { name: "Flag for Review" })).toBeInTheDocument();
});

test("hides curator tools from listeners", () => {
  userState.current = userWith("user");
  renderTrack();

  expect(screen.queryByRole("button", { name: /edit track/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /flag for review/i })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Add a note")).not.toBeInTheDocument();
});

test("desktop header shows a prominent Play above Add to playlist, Download and More actions", async () => {
  const user = userEvent.setup();
  renderTrack(makeData({ isInUserLibrary: false, canDownload: true }));

  const row = screen.getByTestId("track-detail-actions");
  const play = within(row).getByRole("button", { name: "Play" });
  const secondary = within(row).getByTestId("track-detail-secondary-actions");
  // Tier 1: Play stands alone as the primary (indigo) action, taller than the rest.
  expect(secondary).not.toContainElement(play);
  expect(play.compareDocumentPosition(secondary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(play).toHaveClass("bg-primary", "h-12");
  // Tier 2: the lighter outline row beneath it, in order.
  const secondaryButtons = within(secondary).getAllByRole("button");
  expect(
    secondaryButtons.map((button) => button.getAttribute("aria-label") ?? button.textContent),
  ).toEqual(["Add to playlist", "Download", "More actions"]);
  for (const button of secondaryButtons) {
    expect(button.className).not.toMatch(/bg-primary/);
    expect(button).toHaveClass("border");
  }

  await user.click(screen.getByRole("button", { name: "More actions" }));
  const menu = screen.getByRole("menu");
  expect(within(menu).getByRole("menuitem", { name: "Add to library" })).toBeInTheDocument();
  expect(within(menu).queryByRole("menuitem", { name: "Download" })).not.toBeInTheDocument();
  expect(within(menu).getByText("Queue")).toBeInTheDocument();
  expect(within(menu).getByText("Save")).toBeInTheDocument();
  expect(within(menu).getByText("Karaoke")).toBeInTheDocument();
  expect(within(menu).getByText("Help")).toBeInTheDocument();
});

test("desktop More actions offers New karaoke version, not New version", async () => {
  const user = userEvent.setup();
  renderTrack(makeData({ karaokeVersionId: "kv-1" }));

  await user.click(screen.getByRole("button", { name: "More actions" }));
  // Only a ready current version with a video can be sung.
  expect(screen.queryByRole("menuitem", { name: "Sing" })).not.toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "New karaoke version" })).toHaveAttribute(
    "href",
    "/library/track-1/karaoke/new",
  );
  expect(
    screen
      .getByRole("menuitem", { name: "New karaoke version" })
      .querySelector("use")
      ?.getAttribute("href"),
  ).toContain("#plus");
  expect(screen.getByRole("menuitem", { name: "Edit karaoke" })).toHaveAttribute(
    "href",
    "/library/track-1/karaoke/kv-1",
  );
  expect(screen.queryByRole("menuitem", { name: "New version" })).not.toBeInTheDocument();
});

test("with no karaoke versions, the Karaoke group holds only New karaoke version", async () => {
  const user = userEvent.setup();
  renderTrack(
    makeData({
      hasCurrentKaraoke: false,
      karaokeVersionId: null,
      canSingKaraoke: false,
      karaokeBlockedReason: null,
    }),
  );

  await user.click(screen.getByRole("button", { name: "More actions" }));
  const group = within(screen.getByRole("menu"))
    .getByText("Karaoke")
    .closest("[role='group']") as HTMLElement;
  expect(
    within(group)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["New karaoke version"]);
  expect(within(group).queryByText(/Can't sing yet/)).not.toBeInTheDocument();
});

test("mobile More actions opens a sheet grouped as Queue, Save, Karaoke and Help", async () => {
  viewport.mobile = true;
  const user = userEvent.setup();
  renderTrack(makeData({ isInUserLibrary: false, canDownload: true, karaokeVersionId: "kv-1" }));

  const row = screen.getByTestId("track-detail-actions");
  expect(within(row).getByRole("button", { name: "Add to playlist" })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  const sheet = await screen.findByRole("dialog", { name: "Track actions" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();

  const groups = within(sheet).getAllByRole("group");
  expect(groups.map((group) => within(group).getByRole("heading").textContent)).toEqual([
    "Queue",
    "Save",
    "Karaoke",
    "Help",
  ]);
  // Buttons and links in document order.
  const names = (group: HTMLElement) =>
    [...group.querySelectorAll("button, a")].map((node) => node.textContent);
  expect(names(within(sheet).getByRole("group", { name: "Queue" }))).toEqual([
    "Play next",
    "Add to up next",
    "Add to queue",
  ]);
  expect(names(within(sheet).getByRole("group", { name: "Save" }))).toEqual([
    "Add to library",
    "Download",
  ]);
  expect(names(within(sheet).getByRole("group", { name: "Karaoke" }))).toEqual([
    "Edit karaoke",
    "New karaoke version",
  ]);
  // The source moved to the Available-as badges (#623).
  expect(names(within(sheet).getByRole("group", { name: "Help" }))).toEqual(["Report issue"]);
  expect(within(sheet).queryByText(/Open on/)).not.toBeInTheDocument();
  expect(within(sheet).queryByText("New version")).not.toBeInTheDocument();
  expect(
    within(sheet)
      .getByRole("link", { name: "New karaoke version" })
      .querySelector("use")
      ?.getAttribute("href"),
  ).toContain("#plus");

  await user.click(within(sheet).getByRole("button", { name: "Play next" }));
  expect(player.playNextTrack).toHaveBeenCalledWith(expect.objectContaining({ id: "track-1" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Track actions" })).not.toBeInTheDocument(),
  );
});

test("mobile sheet hides groups with no actions", async () => {
  viewport.mobile = true;
  const user = userEvent.setup();
  renderTrack(
    makeData({
      isInUserLibrary: true,
      track: { ...makeData().track, audioFiles: [] },
    }),
  );

  await user.click(screen.getByRole("button", { name: "More actions" }));
  const sheet = await screen.findByRole("dialog", { name: "Track actions" });
  expect(within(sheet).queryByRole("group", { name: "Queue" })).not.toBeInTheDocument();
  expect(within(sheet).queryByRole("group", { name: "Save" })).not.toBeInTheDocument();
  expect(within(sheet).queryByRole("heading", { name: "Queue" })).not.toBeInTheDocument();
  expect(within(sheet).queryByRole("heading", { name: "Save" })).not.toBeInTheDocument();
  expect(within(sheet).getByRole("group", { name: "Karaoke" })).toBeInTheDocument();
  expect(within(sheet).getByRole("group", { name: "Help" })).toBeInTheDocument();
});

test("mobile Add to playlist opens a bottom sheet dialog", async () => {
  viewport.mobile = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ playlists: makeData().playlists }), {
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const user = userEvent.setup();
  renderTrack();

  await user.click(screen.getByRole("button", { name: "Add to playlist" }));
  const sheet = await screen.findByRole("dialog", { name: "Add to playlist" });
  expect(sheet).toHaveAttribute("aria-modal", "true");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(await within(sheet).findByRole("listitem", { name: /Night Drive/ })).toBeInTheDocument();
});

test("mobile curators find Edit track and Flag for review in the curator block", async () => {
  viewport.mobile = true;
  userState.current = userWith("curator");
  const user = userEvent.setup();
  renderTrack();

  const row = screen.getByTestId("track-detail-actions");
  expect(within(row).queryByRole("button", { name: /edit track/i })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "More actions" }));
  const sheet = await screen.findByRole("dialog", { name: "Track actions" });
  expect(within(sheet).queryByRole("button", { name: /edit track/i })).not.toBeInTheDocument();
  expect(within(sheet).queryByRole("button", { name: /flag for review/i })).not.toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Track actions" })).not.toBeInTheDocument(),
  );

  const curatorBlock = screen.getByRole("heading", { name: "Curator notes" }).closest("section");
  expect(curatorBlock).not.toBeNull();
  await user.click(within(curatorBlock!).getByRole("button", { name: /edit track/i }));
  expect(screen.getByText("Edit track-1")).toBeInTheDocument();

  await user.click(within(curatorBlock!).getByRole("button", { name: /flag for review/i }));
  expect(await screen.findByRole("heading", { name: "Flag for Review" })).toBeInTheDocument();
});

test("Report issue from the mobile sheet closes the sheet before the dialog opens", async () => {
  viewport.mobile = true;
  const user = userEvent.setup();
  renderTrack();

  await user.click(screen.getByRole("button", { name: "More actions" }));
  const sheet = await screen.findByRole("dialog", { name: "Track actions" });
  await user.click(within(sheet).getByRole("button", { name: "Report issue" }));

  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Track actions" })).not.toBeInTheDocument(),
  );
  expect(screen.queryByRole("heading", { name: "Report Issue" })).not.toBeInTheDocument();
  expect(
    await screen.findByRole("heading", { name: "Report Issue" }, { timeout: 2000 }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Track actions" })).not.toBeInTheDocument();
});

/** The page header: the h1's column, holding the meta lines, badges and action row. */
function headerColumn() {
  return screen.getByRole("heading", { level: 1 }).parentElement!;
}

/** Visible text and accessible name of each badge (link or button) in an Available-as list. */
function badges(list: HTMLElement) {
  return [...list.querySelectorAll("a, button")].map((badge) => [
    badge.textContent,
    badge.getAttribute("aria-label"),
  ]);
}

test("Available-as badges link to karaoke, lyrics and the source in the header and the mobile column", async () => {
  const user = userEvent.setup();
  renderTrack(
    makeData({ hasCurrentKaraoke: true, karaokeVersionId: "kv-1", canSingKaraoke: true }),
  );

  // Desktop copy: in the header, after the meta lines and before the action row.
  const header = headerColumn();
  const desktop = within(header).getByRole("list", { name: "Available as" });
  expect(desktop).toHaveClass("hidden", "md:flex");
  expect(
    desktop.compareDocumentPosition(within(header).getByTestId("track-detail-actions")) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(badges(desktop)).toEqual([
    ["Karaoke", "Sing Midnight City"],
    ["Lyrics", "Go to lyrics"],
    ["From YouTube", "Open on YouTube"],
  ]);

  const karaoke = within(desktop).getByRole("button", { name: "Sing Midnight City" });
  const source = within(desktop).getByRole("link", { name: "Open on YouTube" });
  expect(source).toHaveAttribute("href", "https://youtube.com/watch?v=abc");
  expect(source).toHaveAttribute("target", "_blank");
  expect(source).toHaveAttribute("rel", "noopener noreferrer");
  const lyricsLink = within(desktop).getByRole("link", { name: "Go to lyrics" });
  expect(lyricsLink).toHaveAttribute("href", "#track-lyrics");

  // Neutral slate pills, never indigo; icons hidden; 44 px hit area on coarse pointers.
  for (const link of desktop.querySelectorAll("a, button")) {
    expect(link).toHaveClass(
      "rounded-full",
      "bg-secondary",
      "text-secondary-foreground",
      "pointer-coarse:after:min-h-11",
      "pointer-coarse:after:min-w-11",
    );
    expect(link.className).not.toMatch(/indigo|primary|brand/);
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  }
  expect(screen.queryByText("Video")).not.toBeInTheDocument();

  // Mobile copy: in the main column after Your history, before Lyrics.
  const main = screen.getByRole("complementary", { name: "Track facts" })
    .previousElementSibling as HTMLElement;
  const mobile = within(main).getByRole("list", { name: "Available as" });
  expect(mobile).toHaveClass("md:hidden");
  expect(badges(mobile)).toEqual(badges(desktop));
  const history = within(main).getByRole("heading", { name: "Your history" }).closest("section")!;
  const lyricsRegion = within(main).getByRole("heading", { name: "Lyrics" }).closest("section")!;
  expect(history.compareDocumentPosition(mobile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    mobile.compareDocumentPosition(lyricsRegion) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();

  // Keyboard: Tab walks Karaoke → Lyrics → From YouTube.
  karaoke.focus();
  await user.tab();
  expect(lyricsLink).toHaveFocus();
  await user.tab();
  expect(source).toHaveFocus();

  // Lyrics moves focus to the Lyrics section.
  await user.click(lyricsLink);
  expect(lyricsRegion).toHaveAttribute("id", "track-lyrics");
  expect(lyricsRegion).toHaveAccessibleName("Lyrics");
  expect(lyricsRegion).toHaveFocus();
});

test("each Available-as badge shows only when true, and the row only when one is", () => {
  const withoutSource = { serviceUrl: null, service: null };
  // Draft-only karaoke: the editor still opens a version, but there is no Karaoke badge.
  const draftOnly = renderTrack(
    makeData({
      hasCurrentKaraoke: false,
      karaokeVersionId: "draft-1",
      track: { ...makeData().track, lyrics: "  ", ...withoutSource },
    }),
  );
  expect(screen.queryByRole("list", { name: "Available as" })).not.toBeInTheDocument();
  expect(screen.queryByText("Available as")).not.toBeInTheDocument();
  draftOnly.unmount();

  // Lyrics only.
  const lyricsOnly = renderTrack(makeData({ track: { ...makeData().track, ...withoutSource } }));
  expect(badges(within(headerColumn()).getByRole("list", { name: "Available as" }))).toEqual([
    ["Lyrics", "Go to lyrics"],
  ]);
  lyricsOnly.unmount();

  // Source without a service name; a current karaoke version without a video (it cannot be
  // sung, so the badge leads to the editor), and no lyrics.
  renderTrack(
    makeData({
      hasCurrentKaraoke: true,
      karaokeVersionId: "kv-1",
      canSingKaraoke: false,
      karaokeBlockedReason: "No video",
      track: { ...makeData().track, lyrics: null, service: null },
    }),
  );
  expect(badges(within(headerColumn()).getByRole("list", { name: "Available as" }))).toEqual([
    ["Karaoke", "Edit karaoke for Midnight City"],
    ["Source", "Open source"],
  ]);
  expect(
    within(headerColumn()).getByRole("link", { name: "Edit karaoke for Midnight City" }),
  ).toHaveAttribute("href", "/library/track-1/karaoke/kv-1");
});

const singable = {
  hasCurrentKaraoke: true,
  karaokeVersionId: "kv-1",
  canSingKaraoke: true,
  karaokeBlockedReason: null,
} as const;

test("the Karaoke badge sings the track: it starts a room with the track and opens it", async () => {
  const user = userEvent.setup();
  let release: () => void = () => {};
  const posted: Array<FormDataEntryValue | null> = [];
  const { router } = renderTrack(makeData(singable), {
    startRoomAction: async ({ request }) => {
      posted.push((await request.formData()).get("trackId"));
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { success: true, code: "ROOM42" };
    },
  });

  const badge = within(headerColumn()).getByRole("button", { name: "Sing Midnight City" });
  await user.click(badge);
  // No double submit while the room is starting, from the badge or ⋯ › Sing.
  await waitFor(() => expect(badge).toBeDisabled());
  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByRole("menuitem", { name: "Starting…" })).toHaveAttribute("aria-disabled");
  await user.keyboard("{Escape}");

  act(() => release());
  expect(await screen.findByText("Karaoke room")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/rooms/ROOM42");
  expect(posted).toEqual(["track-1"]);
  expect(toast).not.toHaveBeenCalled();
});

test("⋯ › Sing leads the Karaoke group on desktop and in the mobile sheet and opens the room", async () => {
  const user = userEvent.setup();
  const desktop = renderTrack(makeData(singable));

  await user.click(screen.getByRole("button", { name: "More actions" }));
  const menu = screen.getByRole("menu");
  const karaokeItems = within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent)
    .filter((name) => ["Sing", "Edit karaoke", "New karaoke version"].includes(name ?? ""));
  expect(karaokeItems).toEqual(["Sing", "Edit karaoke", "New karaoke version"]);
  expect(
    within(menu).getByRole("menuitem", { name: "Sing" }).querySelector("use")?.getAttribute("href"),
  ).toContain("#microphone");
  await user.click(within(menu).getByRole("menuitem", { name: "Sing" }));
  expect(await screen.findByText("Karaoke room")).toBeInTheDocument();
  expect(desktop.router.state.location.pathname).toBe("/rooms/ROOM42");
  desktop.unmount();

  viewport.mobile = true;
  const mobile = renderTrack(makeData(singable));
  await user.click(screen.getByRole("button", { name: "More actions" }));
  const sheet = await screen.findByRole("dialog", { name: "Track actions" });
  const group = within(sheet).getByRole("group", { name: "Karaoke" });
  expect([...group.querySelectorAll("button, a")].map((node) => node.textContent)).toEqual([
    "Sing",
    "Edit karaoke",
    "New karaoke version",
  ]);
  await user.click(within(group).getByRole("button", { name: "Sing" }));
  expect(await screen.findByText("Karaoke room")).toBeInTheDocument();
  expect(mobile.router.state.location.pathname).toBe("/rooms/ROOM42");
});

test("a track that cannot be sung yet says why in ⋯ instead of offering Sing", async () => {
  const user = userEvent.setup();
  // Drafts only: no current version, so no badge; ⋯ explains and still opens the editor.
  const drafts = renderTrack(
    makeData({
      hasCurrentKaraoke: false,
      karaokeVersionId: "draft-1",
      canSingKaraoke: false,
      karaokeBlockedReason: "Draft",
    }),
  );
  expect(screen.queryByRole("button", { name: /^Sing/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "More actions" }));
  const menu = screen.getByRole("menu");
  expect(within(menu).getByText(/Draft/)).toBeInTheDocument();
  expect(within(menu).queryByRole("menuitem", { name: "Sing" })).not.toBeInTheDocument();
  expect(within(menu).getByRole("menuitem", { name: "Edit karaoke" })).toHaveAttribute(
    "href",
    "/library/track-1/karaoke/draft-1",
  );
  // The reason line is text, not an action; then Edit karaoke and New karaoke version.
  const karaokeGroup = within(menu).getByText("Karaoke").closest("[role='group']") as HTMLElement;
  expect(karaokeGroup.textContent).toMatch(
    /Can't sing yet: Draft.*Edit karaoke.*New karaoke version/,
  );
  expect(
    within(karaokeGroup)
      .getAllByRole("menuitem")
      .map((item) => item.textContent),
  ).toEqual(["Edit karaoke", "New karaoke version"]);
  drafts.unmount();

  // Current version without a video, in the mobile sheet: reason, Edit, New, in that order.
  viewport.mobile = true;
  renderTrack(
    makeData({
      hasCurrentKaraoke: true,
      karaokeVersionId: "kv-1",
      canSingKaraoke: false,
      karaokeBlockedReason: "No video",
    }),
  );
  await user.click(screen.getByRole("button", { name: "More actions" }));
  const sheet = await screen.findByRole("dialog", { name: "Track actions" });
  const group = within(sheet).getByRole("group", { name: "Karaoke" });
  const rows = [...group.querySelectorAll("p, button, a")].map((node) => node.textContent ?? "");
  expect(rows).toHaveLength(3);
  expect(rows[0]).toContain("No video");
  expect(rows.slice(1)).toEqual(["Edit karaoke", "New karaoke version"]);
  expect(within(group).queryByRole("button", { name: "Sing" })).not.toBeInTheDocument();
  expect(group.querySelector("p")?.closest("button, a")).toBeNull();
  expectNoExclamation();
});

test("a failed Sing says why in a toast, stays on the track and can be tried again", async () => {
  const user = userEvent.setup();
  let attempts = 0;
  const { router } = renderTrack(makeData(singable), {
    startRoomAction: () => {
      attempts += 1;
      return { success: false, error: "Server says no" };
    },
  });

  const badge = within(headerColumn()).getByRole("button", { name: "Sing Midnight City" });
  await user.click(badge);
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "destructive", description: "Server says no" }),
    ),
  );
  expect(router.state.location.pathname).toBe("/library/track-1");
  await waitFor(() => expect(badge).toBeEnabled());

  // Trying again raises a second toast for the second failure.
  await user.click(badge);
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(2));
  expect(attempts).toBe(2);
  expect(router.state.location.pathname).toBe("/library/track-1");
});

const thirtyLines = Array.from({ length: 30 }, (_, i) => `Lyric line ${i + 1}`).join("\n");

function lyricsSection() {
  return screen.getByRole("heading", { name: "Lyrics" }).closest("section")!;
}

/** True when an element inside the Lyrics section could scroll by itself. */
function hasInnerScroll(section: HTMLElement) {
  return Array.from(section.querySelectorAll<HTMLElement>("*")).some((node) =>
    /\b(overflow(-y)?-(auto|scroll)|max-h-)/.test(node.className),
  );
}

test("long lyrics show six lines with a fade, and Tab then Enter expands them in place", async () => {
  const user = userEvent.setup();
  renderTrack(makeData({ track: { ...makeData().track, lyrics: thirtyLines } }));

  const section = lyricsSection();
  const text = section.querySelector("p")!;
  expect(text.textContent).toBe(thirtyLines.split("\n").slice(0, 6).join("\n"));
  expect(text).toHaveClass("whitespace-pre-wrap");
  expect(within(section).queryByText(/Lyric line 7/)).not.toBeInTheDocument();
  const fade = within(section).getByTestId("lyrics-fade");
  expect(fade).toHaveAttribute("aria-hidden", "true");

  const button = within(section).getByRole("button", { name: "Show all lyrics" });
  expect(button.tagName).toBe("BUTTON");
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(button).toHaveAttribute("aria-controls", text.id);
  expect(fade.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(hasInnerScroll(section)).toBe(false);

  // The "Go to lyrics" badge lands on the section; the next Tab reaches the button.
  await user.click(screen.getAllByRole("link", { name: "Go to lyrics" })[0]!);
  expect(section).toHaveFocus();
  await user.tab();
  expect(button).toHaveFocus();
  await user.keyboard("{Enter}");

  // All 30 lines at once, line breaks kept, no fade, no animation classes.
  expect(text.textContent).toBe(thirtyLines);
  expect(within(section).queryByTestId("lyrics-fade")).not.toBeInTheDocument();
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(button).toHaveAccessibleName("Show less");
  expect(hasInnerScroll(section)).toBe(false);
  expect(text.className).not.toMatch(/transition|animate/);

  // Show less collapses back to the preview.
  await user.click(button);
  expect(text.textContent).toBe(thirtyLines.split("\n").slice(0, 6).join("\n"));
  expect(button).toHaveAttribute("aria-expanded", "false");
});

test("lyrics of six lines or fewer show in full with no fade and no button", () => {
  const fourLines = "One\nTwo\nThree\nFour";
  renderTrack(makeData({ track: { ...makeData().track, lyrics: fourLines } }));

  const section = lyricsSection();
  expect(section.querySelector("p")!.textContent).toBe(fourLines);
  expect(within(section).queryByTestId("lyrics-fade")).not.toBeInTheDocument();
  expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  expect(hasInnerScroll(section)).toBe(false);
});

test("the preview drops a stanza break that falls on its last line", () => {
  const stanzas = "A1\nA2\nA3\nA4\nA5\n\nB1\nB2";
  renderTrack(makeData({ track: { ...makeData().track, lyrics: stanzas } }));

  const section = lyricsSection();
  expect(section.querySelector("p")!.textContent).toBe("A1\nA2\nA3\nA4\nA5");
  expect(within(section).getByRole("button", { name: "Show all lyrics" })).toBeInTheDocument();
});

test("expanded lyrics reset to the preview when the same route shows another track", async () => {
  const user = userEvent.setup();
  const first = makeData({ track: { ...makeData().track, lyrics: thirtyLines } });
  const second = makeData({
    track: { ...makeData().track, id: "track-2", title: "Other Song", lyrics: thirtyLines },
  });

  // One mounted TrackRoute whose loader data changes, as on a client-side link to another track.
  function SwitchingTrack() {
    const [data, setData] = useState<LoaderData>(first);
    return (
      <>
        <button type="button" onClick={() => setData(second)}>
          Next track
        </button>
        <TrackRoute
          loaderData={data as never}
          params={{ trackId: data.track.id }}
          matches={[] as never}
        />
      </>
    );
  }
  const router = createMemoryRouter(
    [
      { path: "/library/:trackId", element: <SwitchingTrack /> },
      { path: "/resources/track-library", action: () => ({ status: "success" }) },
      { path: "/api/curator/notes", loader: () => ({ notes: [] }) },
    ],
    { initialEntries: [`/library/${first.track.id}`] },
  );
  render(<RouterProvider router={router} />);

  await user.click(within(lyricsSection()).getByRole("button", { name: "Show all lyrics" }));
  expect(within(lyricsSection()).getByRole("button", { name: "Show less" })).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Next track" }));
  expect(screen.getByRole("heading", { level: 1, name: "Other Song" })).toBeInTheDocument();
  const section = lyricsSection();
  expect(section.querySelector("p")!.textContent).toBe(
    thirtyLines.split("\n").slice(0, 6).join("\n"),
  );
  expect(within(section).getByRole("button", { name: "Show all lyrics" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(within(section).getByTestId("lyrics-fade")).toBeInTheDocument();
});
