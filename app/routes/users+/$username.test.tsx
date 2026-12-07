/**
 * @vitest-environment jsdom
 */
import { faker } from "@faker-js/faker";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { parseString } from "set-cookie-parser";
import { afterEach, describe, expect, test, vi } from "vitest";
import { loader as rootLoader } from "#app/root.tsx";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import * as listeningInsights from "#app/features/listening-insights/index.server.ts";
import * as recentlyPlayed from "#app/features/recently-played/recently-played.server.ts";
import { toast } from "#app/components/ui/use-toast.ts";
import { createTrack, createUser, getUserImages } from "#tests/db-utils.ts";
import { default as UsernameRoute, loader } from "./$username.tsx";

// Passthrough spies so tests can assert a hidden block's query never runs.
vi.mock("#app/features/listening-insights/index.server.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#app/features/listening-insights/index.server.ts")>();
  return {
    ...actual,
    getTopTracks: vi.fn(actual.getTopTracks),
    getHeavyRotationTracks: vi.fn(actual.getHeavyRotationTracks),
  };
});

vi.mock("#app/features/recently-played/recently-played.server.ts", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#app/features/recently-played/recently-played.server.ts")
    >();
  return { ...actual, getRecentlyPlayedTracks: vi.fn(actual.getRecentlyPlayedTracks) };
});

vi.mock("#app/components/ui/use-toast.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/components/ui/use-toast.ts")>();
  return { ...actual, toast: vi.fn() };
});

// jsdom has no matchMedia; the playlist card asks whether the viewport is mobile.
vi.mock("#app/utils/use-mobile.ts", () => ({ useIsMobile: () => false }));

// Stub the player; tests assert which play call a control makes.
const player = vi.hoisted(() => ({ playPlaylist: vi.fn() }));
vi.mock("#app/components/audio-player-provider.tsx", () => ({
  useAudioPlayer: () => ({
    currentTrack: null,
    isPlaying: false,
    isBuffering: false,
    pauseTrack: vi.fn(),
    resumeTrack: vi.fn(),
    playPlaylist: player.playPlaylist,
    playUserPlaylist: vi.fn(),
  }),
}));

test("The user profile when not logged in as self", async () => {
  const userImages = await getUserImages();
  const userImage = userImages[faker.number.int({ min: 0, max: userImages.length - 1 })];
  const user = await prisma.user.create({
    select: { id: true, username: true, name: true },
    data: {
      ...createUser(),
      bio: "Mostly late-night jazz.",
      createdAt: new Date("2024-03-31T23:30:00Z"),
      image: { create: userImage },
    },
  });
  const App = createRoutesStub([
    {
      path: "/users/:username",
      Component: UsernameRoute,
      loader,
      HydrateFallback: () => <div>Loading...</div>,
    },
  ]);

  const routeUrl = `/users/${user.username}`;
  const { container } = render(<App initialEntries={[routeUrl]} />);

  await screen.findByRole("heading", { level: 1, name: user.name! }, { timeout: 5000 });
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByText("Listener")).toBeInTheDocument();
  expect(screen.getByText(`@${user.username} · Joined March 2024`)).toBeInTheDocument();
  expect(screen.getByText("Mostly late-night jazz.")).toBeInTheDocument();
  // The photo is decorative: the name is the <h1> beside it.
  const images = Array.from(container.querySelectorAll("img"));
  expect(images.some((img) => img.getAttribute("src")?.startsWith("/resources/images"))).toBe(true);
  for (const img of images) expect(img).toHaveAttribute("alt", "");
  expect(screen.queryByRole("img", { name: user.name! })).not.toBeInTheDocument();
  // Visitors get Copy profile link only.
  expect(screen.getByRole("button", { name: "Copy profile link" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /edit profile/i })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /logout/i })).not.toBeInTheDocument();
});

