/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { Toaster } from "#app/components/ui/toaster.tsx";
import { resetToastsForTests } from "#app/components/ui/use-toast.ts";
import { addTrackToPlaylistWithToast } from "./add-to-playlist.client.tsx";

// jsdom lacks the pointer-capture API Radix Toast uses for swipe handling.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};

afterEach(() => {
  resetToastsForTests();
  vi.unstubAllGlobals();
});

const request = { trackId: "t1", playlistId: "p1", playlistTitle: "Road trip" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

test("add outcomes: added, already in, and a failure that Retry repeats", async () => {
  const user = userEvent.setup();
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<Toaster />);

  // Added: check-pop toast announced as a status, server told not to flash its own toast.
  fetchMock.mockResolvedValueOnce(jsonResponse({ status: "success" }));
  const onAdded = vi.fn();
  await act(() => addTrackToPlaylistWithToast({ ...request, onAdded }));
  await screen.findByText('Added to "Road trip".');
  const toastEl = screen.getByTestId("toast");
  // Radix announces every toast through a role="status" live region.
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent('Added to "Road trip".'),
  );
  expect(toastEl).toHaveClass("toast-confirm");
  expect(onAdded).toHaveBeenCalledTimes(1);
  const body = fetchMock.mock.calls[0]![1].body as FormData;
  expect(body.get("silent")).toBe("true");
  expect(body.get("forceDuplicate")).toBe("false");

  // Already in: no duplicate added, no Retry.
  fetchMock.mockResolvedValueOnce(jsonResponse({ status: "duplicate" }));
  const duplicate = await act(() => addTrackToPlaylistWithToast({ ...request, onAdded }));
  expect(duplicate).toBe("duplicate");
  await screen.findByText('Already in "Road trip".');
  expect(onAdded).toHaveBeenCalledTimes(1);

  // Offline: toast with Retry, which repeats the add and succeeds.
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await act(() => addTrackToPlaylistWithToast(request));
  await screen.findByText("Couldn't add it. Try again.");
  fetchMock.mockResolvedValueOnce(jsonResponse({ status: "success" }));
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  await screen.findByText('Added to "Road trip".');

  // Server error is treated like offline.
  fetchMock.mockResolvedValueOnce(jsonResponse({ status: "error" }, 500));
  const failed = await act(() => addTrackToPlaylistWithToast(request));
  expect(failed).toBe("failed");
  await screen.findByText("Couldn't add it. Try again.");
});
