import { useCallback, useState, type ReactNode } from "react";
import {
  generatedCoverDataUrl,
  titleCoverKey,
  trackCoverKey,
  type CoverRadius,
} from "#app/utils/generated-cover.ts";
import { cn } from "#app/utils/misc.tsx";

const radiusClasses: Record<CoverRadius, string> = {
  list: "rounded-[8px]",
  grid: "rounded-[10px]",
  player: "rounded-[16px]",
};

/** Seed for the generated cover: tracks use title + artist, everything else title only. */
export type CoverSeed = { title: string; artist?: string | null };

export function coverSeedKey({ title, artist }: CoverSeed): string {
  return artist === undefined ? titleCoverKey(title) : trackCoverKey(title, artist);
}

/**
 * Decorative generated cover (`alt=""`): one of 8 colour pairs plus one of 5 shapes,
 * the shape filling 50% of the tile. Fills its positioned parent.
 */
export function GeneratedCoverImage({ seed, className }: { seed: CoverSeed; className?: string }) {
  return (
    <img
      src={generatedCoverDataUrl(coverSeedKey(seed))}
      alt=""
      draggable={false}
      className={cn("pointer-events-none absolute inset-0 size-full select-none", className)}
    />
  );
}

/**
 * Real artwork that fades in (opacity 0 -> 1, 200ms) over whatever sits beneath it.
 * It stays transparent until it has loaded, so the generated cover underneath shows
 * first with no blank frame; a failed load keeps the generated cover. Under
 * `prefers-reduced-motion: reduce` the swap is instant. Never tinted or cropped to
 * match the brand beyond the square `object-cover` fit the covers already use.
 */
export function FadeInImage({
  src,
  alt,
  className,
  loading = "lazy",
  onLoad,
}: {
  src: string;
  alt: string;
  className?: string;
  loading?: "lazy" | "eager";
  /**
   * Called once the artwork has loaded (including an image that was already complete).
   * Keep it referentially stable: a new identity re-runs the already-complete check.
   */
  onLoad?: () => void;
}) {
  const [state, setState] = useState<{ src: string; status: "loaded" | "failed" } | null>(null);
  const status = state?.src === src ? state.status : "pending";

  // An image served from cache (or decoded before hydration) is already complete,
  // so its `load` event may have fired before React attached `onLoad`.
  const imageRef = useCallback(
    (node: HTMLImageElement | null) => {
      if (node?.complete && node.naturalWidth > 0) {
        setState({ src, status: "loaded" });
        onLoad?.();
      }
    },
    [src, onLoad],
  );

  return (
    <img
      ref={imageRef}
      src={src}
      alt={alt}
      loading={loading}
      onLoad={() => {
        setState({ src, status: "loaded" });
        onLoad?.();
      }}
      onError={() => setState({ src, status: "failed" })}
      className={cn(
        "absolute inset-0 size-full object-cover transition-opacity duration-200 ease-out motion-reduce:transition-none",
        status === "loaded" ? "opacity-100" : "opacity-0",
        className,
      )}
    />
  );
}

interface CoverArtProps {
  seed: CoverSeed;
  /** Real artwork URL. When absent, only the generated cover shows. */
  src?: string | null;
  /** Alt text for real artwork. The generated cover is always `alt=""`. */
  alt?: string;
  /** Radius by size: list 8px, grid 10px, player 16px. */
  radius?: CoverRadius;
  loading?: "lazy" | "eager";
  /** Called once the real artwork has loaded. */
  onLoad?: () => void;
  className?: string;
  children?: ReactNode;
}

/**
 * A square cover tile: generated cover first, real artwork fades in over it.
 * Size it with `className` (e.g. `h-12 w-12`).
 */
export function CoverArt({
  seed,
  src,
  alt = "",
  radius = "list",
  loading,
  onLoad,
  className,
  children,
}: CoverArtProps) {
  return (
    <div
      className={cn(
        "relative aspect-square shrink-0 overflow-hidden",
        radiusClasses[radius],
        className,
      )}
    >
      <GeneratedCoverImage seed={seed} />
      {src ? <FadeInImage src={src} alt={alt} loading={loading} onLoad={onLoad} /> : null}
      {children}
    </div>
  );
}