describe("copy profile link", () => {
  function renderVisitorProfile(username: string) {
    const App = createRoutesStub([
      {
        path: "/users/:username",
        Component: UsernameRoute,
        loader,
        HydrateFallback: () => <div>Loading...</div>,
      },
    ]);
    render(<App initialEntries={[`/users/${username}`]} />);
  }

  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  afterEach(() => {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  });

  function stubClipboard(writeText: (text: string) => Promise<void>) {
    const spy = vi.fn(writeText);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: spy },
      configurable: true,
    });
    return spy;
  }

  test("copies the profile URL and confirms with a toast", async () => {
    const user = await prisma.user.create({
      select: { username: true },
      data: createUser(),
    });
    const writeText = stubClipboard(async () => {});
    vi.mocked(toast).mockClear();
    renderVisitorProfile(user.username);

    fireEvent.click(
      await screen.findByRole("button", { name: "Copy profile link" }, { timeout: 5000 }),
    );

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ description: "Link copied.", variant: "success" }),
    );
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/users/${user.username}`);
  });

  test("a failed copy shows a destructive toast", async () => {
    const user = await prisma.user.create({
      select: { username: true },
      data: createUser(),
    });
    stubClipboard(async () => {
      throw new Error("denied");
    });
    vi.mocked(toast).mockClear();
    renderVisitorProfile(user.username);

    fireEvent.click(
      await screen.findByRole("button", { name: "Copy profile link" }, { timeout: 5000 }),
    );

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        description: "Couldn't copy the link. Try again.",
        variant: "destructive",
      }),
    );
  });
});

test("The user profile when logged in as self", async () => {
  const userImages = await getUserImages();
  const userImage = userImages[faker.number.int({ min: 0, max: userImages.length - 1 })];
  const user = await prisma.user.create({
    select: { id: true, username: true, name: true },
    data: { ...createUser(), image: { create: userImage } },
  });
  const session = await prisma.session.create({
    select: { id: true },
    data: {
      expirationDate: getSessionExpirationDate(),
      userId: user.id,
    },
  });

  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const setCookieHeader = await authSessionStorage.commitSession(authSession);
  const parsedCookie = parseString(setCookieHeader)!;
  const cookieHeader = new URLSearchParams({
    [parsedCookie.name]: parsedCookie.value,
  }).toString();

  const App = createRoutesStub([
    {
      id: "root",
      path: "/",
      loader: async (args) => {
        // add the cookie header to the request
        args.request.headers.set("cookie", cookieHeader);
        return rootLoader({ ...args, context: args.context });
      },
      HydrateFallback: () => <div>Loading...</div>,
      children: [
        {
          path: "users/:username",
          Component: UsernameRoute,
          loader: async (args) => {
            // add the cookie header to the request
            args.request.headers.set("cookie", cookieHeader);
            return loader(args);
          },
        },
      ],
    },
  ]);

  const routeUrl = `/users/${user.username}`;
  render(<App initialEntries={[routeUrl]} />);

  await screen.findByRole("heading", { level: 1, name: user.name! }, { timeout: 5000 });
  const editLink = await screen.findByRole("link", { name: "Edit profile" }, { timeout: 5000 });
  expect(editLink).toHaveAttribute("href", "/settings/profile");
  expect(screen.getByRole("button", { name: "Copy profile link" })).toBeInTheDocument();
  // Logout lives in the avatar menu only.
  expect(screen.queryByRole("button", { name: /logout/i })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------------------
// Profile stats + per-block privacy
// ---------------------------------------------------------------------------

async function seedListener({ audio = true }: { audio?: boolean } = {}) {
  const user = await prisma.user.create({
    select: { id: true, username: true, name: true },
    data: createUser(),
  });
  const track = await createTrack("Profile Hit");
  if (audio) await addAudio(track);
  await prisma.userTrack.create({
    data: { userId: user.id, trackId: track.id },
  });
  await seedPlays(user.id, track.id, 3);
  return { user, track };
}

async function addAudio(track: { id: string; serviceId: string }) {
  await prisma.trackAudioFile.create({
    data: {
      trackId: track.id,
      serviceId: track.serviceId,
      format: "mp3",
      objectKey: `audio/${track.id}.mp3`,
    },
  });
}

async function seedPlays(userId: string, trackId: string, count: number, createdAt?: Date) {
  for (let i = 0; i < count; i++) {
    await prisma.usageEvent.create({
      data: { type: "play_completed", userId, trackId, ...(createdAt ? { createdAt } : {}) },
    });
  }
}

async function sessionCookie(userId: string) {
  const session = await prisma.session.create({
    select: { id: true },
    data: { expirationDate: getSessionExpirationDate(), userId },
  });
  const authSession = await authSessionStorage.getSession();
  authSession.set(sessionKey, session.id);
  const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
  return new URLSearchParams({ [parsed.name]: parsed.value }).toString();
}

function callLoader(
  username: string,
  { search = "", cookie }: { search?: string; cookie?: string } = {},
) {
  const request = new Request(`http://localhost/users/${username}${search}`, {
    headers: cookie ? { cookie } : {},
  });
  return loader({
    params: { username },
    request,
    context: {} as never,
  } as never);
}

