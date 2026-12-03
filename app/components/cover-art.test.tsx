/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CoverArt, GeneratedCoverImage } from "./cover-art.tsx";

afterEach(() => vi.restoreAllMocks());

function srcOf(container: HTMLElement) {
  return container.querySelector("img")!.getAttribute("src");
}

test("generated cover is decorative and identical for the same seed", () => {
  const a = render(
    <GeneratedCoverImage seed={{ title: "Blue in Green", artist: "Miles Davis" }} />,
  );
  const b = render(
    <GeneratedCoverImage seed={{ title: "Blue in Green", artist: "Miles Davis" }} />,
  );

  expect(a.container.querySelector("img")).toHaveAttribute("alt", "");
  expect(srcOf(a.container)).toBe(srcOf(b.container));
});

test("tracks seed on title plus artist, albums on title only", () => {
  const artists = Array.from({ length: 30 }, (_, i) => `Artist ${i}`);
  const trackSrcs = new Set(
    artists.map((artist) =>
      srcOf(render(<GeneratedCoverImage seed={{ title: "Intro", artist }} />).container),
    ),
  );
  expect(trackSrcs.size).toBeGreaterThan(1);

  const albumSrcs = new Set(
    [0, 1, 2].map(() => srcOf(render(<GeneratedCoverImage seed={{ title: "Intro" }} />).container)),
  );
  expect(albumSrcs.size).toBe(1);
  expect(srcOf(render(<GeneratedCoverImage seed={{ title: " INTRO " }} />).container)).toBe(
    [...albumSrcs][0],
  );
});

test("artwork already complete before hydration shows without waiting for a load event", () => {
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(96);

  render(<CoverArt seed={{ title: "Album" }} src="/cached.webp" alt="Album" />);
  expect(screen.getByRole("img", { name: "Album" })).toHaveClass("opacity-100");
});

test("real artwork starts transparent over the generated cover, then fades in over 200ms", () => {
  const { container } = render(
    <CoverArt seed={{ title: "Album" }} src="/cover.webp" alt="Album" className="h-12 w-12" />,
  );

  const real = screen.getByRole("img", { name: "Album" });
  expect(container.querySelector('img[alt=""]')).toBeTruthy();
  expect(real).toHaveClass("opacity-0", "transition-opacity", "duration-200");
  expect(real).toHaveClass("motion-reduce:transition-none");

  fireEvent.load(real);
  expect(real).toHaveClass("opacity-100");
});

test("a failed artwork load keeps the generated cover visible", () => {
  render(<CoverArt seed={{ title: "Album" }} src="/missing.webp" alt="Album" />);
  const real = screen.getByRole("img", { name: "Album" });
  fireEvent.error(real);
  expect(real).toHaveClass("opacity-0");
});

test("does not tint the real artwork", () => {
  render(<CoverArt seed={{ title: "Album" }} src="/cover.webp" alt="Album" />);
  const cls = screen.getByRole("img", { name: "Album" }).className;
  expect(cls).not.toMatch(/mix-blend|bg-|filter|hue|sepia|grayscale/);
});

test.each([
  { radius: "list", expected: "rounded-[8px]" },
  { radius: "grid", expected: "rounded-[10px]" },
  { radius: "player", expected: "rounded-[16px]" },
] as const)("$radius radius is $expected", ({ radius, expected }) => {
  const { container } = render(<CoverArt seed={{ title: "A" }} radius={radius} />);
  expect(container.firstChild).toHaveClass(expected);
});

test("no src renders only the generated cover with no text or icon", () => {
  const { container } = render(<CoverArt seed={{ title: "A" }} />);
  expect(container.querySelectorAll("img")).toHaveLength(1);
  expect(container.querySelector("svg")).toBeNull();
  expect(container.textContent).toBe("");
});
