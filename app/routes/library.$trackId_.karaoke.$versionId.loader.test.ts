import { beforeEach, describe, expect, test, vi } from "vitest";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { acquireLock } from "#app/utils/locks.server.ts";
import { createTrack, createUser } from "#tests/db-utils.ts";
import { loader } from "./library.$trackId_.karaoke.$versionId.tsx";

vi.mock("#app/utils/auth.server.ts", () => ({
  requireUserId: vi.fn(),
}));

type Payload = {
  versions: Array<{ id: string; author: string } & Record<string, unknown>>;
  editLockedBy: string | null;
};

function seedVersion(trackId: string, createdBy: string | null) {
  return prisma.trackKaraokeVersion.create({
    data: {
      trackId,
      language: "en",
      source: "paste",
      lyricsText: "hi",
      lines: JSON.stringify([[{ word: "hi", start: 0, end: 1 }]]),
      createdBy,
    },
  });
}

async function load(trackId: string, versionId: string, viewerId: string) {
  vi.mocked(requireUserId).mockResolvedValue(viewerId);
  return (await loader({
    request: new Request(`http://localhost/library/${trackId}/karaoke/${versionId}`),
    params: { trackId, versionId },
  } as never)) as unknown as Payload;
}

describe("karaoke editor loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("names each version's author: You, the display name, or Unknown; never sends user ids", async () => {
    const viewer = await prisma.user.create({ data: createUser() });
    const named = await prisma.user.create({ data: { ...createUser(), name: "Ann Author" } });
    const unnamed = await prisma.user.create({ data: { ...createUser(), name: null } });
    const gone = await prisma.user.create({ data: createUser() });
    const track = await createTrack("Authors");
    const mine = await seedVersion(track.id, viewer.id);
    const anns = await seedVersion(track.id, named.id);
    const plain = await seedVersion(track.id, unnamed.id);
    const orphan = await seedVersion(track.id, gone.id);
    // The creator's account is deleted: createdBy becomes null (onDelete: SetNull).
    await prisma.user.delete({ where: { id: gone.id } });

    const data = await load(track.id, mine.id, viewer.id);
    const author = (id: string) => data.versions.find((v) => v.id === id)?.author;
    expect(author(mine.id)).toBe("You");
    expect(author(anns.id)).toBe("Ann Author");
    expect(author(plain.id)).toBe(unnamed.username);
    expect(author(orphan.id)).toBe("Unknown");
    expect(JSON.stringify(data.versions)).not.toContain(named.id);
    expect(data.versions.every((v) => !("createdBy" in v))).toBe(true);
  });

  test("names the lock holder for others, null for the holder; loading never takes the lock", async () => {
    const holder = await prisma.user.create({ data: { ...createUser(), name: "Hal Holder" } });
    const viewer = await prisma.user.create({ data: createUser() });
    const track = await createTrack("Locked");
    const version = await seedVersion(track.id, holder.id);

    expect((await load(track.id, version.id, viewer.id)).editLockedBy).toBeNull();
    expect(
      await prisma.editLock.count({ where: { entityType: "karaoke_version", entityId: track.id } }),
    ).toBe(0);

    await acquireLock("karaoke_version", track.id, holder.id);
    expect((await load(track.id, version.id, viewer.id)).editLockedBy).toBe("Hal Holder");
    expect((await load(track.id, version.id, holder.id)).editLockedBy).toBeNull();
  });
});