describe("profile loader header data", () => {
  test("userJoinedDisplay is a fixed en-US UTC month and year", async () => {
    const user = await prisma.user.create({
      select: { username: true },
      data: { ...createUser(), createdAt: new Date("2023-12-31T23:59:00Z") },
    });
    const result = await callLoader(user.username);
    expect(result.userJoinedDisplay).toBe("December 2023");
  });

  test("returns the bio", async () => {
    const user = await prisma.user.create({
      select: { username: true },
      data: { ...createUser(), bio: "Vinyl first." },
    });
    const result = await callLoader(user.username);
    expect(result.user.bio).toBe("Vinyl first.");
  });
});

describe("profile loader privacy (data-time omission)", () => {
  test("missing ProfilePrivacy row means all blocks public", async () => {
    const { user } = await seedListener();
    const result = await callLoader(user.username);
    expect(result.mostPlayed?.tracks).toHaveLength(1);
    expect(result.topArtists).toHaveLength(1);
    expect(result.totals).toMatchObject({ plays: 3, librarySize: 1 });
    expect(result.recentlyPlayed).toHaveLength(1);
  });

  test.each([
    ["showMostPlayed", ["mostPlayed"]],
    ["showTopArtists", ["topArtists"]],
    ["showTotals", ["totals"]],
    ["showRecentlyPlayed", ["recentlyPlayed"]],
  ] as const)("%s=false omits %j from the loader return value", async (toggle, keys) => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, [toggle]: false },
    });
    const result = await callLoader(user.username);
    for (const key of keys) expect(result).not.toHaveProperty(key);
    // visitors never learn which blocks are hidden
    expect(result).not.toHaveProperty("hiddenBlocks");
    // the other blocks still come through
    for (const other of ["mostPlayed", "topArtists", "totals", "recentlyPlayed"].filter(
      (k) => !(keys as readonly string[]).includes(k),
    )) {
      expect(result).toHaveProperty(other);
    }
  });

  test("showMostPlayed=false runs neither most played query, for any period or viewer", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showMostPlayed: false },
    });
    const ownerCookie = await sessionCookie(user.id);

    for (const options of [
      {},
      { search: "?period=all" },
      { search: "?period=all", cookie: ownerCookie },
    ]) {
      vi.mocked(listeningInsights.getTopTracks).mockClear();
      vi.mocked(listeningInsights.getHeavyRotationTracks).mockClear();

      const result = await callLoader(user.username, options);

      expect(result).not.toHaveProperty("mostPlayed");
      expect(listeningInsights.getTopTracks).not.toHaveBeenCalled();
      expect(listeningInsights.getHeavyRotationTracks).not.toHaveBeenCalled();
    }
  });
});

