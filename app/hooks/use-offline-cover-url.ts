import { useEffect, useState } from "react";
import {
  probeNetworkCover,
  resolveCachedCoverUrl,
} from "#app/features/offline-storage/cover-cache.client.ts";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";
import { coverImageUrl } from "#app/utils/cover-image-url.ts";

export function useOfflineCoverUrl(objectKey: string | null | undefined, pixelSize: number) {
  const isOnline = useOnlineStatus();
  const [url, setUrl] = useState<string | null>(
    objectKey && isOnline ? coverImageUrl(objectKey, pixelSize) : null,
  );

  useEffect(() => {
    if (!objectKey) {
      setUrl(null);
      return;
    }

    if (isOnline) {
      setUrl(coverImageUrl(objectKey, pixelSize));
      return;
    }

    // Offline: show the cached cover, then try the network once in case
    // `navigator.onLine` is falsely false; if it answers, serve the network cover.
    let cancelled = false;
    const networkUrl = coverImageUrl(objectKey, pixelSize);
    void resolveCachedCoverUrl(objectKey)
      .then((cachedUrl) => {
        if (!cancelled) setUrl(cachedUrl);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      })
      .then(() => (cancelled ? false : probeNetworkCover(networkUrl)))
      .then((reachable) => {
        // TrackThumbnail caches the cover once this network URL loads.
        if (reachable && !cancelled) setUrl(networkUrl);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [objectKey, isOnline, pixelSize]);

  return url;
}
