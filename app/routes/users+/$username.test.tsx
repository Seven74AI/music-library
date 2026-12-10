/**
 * @vitest-environment jsdom
 */
import { faker } from "@faker-js/faker";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactElement } from "react";
import { createRoutesStub, data, UNSAFE_ErrorResponseImpl as ErrorResponse } from "react-router";
import { parseString } from "set-cookie-parser";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { loader as rootLoader } from "#app/root.tsx";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { ROLES } from "#app/utils/permissions.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import * as listeningInsights from "#app/features/listening-insights/index.server.ts";
import * as recentlyPlayedServer from "#app/features/recently-played/recently-played.server.ts";
import * as weeklyWrapServer from "#app/features/weekly-wrap/weekly-wrap.server.ts";
import { toast } from "#app/components/ui/use-toast.ts";
import { createTrack, createUser, getUserImages } from "#tests/db-utils.ts";
import { consoleError, consoleWarn } from "#tests/setup/setup-test-env.ts";
import {
  action as settingsAction,
  clientAction as settingsClientAction,
  loader as settingsLoader,
} from "../settings+/profile.index.tsx";
import { ErrorBoundary, meta, default as UsernameRoute, loader } from "./$username.tsx";

// Passthrough spies so tests can assert a hidden block's query never runs.
vi.mock("#app/features/listening-insights/index.server.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#app/features/listening-insights/index.server.ts")>();
  return {
    ...actual,
    getTopTracks: vi.fn(actual.getTopTracks),
    getTopGenres: vi.fn(actual.getTopGenres),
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

vi.mock("#app/features/weekly-wrap/weekly-wrap.server.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#app/features/weekly-wrap/weekly-wrap.server.ts")>();
  return { ...actual, getWeeklyWrap: vi.fn(actual.getWeeklyWrap) };
});

vi.mock("#app/components/ui/use-toast.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/components/ui/use-toast.ts")>();
  return { ...actual, toast: vi.fn() };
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

// PlaylistCard (Playlists strip) reads useIsMobile, which jsdom does not provide.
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

async function makeCurator(userId: string, badgeTypes: string[] = []) {
  await prisma.role.upsert({
    where: { name: ROLES.curator },
    update: {},
    create: { name: ROLES.curator, description: "Curator" },
  });
  await prisma.user.update({
    where: { id: userId },
    data: { roles: { connect: { name: ROLES.curator } } },
  });
  await addBadges(userId, badgeTypes);
}

async function addBadges(curatorId: string, badgeTypes: string[]) {
  for (const badgeType of badgeTypes) {
    await prisma.curatorBadge.create({ data: { curatorId, badgeType } });
  }
}

/** Gives the track genres (created on first use, so tests can share names). */
async function tagGenres(trackId: string, names: string[]) {
  for (const name of names) {
    const genre = await prisma.genre.upsert({
      where: { name },
      update: {},
      create: { name, normalizedName: name.toLowerCase() },
    });
    await prisma.track.update({
      where: { id: trackId },
      data: { genres: { connect: { id: genre.id } } },
    });
  }
}

