import { Link } from "react-router";
import { CoverArt } from "#app/components/cover-art.tsx";
import { albumCardCoverPixelSize, coverImageUrl } from "#app/utils/cover-image-url.ts";

interface AlbumCardProps {
  id: string;
  name: string;
  year?: number | null;
  trackCount: number;
  coverObjectKey?: string | null;
}

export function AlbumCard({ id, name, year, trackCount, coverObjectKey }: AlbumCardProps) {
  return (
    <Link
      to={`/albums/${id}`}
      className="press-feedback group rounded-lg p-3 transition-colors hover:bg-muted/50"
    >
      <CoverArt
        seed={{ title: name }}
        src={coverObjectKey ? coverImageUrl(coverObjectKey, albumCardCoverPixelSize) : null}
        alt={name}
        radius="grid"
        loading="lazy"
        className="mb-2 w-full shadow-sm"
      />
      <p className="truncate text-sm font-medium group-hover:underline">{name}</p>
      <p className="truncate text-xs text-muted-foreground">
        {year ?? "—"} · {trackCount} track{trackCount !== 1 ? "s" : ""}
      </p>
    </Link>
  );
}