describe("profile loader most played", () => {
  test("a row plays only for a signed-in viewer who may play the track", async () => {
    const { user, track } = await seedListener();
    const visitorWithTrack = await prisma.user.create({ select: { id: true }, data: createUser() });
    await prisma.userTrack.create({ data: { userId: visitorWithTrack.id, trackId: track.id } });
    const visitorWithout = await prisma.user.create({ select: { id: true }, data: createUser() });

    const cases = [
      { cookie: await sessionCookie(user.id), playable: true },
      { cookie: await sessionCookie(visitorWithTrack.id), playable: true },
      { cookie: await sessionCookie(visitorWithout.id), playable: false },
      { cookie: undefined, playable: false },
    ];
    for (const { cookie, playable } of cases) {
      const result = await callLoader(user.username, { cookie });
      const [row] = result.mostPlayed?.tracks ?? [];
      expect(row).toMatchObject({ count: 3, playable, track: { id: track.id } });
      // Tracks the viewer cannot play ship no audio object keys.
      expect(row?.track.audioFiles).toHaveLength(playable ? 1 : 0);
    }
  });

  test("a track without audio links even for its owner", async () => {
    const { user } = await seedListener({ audio: false });
    const result = await callLoader(user.username, { cookie: await sessionCookie(user.id) });
    expect(result.mostPlayed?.tracks[0]?.playable).toBe(false);
  });

  test("period: month by default, all time on request or when the month is empty", async () => {
    const { user, track: monthHit } = await seedListener();
    const oldHit = await createTrack("Old Favourite");
    await seedPlays(user.id, oldHit.id, 5, new Date("2020-01-15T12:00:00Z"));

    const byDefault = await callLoader(user.username);
    expect(byDefault.mostPlayed?.period).toBe("month");
    expect(byDefault.mostPlayed?.tracks.map((row) => row.track.id)).toEqual([monthHit.id]);
    // Unknown values count as no choice.
    expect((await callLoader(user.username, { search: "?period=xyz" })).mostPlayed).toEqual(
      byDefault.mostPlayed,
    );

    const allTime = await callLoader(user.username, { search: "?period=all" });
    expect(allTime.mostPlayed?.period).toBe("all");
    expect(allTime.mostPlayed?.tracks.map((row) => [row.track.id, row.count])).toEqual([
      [oldHit.id, 5],
      [monthHit.id, 3],
    ]);

    // A listener with only old plays falls back to all time, unless the month was asked for.
    const quiet = await prisma.user.create({
      select: { id: true, username: true },
      data: createUser(),
    });
    await seedPlays(quiet.id, oldHit.id, 2, new Date("2020-01-15T12:00:00Z"));
    const fallback = await callLoader(quiet.username);
    expect(fallback.mostPlayed?.period).toBe("all");
    expect(fallback.mostPlayed?.tracks.map((row) => row.track.id)).toEqual([oldHit.id]);
    const explicitMonth = await callLoader(quiet.username, { search: "?period=month" });
    expect(explicitMonth.mostPlayed).toEqual({ period: "month", tracks: [] });
  });

  test("no plays at all means no section", async () => {
    const user = await prisma.user.create({ select: { username: true }, data: createUser() });
    for (const search of ["", "?period=all", "?period=month"]) {
      expect(await callLoader(user.username, { search })).not.toHaveProperty("mostPlayed");
    }
  });
});

function renderProfile(username: string, cookie?: string) {
  const App = createRoutesStub([
    {
      id: "root",
      path: "/",
      loader: async (args) => {
        if (cookie) args.request.headers.set("cookie", cookie);
        return rootLoader({ ...args, context: args.context });
      },
      HydrateFallback: () => <div>Loading...</div>,
      children: [
        {
          path: "users/:username",
          Component: UsernameRoute,
          loader: async (args) => {
            if (cookie) args.request.headers.set("cookie", cookie);
            return loader(args);
          },
        },
      ],
    },
  ]);
  return render(<App initialEntries={[`/users/${username}`]} />);
}

