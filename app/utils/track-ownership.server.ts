/**
 * Shared track-ownership access rules for the audio serving routes.
 *
 * `audio.$trackId.tsx` (stream) and `audio.$trackId.download-url.tsx` (download)
 * both load a track and gate it behind the same three-way ownership check: the
 * caller must own the track via their library, a user-owned active service
 * playlist, or a user playlist. Keeping the include fragment and the
 * deny-by-default check in one module prevents the two routes from drifting on
 * access-rule changes.
 */
import { prisma } from "./db.server.ts";
import { ownedOrSharedPlaylistWhere } from "./shared-playlist-access.server.ts";

/**
 * The three-way ownership include fragment. Spread into a `prisma.track`
 * `include` (alongside whatever audio/artist fields the caller needs).
 */
export function trackOwnershipAccessInclude(userId: string) {
  return {
    userTracks: {
      where: { userId, isActive: true, deletedAt: null },
      select: { id: true },
    },
    servicePlaylistTracks: {
      where: {
        isDeleted: false,
        deletedAt: null,
        playlist: { ownerId: userId, isActive: true },
      },
      take: 1,
    },
    // User playlists: the caller's own, or any PUBLIC/UNLISTED playlist (the
    // shared-playlist grant, ADR-045). Prisma allows one include per relation,
    // so the shared clause is an OR inside this fragment rather than a fourth key.
    playlists: {
      where: {
        playlist: ownedOrSharedPlaylistWhere(userId),
      },
      take: 1,
    },
  };
}

type TrackAccessRelations = {
  userTracks: readonly unknown[];
  servicePlaylistTracks: readonly unknown[];
  playlists: readonly unknown[];
};

/**
 * Whether a track loaded with {@link trackOwnershipAccessInclude} grants the
 * caller access: any of the three ownership paths. The single source of the rule.
 */
export function hasTrackAccess(track: TrackAccessRelations): boolean {
  return (
    track.userTracks.length > 0 ||
    track.servicePlaylistTracks.length > 0 ||
    track.playlists.length > 0
  );
}

/**
 * Deny-by-default access check for a track loaded with
 * {@link trackOwnershipAccessInclude}. Throws a 403 when the caller has no
 * ownership stake in the track.
 */
export function assertTrackAccessOrThrow(track: TrackAccessRelations): void {
  if (!hasTrackAccess(track)) {
    throw new Response("Access denied", { status: 403 });
  }
}

/**
 * The subset of `trackIds` the user may play under the audio routes' rule, in
 * one query. Read-only: it reports access, it never grants it.
 */
export async function getAccessibleTrackIds({
  userId,
  trackIds,
}: {
  userId: string;
  trackIds: readonly string[];
}): Promise<Set<string>> {
  if (trackIds.length === 0) return new Set();
  const tracks = await prisma.track.findMany({
    where: { id: { in: [...trackIds] } },
    select: { id: true, ...trackOwnershipAccessInclude(userId) },
  });
  return new Set(tracks.filter(hasTrackAccess).map((track) => track.id));
}
