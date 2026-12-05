/**
 * @vitest-environment jsdom
 */
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const mockResolveCachedCoverUrl = vi.fn();
const mockProbeNetworkCover = vi.fn();
const mockUseOnlineStatus = vi.fn();

vi.mock("#app/features/offline-storage/cover-cache.client.ts", () => ({
  resolveCachedCoverUrl: (...args: unknown[]) => mockResolveCachedCoverUrl(...args),
  probeNetworkCover: (...args: unknown[]) => mockProbeNetworkCover(...args),
}));

vi.mock("#app/hooks/use-online-status.ts", () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

vi.mock("#app/utils/cover-image-url.ts", () => ({
  coverImageUrl: (key: string, size: number) => `https://cdn/${key}?s=${size}`,
}));

import { useOfflineCoverUrl } from "./use-offline-cover-url.ts";

describe("useOfflineCoverUrl", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("truly offline: falls back to null when the cache misses and the network is down", async () => {
    mockUseOnlineStatus.mockReturnValue(false);
    mockResolveCachedCoverUrl.mockRejectedValue(new Error("cache miss"));
    mockProbeNetworkCover.mockResolvedValue(false);

    const { result } = renderHook(() => useOfflineCoverUrl("covers/abc", 128));

    await waitFor(() => {
      expect(mockProbeNetworkCover).toHaveBeenCalledWith("https://cdn/covers/abc?s=128");
    });
    expect(result.current).toBeNull();
    expect(mockResolveCachedCoverUrl).toHaveBeenCalledWith("covers/abc");
  });

  test("truly offline: keeps the cached blob URL when the network probe fails", async () => {
    mockUseOnlineStatus.mockReturnValue(false);
    mockResolveCachedCoverUrl.mockResolvedValue("blob:offline-cover");
    mockProbeNetworkCover.mockResolvedValue(false);

    const { result } = renderHook(() => useOfflineCoverUrl("covers/abc", 128));

    await waitFor(() => {
      expect(mockProbeNetworkCover).toHaveBeenCalled();
    });
    expect(result.current).toBe("blob:offline-cover");
  });

  test("false offline: switches to the network URL once the probe answers", async () => {
    mockUseOnlineStatus.mockReturnValue(false);
    mockResolveCachedCoverUrl.mockResolvedValue(null);
    mockProbeNetworkCover.mockResolvedValue(true);

    const { result } = renderHook(() => useOfflineCoverUrl("covers/abc", 128));

    await waitFor(() => {
      expect(result.current).toBe("https://cdn/covers/abc?s=128");
    });
  });

  test("online: serves the network URL without touching the cache or probing", () => {
    mockUseOnlineStatus.mockReturnValue(true);

    const { result } = renderHook(() => useOfflineCoverUrl("covers/abc", 128));

    expect(result.current).toBe("https://cdn/covers/abc?s=128");
    expect(mockResolveCachedCoverUrl).not.toHaveBeenCalled();
    expect(mockProbeNetworkCover).not.toHaveBeenCalled();
  });
});
