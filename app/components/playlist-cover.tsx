import { FadeInImage, GeneratedCoverImage } from "#app/components/cover-art.tsx";
import { coverImageUrl, playlistCoverPixelSizes } from "#app/utils/cover-image-url.ts";
import { type CoverRadius } from "#app/utils/generated-cover.ts";
import { cn } from "#app/utils/misc.tsx";

interface PlaylistCoverTrack {
  id: string;
  coverImage: { objectKey: string } | null;
}

interface PlaylistCoverProps {
  /** Playlist title: seeds the generated cover (playlists are keyed on title only). */
  title: string;
  tracks: PlaylistCoverTrack[];
  size?: "sm" | "md" | "lg";
  /** Radius by size: list 8px, grid 10px, player 16px. Defaults to list for `sm`, grid otherwise. */
  radius?: CoverRadius;
  className?: string;
}

const sizeClasses = {
  sm: "h-16 w-16",
  md: "h-24 w-24",
  lg: "h-32 w-32",
};

const defaultRadius = { sm: "list", md: "grid", lg: "grid" } as const;

const radiusClasses: Record<CoverRadius, string> = {
  list: "rounded-[8px]",
  grid: "rounded-[10px]",
  player: "rounded-[16px]",
};

/**
 * Playlist cover: the generated cover (keyed on title) always sits underneath, and the
 * track artwork mosaic fades in over it.
 */
export function PlaylistCover({
  title,
  tracks,
  size = "md",
  radius,
  className,
}: PlaylistCoverProps) {
  const requestedPixels = playlistCoverPixelSizes[size];
  const thumbnails = tracks
    .filter((track) => track.coverImage?.objectKey)
    .slice(0, 4)
    .map((track) => ({
      id: track.id,
      url: coverImageUrl(track.coverImage!.objectKey, requestedPixels),
    }));

  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden",
        radiusClasses[radius ?? defaultRadius[size]],
        sizeClasses[size],
        className,
      )}
    >
      <GeneratedCoverImage seed={{ title }} />
      {thumbnails.length > 0 ? (
        <div className="absolute inset-0 grid grid-cols-2 gap-0.5">
          {thumbnails.map((thumbnail, index) => (
            <div
              key={thumbnail.id}
              className={cn(
                "relative",
                thumbnails.length === 1 && "col-span-2 row-span-2",
                // For 3 thumbnails, make the first one span 2 rows
                thumbnails.length === 3 && index === 0 && "row-span-2",
              )}
            >
              <FadeInImage src={thumbnail.url} alt="Playlist cover" />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
