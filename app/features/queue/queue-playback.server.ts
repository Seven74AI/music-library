import { type FullTrack } from "#app/types/frontend/shared.ts";
import { prisma } from "#app/utils/db.server.ts";
import { ownedOrSharedPlaylistWhere } from "#app/utils/shared-playlist-access.server.ts";
import { PLAYBACK_BATCH_MAX_IDS } from "./constants.ts";

export const PLAYBACK_TRACK_SELECT = {
  id: true,
  title: true,
  duration: true,
  artist: {
    select: {
      id: true,
      name: true,
    },
  },
  coverImage: {
    select: {
      objectKey: true,
    },
  },
  audioFiles: {
    select: {
      id: true,
      format: true,
      objectKey: true,
    },
  },
  videoFile: {
    select: {
      objectKey: true,
    },
  },
} as const;

type ParseResult = { ok: true; value: string[] } | { ok: false; error: string };

export function parsePlaybackIds(idsParam: string | null): ParseResult {
  if (!idsParam) {
    return { ok: false, error: "Track IDs are required" };
  }

  const ids = idsParam
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  if (ids.length === 0) {
    return { ok: false, error: "Track IDs are required" };
  }

  if (ids.length > PLAYBACK_BATCH_MAX_IDS) {
    return { ok: false, error: "Too many track IDs" };
  }

  return { ok: true, value: ids };
}

export function buildUserTrackAccessWhere(userId: string) {
  return {
    OR: [
      {
        userTracks: {
          some: {
            userId,
            isActive: true,
            deletedAt: null,
          },
        },
      },
      {
        servicePlaylistTracks: {
          some: {
            isDeleted: false,
            deletedAt: null,
            playlist: {
              ownerId: userId,
              isActive: true,
            },
          },
        },
      },
      {
        playlists: {
          some: {
            playlist: ownedOrSharedPlaylistWhere(userId),
          },
        },
      },
    ],
  };
}

export async function fetchPlaybackTracks(
  userId: string,
  trackIds: string[],
): Promise<{ tracks: FullTrack[] }> {
  const tracks = await prisma.track.findMany({
    where: {
      id: { in: trackIds },
      ...buildUserTrackAccessWhere(userId),
    },
    select: PLAYBACK_TRACK_SELECT,
  });

  const tracksById = new Map(tracks.map((track) => [track.id, track]));
  const orderedTracks: FullTrack[] = [];
  for (const id of trackIds) {
    const track = tracksById.get(id);
    if (track) orderedTracks.push(track);
  }

  return { tracks: orderedTracks };
}
