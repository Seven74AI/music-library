/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

const mockCacheCoverInBackground = vi.fn();
const mockResolveCachedCoverUrl = vi.fn();
let mockIsOnline = true;
vi.mock("#app/features/offline-storage/cover-cache.client.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#app/features/offline-storage/cover-cache.client.ts")>()),
  cacheCoverInBackground: (...args: unknown[]) => mockCacheCoverInBackground(...args),
  resolveCachedCoverUrl: (...args: unknown[]) => mockResolveCachedCoverUrl(...args),
  probeNetworkCover: () => Promise.resolve(false),
}));
vi.mock("#app/hooks/use-online-status.ts", () => ({ useOnlineStatus: () => mockIsOnline }));

import { TrackThumbnail } from "./track-thumbnail.tsx";

afterEach(() => {
  mockCacheCoverInBackground.mockReset();
  mockResolveCachedCoverUrl.mockReset();
  mockIsOnline = true;
});

const base = { title: "Midnight City", artist: "M83" };
const objectKey = "images/tracks/track-1/cover.jpg";

test("requests larger proxy dimensions when pixelSize is provided", () => {
  render(
    <TrackThumbnail
      {...base}
      coverImage={{ objectKey }}
      alt="Midnight City"
      size="lg"
      pixelSize={320}
      className="h-full w-full"
    />,
  );

  expect(screen.getByRole("img", { name: "Midnight City" })).toHaveAttribute(
    "src",
    "/resources/images?src=images%2Ftracks%2Ftrack-1%2Fcover.jpg&w=320&h=320&fit=cover&format=webp",
  );
});

test("defaults to 2x size-based proxy dimensions", () => {
  render(<TrackThumbnail {...base} coverImage={{ objectKey }} alt="Midnight City" size="sm" />);

  const src = screen.getByRole("img", { name: "Midnight City" }).getAttribute("src");
  expect(src).toContain("w=80");
  expect(src).toContain("h=80");
});

test("defaults to lazy loading and supports eager loading", () => {
  const { rerender } = render(
    <TrackThumbnail {...base} coverImage={{ objectKey }} alt="Midnight City" size="sm" />,
  );
  expect(screen.getByRole("img", { name: "Midnight City" })).toHaveAttribute("loading", "lazy");

  rerender(
    <TrackThumbnail
      {...base}
      coverImage={{ objectKey }}
      alt="Midnight City"
      size="lg"
      pixelSize={320}
      loading="eager"
    />,
  );
  expect(screen.getByRole("img", { name: "Midnight City" })).toHaveAttribute("loading", "eager");
});

// ── Generated cover scenarios ──