describe("profile stats UI", () => {
  test("visitor sees enabled blocks, and nothing for hidden ones", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showTopArtists: false },
    });
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: "Most played" }, { timeout: 5000 });
    expect(screen.getAllByText("Profile Hit").length).toBeGreaterThan(0);
    // Rail copy (md+): Listening heading with four facts.
    expect(screen.getByRole("complementary", { name: "Listening" })).toBeInTheDocument();
    // One heading per copy: the rail's, and the phone row's visually hidden one.
    expect(screen.getAllByRole("heading", { level: 2, name: "Listening" })).toHaveLength(2);
    expect(screen.getByText("Completed plays")).toBeInTheDocument();
    expect(screen.getByText("Listening time")).toBeInTheDocument();
    expect(screen.getByText("Listening since")).toBeInTheDocument();
    // Phone copy (<md): three-column row.
    expect(screen.getByText("Plays")).toBeInTheDocument();
    // "Library" labels both copies; "1 track" is the value in both.
    expect(screen.getAllByText("Library")).toHaveLength(2);
    expect(screen.getAllByText("1 track")).toHaveLength(2);
    expect(screen.queryByRole("heading", { name: /top artists/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden from visitors/i)).not.toBeInTheDocument();
  });

  test("visitor with totals hidden sees no Listening section and no Plays row", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showTotals: false },
    });
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: "Most played" }, { timeout: 5000 });
    expect(screen.queryByRole("heading", { name: "Listening" })).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Listening" })).not.toBeInTheDocument();
    expect(screen.queryByText("Plays")).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden from visitors/i)).not.toBeInTheDocument();
  });

  test("signed-out visitor gets most played and recently played links, never play controls", async () => {
    const { user, track } = await seedListener();
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: "Most played" }, { timeout: 5000 });
    expect(
      screen.queryByRole("heading", { name: /top tracks|heavy rotation/i }),
    ).not.toBeInTheDocument();
    // A visitor who cannot play gets a link to the track page, never a play control.
    const row = screen.getByRole("link", { name: /profile hit by artist.*3 plays/i });
    expect(row).toHaveAttribute("href", `/library/${track.id}`);
    expect(screen.queryByRole("button", { name: /play profile hit/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "This month" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    const recent = screen.getByRole("region", { name: "Recently played" });
    expect(within(recent).getByRole("link", { name: /profile hit by artist/i })).toHaveAttribute(
      "href",
      `/library/${track.id}`,
    );
    expect(within(recent).queryByRole("button")).not.toBeInTheDocument();
    // profile-specific: no strip links
    expect(screen.queryByRole("link", { name: /view all/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /view history/i })).not.toBeInTheDocument();
  });

  test("visitor sees nothing for disabled most played / recently played", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: {
        userId: user.id,
        showMostPlayed: false,
        showRecentlyPlayed: false,
      },
    });
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: /top artists/i }, { timeout: 5000 });
    expect(screen.queryByRole("heading", { name: /most played/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /recently played/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden from visitors/i)).not.toBeInTheDocument();
  });

  test("owner sees placeholders for disabled most played / recently played", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: {
        userId: user.id,
        showMostPlayed: false,
        showRecentlyPlayed: false,
      },
    });
    renderProfile(user.username, await sessionCookie(user.id));

    await screen.findByRole("heading", { level: 2, name: "Most played" }, { timeout: 5000 });
    expect(screen.getByRole("heading", { level: 2, name: "Recently played" })).toBeInTheDocument();
    expect(screen.getAllByText("Hidden from visitors.")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "All time" })).not.toBeInTheDocument();
  });

  test("owner sees a 'hidden from visitors' placeholder for hidden blocks", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showTotals: false },
    });
    renderProfile(user.username, await sessionCookie(user.id));

    await screen.findByRole("complementary", { name: "Listening" }, { timeout: 5000 });
    // Phone position and rail both carry the placeholder.
    expect(screen.getAllByRole("heading", { level: 2, name: "Listening" })).toHaveLength(2);
    expect(screen.getAllByText("Hidden from visitors.")).toHaveLength(2);
    expect(screen.queryByText("Completed plays")).not.toBeInTheDocument();
    expect(screen.queryByText("Plays")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Most played" })).toBeInTheDocument();
  });

  test("a user with no data shows no empty sections", async () => {
    const user = await prisma.user.create({
      select: { id: true, username: true, name: true },
      data: createUser(),
    });
    renderProfile(user.username);
    await screen.findByRole("heading", { level: 1, name: user.name! }, { timeout: 5000 });
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });
});

