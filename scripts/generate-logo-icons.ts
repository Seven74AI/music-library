/**
 * Regenerate the seven-bars favicon and PWA icons (DESIGN.md › App icons).
 *
 * Usage: npm run generate:logo-icons
 *
 * Writes:
 *   app/assets/favicons/favicon.svg          browser tab icon, five bars (it is shown at 16-32 px)
 *   app/assets/favicons/apple-touch-icon.png 180 px, full bleed, seven bars
 *   public/favicon.ico                       16 and 24 px (five bars), 32 and 48 px (seven bars)
 *   public/favicons/android-chrome-*.png     192 and 512 px, full bleed (the 512 is also the maskable icon)
 *   docs/design/review/                      renders for the person step: five-bar favicon at 16 and
 *                                            24 px (and upscaled), maskable circle-mask preview
 *
 * Geometry lives in app/utils/logo-geometry.ts, shared with the header Logo.
 */
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import {
  LOGO_TILE_COLOR,
  MASKABLE_SAFE_ZONE,
  getLogoBars,
  getSmallFaviconBars,
  logoFullBleedSvg,
  logoTileSvg,
} from "../app/utils/logo-geometry.ts";

const root = path.resolve(import.meta.dirname, "..");
const out = (...parts: string[]) => path.join(root, ...parts);

/** Rounded tile with seven proportional bars, for sizes of 32 px and up. */
const sevenBarTileSvg = (size: number) => logoTileSvg(size, getLogoBars({ size }));

/** Rounded tile with five whole-pixel bars, for 16 and 24 px. */
const fiveBarTileSvg = (size: 16 | 24) => logoTileSvg(size, getSmallFaviconBars(size));

/** Render at exactly `size` px (no resampling of the vector). */
const renderExact = (svg: string, size: number) =>
  sharp(Buffer.from(svg), { density: 72 }).resize(size, size).png().toBuffer();

/** ICO container with PNG-compressed images (supported since Windows Vista and by all browsers). */
function buildIco(images: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

async function main() {
  // Tab icon: an SVG is rescaled by the browser, so draw the five-bar version.
  await fs.writeFile(out("app/assets/favicons/favicon.svg"), `${fiveBarTileSvg(16)}\n`);

  await fs.writeFile(
    out("app/assets/favicons/apple-touch-icon.png"),
    await renderExact(logoFullBleedSvg(180), 180),
  );
  await fs.writeFile(
    out("public/favicons/android-chrome-192x192.png"),
    await renderExact(logoFullBleedSvg(192), 192),
  );
  await fs.writeFile(
    out("public/favicons/android-chrome-512x512.png"),
    await renderExact(logoFullBleedSvg(512), 512),
  );

  const ico = buildIco([
    { size: 16, data: await renderExact(fiveBarTileSvg(16), 16) },
    { size: 24, data: await renderExact(fiveBarTileSvg(24), 24) },
    { size: 32, data: await renderExact(sevenBarTileSvg(32), 32) },
    { size: 48, data: await renderExact(sevenBarTileSvg(48), 48) },
  ]);
  await fs.writeFile(out("public/favicon.ico"), ico);

  // Person step: renders to confirm the five-bar favicon reads well.
  const review = out("docs/design/review");
  await fs.mkdir(review, { recursive: true });
  const f16 = await renderExact(fiveBarTileSvg(16), 16);
  const f24 = await renderExact(fiveBarTileSvg(24), 24);
  await fs.writeFile(path.join(review, "favicon-16.png"), f16);
  await fs.writeFile(path.join(review, "favicon-24.png"), f24);
  // Contact sheet: both sizes at 1:1 and enlarged 8x (nearest-neighbour), on light and dark.
  const rowHeight = 220;
  const enlarge = (data: Buffer, size: number) =>
    sharp(data)
      .resize(size * 8, size * 8, { kernel: "nearest" })
      .png()
      .toBuffer();
  const sprites = [
    { data: f16, size: 16, left: 20 },
    { data: f24, size: 24, left: 60 },
    { data: await enlarge(f16, 16), size: 128, left: 110 },
    { data: await enlarge(f24, 24), size: 192, left: 260 },
  ];
  const rows = [
    { top: 0, background: "#ffffff" },
    { top: rowHeight, background: "#0f172a" },
  ];
  const sheetBase = await sharp({
    create: { width: 470, height: rowHeight * 2, channels: 4, background: "#ffffff" },
  })
    .composite(
      rows.map((row) => ({
        input: {
          create: {
            width: 470,
            height: rowHeight,
            channels: 4 as const,
            background: row.background,
          },
        },
        top: row.top,
        left: 0,
      })),
    )
    .png()
    .toBuffer();
  await sharp(sheetBase)
    .composite(
      rows.flatMap((row) =>
        sprites.map(({ data, size, left }) => ({
          input: data,
          top: row.top + Math.round((rowHeight - size) / 2),
          left,
        })),
      ),
    )
    .toFile(path.join(review, "favicon-review-sheet.png"));

  // Maskable circle-mask preview (the mask keeps a circle of 80% of the canvas diameter).
  const canvas = 512;
  const circle = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}"><circle cx="${canvas / 2}" cy="${canvas / 2}" r="${(canvas * MASKABLE_SAFE_ZONE) / 2}" fill="#fff"/></svg>`,
  );
  await sharp(out("public/favicons/android-chrome-512x512.png"))
    .composite([{ input: circle, blend: "dest-in" }])
    .flatten({ background: "#d4d4d8" })
    .png()
    .toFile(path.join(review, "maskable-circle-preview.png"));

  console.info(`Wrote icons with tile colour ${LOGO_TILE_COLOR}`);
}

await main();
