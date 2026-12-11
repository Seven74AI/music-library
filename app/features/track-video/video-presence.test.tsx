/** @vitest-environment jsdom */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  invalidateTrackVideoPresence,
  markTrackVideoRemoved,
  recheckTrackVideoPresence,
  useTrackVideoPresence,
  useTrackVideoRemovedSignal,
} from "./video-presence.ts";

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
}

afterEach(() => {
  vi.unstubAllGlobals();
  setOnline(true);
});

let seq = 0;
const freshId = () => `presence-hook-${++seq}`;

test("presence is asked once per track and shared, failures are retried on the next mount, offline asks nothing", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("broken")) throw new TypeError("network");
    return Response.json({ hasVideo: url.includes("yes") });
  });
  vi.stubGlobal("fetch", fetchMock);

  // No track: no request.
  renderHook(() => useTrackVideoPresence(null));
  expect(fetchMock).not.toHaveBeenCalled();

  const yes = `yes-${freshId()}`;
  const a = renderHook(() => useTrackVideoPresence(yes));
  const b = renderHook(() => useTrackVideoPresence(yes));
  expect(a.result.current).toMatchObject({ hasVideo: false, known: false });
  await waitFor(() => expect(a.result.current).toMatchObject({ hasVideo: true, known: true }));
  expect(b.result.current.hasVideo).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]![0]).toBe(
    `/resources/track-video-presence?trackId=${encodeURIComponent(yes)}`,
  );

  // Memoized for the session.
  renderHook(() => useTrackVideoPresence(yes));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Invalidation asks again.
  act(() => invalidateTrackVideoPresence(yes));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

  // A failure reads as "no video" and is not remembered.
  const broken = `broken-${freshId()}`;
  const failed = renderHook(() => useTrackVideoPresence(broken));
  await waitFor(() => expect(failed.result.current.known).toBe(true));
  expect(failed.result.current.hasVideo).toBe(false);
  const callsAfterFailure = fetchMock.mock.calls.length;
  failed.unmount();
  renderHook(() => useTrackVideoPresence(broken));
  await waitFor(() => expect(fetchMock.mock.calls.length).toBe(callsAfterFailure + 1));

  // Offline: no request, and no video even for a track known to have one.
  setOnline(false);
  const before = fetchMock.mock.calls.length;
  const offline = renderHook(() => useTrackVideoPresence(`yes-${freshId()}`));
  const offlineKnown = renderHook(() => useTrackVideoPresence(yes));
  expect(offline.result.current).toMatchObject({ hasVideo: false, known: true });
  expect(offlineKnown.result.current.hasVideo).toBe(false);
  await act(async () => {});
  expect(fetchMock.mock.calls.length).toBe(before);
});

test("a recheck answers without a flicker, updates mounted hooks, and is unknown offline or on failure", async () => {
  let answer: boolean | "fail" = true;
  const fetchMock = vi.fn(async () => {
    if (answer === "fail") throw new TypeError("network");
    return Response.json({ hasVideo: answer });
  });
  vi.stubGlobal("fetch", fetchMock);
  const id = `yes-${freshId()}`;
  const hook = renderHook(() => useTrackVideoPresence(id));
  const signal = renderHook(() => useTrackVideoRemovedSignal(id));
  await waitFor(() => expect(hook.result.current.hasVideo).toBe(true));

  answer = false;
  let pending!: Promise<boolean | null>;
  act(() => {
    pending = recheckTrackVideoPresence(id);
  });
  // The old answer stands while the recheck runs.
  expect(hook.result.current.hasVideo).toBe(true);
  await act(async () => {
    expect(await pending).toBe(false);
  });
  expect(hook.result.current).toMatchObject({ hasVideo: false, known: true });

  answer = "fail";
  expect(await recheckTrackVideoPresence(id)).toBeNull();
  setOnline(false);
  const calls = fetchMock.mock.calls.length;
  expect(await recheckTrackVideoPresence(id)).toBeNull();
  expect(fetchMock.mock.calls.length).toBe(calls);

  expect(signal.result.current).toBe(0);
  act(() => markTrackVideoRemoved(id));
  expect(signal.result.current).toBe(1);
});
