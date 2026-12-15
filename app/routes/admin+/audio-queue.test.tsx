/**
 * @vitest-environment jsdom
 *
 * Unit tests for the audio-queue admin page.
 * Pattern follows youtube-cookies.test.tsx.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { parseString } from "set-cookie-parser";
import { test, expect } from "vitest";
import { OFFLINE_ADMIN_AUDIO_QUEUE } from "#app/features/offline-app/offline-stubs.client.ts";
import { loader as rootLoader } from "#app/root.tsx";
import { getSessionExpirationDate, sessionKey } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { authSessionStorage } from "#app/utils/session.server.ts";
import { createUser } from "#tests/db-utils.ts";
import { consoleError } from "#tests/setup/setup-test-env.ts";
import { default as AudioQueueRoute, action, loader, ErrorBoundary } from "./audio-queue.tsx";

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

test("The audio-queue admin page renders all three sections", async () => {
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue"]} />);

  await screen.findByRole("heading", { level: 1, name: /audio archive queue/i }, { timeout: 5000 });
  await screen.findByRole("heading", { level: 2, name: /worker control/i }, { timeout: 5000 });
  await screen.findByRole("heading", { level: 2, name: /track queue/i }, { timeout: 5000 });
  expect(screen.getByText(/sorted by: created, newest first/i)).toBeInTheDocument();
  expect(screen.getByRole("columnheader", { name: /created/i })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
});

test("The audio-queue admin page shows queue statistics", async () => {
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue"]} />);

  // Stats cards should be visible. Some labels (Pending, Processing, etc.)
  // also appear as filter buttons, so use getAllByText and check count >= 1.
  await screen.findByText(/success rate/i, {}, { timeout: 5000 });
  expect(screen.getAllByText(/pending/i).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/processing/i).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/completed/i).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/failed/i).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/total/i).length).toBeGreaterThanOrEqual(1);
});

test("The audio-queue admin page shows worker status", async () => {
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue"]} />);

  await screen.findByText(/running/i, {}, { timeout: 5000 });
  await screen.findByText(/currently processing/i, {}, { timeout: 5000 });
  await screen.findByText(/last queue run/i, {}, { timeout: 5000 });
  await screen.findByText(/last state change/i, {}, { timeout: 5000 });
});

test("The audio-queue admin page has filter buttons", async () => {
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue"]} />);

  const buttons = await screen.findAllByRole("button", {}, { timeout: 5000 });
  const buttonTexts = buttons.map((b) => b.textContent?.trim());
  expect(buttonTexts.some((t) => t?.toLowerCase() === "all")).toBeTruthy();
  expect(buttonTexts.some((t) => t?.toLowerCase() === "pending")).toBeTruthy();
  expect(buttonTexts.some((t) => t?.toLowerCase() === "processing")).toBeTruthy();
  expect(buttonTexts.some((t) => t?.toLowerCase() === "completed")).toBeTruthy();
  expect(buttonTexts.some((t) => t?.toLowerCase() === "failed")).toBeTruthy();
});

test("Non-admin users get 403 error", async () => {
  // Suppress console.error for expected 403 error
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue"]} />);

  await screen.findByText(/you must be an admin/i, {}, { timeout: 5000 });
});

const createdArtistIds: string[] = [];

async function createQueuedTrack(
  status: "failed" | "completed" | "processing" | "pending",
  overrides: { priority?: boolean; createdAt?: Date; lastAttemptAt?: Date | null } = {},
) {
  const service = await prisma.service.upsert({
    where: { name: "audio-queue-test" },
    update: {},
    create: {
      name: "audio-queue-test",
      displayName: "Audio Queue Test",
      baseUrl: "http://localhost",
      isActive: true,
    },
  });
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const artist = await prisma.artist.create({
    data: { name: "Queue Artist", normalizedName: `queue-artist-${suffix}` },
  });
  createdArtistIds.push(artist.id);
  const track = await prisma.track.create({
    data: {
      title: `Queued ${status} ${suffix}`,
      artistId: artist.id,
      serviceId: service.id,
      externalId: `audio-queue-${suffix}`,
    },
  });
  const job = await prisma.archiveJob.create({
    data: {
      trackId: track.id,
      status,
      priority: overrides.priority ?? false,
      createdAt: overrides.createdAt,
      lastAttemptAt: overrides.lastAttemptAt,
      retryCount: 4,
      errorHistory: JSON.stringify([
        { category: "UNKNOWN", message: "boom", timestamp: "2026-01-01T00:00:00.000Z" },
      ]),
    },
  });
  return job;
}

async function cleanupQueuedTracks() {
  if (createdArtistIds.length === 0) return;
  await prisma.artist.deleteMany({ where: { id: { in: createdArtistIds } } });
  createdArtistIds.length = 0;
}

test("Retry all is hidden when no jobs have failed", async () => {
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue"]} />);

  await screen.findByRole("heading", { level: 1, name: /audio archive queue/i }, { timeout: 5000 });
  expect(screen.queryByRole("button", { name: /retry all/i })).not.toBeInTheDocument();
});

test("Retry all requeues every failed job in one request", async () => {
  const failed = await createQueuedTrack("failed");
  const completed = await createQueuedTrack("completed");
  const processing = await createQueuedTrack("processing");

  try {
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
            path: "admin/audio-queue",
            Component: AudioQueueRoute,
            ErrorBoundary,
            loader: async (args) => {
              args.request.headers.set("cookie", cookieHeader);
              return loader({ ...args, context: args.context });
            },
          },
        ],
      },
    ]);

    render(<App initialEntries={["/admin/audio-queue"]} />);

    const retryAll = await screen.findByRole(
      "button",
      { name: /retry all \(\d+\)/i },
      { timeout: 5000 },
    );
    expect(retryAll).toHaveAttribute("name", "intent");
    expect(retryAll).toHaveAttribute("value", "retry-all-failed");

    const formData = new FormData();
    formData.set("intent", "retry-all-failed");
    const request = new Request("http://localhost/admin/audio-queue", {
      method: "POST",
      headers: { cookie: cookieHeader },
      body: formData,
    });
    const result = await action({
      request,
      params: {},
      context: {} as never,
    } as never);
    const payload = result && typeof result === "object" && "data" in result ? result.data : result;
    const body = payload as { success: boolean; action: string; count: number };
    expect(body.success).toBe(true);
    expect(body.action).toBe("retry-all-failed");
    expect(body.count).toBeGreaterThanOrEqual(1);

    const retried = await prisma.archiveJob.findUniqueOrThrow({ where: { id: failed.id } });
    expect(retried.status).toBe("pending");
    expect(retried.priority).toBe(true);
    expect(retried.retryCount).toBe(0);
    expect(retried.errorHistory).toBe("[]");

    const stillCompleted = await prisma.archiveJob.findUniqueOrThrow({
      where: { id: completed.id },
    });
    expect(stillCompleted.status).toBe("completed");
    expect(stillCompleted.retryCount).toBe(4);

    const stillProcessing = await prisma.archiveJob.findUniqueOrThrow({
      where: { id: processing.id },
    });
    expect(stillProcessing.status).toBe("processing");
    expect(stillProcessing.retryCount).toBe(4);
  } finally {
    await cleanupQueuedTracks();
  }
}, 20_000);

async function runAdminAction(cookieHeader: string, formData: FormData) {
  const request = new Request("http://localhost/admin/audio-queue", {
    method: "POST",
    headers: { cookie: cookieHeader },
    body: formData,
  });
  const result = (await action({
    request,
    params: {},
    context: {} as never,
  } as never)) as { data: unknown; init?: { status?: number } };
  return { data: result.data, status: result.init?.status ?? 200 };
}

test("long-break rejects a non-numeric durationMs", async () => {
  const cookieHeader = await createAdminSession();

  const formData = new FormData();
  formData.set("intent", "long-break");
  formData.set("durationMs", "not-a-number");

  const result = await runAdminAction(cookieHeader, formData);

  expect(result.status).toBe(400);
  expect(result.data).toMatchObject({ success: false });
});

test("long-break rejects a negative durationMs", async () => {
  const cookieHeader = await createAdminSession();

  const formData = new FormData();
  formData.set("intent", "long-break");
  formData.set("durationMs", "-1000");

  const result = await runAdminAction(cookieHeader, formData);

  expect(result.status).toBe(400);
  expect(result.data).toMatchObject({ success: false });
});

test("enqueue returns 404 for a nonexistent track", async () => {
  const cookieHeader = await createAdminSession();

  const formData = new FormData();
  formData.set("intent", "enqueue");
  formData.set("trackId", "nonexistent-track-id");

  const result = await runAdminAction(cookieHeader, formData);

  expect(result.status).toBe(404);
  expect(result.data).toMatchObject({ success: false, error: "Track not found" });
});

test("enqueue is idempotent when an ArchiveJob already exists", async () => {
  const job = await createQueuedTrack("pending");
  try {
    const cookieHeader = await createAdminSession();

    const formData = new FormData();
    formData.set("intent", "enqueue");
    formData.set("trackId", job.trackId);

    const result = await runAdminAction(cookieHeader, formData);

    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({ success: true, alreadyExists: true });

    const count = await prisma.archiveJob.count({ where: { trackId: job.trackId } });
    expect(count).toBe(1);
  } finally {
    await cleanupQueuedTracks();
  }
});

async function loadQueue(cookieHeader: string, search: string) {
  const url = new URL(`http://localhost/admin/audio-queue${search}`);
  const request = new Request(url, { headers: { cookie: cookieHeader } });
  return loader({ request, url, params: {}, context: {} as never } as never);
}

test("The track table orders by the chosen sort and keeps priority jobs first", async () => {
  const neverAttempted = await createQueuedTrack("failed", {
    createdAt: new Date("2099-01-01T00:00:00Z"),
    lastAttemptAt: null,
  });
  const attemptedLatest = await createQueuedTrack("failed", {
    createdAt: new Date("2099-01-02T00:00:00Z"),
    lastAttemptAt: new Date("2099-02-01T00:00:00Z"),
  });
  const createdNewest = await createQueuedTrack("failed", {
    createdAt: new Date("2099-01-03T00:00:00Z"),
    lastAttemptAt: new Date("2099-01-15T00:00:00Z"),
  });
  const priorityOldest = await createQueuedTrack("pending", {
    priority: true,
    createdAt: new Date("2000-01-01T00:00:00Z"),
    lastAttemptAt: null,
  });
  const ours = new Set(
    [neverAttempted, attemptedLatest, createdNewest, priorityOldest].map((j) => j.id),
  );

  try {
    const cookieHeader = await createAdminSession();
    const orderFor = async (search: string) => {
      const result = await loadQueue(cookieHeader, search);
      return {
        sort: result.sort,
        ids: result.jobs.filter((j) => ours.has(j.id)).map((j) => j.id),
      };
    };

    const byDefault = await orderFor("");
    expect(byDefault.sort).toBe("created-desc");
    expect(byDefault.ids).toEqual([
      priorityOldest.id,
      createdNewest.id,
      attemptedLatest.id,
      neverAttempted.id,
    ]);

    const oldestFirst = await orderFor("?sort=created-asc");
    expect(oldestFirst.ids).toEqual([
      priorityOldest.id,
      neverAttempted.id,
      attemptedLatest.id,
      createdNewest.id,
    ]);

    const latestAttemptFirst = await orderFor("?sort=attempt-desc");
    expect(latestAttemptFirst.ids).toEqual([
      priorityOldest.id,
      attemptedLatest.id,
      createdNewest.id,
      neverAttempted.id,
    ]);

    const earliestAttemptFirst = await orderFor("?sort=attempt-asc");
    expect(earliestAttemptFirst.ids).toEqual([
      priorityOldest.id,
      createdNewest.id,
      attemptedLatest.id,
      neverAttempted.id,
    ]);

    const bogus = await orderFor("?sort=bogus");
    expect(bogus).toEqual(byDefault);

    const combined = await loadQueue(cookieHeader, "?status=failed&sort=created-asc");
    expect(combined.filter).toBe("failed");
    expect(combined.sort).toBe("created-asc");
    expect(combined.jobs.filter((j) => ours.has(j.id)).map((j) => j.id)).toEqual([
      neverAttempted.id,
      attemptedLatest.id,
      createdNewest.id,
    ]);
  } finally {
    await cleanupQueuedTracks();
  }
}, 20_000);

test("The track table states its order and keeps sort and status across controls", async () => {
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: async (args) => {
            args.request.headers.set("cookie", cookieHeader);
            return loader({ ...args, context: args.context });
          },
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue?status=failed&sort=created-asc"]} />);

  await screen.findByText(/sorted by: created, oldest first/i, {}, { timeout: 5000 });

  const createdHeader = screen.getByRole("columnheader", { name: /created/i });
  expect(createdHeader).toHaveAttribute("aria-sort", "ascending");
  // Toggling the active column back to newest first drops the default sort from the URL.
  expect(within(createdHeader).getByRole("link")).toHaveAttribute(
    "href",
    "/admin/audio-queue?status=failed",
  );

  const attemptHeader = screen.getByRole("columnheader", { name: /last attempt/i });
  expect(attemptHeader).not.toHaveAttribute("aria-sort");
  expect(within(attemptHeader).getByRole("link")).toHaveAttribute(
    "href",
    "/admin/audio-queue?status=failed&sort=attempt-desc",
  );

  for (const name of [/^all$/i, /^pending$/i, /^failed$/i]) {
    const form = screen.getByRole("button", { name }).closest("form")!;
    expect(form.querySelector('input[name="sort"]')).toHaveValue("created-asc");
  }
}, 20_000);

test("Sort is kept across pages and the default sort links to the bare route", async () => {
  // PAGE_SIZE is 20: 22 failed jobs gives a second page under status=failed.
  const seeded = [];
  for (let i = 0; i < 22; i++) {
    seeded.push(
      await createQueuedTrack("failed", {
        createdAt: new Date(Date.UTC(1990, 0, 1 + i)),
        lastAttemptAt: null,
      }),
    );
  }
  const ours = new Set(seeded.map((j) => j.id));

  try {
    const cookieHeader = await createAdminSession();

    const page1 = await loadQueue(cookieHeader, "?status=failed&sort=created-asc");
    const page2 = await loadQueue(cookieHeader, "?status=failed&page=2&sort=created-asc");
    expect(page2.page).toBe(2);
    expect(page2.filter).toBe("failed");
    expect(page2.sort).toBe("created-asc");
    const acrossPages = [...page1.jobs, ...page2.jobs]
      .filter((j) => ours.has(j.id))
      .map((j) => j.id);
    expect(acrossPages).toEqual(seeded.map((j) => j.id));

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
            path: "admin/audio-queue",
            Component: AudioQueueRoute,
            ErrorBoundary,
            loader: async (args) => {
              args.request.headers.set("cookie", cookieHeader);
              return loader({ ...args, context: args.context });
            },
          },
        ],
      },
    ]);

    render(<App initialEntries={["/admin/audio-queue?status=failed&page=2&sort=created-asc"]} />);
    await screen.findByText(/page 2 of/i, {}, { timeout: 5000 });
    for (const name of [/previous/i, /next/i]) {
      const form = screen.getByRole("button", { name }).closest("form")!;
      expect(form.querySelector('input[name="sort"]')).toHaveValue("created-asc");
      expect(form.querySelector('input[name="status"]')).toHaveValue("failed");
    }
    cleanup();

    render(<App initialEntries={["/admin/audio-queue?sort=created-asc"]} />);
    await screen.findByText(/sorted by: created, oldest first/i, {}, { timeout: 5000 });
    const createdHeader = screen.getByRole("columnheader", { name: /created/i });
    expect(within(createdHeader).getByRole("link")).toHaveAttribute("href", "/admin/audio-queue");
  } finally {
    await cleanupQueuedTracks();
  }
}, 30_000);

test("The audio-queue page renders the offline stub as an empty queue", async () => {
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
          path: "admin/audio-queue",
          Component: AudioQueueRoute,
          ErrorBoundary,
          loader: () => OFFLINE_ADMIN_AUDIO_QUEUE,
        },
      ],
    },
  ]);

  render(<App initialEntries={["/admin/audio-queue"]} />);

  await screen.findByRole("heading", { level: 2, name: /track queue/i }, { timeout: 5000 });
  expect(screen.getByText(/sorted by: created, newest first/i)).toBeInTheDocument();
});