describe("profile loader curator and top genres", () => {
  test("a curator gets the label and their badges; roles never reach the page", async () => {
    const { user } = await seedListener();
    await makeCurator(user.id, ["first_edit", "getting_started"]);
    const result = await callLoader(user.username);
    expect(result.isCurator).toBe(true);
    expect(result.curatorBadges?.map((badge) => badge.label)).toEqual([
      "First Edit",
      "Getting Started",
    ]);
    expect(result.user).not.toHaveProperty("roles");

    // A curator without badges gets the label but no badge list.
    const quiet = await seedListener();
    await makeCurator(quiet.user.id);
    const quietResult = await callLoader(quiet.user.username);
    expect(quietResult.isCurator).toBe(true);
    expect(quietResult).not.toHaveProperty("curatorBadges");

    // Leftover badges of a listener who is no longer a curator stay hidden.
    const former = await seedListener();
    await addBadges(former.user.id, ["first_edit"]);
    const formerResult = await callLoader(former.user.username);
    expect(formerResult.isCurator).toBe(false);
    expect(formerResult).not.toHaveProperty("curatorBadges");
  });

  test("top genres come from completed plays and are never computed when Most played is hidden", async () => {
    const { user, track } = await seedListener();
    await tagGenres(track.id, ["Shoegaze"]);
    expect((await callLoader(user.username)).topGenres?.map((genre) => genre.name)).toEqual([
      "Shoegaze",
    ]);

    await prisma.profilePrivacy.create({ data: { userId: user.id, showMostPlayed: false } });
    const getTopGenres = vi.mocked(listeningInsights.getTopGenres);
    const ownerCookie = await sessionCookie(user.id);
    for (const options of [{}, { cookie: ownerCookie, search: "?as=visitor" }]) {
      getTopGenres.mockClear();
      const result = await callLoader(user.username, options);
      expect(result).not.toHaveProperty("topGenres");
      expect(getTopGenres).not.toHaveBeenCalled();
    }
    // The owner still sees them (dimmed with Most played).
    expect(
      (await callLoader(user.username, { cookie: ownerCookie })).topGenres?.map((g) => g.name),
    ).toEqual(["Shoegaze"]);

    // Plays on tracks without genres give no list at all.
    const untagged = await seedListener();
    expect(await callLoader(untagged.user.username)).not.toHaveProperty("topGenres");
  });
});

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
    expect(result).not.toHaveProperty("visibility");
    // the other blocks still come through
    for (const other of ["mostPlayed", "topArtists", "totals", "recentlyPlayed"].filter(
      (k) => !(keys as readonly string[]).includes(k),
    )) {
      expect(result).toHaveProperty(other);
    }
  });

  test("showMostPlayed=false runs neither most played query, for any period, visitor or preview", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showMostPlayed: false },
    });
    const ownerCookie = await sessionCookie(user.id);

    for (const options of [
      {},
      { search: "?period=all" },
      { search: "?period=all&as=visitor", cookie: ownerCookie },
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

describe("profile loader recently played", () => {
  test("a card plays only for a signed-in viewer who may play the track", async () => {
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
      expect(item).toMatchObject({ playable, track: { id: track.id } });
      expect(item?.playedAt).toBeInstanceOf(Date);
      // Tracks the viewer cannot play ship no audio object keys.
      expect(item?.track.audioFiles).toHaveLength(playable ? 1 : 0);
      expect(item).not.toHaveProperty("archiving");
    }
  });

  test("only the owner learns a track is archiving", async () => {
    const { user } = await seedListener({ audio: false });
    const owner = await callLoader(user.username, { cookie: await sessionCookie(user.id) });
    expect(owner.recentlyPlayed?.[0]).toMatchObject({ playable: false, archiving: true });

    const visitor = await prisma.user.create({ select: { id: true }, data: createUser() });
    const ownerCookie = await sessionCookie(user.id);
    for (const options of [
      { cookie: await sessionCookie(visitor.id) },
      {},
      { cookie: ownerCookie, search: "?as=visitor" },
    ]) {
      const result = await callLoader(user.username, options);
      expect(result.recentlyPlayed?.[0]?.playable).toBe(false);
      expect(result.recentlyPlayed?.[0]).not.toHaveProperty("archiving");
    }
  });
});

describe("profile loader owner view", () => {
  test("only the owner gets hidden sections, visibility and This week; preview and others get visitor data", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({ data: { userId: user.id, showRecentlyPlayed: false } });
    const ownerCookie = await sessionCookie(user.id);
    const other = await prisma.user.create({ select: { id: true }, data: createUser() });
    const otherCookie = await sessionCookie(other.id);
    const getRecent = vi.mocked(recentlyPlayedServer.getRecentlyPlayedTracks);
    const getWeeklyWrap = vi.mocked(weeklyWrapServer.getWeeklyWrap);

    const owner = await callLoader(user.username, { cookie: ownerCookie });
    expect(owner.mode).toBe("owner");
    expect(owner.recentlyPlayed).toHaveLength(1);
    expect(owner.visibility).toEqual({
      mostPlayed: true,
      topArtists: true,
      recentlyPlayed: false,
      playlists: true,
      totals: true,
    });
    expect(owner.thisWeek).toMatchObject({ finishes: 3, uniqueTracks: 1 });

    const signedOut = await callLoader(user.username);
    expect(signedOut.mode).toBe("visitor");
    const visitorKeys = Object.keys(signedOut).sort();
    const cases = [
      { options: { cookie: ownerCookie, search: "?as=visitor" }, mode: "preview" },
      { options: { cookie: otherCookie }, mode: "visitor" },
      { options: { cookie: otherCookie, search: "?as=visitor" }, mode: "visitor" },
      { options: { search: "?as=visitor" }, mode: "visitor" },
    ];
    for (const { options, mode } of cases) {
      getRecent.mockClear();
      getWeeklyWrap.mockClear();
      const result = await callLoader(user.username, options);
      expect(result.mode).toBe(mode);
      expect(Object.keys(result).sort()).toEqual(visitorKeys);
      for (const key of ["recentlyPlayed", "now", "visibility", "thisWeek"]) {
        expect(result).not.toHaveProperty(key);
      }
      // A hidden section and the private week are never computed outside the owner's view.
      expect(getRecent).not.toHaveBeenCalled();
      expect(getWeeklyWrap).not.toHaveBeenCalled();
    }
  });

  test("an owner with no plays this week gets a null This week", async () => {
    const user = await prisma.user.create({
      select: { id: true, username: true },
      data: createUser(),
    });
    const result = await callLoader(user.username, { cookie: await sessionCookie(user.id) });
    expect(result).toHaveProperty("thisWeek", null);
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

  test("visitor sees enabled blocks, and nothing for hidden ones", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showTopArtists: false },
    });
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: "Most played" }, { timeout: 5000 });
    expect(screen.getAllByText("Profile Hit").length).toBeGreaterThan(0);
    // Rail copy (md+): Listening heading with four facts.
    expect(screen.getByRole("complementary", { name: "Listener details" })).toBeInTheDocument();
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
    expect(
      screen.queryByRole("complementary", { name: "Listener details" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Plays")).not.toBeInTheDocument();
    expect(screen.queryByText(/hidden from visitors/i)).not.toBeInTheDocument();
  });

  test("signed-out visitor gets links for most played, top artists and recently played", async () => {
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
    const artists = screen.getByRole("region", { name: "Top artists" });
    const artistLink = within(artists).getByRole("link");
    expect(artistLink).toHaveAttribute("href", `/artists/${track.artistId}`);
    expect(artistLink).toHaveTextContent("3 plays");

    const recent = screen.getByRole("region", { name: "Recently played" });
    const recentLink = within(recent).getByRole("link", { name: /^profile hit by artist/i });
    expect(recentLink).toHaveAttribute("href", `/library/${track.id}`);
    expect(within(recent).queryByRole("button")).not.toBeInTheDocument();
    // Visitors never get the owner's history link.
    expect(screen.queryByRole("link", { name: /view history/i })).not.toBeInTheDocument();
  });

  test("owner gets playable recent cards and a View history link", async () => {
    const { user } = await seedListener();
    renderProfile(user.username, await sessionCookie(user.id));

    const recent = await screen.findByRole(
      "region",
      { name: "Recently played" },
      { timeout: 5000 },
    );
    expect(
      within(recent).getByRole("button", { name: /^play profile hit by artist/i }),
    ).toBeInTheDocument();
    expect(within(recent).getByRole("link", { name: "View history" })).toHaveAttribute(
      "href",
      "/history",
    );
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

  test("a curator's label, top genres and badges show as neutral pills", async () => {
    const { user, track } = await seedListener();
    await makeCurator(user.id, ["first_edit", "getting_started"]);
    const second = await createTrack("Second Hit");
    await seedPlays(user.id, second.id, 1);
    await tagGenres(track.id, ["Dream Pop"]);
    await tagGenres(second.id, ["Ambient"]);
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 1, name: user.name! }, { timeout: 5000 });
    expect(screen.getByText("Listener · Curator")).toBeInTheDocument();
    const rail = screen.getByRole("complementary", { name: "Listener details" });

    const genres = within(rail).getByRole("region", { name: "Top genres" });
    const genrePills = within(genres).getAllByRole("listitem");
    // Most played first.
    expect(genrePills.map((pill) => pill.textContent)).toEqual(["Dream Pop", "Ambient"]);
    for (const pill of genrePills) {
      expect(pill).toHaveClass("rounded-full", "bg-secondary", "text-secondary-foreground");
      expect(pill.className).not.toMatch(/brand|indigo/);
    }
    expect(within(genres).queryByRole("link")).not.toBeInTheDocument();

    const curator = within(rail).getByRole("region", { name: "Curator" });
    const badgePills = within(curator).getAllByRole("listitem");
    expect(badgePills.map((pill) => pill.textContent)).toEqual(["First Edit", "Getting Started"]);
    for (const pill of badgePills) expect(pill).toHaveClass("bg-secondary");
  });

  test("a listener without the curator role or genres gets neither section", async () => {
    const { user } = await seedListener();
    await addBadges(user.id, ["first_edit"]);
    renderProfile(user.username);

    await screen.findByRole("heading", { level: 2, name: "Most played" }, { timeout: 5000 });
    expect(screen.getByText("Listener")).toBeInTheDocument();
    expect(screen.queryByText(/curator/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Curator" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Top genres" })).not.toBeInTheDocument();
  });
});

