/**
 * @vitest-environment jsdom
 */
import { faker } from "@faker-js/faker";
import { render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { parseString } from "set-cookie-parser";
import { describe, expect, test, vi } from "vitest";
import { loader as rootLoader } from "#app/root.tsx";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import * as listeningInsights from "#app/features/listening-insights/index.server.ts";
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

// Playback is owner-gated; these tests only assert rendering, so stub the player.
vi.mock("#app/components/audio-player-provider.tsx", () => ({
  useAudioPlayer: () => ({
    currentTrack: null,
    isPlaying: false,
    pauseTrack: vi.fn(),
    resumeTrack: vi.fn(),
    playPlaylist: vi.fn(),
  }),
}));

test("The user profile when not logged in as self", async () => {
  const userImages = await getUserImages();
  const userImage = userImages[faker.number.int({ min: 0, max: userImages.length - 1 })];
  const user = await prisma.user.create({
    select: { id: true, username: true, name: true },
    data: { ...createUser(), image: { create: userImage } },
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
  render(<App initialEntries={[routeUrl]} />);

  await screen.findByRole("heading", { level: 1, name: user.name! }, { timeout: 5000 });
  await screen.findByRole("img", { name: user.name! }, { timeout: 5000 });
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
  await screen.findByRole("img", { name: user.name! }, { timeout: 5000 });
  await screen.findByRole("button", { name: /logout/i }, { timeout: 5000 });
  await screen.findByRole("link", { name: /edit profile/i }, { timeout: 5000 });
});

// ---------------------------------------------------------------------------
// Profile stats + per-block privacy
// ---------------------------------------------------------------------------

async function seedListener() {
  const user = await prisma.user.create({
    select: { id: true, username: true, name: true },
    data: createUser(),
  });
  const track = await createTrack("Profile Hit");
  await prisma.userTrack.create({
    data: { userId: user.id, trackId: track.id },
  });
  for (let i = 0; i < 3; i++) {
    await prisma.usageEvent.create({
      data: { type: "play_completed", userId: user.id, trackId: track.id },
    });
  }
  return { user, track };
}

function callLoader(username: string) {
  const request = new Request(`http://localhost/users/${username}`);
  return loader({
    params: { username },
    request,
    context: {} as never,
  } as never);
}

describe("profile loader privacy (data-time omission)", () => {
  test("missing ProfilePrivacy row means all blocks public", async () => {
    const { user } = await seedListener();
    const result = await callLoader(user.username);
    expect(result.topTracks).toHaveLength(1);
    expect(result.topArtists).toHaveLength(1);
    expect(result.totals).toMatchObject({ plays: 3, librarySize: 1 });
    expect(result.heavyRotation).toHaveLength(1);
    expect(result.recentlyPlayed).toHaveLength(1);
  });

  test.each([
    ["showMostPlayed", ["topTracks", "heavyRotation"]],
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
    for (const other of [
      "topTracks",
      "topArtists",
      "totals",
      "heavyRotation",
      "recentlyPlayed",
    ].filter((k) => !(keys as readonly string[]).includes(k))) {
      expect(result).toHaveProperty(other);
    }
  });

  test("showMostPlayed=false never runs the top tracks or heavy rotation query", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showMostPlayed: false },
    });
    vi.mocked(listeningInsights.getTopTracks).mockClear();
    vi.mocked(listeningInsights.getHeavyRotationTracks).mockClear();

    const result = await callLoader(user.username);

    expect(result).not.toHaveProperty("topTracks");
    expect(result).not.toHaveProperty("heavyRotation");
    expect(listeningInsights.getTopTracks).not.toHaveBeenCalled();
    expect(listeningInsights.getHeavyRotationTracks).not.toHaveBeenCalled();
  });
});

describe("profile stats UI", () => {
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

  test("visitor sees enabled blocks, and nothing for hidden ones", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showTopArtists: false },
    });
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: /top tracks/i }, { timeout: 5000 });
    expect(screen.getAllByText("Profile Hit").length).toBeGreaterThan(0);
    // totals now live in the header as a stat row (no standalone heading)
    expect(screen.getByText("Completed plays")).toBeInTheDocument();
    expect(screen.getByText("Library size")).toBeInTheDocument();
    expect(screen.getByText("Listening time")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /top artists/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden from visitors/i)).not.toBeInTheDocument();
  });

  test("visitor sees heavy rotation and recently played cards when enabled", async () => {
    const { user } = await seedListener();
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: /heavy rotation/i }, { timeout: 5000 });
    expect(screen.getByRole("heading", { level: 2, name: /recently played/i })).toBeInTheDocument();
    // one card per section (tracks without audio render as "(archiving)")
    expect(screen.getAllByRole("button", { name: /profile hit by artist/i })).toHaveLength(2);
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
    expect(screen.queryByRole("heading", { name: /top tracks/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /heavy rotation/i })).not.toBeInTheDocument();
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

    await screen.findByText(/heavy rotation: hidden from visitors/i, undefined, {
      timeout: 5000,
    });
    // One switch, both existing placeholders (look unchanged).
    expect(screen.getByText(/top tracks: hidden from visitors/i)).toBeInTheDocument();
    expect(screen.getByText(/recently played: hidden from visitors/i)).toBeInTheDocument();
  });

  test("owner sees a 'hidden from visitors' placeholder for hidden blocks", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showTotals: false },
    });
    renderProfile(user.username, await sessionCookie(user.id));

    await screen.findByText(/totals: hidden from visitors/i, undefined, {
      timeout: 5000,
    });
    expect(screen.queryByText("Completed plays")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: /top tracks/i })).toBeInTheDocument();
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
    expect(result.playlists).toEqual([{ id: pub.id, title: "Pub Mix", trackCount: 1 }]);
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
