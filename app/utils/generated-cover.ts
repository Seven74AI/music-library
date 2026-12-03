/**
 * Deterministic generated covers (docs/design/DESIGN.md › Components › Generated cover).
 *
 * A hash of the item's title (plus the artist for tracks) picks one of 8 colour
 * pairs and one of 5 shapes. The result never depends on the theme, the time or
 * the size, so the same input renders the same cover everywhere.
 */

export const COVER_PAIRS = [
  { bg: "#F3D9B1", fg: "#B6452C" },
  { bg: "#C9302C", fg: "#FFE08A" },
  { bg: "#2A2347", fg: "#8B7BFF" },
  { bg: "#0E3B3A", fg: "#5FD0C4" },
  { bg: "#E8E4DA", fg: "#1F2937" },
  { bg: "#1E3A5F", fg: "#F59E7B" },
  { bg: "#D8E3D1", fg: "#3F6B4A" },
  { bg: "#5E5418", fg: "#F2E6B0" },
] as const;

export const COVER_SHAPES = ["circle", "square", "rounded-square", "half-disc", "leaf"] as const;

export type CoverShape = (typeof COVER_SHAPES)[number];

export interface GeneratedCoverSpec {
  /** Index into {@link COVER_PAIRS}. */
  pairIndex: number;
  bg: string;
  fg: string;
  shape: CoverShape;
}

/** Cover radius follows the size: list rows 8px, grids 10px, the full player 16px. */
export const COVER_RADIUS_PX = { list: 8, grid: 10, player: 16 } as const;
export type CoverRadius = keyof typeof COVER_RADIUS_PX;

/** Separator that cannot occur in a title, so ("a b", "c") and ("a", "b c") differ. */
const KEY_SEPARATOR = "\u0000";

function normalize(value: string | null | undefined): string {
  return (value ?? "").normalize("NFC").trim().toLowerCase();
}

/** Tracks are keyed on title + artist. */
export function trackCoverKey(title: string, artist?: string | null): string {
  return `${normalize(title)}${KEY_SEPARATOR}${normalize(artist)}`;
}

/** Albums, playlists and artists are keyed on title only. */
export function titleCoverKey(title: string): string {
  return normalize(title);
}

/** FNV-1a followed by a murmur3 finalizer so near-identical keys spread out. */
function hashKey(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/** Pick the colour pair and shape for a cover key (see {@link trackCoverKey}, {@link titleCoverKey}). */
export function generatedCoverFor(key: string): GeneratedCoverSpec {
  const hash = hashKey(key);
  const pairIndex = hash % COVER_PAIRS.length;
  const shape = COVER_SHAPES[Math.floor(hash / COVER_PAIRS.length) % COVER_SHAPES.length]!;
  const pair = COVER_PAIRS[pairIndex]!;
  return { pairIndex, bg: pair.bg, fg: pair.fg, shape };
}

/** Shapes live in a 100x100 box and span 50 units: 50% of the tile, centred. */
function shapeMarkup(shape: CoverShape, fg: string): string {
  switch (shape) {
    case "circle":
      return `<circle cx='50' cy='50' r='25' fill='${fg}'/>`;
    case "square":
      return `<rect x='25' y='25' width='50' height='50' fill='${fg}'/>`;
    case "rounded-square":
      return `<rect x='25' y='25' width='50' height='50' rx='12' fill='${fg}'/>`;
    case "half-disc":
      // Dome of radius 25, bounding box 50x25, centred vertically.
      return `<path d='M25 62.5A25 25 0 0 1 75 62.5Z' fill='${fg}'/>`;
    case "leaf":
      // Square with opposite corners (top-left, bottom-right) fully rounded.
      return `<path d='M50 25H75V50A25 25 0 0 1 50 75H25V50A25 25 0 0 1 50 25Z' fill='${fg}'/>`;
  }
}

/** Square SVG for a generated cover. No text, no icon. */
export function generatedCoverSvg({ bg, fg, shape }: GeneratedCoverSpec): string {
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><rect width='100' height='100' fill='${bg}'/>${shapeMarkup(shape, fg)}</svg>`;
}

const dataUrlCache = new Map<string, string>();

/** `data:` URL for the cover SVG (CSP `img-src` allows `data:`; works offline). Cached per key. */
export function generatedCoverDataUrl(key: string): string {
  let url = dataUrlCache.get(key);
  if (url === undefined) {
    url = `data:image/svg+xml;utf8,${encodeURIComponent(generatedCoverSvg(generatedCoverFor(key)))}`;
    dataUrlCache.set(key, url);
  }
  return url;
}
