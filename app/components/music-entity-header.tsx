import { type ReactNode } from "react";
import { CoverArt } from "#app/components/cover-art.tsx";
import { cn } from "#app/utils/misc.tsx";

interface MusicEntityHeaderProps {
  label: string;
  title: string;
  /** Artist name for tracks: tracks seed their generated cover from title + artist, other entities from title only. */
  coverArtist?: string | null;
  imageUrl?: string | null;
  imageAlt?: string;
  imageShape?: "square" | "circle";
  metadata?: ReactNode;
  description?: string | null;
  className?: string;
}

export function MusicEntityHeader({
  label,
  title,
  coverArtist,
  imageUrl,
  imageAlt,
  imageShape = "square",
  metadata,
  description,
  className,
}: MusicEntityHeaderProps) {
  return (
    <div className={cn("mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:gap-6", className)}>
      <CoverArt
        seed={{ title, artist: coverArtist }}
        src={imageUrl}
        alt={imageAlt ?? title}
        radius="grid"
        loading="eager"
        className={cn("h-48 w-48 shadow-lg", imageShape === "circle" && "rounded-full")}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <h1 className="heading-page">{title}</h1>
        {metadata}
        {description ? (
          <p className="mt-2 max-w-prose text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
    </div>
  );
}
