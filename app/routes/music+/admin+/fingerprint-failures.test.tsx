/**
 * @vitest-environment jsdom
 *
 * Unit tests for the fingerprint-failures admin page.
 * Pattern follows audio-queue.test.tsx / duplicates page style.
 */
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, createRoutesStub, RouterProvider } from "react-router";
import { parseString } from "set-cookie-parser";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { loader as rootLoader } from "#app/root.tsx";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { consoleError } from "#tests/setup/setup-test-env.ts";
import {
  default as FingerprintFailuresRoute,
  loader,
  ErrorBoundary,
} from "./fingerprint-failures.tsx";
import { type FingerprintFailuresLoaderData } from "#app/features/admin/fingerprint-failures.server.ts";

async function createAdminSession() {
  const user = await prisma.user.create({
    select: { id: true, username: true, name: true },
    data: {
      ...createUser(),
      roles: {
        connectOrCreate: {
          where: { name: "admin" },
          create: { name: "admin" },
        },
      },
    },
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
  return new URLSearchParams({
    [parsedCookie.name]: parsedCookie.value,
  }).toString();
}

const emptyLoaderData: FingerprintFailuresLoaderData = {
  stats: {
    total: 0,
    withContentHash: 0,
    withAudioFingerprint: 0,
    fingerprintFailed: 0,
    unprocessed: 0,
    healthyPercent: 0,
  },
  failures: [],
  filters: { format: "all", service: "all", size: "all" },
  availableFormats: [],
  availableServices: [{ name: "local", displayName: "Local upload" }],
  page: 1,
  pageSize: 25,
  totalPages: 1,
  totalFailures: 0,
};

// The page reads in-process; any outbound fetch is a regression and must fail loudly.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("unexpected fetch");
    }) as unknown as typeof fetch,
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
});

/** One audio file with a content hash but no fingerprint: a fingerprint failure. */
async function createFingerprintFailure(format: string) {
  const service = await prisma.service.upsert({
    where: { name: "local" },
    update: {},
    create: { name: "local", displayName: "Local Upload", baseUrl: "", isActive: true },
  });
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const track = await prisma.track.create({
    data: {
      title: `Failure ${format} ${suffix}`,
      externalId: `ext-${suffix}`,
      service: { connect: { id: service.id } },
      artist: { create: { name: "Meryl", normalizedName: `meryl-${suffix}` } },
    },
  });
  return prisma.trackAudioFile.create({
    data: {
      trackId: track.id,
      objectKey: `audio/test/${track.id}.${format}`,
      contentHash: `hash-${suffix}`,
      format,
      fileSize: 1024,
      serviceId: service.id,
    },
  });
}

test("track title and View open the library track page", async () => {
  const failureRow: FingerprintFailuresLoaderData["failures"][number] = {
    id: "audio-file-1",
    trackId: "track-lovestory",
    title: "Lovestory",
    artist: "Meryl",
    objectKey: "audio/tracks/local/track-lovestory.flac",
    fileName: "lovestory.flac",
    format: "flac",
    mimeType: "audio/flac",
    fileSize: 1024,
    uploadedAt: "2026-01-01T00:00:00.000Z",
    serviceId: null,
    serviceName: "local",
    contentHash: "abc",
    audioFingerprint: null,
  };

  const router = createMemoryRouter(
    [
      {
        path: "/music/admin/fingerprint-failures",
        element: (
          <FingerprintFailuresRoute
            loaderData={{
              ...emptyLoaderData,
              failures: [failureRow],
              totalFailures: 1,
              stats: {
                ...emptyLoaderData.stats,
                total: 1,
                fingerprintFailed: 1,
              },
            }}
            params={{}}
            matches={[] as never}
          />
        ),
      },
    ],
    { initialEntries: ["/music/admin/fingerprint-failures"] },
  );

  render(<RouterProvider router={router} />);

  expect(await screen.findByRole("link", { name: "Lovestory" })).toHaveAttribute(
    "href",
    "/library/track-lovestory",
  );
  expect(screen.getByRole("link", { name: "View" })).toHaveAttribute(
    "href",
    "/library/track-lovestory",
  );
  expect(screen.queryByRole("columnheader", { name: "Audio ID" })).not.toBeInTheDocument();
  expect(screen.queryByText(/audio-file/)).not.toBeInTheDocument();
});

