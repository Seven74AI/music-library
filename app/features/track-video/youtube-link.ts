import { formatBytes } from "#app/utils/format-bytes.ts";

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const WATCH_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
]);

/**
 * Normalise a pasted YouTube link (or a track's stored `serviceUrl`) to the one
 * canonical form the download guard accepts: `https://www.youtube.com/watch?v=<id>`.
 * Accepts `youtube.com`/`www.`/`m.`/`music.` `/watch?v=ID` (other params ignored),
 * `youtu.be/ID` and `youtube.com/shorts/ID`, with or without `https://`.
 * Anything else (including an empty value) → null. Client-safe.
 */
export function toYoutubeWatchUrl(input: string | null | undefined): string | null {
  const raw = input?.trim();
  if (!raw) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();

  let id: string | null = null;
  if (host === "youtu.be") {
    id = url.pathname.split("/")[1] ?? null;
  } else if (WATCH_HOSTS.has(host)) {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else if (url.pathname.startsWith("/shorts/")) id = url.pathname.split("/")[2] ?? null;
  }
  if (!id || !YOUTUBE_ID.test(id)) return null;
  return `https://www.youtube.com/watch?v=${id}`;
}

/** Byte size as the Video tab shows it: "48.2 MB", "1.2 GB" (MB below 1024 MB). */
export function formatVideoSize(bytes: number | null | undefined): string {
  return formatBytes(bytes, {
    maxUnit: "GB",
    decimals: { B: 0, KB: 0, MB: 1, GB: 1 },
    zeroLabel: "",
  });
}

/** The video's facts line: "MP4 · 48.2 MB". */
export function formatVideoFacts(
  format: string | null | undefined,
  bytes: number | null | undefined,
): string {
  return [format?.toUpperCase(), formatVideoSize(bytes)].filter(Boolean).join(" · ");
}

/** An upload limit as copy: "500 MB" (no trailing ".0"). */
export function formatVideoLimit(bytes: number): string {
  return formatBytes(bytes, { maxUnit: "GB", trimTrailingZero: true });
}
