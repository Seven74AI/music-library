import { Link } from "react-router";
import {
  HEADER_BARS,
  HEADER_TILE_SIZE,
  LOGO_BAR_COLOR,
  LOGO_TILE_COLOR,
  LOGO_TILE_RADIUS,
} from "#app/utils/logo-geometry.ts";

/**
 * Seven-bars tile (DESIGN.md › Logo mark). The colours are fixed: the tile is the
 * same indigo in light and dark themes, so they are not theme tokens.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${HEADER_TILE_SIZE} ${HEADER_TILE_SIZE}`}
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect
        width={HEADER_TILE_SIZE}
        height={HEADER_TILE_SIZE}
        rx={HEADER_TILE_SIZE * LOGO_TILE_RADIUS}
        fill={LOGO_TILE_COLOR}
      />
      {HEADER_BARS.map((bar) => (
        <rect
          key={bar.x}
          x={bar.x}
          y={bar.y}
          width={bar.width}
          height={bar.height}
          rx={bar.width / 2}
          fill={LOGO_BAR_COLOR}
        />
      ))}
    </svg>
  );
}

/**
 * Header logo: a single home link. The lockup is hidden from the accessibility
 * tree and the link carries the name. The logo is static: no hover, focus or
 * press animation or shift (EXPERIENCE.md › Component Patterns › Logo).
 * The link is at least 44 px square, and has 10 px (`gap-2.5`) between tile and wordmark.
 */
export function Logo() {
  return (
    <Link
      to="/"
      aria-label="7D Music, home"
      className="inline-flex min-h-11 min-w-11 items-center gap-2.5 rounded-md p-1"
    >
      <span aria-hidden="true" className="contents">
        <LogoMark className="size-10 shrink-0" />
        <span className="grid leading-[1.05]">
          <span className="text-sm font-light">7D</span>
          <span className="font-heading text-[15.4px] font-extrabold">Music</span>
        </span>
      </span>
    </Link>
  );
}
