import { useEffect, useState } from "react";
import { getOfflineStorage } from "#app/features/offline-storage/offline-storage.client.ts";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";

/**
 * True when the device is offline and the track has no audio on the device (neither a pinned
 * download nor a queue-cached copy). Track rows dim to 50% and say "Not available offline."
 * on tap. Storage is only read while offline, so online lists pay nothing for this.
 * Routing policies and download behaviour are not touched (ADR 013).
 */
export function useOfflineRowUnavailable(trackId: string): boolean {
  const isOnline = useOnlineStatus();
  const [hasAudioOnDevice, setHasAudioOnDevice] = useState<boolean | null>(null);

  useEffect(() => {
    if (isOnline) {
      setHasAudioOnDevice(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const hasTrack = await getOfflineStorage().hasTrack(trackId);
        if (!cancelled) setHasAudioOnDevice(hasTrack);
      } catch {
        if (!cancelled) setHasAudioOnDevice(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnline, trackId]);

  return !isOnline && hasAudioOnDevice === false;
}
