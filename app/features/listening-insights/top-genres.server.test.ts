import { beforeEach, describe, expect, test } from "vitest";
import { USAGE_EVENT_TYPES } from "#app/features/usage-analytics/record-usage.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { createTrack, createUser, resetUsageAnalyticsTables } from "#tests/db-utils.ts";
import { getTopGenres } from "./top-genres.server.ts";

async function seed(
  userId: string,
  trackId: string,
  count: number,
  type: string = USAGE_EVENT_TYPES.play_completed,
) {
  for (let i = 0; i < count; i++) {
    await prisma.usageEvent.create({ data: { type, userId, trackId } });
  }
}

async function makeGenre(name: string) {
  return prisma.genre.create({ data: { name, normalizedName: name.toLowerCase() } });
}

async function trackWithGenres(title: string, genreIds: string[]) {
  const track = await createTrack(title);
  await prisma.track.update({
    where: { id: track.id },
    data: { genres: { connect: genreIds.map((id) => ({ id })) } },
  });
  return track;
}

describe("getTopGenres", () => {
  beforeEach(async () => {
    await resetUsageAnalyticsTables();
    await prisma.trackAudioFile.deleteMany();
    await prisma.userTrack.deleteMany();
    await prisma.track.deleteMany();
    await prisma.genre.deleteMany();
    await prisma.artist.deleteMany();
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
  });

  test("weights each genre by the completed plays of the tracks carrying it, top five", async () => {
    const user = await prisma.user.create({ data: createUser() });
    const other = await prisma.user.create({ data: createUser() });
    const [rock, jazz, pop, soul, funk, blues, alpha] = await Promise.all(
      ["Rock", "Jazz", "pop", "Soul", "Funk", "Blues", "Alpha"].map(makeGenre),
    );
    // Rock: 3 + 2 = 5; Jazz: 3; pop and Soul tie at 2 (pop first, case-insensitive);
    // Alpha, Blues and Funk tie at 1: Alpha takes fifth place, the cap cuts the rest.
    const rockJazz = await trackWithGenres("RJ", [rock!.id, jazz!.id]);
    const rockOnly = await trackWithGenres("R", [rock!.id]);
    const popSoul = await trackWithGenres("PS", [pop!.id, soul!.id]);
    const funkOnly = await trackWithGenres("F", [funk!.id]);
    const bluesOnly = await trackWithGenres("BA", [blues!.id]);
    const alphaOnly = await trackWithGenres("A", [alpha!.id]);
    await seed(user.id, rockJazz.id, 3);
    await seed(user.id, rockOnly.id, 2);
    await seed(user.id, popSoul.id, 2);
    await seed(user.id, funkOnly.id, 1);
    await seed(user.id, bluesOnly.id, 1);
    await seed(user.id, alphaOnly.id, 1);
    // Started plays and other listeners' plays never count.
    await seed(user.id, alphaOnly.id, 9, USAGE_EVENT_TYPES.play_started);
    await seed(other.id, alphaOnly.id, 9);

    const result = await getTopGenres({ userId: user.id });
    expect(result).toEqual([
      { id: rock!.id, name: "Rock" },
      { id: jazz!.id, name: "Jazz" },
      { id: pop!.id, name: "pop" },
      { id: soul!.id, name: "Soul" },
      { id: alpha!.id, name: "Alpha" },
    ]);
  });

  test("returns nothing when no played track carries a genre", async () => {
    const user = await prisma.user.create({ data: createUser() });
    const bare = await createTrack("Bare");
    await makeGenre("Unplayed");
    await seed(user.id, bare.id, 3);

    expect(await getTopGenres({ userId: user.id })).toEqual([]);
  });
});
