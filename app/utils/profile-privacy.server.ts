import { prisma } from "#app/utils/db.server.ts";

export type ProfilePrivacySettings = {
  showMostPlayed: boolean;
  showTopArtists: boolean;
  showRecentlyPlayed: boolean;
  showPlaylists: boolean;
  showTotals: boolean;
};

/** Public by default: a missing `ProfilePrivacy` row means every block is visible. */
export const DEFAULT_PROFILE_PRIVACY: ProfilePrivacySettings = {
  showMostPlayed: true,
  showTopArtists: true,
  showRecentlyPlayed: true,
  showPlaylists: true,
  showTotals: true,
};

export async function getProfilePrivacy(userId: string): Promise<ProfilePrivacySettings> {
  const row = await prisma.profilePrivacy.findUnique({
    where: { userId },
    select: {
      showMostPlayed: true,
      showTopArtists: true,
      showRecentlyPlayed: true,
      showPlaylists: true,
      showTotals: true,
    },
  });
  return row ?? { ...DEFAULT_PROFILE_PRIVACY };
}
