import { beforeEach, describe, expect, test, vi } from "vitest";
import { prisma } from "#app/utils/db.server.ts";
import { createUser } from "#tests/db-utils.ts";

vi.mock("#app/utils/storage.server", () => ({
  uploadFile: vi.fn().mockResolvedValue(undefined),
  buildAudioObjectKey: (serviceName: string, trackId: string, extension: string) =>
    `audio/tracks/${serviceName}/${trackId}.${extension}`,
}));
vi.mock("#app/utils/audio-file-management.server", () => ({
  calculateAudioHash: vi.fn(async () => `hash-${Math.random().toString(36).slice(2)}`),
  generateAudioFingerprint: vi.fn().mockResolvedValue(null),
  calculateFingerprintSimilarity: vi.fn().mockReturnValue(0),
}));

import { persistTrackAudio } from "./persist-track-audio.server.ts";

const fileMetadata = {
  format: "mp3",
  mimeType: "audio/mpeg",
  duration: 212,
  title: "File Title",
  bpm: 98,
};

async function createTrackWithCuratorTitleEdit(externalId: string) {
  const service = await prisma.service.upsert({
    where: { name: "youtube" },
    update: {},
    create: { name: "youtube", displayName: "YouTube", baseUrl: "", isActive: true },
  });
  const artist = await prisma.artist.create({
    data: { name: `Channel ${externalId}`, normalizedName: `channel ${externalId}` },
  });
  const track = await prisma.track.create({
    data: { title: "Curator Title", externalId, serviceId: service.id, artistId: artist.id },
  });
  const curator = await prisma.user.create({ data: createUser() });
  await prisma.trackEdit.create({
    data: {
      trackId: track.id,
      editedBy: curator.id,
      title: "Uploader Title",
      artistId: artist.id,
      genreIds: "[]",
    },
  });
  return { track, service };
}

async function waitForBackfill(trackId: string) {
  // duration is always backfilled, so it marks the fire-and-forget backfill done.
  return vi.waitFor(async () => {
    const track = await prisma.track.findUniqueOrThrow({ where: { id: trackId } });
    expect(track.duration).toBe(212);
    return track;
  });
}

describe("persistTrackAudio keeps a curator-edited title (ADR-012 amendment)", () => {
  beforeEach(async () => {
    await prisma.trackEdit.deleteMany();
    await prisma.trackAudioFile.deleteMany();
    await prisma.track.deleteMany();
    await prisma.artist.deleteMany();
  });

  test("on an archive retry with an existing audio file and on a new audio file", async () => {
    const retry = await createTrackWithCuratorTitleEdit("yt-retry");
    await prisma.trackAudioFile.create({
      data: {
        trackId: retry.track.id,
        serviceId: retry.service.id,
        objectKey: `audio/tracks/youtube/${retry.track.id}.mp3`,
        format: "mp3",
      },
    });

    const retryResult = await persistTrackAudio({
      trackId: retry.track.id,
      serviceName: "youtube",
      buffer: Buffer.from("retry-audio"),
      metadata: fileMetadata,
    });
    expect(retryResult.created).toBe(false);
    const retried = await waitForBackfill(retry.track.id);
    expect(retried.title).toBe("Curator Title");
    expect(retried.bpm).toBe(98);

    const fresh = await createTrackWithCuratorTitleEdit("yt-new");
    const freshResult = await persistTrackAudio({
      trackId: fresh.track.id,
      serviceName: "youtube",
      buffer: Buffer.from("new-audio"),
      metadata: fileMetadata,
    });
    expect(freshResult.created).toBe(true);
    const persisted = await waitForBackfill(fresh.track.id);
    expect(persisted.title).toBe("Curator Title");
    expect(persisted.bpm).toBe(98);
  });
});
