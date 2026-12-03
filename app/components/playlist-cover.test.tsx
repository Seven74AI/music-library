/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { PlaylistCover } from "./playlist-cover.tsx";

test("requests proxy dimensions matching the cover size variant", () => {
  render(
    <PlaylistCover
      title="Road trip"
      size="lg"
      tracks={[
        {
          id: "track-1",
          coverImage: { objectKey: "images/tracks/track-1/cover.jpg" },
        },
      ]}
    />,
  );

  const image = screen.getByRole("img", { name: "Playlist cover" });
  expect(image.getAttribute("src")).toContain("w=256");
  expect(image.getAttribute("src")).toContain("h=256");
});

test("shows a generated cover keyed on the title when no track has artwork", () => {
  const { container } = render(
    <PlaylistCover title="Road trip" tracks={[{ id: "t1", coverImage: null }]} />,
  );

  const images = container.querySelectorAll("img");
  expect(images).toHaveLength(1);
  expect(images[0]).toHaveAttribute("alt", "");
  expect(images[0]!.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  expect(container.querySelector("svg")).toBeNull();
});

test("keeps the generated cover underneath and fades track artwork in", () => {
  const { container } = render(
    <PlaylistCover
      title="Road trip"
      tracks={[{ id: "t1", coverImage: { objectKey: "images/tracks/t1/cover.jpg" } }]}
    />,
  );

  expect(container.querySelector('img[alt=""]')).toBeTruthy();
  const real = screen.getByRole("img", { name: "Playlist cover" });
  expect(real.className).toContain("opacity-0");
  fireEvent.load(real);
  expect(real.className).toContain("opacity-100");
});

test.each([
  { size: "sm", expected: "rounded-[8px]" },
  { size: "md", expected: "rounded-[10px]" },
  { size: "lg", expected: "rounded-[10px]" },
] as const)("size $size uses $expected by default", ({ size, expected }) => {
  const { container } = render(<PlaylistCover title="Road trip" tracks={[]} size={size} />);
  expect((container.firstChild as HTMLElement).className).toContain(expected);
});