describe("profile playlists block (ADR-045)", () => {
  async function seedPlaylists(userId: string) {
    const track = await createTrack("Playlist Song");
    const make = (title: string, visibility: "PRIVATE" | "PUBLIC" | "UNLISTED") =>
      prisma.userPlaylist.create({
        data: {
          title,
          ownerId: userId,
          visibility,
          tracks: { create: { trackId: track.id, position: 0 } },
        },
      });
    return {
      pub: await make("Pub Mix", "PUBLIC"),
      unl: await make("Unl Mix", "UNLISTED"),
      priv: await make("Priv Mix", "PRIVATE"),
    };
  }

  test("lists only PUBLIC playlists with title and track count", async () => {
    const { user } = await seedListener();
    const { pub } = await seedPlaylists(user.id);
    const result = await callLoader(user.username);
    expect(result.playlists).toEqual([
      {
        id: pub.id,
        title: "Pub Mix",
        trackCount: 1,
        tracks: [{ id: expect.any(String), coverImage: null }],
      },
    ]);
  });

  test("showPlaylists=false omits the block for visitors", async () => {
    const { user } = await seedListener();
    await seedPlaylists(user.id);
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showPlaylists: false },
    });
    const result = await callLoader(user.username);
    expect(result).not.toHaveProperty("playlists");
    expect(result).not.toHaveProperty("hiddenBlocks");
  });

  test("owner learns the playlists block is hidden", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showPlaylists: false },
    });
    const session = await prisma.session.create({
      select: { id: true },
      data: { expirationDate: getSessionExpirationDate(), userId: user.id },
    });
    const authSession = await authSessionStorage.getSession();
    authSession.set(sessionKey, session.id);
    const parsed = parseString(await authSessionStorage.commitSession(authSession))!;
    const request = new Request(`http://localhost/users/${user.username}`, {
      headers: {
        cookie: new URLSearchParams({ [parsed.name]: parsed.value }).toString(),
      },
    });
    const result = await loader({
      params: { username: user.username },
      request,
      context: {} as never,
    } as never);
    expect(result).not.toHaveProperty("playlists");
    expect(result.hiddenBlocks).toMatchObject({ playlists: true });
  });

  test("renders a Playlists block linking to each playlist", async () => {
    const { user } = await seedListener();
    const { pub } = await seedPlaylists(user.id);
    const App = createRoutesStub([
      {
        path: "/users/:username",
        Component: UsernameRoute,
        loader,
        HydrateFallback: () => <div>Loading...</div>,
      },
    ]);
    render(<App initialEntries={[`/users/${user.username}`]} />);
    await screen.findByRole("heading", { level: 2, name: /playlists/i }, { timeout: 5000 });
    const link = screen.getByRole("link", { name: /pub mix/i });
    expect(link).toHaveAttribute("href", `/playlists/${pub.id}`);
    expect(screen.queryByText(/unl mix/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/priv mix/i)).not.toBeInTheDocument();
  });
});

