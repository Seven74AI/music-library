import { useCallback } from "react";
import { CoverArt } from "#app/components/cover-art.tsx";
import { cacheCoverInBackground } from "#app/features/offline-storage/cover-cache.client.ts";
import { useOfflineCoverUrl } from "#app/hooks/use-offline-cover-url.ts";
import { trackThumbnailPixelSizes } from "#app/utils/cover-image-url.ts";
import { type CoverRadius } from "#app/utils/generated-cover.ts";
import { cn } from "#app/utils/misc";

interface TrackThumbnailProps {
  /** Track title: seeds the generated cover shown when there is no artwork. */
  title: string;
  /** Track artist name: seeds the generated cover together with the title. */
  artist: string | null | undefined;
  coverImage: { objectKey: string } | null | undefined;
  thumbnailUrl?: string | null; // Placeholder thumbnail URL (e.g., from YouTube) when coverImage is not available
  alt?: string;
  size?: keyof typeof sizeClasses;
  /** Radius by size: list 8px (default), grid 10px, player 16px. */
  radius?: CoverRadius;
  /** Override proxy resize dimensions (defaults to 2x the display size for retina). */
  pixelSize?: number;
  /** Defaults to lazy for list rows; use eager for player-critical covers. */
  loading?: "lazy" | "eager";
  className?: string;
}

const sizeClasses = {
  xs: "h-8 w-8",
  sm: "h-10 w-10",
  md: "h-12 w-12",
  lg: "h-14 w-14",
};

/**
 * Reusable track thumbnail: a generated cover (title + artist) with real artwork fading in over it
 *
 * @param coverImage - The track's cover image object (null/undefined shows the generated cover)
 * @param alt - Alt text for the image
 * @param size - Size variant (xs, sm, md, lg)
 * @param className - Additional CSS classes
 */
export function TrackThumbnail({
  title,
  artist,
  coverImage,
  thumbnailUrl,
  alt = "Track cover",
  size = "md",
  radius = "list",
  pixelSize,
  loading = "lazy",
  className,
}: TrackThumbnailProps) {
  const requestedPixels = pixelSize ?? trackThumbnailPixelSizes[size];
  const objectKey = coverImage?.objectKey;
  const offlineCoverUrl = useOfflineCoverUrl(objectKey, requestedPixels);

  // Cache the real artwork for offline once it loads from the network (not the
  // YouTube thumbnail fallback, and not a blob URL already served from the cache).
  // Triggered on load so lazy, off-screen rows do not fetch.
  const isNetworkCover = Boolean(
    objectKey && offlineCoverUrl && !offlineCoverUrl.startsWith("blob:"),
  );
  const cacheLoadedCover = useCallback(() => {
    if (objectKey) void cacheCoverInBackground(objectKey);
  }, [objectKey]);
  const handleLoad = isNetworkCover ? cacheLoadedCover : undefined;

  return (
    <CoverArt
      seed={{ title, artist: artist ?? "" }}
      src={offlineCoverUrl ?? (thumbnailUrl || null)}
      alt={alt}
      radius={radius}
      loading={loading}
      onLoad={handleLoad}
      className={cn(sizeClasses[size], className)}
    />
  );
}
