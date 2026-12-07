/**
 * Singable tracks for the karaoke room song picker: the current karaoke version
 * is Ready with a video (same rule as `hasReadyKaraokeVersion`) and the track has
 * an audio file (the room speaker needs one; `add_track` rejects tracks without).
 */

import { prisma } from "#app/utils/db.server.ts";

/** Upper bound on the picker list; a karaoke room queue holds at most 500 rows too. */
const MAX_SINGABLE_TRACKS = 500;

export type SingableTrack = {
  id: string;
  title: string;
  artist: string;
  coverObjectKey: string | null;
};

export async function listSingableTracks(): Promise<SingableTrack[]> {
  const rows = await prisma.trackKaraoke.findMany({
    where: {
      currentVersion: { is: { status: "ready", videoFileId: { not: null } } },
      track: { audioFiles: { some: {} } },
    },
    orderBy: { track: { title: "asc" } },
    take: MAX_SINGABLE_TRACKS,
    select: {
      track: {
        select: {
          id: true,
          title: true,
          artist: { select: { name: true } },
          coverImage: { select: { objectKey: true } },
          albumRecord: { select: { coverImage: { select: { objectKey: true } } } },
        },
      },
    },
  });
  return rows
    .map(({ track }) => ({
      id: track.id,
      title: track.title,
      artist: track.artist.name,
      coverObjectKey:
        track.coverImage?.objectKey ?? track.albumRecord?.coverImage?.objectKey ?? null,
    }))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
}