test("The fingerprint-failures admin page renders heading and stats", async () => {
  const cookieHeader = await createAdminSession();

  const App = createRoutesStub([
    {
      id: "root",
      path: "/",
      loader: async (args) => {
        args.request.headers.set("cookie", cookieHeader);
        return rootLoader({ ...args, context: args.context });
      },
      HydrateFallback: () => <div>Loading...</div>,
      children: [
        {
          path: "music/admin/fingerprint-failures",
          Component: FingerprintFailuresRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/music/admin/fingerprint-failures"]} />);

  await screen.findByRole(
    "heading",
    { level: 1, name: /fingerprint failures/i },
    { timeout: 5000 },
  );
  await screen.findByText(/total audio files/i, {}, { timeout: 5000 });
  expect(screen.getByText(/with content hash/i)).toBeTruthy();
  expect(screen.getByText(/with fingerprint/i)).toBeTruthy();
  expect(screen.getByText(/fingerprint failed/i)).toBeTruthy();
  expect(screen.getByText(/unprocessed/i)).toBeTruthy();
  expect(screen.getByText(/% healthy/i)).toBeTruthy();
});

test("The fingerprint-failures admin page shows empty state", async () => {
  await prisma.trackAudioFile.deleteMany();
  const cookieHeader = await createAdminSession();

  const App = createRoutesStub([
    {
      id: "root",
      path: "/",
      loader: async (args) => {
        args.request.headers.set("cookie", cookieHeader);
        return rootLoader({ ...args, context: args.context });
      },
      HydrateFallback: () => <div>Loading...</div>,
      children: [
        {
          path: "music/admin/fingerprint-failures",
          Component: FingerprintFailuresRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/music/admin/fingerprint-failures"]} />);

  await screen.findByText(/no fingerprint failures/i, {}, { timeout: 5000 });
});

test("Non-admin users get 403 error", async () => {
  consoleError.mockImplementation(() => {});

  const user = await prisma.user.create({
    select: { id: true, username: true, name: true },
    data: createUser(),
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
        args.request.headers.set("cookie", cookieHeader);
        return rootLoader({ ...args, context: args.context });
      },
      HydrateFallback: () => <div>Loading...</div>,
      children: [
        {
          path: "music/admin/fingerprint-failures",
          Component: FingerprintFailuresRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/music/admin/fingerprint-failures"]} />);

  await screen.findByText(/you must be an admin/i, {}, { timeout: 5000 });
});

// #783: the page used to fetch its own API over HTTP (to SITE_URL) and parse the
// body as JSON. A failed request or a non-JSON answer became an unexpected error.
test.each([
  [
    "the internal request is rejected",
    async () => {
      throw new TypeError("fetch failed");
    },
  ],
  [
    "the internal request answers with HTML",
    async () => new Response("<!doctype html><html></html>", { status: 200 }),
  ],
])("fingerprint-failures page loads its data and filters when %s", async (_label, impl) => {
  await prisma.trackAudioFile.deleteMany();
  const flac = await createFingerprintFailure("flac");
  const mp3 = await createFingerprintFailure("mp3");
  const cookieHeader = await createAdminSession();
  const fetchMock = vi.fn(impl);
  vi.stubGlobal("fetch", fetchMock);

  const load = (search: string) => {
    const request = new Request(`http://localhost/music/admin/fingerprint-failures${search}`, {
      headers: { cookie: cookieHeader },
    });
    return loader({ request, url: new URL(request.url) } as never);
  };

  const all = await load("");
  expect(all.stats).toMatchObject({ total: 2, withContentHash: 2, fingerprintFailed: 2 });
  expect(all.failures.map((f) => f.id).sort()).toEqual([flac.id, mp3.id].sort());
  expect(all.availableFormats).toEqual(["flac", "mp3"]);

  const flacOnly = await load("?format=flac&service=local&size=small");
  expect(flacOnly.filters).toEqual({ format: "flac", service: "local", size: "small" });
  expect(flacOnly.failures.map((f) => f.id)).toEqual([flac.id]);
  expect(flacOnly.totalFailures).toBe(1);

  const pageTwo = await load("?pageSize=1&page=2");
  expect(pageTwo.page).toBe(2);
  expect(pageTwo.totalPages).toBe(2);
  expect(pageTwo.failures).toHaveLength(1);

  expect(fetchMock).not.toHaveBeenCalled();
});