describe("profile strips (#664)", () => {
  test("loader: recent tracks play under the Most played rule; only the owner learns archiving", async () => {
    const { user, track } = await seedListener();
    const visitorWithTrack = await prisma.user.create({ select: { id: true }, data: createUser() });
    await prisma.userTrack.create({ data: { userId: visitorWithTrack.id, trackId: track.id } });
    const visitorWithout = await prisma.user.create({ select: { id: true }, data: createUser() });

    const cases = [
      { cookie: await sessionCookie(user.id), playable: true },
      { cookie: await sessionCookie(visitorWithTrack.id), playable: true },
      { cookie: await sessionCookie(visitorWithout.id), playable: false },
      { cookie: undefined, playable: false },
    ];
    for (const { cookie, playable } of cases) {
      const result = await callLoader(user.username, { cookie });
      const [item] = result.recentlyPlayed ?? [];
      expect(item).toMatchObject({
        playedAgo: "Just now",
        playable,
        archiving: false,
        track: { id: track.id },
      });
      // Tracks the viewer cannot play ship no audio object keys.
      expect(item?.track.audioFiles).toHaveLength(playable ? 1 : 0);
    }

    const silent = await seedListener({ audio: false });
    const asOwner = await callLoader(silent.user.username, {
      cookie: await sessionCookie(silent.user.id),
    });
    expect(asOwner.recentlyPlayed?.[0]).toMatchObject({ playable: false, archiving: true });
    for (const cookie of [undefined, await sessionCookie(visitorWithTrack.id)]) {
      const asVisitor = await callLoader(silent.user.username, { cookie });
      expect(asVisitor.recentlyPlayed?.[0]).toMatchObject({ playable: false, archiving: false });
    }
  });

  test("loader: a hidden Recently played is never queried, for visitors or the owner", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({ data: { userId: user.id, showRecentlyPlayed: false } });
    for (const cookie of [undefined, await sessionCookie(user.id)]) {
      vi.mocked(recentlyPlayed.getRecentlyPlayedTracks).mockClear();
      const result = await callLoader(user.username, { cookie });
      expect(result).not.toHaveProperty("recentlyPlayed");
      expect(recentlyPlayed.getRecentlyPlayedTracks).not.toHaveBeenCalled();
    }
  });

  test("visitor: top artists link to the artist page; recent tracks they may play start the queue", async () => {
    const { user, track } = await seedListener();
    const artist = await prisma.artist.findUniqueOrThrow({
      where: { id: track.artistId },
      select: { id: true, name: true, imageUrl: true },
    });
    const listener = await prisma.user.create({ select: { id: true }, data: createUser() });
    await prisma.userTrack.create({ data: { userId: listener.id, trackId: track.id } });

    const result = await callLoader(user.username);
    expect(result.topArtists).toEqual([{ count: 3, artist }]);
    expect(artist.imageUrl).toBeNull();

    player.playPlaylist.mockClear();
    renderProfile(user.username, await sessionCookie(listener.id));

    const artists = await screen.findByRole("region", { name: "Top artists" }, { timeout: 5000 });
    const artistLink = within(artists).getByRole("link", { name: new RegExp(artist.name) });
    expect(artistLink).toHaveAttribute("href", `/artists/${artist.id}`);
    expect(artistLink).toHaveTextContent("3 plays");
    // No artwork: the generated cover shows, decorative.
    expect(artistLink.querySelector("img")).toHaveAttribute("alt", "");

    const recent = screen.getByRole("region", { name: "Recently played" });
    expect(within(recent).queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(within(recent).getByRole("button", { name: /^play profile hit by artist/i }));
    expect(player.playPlaylist).toHaveBeenCalledWith(
      [expect.objectContaining({ id: track.id })],
      { type: "music" },
      0,
    );
    // "View history" is the owner's page.
    expect(within(recent).queryByRole("link", { name: "View history" })).not.toBeInTheDocument();
  });

  test("a track without audio shows Archiving to its owner only", async () => {
    const { user, track } = await seedListener({ audio: false });

    const visitor = renderProfile(user.username);
    const asVisitor = await screen.findByRole(
      "region",
      { name: "Recently played" },
      { timeout: 5000 },
    );
    expect(within(asVisitor).getByRole("link", { name: /profile hit/i })).toHaveAttribute(
      "href",
      `/library/${track.id}`,
    );
    expect(within(asVisitor).queryByText("Archiving")).not.toBeInTheDocument();
    visitor.unmount();

    renderProfile(user.username, await sessionCookie(user.id));
    const asOwner = await screen.findByRole(
      "region",
      { name: "Recently played" },
      { timeout: 5000 },
    );
    expect(within(asOwner).getByText("Archiving")).toBeInTheDocument();
    expect(within(asOwner).queryByRole("button")).not.toBeInTheDocument();
    expect(within(asOwner).getByRole("link", { name: "View history" })).toHaveAttribute(
      "href",
      "/history",
    );
  });

  test("visitor and owner see public playlists only, as cards with title and track count", async () => {
    const { user } = await seedListener();
    const track = await createTrack("Playlist Song");
    for (const [title, visibility] of [
      ["First Mix", "PUBLIC"],
      ["Second Mix", "PUBLIC"],
      ["Secret Mix", "PRIVATE"],
    ] as const) {
      await prisma.userPlaylist.create({
        data: {
          title,
          ownerId: user.id,
          visibility,
          tracks: { create: { trackId: track.id, position: 0 } },
        },
      });
    }

    for (const cookie of [undefined, await sessionCookie(user.id)]) {
      const view = renderProfile(user.username, cookie);
      const section = await screen.findByRole("region", { name: "Playlists" }, { timeout: 5000 });
      const cards = within(section).getAllByTestId("playlist-card");
      expect(cards).toHaveLength(2);
      for (const card of cards) {
        expect(card).toHaveTextContent(/^(First|Second) Mix1 track$/);
        expect(card.getAttribute("href")).toMatch(/^\/playlists\//);
      }
      expect(within(section).queryByText("Secret Mix")).not.toBeInTheDocument();
      // No hover-only play control on the profile.
      expect(within(section).queryByRole("button")).not.toBeInTheDocument();
      view.unmount();
    }
  });
});