describe("profile states", () => {
  function renderStates(
    username: string,
    {
      cookie,
      search = "",
      profileLoader = loader,
    }: {
      cookie?: string;
      search?: string;
      profileLoader?: typeof loader;
    } = {},
  ) {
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
            ErrorBoundary,
            loader: async (args) => {
              if (cookie) args.request.headers.set("cookie", cookie);
              return profileLoader(args);
            },
          },
        ],
      },
    ]);
    return render(<App initialEntries={[`/users/${username}${search}`]} />);
  }

  test("an empty profile: the owner gets one line and Go to My Library, visitors the name line; no photo shows the generated cover", async () => {
    const user = await prisma.user.create({
      select: { id: true, username: true, name: true },
      data: createUser(),
    });
    const ownerCookie = await sessionCookie(user.id);

    const { container } = renderStates(user.username, { cookie: ownerCookie });
    expect(await screen.findByText("Nothing here yet.", {}, { timeout: 5000 })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to My Library" })).toHaveAttribute(
      "href",
      "/library",
    );
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(screen.queryByText(/sections visible/)).not.toBeInTheDocument();
    expect(screen.queryByText(/This is your profile/)).not.toBeInTheDocument();
    // No photo: the generated cover in the round frame, never the default silhouette.
    const images = Array.from(container.querySelectorAll("img"));
    expect(images.some((img) => img.getAttribute("src")?.startsWith("data:"))).toBe(true);
    expect(images.some((img) => img.getAttribute("src")?.includes("/img/user.png"))).toBe(false);
    for (const img of images) expect(img).toHaveAttribute("alt", "");
    cleanup();

    for (const options of [{}, { cookie: ownerCookie, search: "?as=visitor" }]) {
      renderStates(user.username, options);
      expect(
        await screen.findByText(`${user.name} hasn't played anything yet.`, {}, { timeout: 5000 }),
      ).toBeVisible();
      expect(screen.queryByText("Nothing here yet.")).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Go to My Library" })).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
      cleanup();
    }
  });

  test("a visitor cannot tell a profile with every section hidden from an empty one", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({
      data: {
        userId: user.id,
        showMostPlayed: false,
        showTopArtists: false,
        showRecentlyPlayed: false,
        showPlaylists: false,
        showTotals: false,
      },
    });

    const { container } = renderStates(user.username);
    expect(
      await screen.findByText(`${user.name} hasn't played anything yet.`, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(container).not.toHaveTextContent(/hidden/i);
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    cleanup();

    // The owner still sees their sections, not the empty line.
    renderStates(user.username, { cookie: await sessionCookie(user.id) });
    expect(
      await screen.findByRole("heading", { level: 2, name: "Most played" }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Nothing here yet.")).not.toBeInTheDocument();
  });

  test("an unknown username offers Find people and Home; any other failure offers Retry", async () => {
    renderStates("nobody-by-this-name");
    expect(
      await screen.findByText("No listener called “nobody-by-this-name”.", {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Find people" })).toHaveAttribute("href", "/users");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    cleanup();

    consoleError.mockImplementation(() => {});
    consoleWarn.mockImplementation(() => {});
    renderStates("anyone", {
      profileLoader: async () => {
        throw data({ error: "database unavailable" }, { status: 500 });
      },
    });
    expect(await screen.findByRole("button", { name: "Retry" }, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Find people" })).not.toBeInTheDocument();
  });

  test("the title names the listener on 7D Music, or says the listener was not found", async () => {
    const user = await prisma.user.create({
      select: { id: true, username: true, name: true },
      data: createUser(),
    });
    const loaderData = await callLoader(user.username);
    const titleOf = (tags: ReturnType<typeof meta>) => {
      const tag = tags.find((descriptor) => descriptor && "title" in descriptor);
      return tag && "title" in tag ? tag.title : undefined;
    };
    expect(titleOf(meta({ loaderData, params: {} } as never))).toBe(`${user.name} | 7D Music`);
    const titleOnError = (error: unknown) =>
      titleOf(meta({ loaderData: undefined, error, params: { username: "x" } } as never));
    expect(titleOnError(new ErrorResponse(404, "Not Found", null))).toMatch(/not found/i);
    // Only a 404 says the listener is missing; any other failure gets a neutral title.
    for (const error of [new ErrorResponse(500, "Server Error", null), new Error("boom")]) {
      expect(titleOnError(error)).toMatch(/7D Music/);
      expect(titleOnError(error)).not.toMatch(/not found/i);
    }
  });

  test("tracks in the library without a play still read as empty, with no Listening totals", async () => {
    const user = await prisma.user.create({
      select: { id: true, username: true, name: true },
      data: createUser(),
    });
    const track = await createTrack("Unplayed Song");
    await prisma.userTrack.create({ data: { userId: user.id, trackId: track.id } });

    renderStates(user.username, { cookie: await sessionCookie(user.id) });
    expect(await screen.findByText("Nothing here yet.", {}, { timeout: 5000 })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to My Library" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(screen.queryByText(/sections visible/)).not.toBeInTheDocument();
    cleanup();

    renderStates(user.username);
    expect(
      await screen.findByText(`${user.name} hasn't played anything yet.`, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  test("a photo that fails to load leaves the generated cover, with no alt text", async () => {
    const userImages = await getUserImages();
    const user = await prisma.user.create({
      select: { username: true, name: true },
      data: { ...createUser(), image: { create: userImages[0] } },
    });
    const { container } = renderStates(user.username);
    await screen.findByRole("heading", { level: 1, name: user.name! }, { timeout: 5000 });
    const photo = Array.from(container.querySelectorAll("img")).find((img) =>
      img.getAttribute("src")?.startsWith("/resources/images"),
    );
    expect(photo).toBeDefined();
    fireEvent.error(photo!);

    const images = Array.from(container.querySelectorAll("img"));
    const cover = images.find((img) => img.getAttribute("src")?.startsWith("data:"));
    expect(cover).toBeDefined();
    expect(cover).toBeVisible();
    expect(images.some((img) => img.getAttribute("src")?.includes("/img/user.png"))).toBe(false);
    for (const img of images) expect(img).toHaveAttribute("alt", "");
  });

  test("an empty curator profile shows the empty line with the Curator badges beside it", async () => {
    const user = await prisma.user.create({
      select: { id: true, username: true, name: true },
      data: createUser(),
    });
    await makeCurator(user.id, ["first_edit"]);

    renderStates(user.username);
    expect(
      await screen.findByText(`${user.name} hasn't played anything yet.`, {}, { timeout: 5000 }),
    ).toBeVisible();
    const curator = screen.getByRole("region", { name: "Curator" });
    expect(
      within(curator)
        .getAllByRole("listitem")
        .map((pill) => pill.textContent),
    ).toEqual(["First Edit"]);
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

  test("lists only PUBLIC playlists with title, track count and cover tracks", async () => {
    const { user } = await seedListener();
    const { pub } = await seedPlaylists(user.id);
    for (const cookie of [undefined, await sessionCookie(user.id)]) {
      const result = await callLoader(user.username, { cookie });
      expect(result.playlists).toEqual([
        {
          id: pub.id,
          title: "Pub Mix",
          trackCount: 1,
          createdAt: pub.createdAt,
          updatedAt: pub.updatedAt,
          tracks: [expect.objectContaining({ title: "Playlist Song", coverImage: null })],
        },
      ]);
    }
  });

  test("showPlaylists=false omits the block for visitors", async () => {
    const { user } = await seedListener();
    await seedPlaylists(user.id);
    await prisma.profilePrivacy.create({
      data: { userId: user.id, showPlaylists: false },
    });
    const result = await callLoader(user.username);
    expect(result).not.toHaveProperty("playlists");
    expect(result).not.toHaveProperty("visibility");
  });

  test("the owner still gets their hidden PUBLIC playlists, marked hidden", async () => {
    const { user } = await seedListener();
    const { pub } = await seedPlaylists(user.id);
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
    expect(result.playlists?.map((playlist) => playlist.id)).toEqual([pub.id]);
    expect(result.visibility).toMatchObject({ playlists: false });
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
    const section = screen.getByRole("region", { name: "Playlists" });
    const link = within(section).getByRole("link", { name: /pub mix/i });
    expect(link).toHaveAttribute("href", `/playlists/${pub.id}`);
    expect(link).toHaveTextContent("1 track");
    // A visitor cannot play another listener's playlist from the profile.
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/unl mix/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/priv mix/i)).not.toBeInTheDocument();
  });
});

describe("profile owner view UI", () => {
  type SettingsAction = Parameters<typeof settingsAction>[0];

  /** The profile plus the settings index route its switches save to. */
  let profileLoads = 0;
  function renderOwnerProfile(
    username: string,
    cookie: string,
    { search = "", failSave = false }: { search?: string; failSave?: boolean } = {},
  ) {
    const App = createRoutesStub([
      {
        id: "root",
        path: "/",
        loader: async (args) => {
          args.request.headers.set("cookie", cookie);
          return rootLoader({ ...args, context: args.context });
        },
        HydrateFallback: () => <div>Loading...</div>,
        children: [
          {
            path: "users/:username",
            Component: UsernameRoute,
            loader: async (args) => {
              profileLoads += 1;
              args.request.headers.set("cookie", cookie);
              return loader(args);
            },
          },
          {
            path: "settings/profile",
            children: [
              {
                index: true,
                action: async (args) => {
                  if (failSave) {
                    // The real clientAction around a server call that never arrives.
                    return settingsClientAction({
                      ...args,
                      // Fails after a short wait, so the optimistic state is observable.
                      serverAction: () =>
                        new Promise((_, reject) =>
                          setTimeout(() => reject(new TypeError("Failed to fetch")), 100),
                        ),
                    } as never);
                  }
                  args.request.headers.set("cookie", cookie);
                  return settingsAction(args as unknown as SettingsAction);
                },
              },
            ],
          },
        ],
      },
    ]);
    return render(<App initialEntries={[`/users/${username}${search}`]} />);
  }

  function lastToast() {
    const calls = vi.mocked(toast).mock.calls;
    return calls[calls.length - 1]?.[0] as {
      description?: string;
      variant?: string;
      action?: ReactElement<{ onClick: () => void }>;
    };
  }

  test("the owner sees a hidden section dimmed with its switch off, and switches a section off", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({ data: { userId: user.id, showRecentlyPlayed: false } });
    const cookie = await sessionCookie(user.id);
    vi.mocked(toast).mockClear();
    renderOwnerProfile(user.username, cookie);

    const recent = await screen.findByRole(
      "region",
      { name: "Recently played" },
      { timeout: 5000 },
    );
    const recentSwitch = within(recent).getByRole("switch", {
      name: "Show recently played to visitors",
    });
    expect(recentSwitch).toHaveAttribute("aria-checked", "false");
    expect(within(recent).getByText("Hidden from visitors")).toBeInTheDocument();
    expect(within(recent).getByRole("heading", { name: "Recently played" })).toHaveClass(
      "opacity-50",
    );
    // The switch itself is never dimmed.
    expect(recentSwitch.closest(".opacity-50")).toBeNull();
    expect(screen.getByText("4 of 5 sections visible")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View as visitor" })).toHaveAttribute(
      "href",
      `/users/${user.username}?as=visitor`,
    );

    // This week leads the rail and is marked private.
    const rail = screen.getByRole("complementary", { name: "Listener details" });
    const railWeek = within(rail).getByRole("region", { name: "This week" });
    expect(rail.firstElementChild).toBe(railWeek);
    expect(within(railWeek).getByText("Only you see this")).toBeInTheDocument();

    const artists = screen.getByRole("region", { name: "Top artists" });
    const artistsSwitch = within(artists).getByRole("switch", {
      name: "Show top artists to visitors",
    });
    expect(artistsSwitch).toHaveAttribute("aria-checked", "true");
    await userEvent.click(artistsSwitch);

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: "Hidden from visitors.", variant: "success" }),
      ),
    );
    await waitFor(() =>
      expect(within(artists).getByRole("heading", { name: "Top artists" })).toHaveClass(
        "opacity-50",
      ),
    );
    expect(artistsSwitch).toHaveAttribute("aria-checked", "false");
    expect(within(artists).getByText("Hidden from visitors")).toBeInTheDocument();
    expect(await screen.findByText("3 of 5 sections visible")).toBeInTheDocument();
    expect(vi.mocked(toast)).toHaveBeenCalledTimes(1);

    const row = await prisma.profilePrivacy.findUniqueOrThrow({ where: { userId: user.id } });
    expect(row).toMatchObject({
      showTopArtists: false,
      showRecentlyPlayed: false,
      showTotals: true,
    });
    const settings = await settingsLoader({
      request: new Request("http://localhost/settings/profile", { headers: { cookie } }),
      params: {},
      context: {},
    } as never);
    expect(settings.profilePrivacy.showTopArtists).toBe(false);
  });

  test("a failed save returns the switch to its saved state and offers Retry; Space toggles it", async () => {
    const { user } = await seedListener();
    const cookie = await sessionCookie(user.id);
    vi.mocked(toast).mockClear();
    renderOwnerProfile(user.username, cookie, { failSave: true });

    // Both Listening copies (phone row and rail) carry the switch.
    await screen.findByRole("region", { name: "Top artists" }, { timeout: 5000 });
    expect(
      screen.getAllByRole("switch", { name: "Show listening totals to visitors" }),
    ).toHaveLength(2);

    const toggle = screen.getByRole("switch", { name: "Show most played to visitors" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    const loadsBefore = profileLoads;
    toggle.focus();
    await userEvent.keyboard(" ");
    // Space toggles it at once (optimistic), exposed as aria-checked.
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));

    await waitFor(() => expect(lastToast()?.variant).toBe("error"));
    // A failed save does not reload the page's data (offline, that reload would fail too).
    expect(profileLoads).toBe(loadsBefore);
    expect(lastToast().description).toMatch(/try again/i);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(await prisma.profilePrivacy.findUnique({ where: { userId: user.id } })).toBeNull();

    // Retry submits the same change again (and fails again here).
    lastToast().action?.props.onClick();
    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledTimes(2));
    expect(lastToast().variant).toBe("error");
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  test("the visitor preview shows the preview bar and no owner controls", async () => {
    const { user } = await seedListener();
    await prisma.profilePrivacy.create({ data: { userId: user.id, showRecentlyPlayed: false } });
    renderOwnerProfile(user.username, await sessionCookie(user.id), {
      search: "?as=visitor&period=month",
    });

    const bar = await screen.findByRole("region", { name: "Visitor preview" }, { timeout: 5000 });
    expect(bar).toHaveTextContent("This is how visitors see your profile.");
    expect(within(bar).getByRole("link", { name: "Back to your view" })).toHaveAttribute(
      "href",
      `/users/${user.username}?period=month`,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Most played" })).toBeInTheDocument();
    // Period links keep the preview.
    expect(screen.getByRole("link", { name: "All time" }).getAttribute("href")).toContain(
      "as=visitor",
    );
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recently played" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "This week" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit profile" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View as visitor" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View history" })).not.toBeInTheDocument();
    expect(screen.queryByText(/sections visible/)).not.toBeInTheDocument();
  });
});
