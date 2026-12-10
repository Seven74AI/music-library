/**
 * The five profile privacy switches (ADR-046), in their settings order. Client-safe: the
 * settings action, the profile loader and the profile's section switches share it.
 */
export const PROFILE_PRIVACY_FIELDS = [
  "showMostPlayed",
  "showTopArtists",
  "showRecentlyPlayed",
  "showPlaylists",
  "showTotals",
] as const;

export type ProfilePrivacyField = (typeof PROFILE_PRIVACY_FIELDS)[number];

export type ProfilePrivacySettings = Record<ProfilePrivacyField, boolean>;

/** Each switch's profile section: its loader `visibility` key and its label. */
export const PROFILE_SECTIONS = {
  showMostPlayed: { key: "mostPlayed", label: "Most played" },
  showTopArtists: { key: "topArtists", label: "Top artists" },
  showRecentlyPlayed: { key: "recentlyPlayed", label: "Recently played" },
  showPlaylists: { key: "playlists", label: "Playlists" },
  showTotals: { key: "totals", label: "Listening totals" },
} as const satisfies Record<ProfilePrivacyField, { key: string; label: string }>;

export type ProfileSectionKey = (typeof PROFILE_SECTIONS)[ProfilePrivacyField]["key"];

/** Which sections visitors see, keyed by section; sent to the profile owner only. */
export type ProfileVisibility = Record<ProfileSectionKey, boolean>;