test("renders a generated cover with alt='' when there is no artwork", () => {
  const { container } = render(
    <TrackThumbnail {...base} coverImage={null} alt="No Cover" size="md" />,
  );

  const images = container.querySelectorAll("img");
  expect(images).toHaveLength(1);
  expect(images[0]).toHaveAttribute("alt", "");
  expect(images[0]!.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  expect(container.querySelector("svg")).toBeNull();
  expect(screen.queryByRole("img", { name: "No Cover" })).toBeNull();
});

test("generated cover is the same on every render of the same track", () => {
  const first = render(<TrackThumbnail {...base} coverImage={null} />);
  const firstSrc = first.container.querySelector("img")!.getAttribute("src");
  first.unmount();
  const second = render(<TrackThumbnail {...base} coverImage={null} />);
  expect(second.container.querySelector("img")!.getAttribute("src")).toBe(firstSrc);
});

test("uses thumbnailUrl as fallback when coverImage is missing or null", () => {
  const thumbnailUrl = "https://img.youtube.com/vi/dQw4w9WgXcQ/default.jpg";

  const { rerender } = render(
    <TrackThumbnail {...base} coverImage={undefined} thumbnailUrl={thumbnailUrl} alt="Thumb" />,
  );
  expect(screen.getByRole("img", { name: "Thumb" })).toHaveAttribute("src", thumbnailUrl);

  rerender(<TrackThumbnail {...base} coverImage={null} thumbnailUrl={thumbnailUrl} alt="Thumb" />);
  expect(screen.getByRole("img", { name: "Thumb" })).toHaveAttribute("src", thumbnailUrl);
});

// ── Real artwork fades in over the generated cover ──

test("keeps the generated cover underneath and fades real artwork in on load", () => {
  const { container } = render(
    <TrackThumbnail {...base} coverImage={{ objectKey }} alt="Midnight City" />,
  );

  const generated = container.querySelector('img[alt=""]');
  const real = screen.getByRole("img", { name: "Midnight City" });
  expect(generated).toBeTruthy();
  expect(real.className).toContain("opacity-0");
  expect(real.className).toContain("duration-200");
  expect(real.className).toContain("motion-reduce:transition-none");

  fireEvent.load(real);
  expect(real.className).toContain("opacity-100");
});

test("keeps the generated cover when the real artwork fails to load", () => {
  render(<TrackThumbnail {...base} coverImage={{ objectKey }} alt="Midnight City" />);

  const real = screen.getByRole("img", { name: "Midnight City" });
  fireEvent.error(real);
  expect(real.className).toContain("opacity-0");
});

// ── Render-time cover caching for offline ──

test("caches the real cover once it loads, but never the YouTube thumbnail fallback", () => {
  const { unmount } = render(
    <TrackThumbnail {...base} coverImage={{ objectKey }} alt="Midnight City" />,
  );
  expect(mockCacheCoverInBackground).not.toHaveBeenCalled();
  fireEvent.load(screen.getByRole("img", { name: "Midnight City" }));
  expect(mockCacheCoverInBackground).toHaveBeenCalledWith(objectKey);
  unmount();

  mockCacheCoverInBackground.mockReset();
  render(
    <TrackThumbnail
      {...base}
      coverImage={null}
      thumbnailUrl="https://img.youtube.com/vi/x/default.jpg"
      alt="Thumb"
    />,
  );
  fireEvent.load(screen.getByRole("img", { name: "Thumb" }));
  expect(mockCacheCoverInBackground).not.toHaveBeenCalled();
});

test("does not re-cache a cover already served from the offline cache", async () => {
  mockIsOnline = false;
  mockResolveCachedCoverUrl.mockResolvedValue("blob:cached-cover");
  render(<TrackThumbnail {...base} coverImage={{ objectKey }} alt="Midnight City" />);

  const real = await screen.findByRole("img", { name: "Midnight City" });
  expect(real).toHaveAttribute("src", "blob:cached-cover");
  fireEvent.load(real);
  expect(mockCacheCoverInBackground).not.toHaveBeenCalled();
});

// ── Size and radius ──

test.each([
  { size: "xs", expectedClass: "h-8 w-8" },
  { size: "sm", expectedClass: "h-10 w-10" },
  { size: "md", expectedClass: "h-12 w-12" },
  { size: "lg", expectedClass: "h-14 w-14" },
] as const)("applies size class $expectedClass for size $size", ({ size, expectedClass }) => {
  const { container } = render(<TrackThumbnail {...base} coverImage={null} size={size} />);
  expect((container.firstChild as HTMLElement).className).toContain(expectedClass);
});

test.each([
  { radius: undefined, expected: "rounded-[8px]" },
  { radius: "list", expected: "rounded-[8px]" },
  { radius: "grid", expected: "rounded-[10px]" },
  { radius: "player", expected: "rounded-[16px]" },
] as const)("radius $radius renders $expected", ({ radius, expected }) => {
  const { container } = render(<TrackThumbnail {...base} coverImage={null} radius={radius} />);
  expect((container.firstChild as HTMLElement).className).toContain(expected);
});

test("merges custom className with base classes", () => {
  const { container } = render(
    <TrackThumbnail {...base} coverImage={null} className="my-custom-class ring-2" />,
  );

  const tile = container.firstChild as HTMLElement;
  expect(tile.className).toContain("my-custom-class");
  expect(tile.className).toContain("ring-2");
  expect(tile.className).toContain("overflow-hidden");
});
