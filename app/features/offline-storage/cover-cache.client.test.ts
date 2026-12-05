/**
 * @vitest-environment jsdom
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

type CoverCacheModule = typeof import("./cover-cache.client.ts");

const MB = 1024 * 1024;
const fetchMock = vi.fn();
let estimate: { usage: number; quota: number };
let coverCache: CoverCacheModule;
let keySeq = 0;
const originalStorage = Object.getOwnPropertyDescriptor(navigator, "storage");

function nextKey() {
  keySeq += 1;
  return `images/tracks/track-${keySeq}/cover.jpg`;
}

function coverResponse(bytes = [1, 2, 3]) {
  return new Response(new Uint8Array(bytes), { status: 200 });
}

beforeEach(async () => {
  // Fresh module state (session dedupe set, probe backoff) for every test.
  vi.resetModules();
  coverCache = await import("./cover-cache.client.ts");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  estimate = { usage: 0, quota: 1000 * MB };
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: { estimate: () => Promise.resolve(estimate) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (originalStorage) Object.defineProperty(navigator, "storage", originalStorage);
  else delete (navigator as { storage?: unknown }).storage;
});

describe("cacheCoverInBackground", () => {
  test("caches the canonical-size cover once, then skips covers already cached", async () => {
    const key = nextKey();
    fetchMock.mockImplementation(() => Promise.resolve(coverResponse([7, 8, 9])));

    await Promise.all([
      coverCache.cacheCoverInBackground(key),
      coverCache.cacheCoverInBackground(key),
    ]);
    await coverCache.cacheCoverInBackground(key);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toContain("w=80");
    const blob = await coverCache.readCachedCoverBlob(key);
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(new Uint8Array([7, 8, 9]));

    // A new session (fresh module) finds the cover in IndexedDB and does not refetch.
    vi.resetModules();
    const nextSession: CoverCacheModule = await import("./cover-cache.client.ts");
    await nextSession.cacheCoverInBackground(key);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("skips fetch and write when free storage is below the headroom", async () => {
    const key = nextKey();
    estimate = { usage: 980 * MB, quota: 1000 * MB };
    fetchMock.mockImplementation(() => Promise.resolve(coverResponse()));

    await coverCache.cacheCoverInBackground(key);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await coverCache.readCachedCoverBlob(key)).toBeNull();

    // Once space frees up, a later render caches it.
    estimate = { usage: 0, quota: 1000 * MB };
    await coverCache.cacheCoverInBackground(key);
    expect(await coverCache.readCachedCoverBlob(key)).not.toBeNull();
  });

  test("swallows fetch failures and bad responses, leaving the cover retryable", async () => {
    const key = nextKey();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(coverCache.cacheCoverInBackground(key)).resolves.toBeUndefined();

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(coverCache.cacheCoverInBackground(key)).resolves.toBeUndefined();
    expect(await coverCache.readCachedCoverBlob(key)).toBeNull();

    fetchMock.mockResolvedValueOnce(coverResponse());
    await coverCache.cacheCoverInBackground(key);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(await coverCache.readCachedCoverBlob(key)).not.toBeNull();
  });
});

describe("probeNetworkCover", () => {
  test("reports reachability and backs off after a network failure", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    fetchMock.mockResolvedValueOnce(coverResponse());
    expect(await coverCache.probeNetworkCover("/resources/images?src=a")).toBe(true);

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await coverCache.probeNetworkCover("/resources/images?src=b")).toBe(false);

    // During the backoff, probes resolve false without fetching.
    fetchMock.mockResolvedValue(coverResponse());
    expect(await coverCache.probeNetworkCover("/resources/images?src=c")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.setSystemTime(new Date("2026-01-01T00:00:16Z"));
    expect(await coverCache.probeNetworkCover("/resources/images?src=c")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("concurrent probes while the network is down share a single fetch", async () => {
    let failFetch!: (error: Error) => void;
    fetchMock.mockImplementation(
      () =>
        new Promise((_, reject) => {
          failFetch = reject;
        }),
    );

    const probes = [1, 2, 3, 4].map((n) =>
      coverCache.probeNetworkCover(`/resources/images?src=${n}`),
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    failFetch(new TypeError("Failed to fetch"));

    expect(await Promise.all(probes)).toEqual([false, false, false, false]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
