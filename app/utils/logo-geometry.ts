/**
 * Seven-bars logo geometry (DESIGN.md › Components › Logo mark, App icons).
 *
 * One source for the header lockup (`app/components/logo.tsx`) and the generated
 * favicon and PWA icons (`scripts/generate-logo-icons.ts`). Pure data and math,
 * no DOM and no Node APIs, so both can import it.
 */

/** `{colors.logo-tile}`: the same indigo in light and dark themes. */
export const LOGO_TILE_COLOR = "#4F46E5";
export const LOGO_BAR_COLOR = "#FFFFFF";

/** Bar heights as a share of the tile height, left to right. */
export const LOGO_BAR_HEIGHTS = [0.21, 0.39, 0.54, 0.32, 0.46, 0.25, 0.14] as const;

/** At 24 px and below the two shortest outer bars (21% and 14%) are dropped. */
export const LOGO_BAR_HEIGHTS_SMALL = LOGO_BAR_HEIGHTS.slice(1, -1);

/** `{rounded.logo-tile}`: corner radius as a share of the tile size. */
export const LOGO_TILE_RADIUS = 0.25;

/** Bar width and gap, each about 5.5% of the tile. */
export const LOGO_BAR_WIDTH = 0.055;
export const LOGO_BAR_GAP = 0.055;

/** Maskable icons keep their content in the central 80% (a circle of radius 40%). */
export const MASKABLE_SAFE_ZONE = 0.8;

export type LogoBar = { x: number; y: number; width: number; height: number };

/**
 * Bars for a tile drawn in a `size` x `size` box, positioned at `origin`.
 * `snapHeights` rounds bar heights to whole pixels and centres them on the pixel grid (used for
 * the five-bar favicon); otherwise proportions are used. Bar width and gap are passed in px.
 */
export function getLogoBars({
  size,
  heights = LOGO_BAR_HEIGHTS,
  barWidth = size * LOGO_BAR_WIDTH,
  gap = size * LOGO_BAR_GAP,
  snapHeights = false,
  origin = 0,
}: {
  size: number;
  heights?: readonly number[];
  barWidth?: number;
  gap?: number;
  snapHeights?: boolean;
  origin?: number;
}): LogoBar[] {
  const count = heights.length;
  const groupWidth = count * barWidth + (count - 1) * gap;
  const startX = origin + (size - groupWidth) / 2;
  return heights.map((share, index) => {
    const raw = share * size;
    const height = snapHeights ? Math.max(2, Math.round(raw)) : raw;
    const y = origin + (snapHeights ? Math.floor((size - height) / 2) : (size - height) / 2);
    return { x: startX + index * (barWidth + gap), y, width: barWidth, height };
  });
}

/** Header tile: 40 px with 3 px bars and 2 px gaps (DESIGN.md reference size). */
export const HEADER_TILE_SIZE = 40;
export const HEADER_BARS = getLogoBars({ size: HEADER_TILE_SIZE, barWidth: 3, gap: 2 });

/** Small favicon (16 and 24 px): five bars, 2 px wide, 1 px gaps, whole pixels. */
export function getSmallFaviconBars(size: 16 | 24): LogoBar[] {
  return getLogoBars({
    size,
    heights: LOGO_BAR_HEIGHTS_SMALL,
    barWidth: 2,
    gap: 1,
    snapHeights: true,
  });
}

/**
 * Full-bleed icon (PWA, apple-touch): bars scaled to a tile that is the central
 * 80% of the canvas, so they survive any maskable shape.
 */
export function getFullBleedBars(canvas: number): LogoBar[] {
  const tile = canvas * MASKABLE_SAFE_ZONE;
  return getLogoBars({ size: tile, origin: (canvas - tile) / 2 });
}

function rects(bars: LogoBar[], radiusOf: (bar: LogoBar) => number): string {
  const n = (value: number) => Number(value.toFixed(3));
  return bars
    .map(
      (bar) =>
        `<rect x="${n(bar.x)}" y="${n(bar.y)}" width="${n(bar.width)}" height="${n(bar.height)}" rx="${n(radiusOf(bar))}" fill="${LOGO_BAR_COLOR}"/>`,
    )
    .join("");
}

/** SVG for a rounded tile (transparent corners) with the given bars; used by favicons. */
export function logoTileSvg(size: number, bars: LogoBar[]): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" rx="${size * LOGO_TILE_RADIUS}" fill="${LOGO_TILE_COLOR}"/>` +
    rects(bars, (bar) => bar.width / 2) +
    `</svg>`
  );
}

/** SVG for a full-bleed square (no transparency, no rounded corners); used by PWA icons. */
export function logoFullBleedSvg(canvas: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">` +
    `<rect width="${canvas}" height="${canvas}" fill="${LOGO_TILE_COLOR}"/>` +
    rects(getFullBleedBars(canvas), (bar) => bar.width / 2) +
    `</svg>`
  );
}
