import { type ReactNode } from "react";
import { CoverArt, type CoverSeed } from "#app/components/cover-art.tsx";
import { cn } from "#app/utils/misc.tsx";

interface MusicEntityHeaderProps {
  label: string;
  title: string;
  /** Artist name for tracks: tracks seed their generated cover from title + artist, other entities from title only. */
  coverArtist?: string | null;
  /** Overrides the generated cover's seed (the profile seeds from the username, not the name). */
  coverSeed?: CoverSeed;
  imageUrl?: string | null;
  imageAlt?: string;
  imageShape?: "square" | "circle";
  metadata?: ReactNode;
  description?: string | null;
  className?: string;
  /** Track page and profile: centre cover and text below `md` and switch to the row layout at `md`. */
  centerOnMobile?: boolean;
  /** Overrides the default `h-48 w-48` image size (merged into the cover's classes). */
  imageClassName?: string;
  /** Rendered last in the text column, after the description. */
  actions?: ReactNode;
}

export function MusicEntityHeader({
  label,
  title,
  coverArtist,
  coverSeed,
  imageUrl,
  imageAlt,
  imageShape = "square",
  metadata,
  description,
  className,
  centerOnMobile = false,
  imageClassName,
  actions,
}: MusicEntityHeaderProps) {
  return (
    <div
      className={cn(
        centerOnMobile
          ? "mb-8 flex flex-col items-center gap-4 text-center md:flex-row md:items-end md:gap-6 md:text-left"
          : "mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6",
        className,
      )}
    >
      <CoverArt
        seed={coverSeed ?? { title, artist: coverArtist }}
        src={imageUrl}
        alt={imageAlt ?? title}
        radius="grid"
        loading="eager"
        className={cn(
          "h-48 w-48 shadow-lg",
          imageShape === "circle" && "rounded-full",
          imageClassName,
        )}
      />
      <div className={cn("flex min-w-0 flex-1 flex-col gap-1", centerOnMobile && "w-full")}>
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <h1 className="heading-page">{title}</h1>
        {metadata}
        {description ? (
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">{description}</p>
        ) : null}
        {actions ? <div className="mt-4">{actions}</div> : null}
      </div>
    </div>
  );
}
