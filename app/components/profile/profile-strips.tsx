import { type ReactNode, useId } from "react";
import { Link } from "react-router";
import { CoverArt } from "#app/components/cover-art.tsx";
import { HomeRecentTrackCard } from "#app/components/home/home-recent-track-card.tsx";
import { PlaylistCard } from "#app/components/playlist-card.tsx";
import { type FullTrack } from "#app/types/frontend/shared.ts";
import { coverImageUrl } from "#app/utils/cover-image-url.ts";
import { cn } from "#app/utils/misc.tsx";

/** 2x the 112 px desktop artist tile. */
const artistCoverPixelSize = 224;

const focusRing =
  "outline-hidden ring-ring ring-offset-background ring-offset-2 focus-visible:ring-2";

function formatPlays(count: number) {
  return `${count} ${count === 1 ? "play" : "plays"}`;
}

/**
 * A horizontal strip of profile items. It never auto-advances: it scrolls by touch or
 * trackpad, and keyboard focus on an item scrolls it into view. `min-w-0` keeps a long strip
 * inside the page; the thin scrollbar sits under the items.
 */
export function ProfileStrip({
  labelledBy,
  children,
}: {
  labelledBy: string;
  children: ReactNode;
}) {
  return (
    <ul
      aria-labelledby={labelledBy}
      className="-mx-1 flex min-w-0 snap-x snap-mandatory gap-4 overflow-x-auto px-1 pt-1 pb-3 [scrollbar-width:thin]"
    >
      {children}
    </ul>
  );
}

function StripSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: (headingId: string) => ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={headingId} className="heading-section">
          {title}
        </h2>
        {action}
      </div>
      {children(headingId)}
    </section>
  );
}

export type ProfileTopArtist = {
  count: number;
  artist: { id: string; name: string; imageUrl: string | null };
};

/** Top artists: round covers that link to each artist page. */
export function TopArtistsStrip({ artists }: { artists: ProfileTopArtist[] }) {
  return (
    <StripSection title="Top artists">
      {(headingId) => (
        <ProfileStrip labelledBy={headingId}>
          {artists.map(({ artist, count }) => (
            <li key={artist.id} className="w-24 shrink-0 snap-start md:w-28">
              <Link
                to={`/artists/${artist.id}`}
                prefetch="intent"
                className={cn("press-feedback group block rounded-md", focusRing)}
              >
                <CoverArt
                  seed={{ title: artist.name }}
                  src={coverImageUrl(artist.imageUrl, artistCoverPixelSize) || null}
                  className="h-24 w-24 rounded-full bg-muted md:h-28 md:w-28"
                />
                <span className="mt-2 line-clamp-2 text-sm font-medium leading-snug break-words group-hover:text-primary">
                  {artist.name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {formatPlays(count)}
                </span>
              </Link>
            </li>
          ))}
        </ProfileStrip>
      )}
    </StripSection>
  );
}

export type ProfileRecentTrack = {
  /** "3 h ago", computed in the loader so server and client match. */
  playedAgo: string;
  /** The viewer may play this track (audio route rule) and it has audio. */
  playable: boolean;
  /** Owner only: the track has no audio yet. */
  archiving: boolean;
  track: FullTrack;
};

const musicQueueSource = { type: "music" } as const;

/**
 * Recently played: Home's recent-track cards. A card the viewer may play is a play button;
 * every other card links to the track page. Only the owner sees "View history".
 */
export function RecentlyPlayedProfileStrip({
  items,
  isOwner,
}: {
  items: ProfileRecentTrack[];
  isOwner: boolean;
}) {
  const playableTracks = items.filter((item) => item.playable).map((item) => item.track);
  return (
    <StripSection
      title="Recently played"
      action={
        isOwner ? (
          <Link
            to="/history"
            prefetch="intent"
            className={cn(
              "inline-flex min-h-11 items-center text-sm text-muted-foreground hover:underline md:min-h-0",
              focusRing,
            )}
          >
            View history
          </Link>
        ) : null
      }
    >
      {(headingId) => (
        <ProfileStrip labelledBy={headingId}>
          {items.map((item, index) => (
            <li key={item.track.id} className="shrink-0 snap-start">
              {item.playable ? (
                <HomeRecentTrackCard
                  track={item.track}
                  index={index}
                  playableTracks={playableTracks}
                  subtitle={item.playedAgo}
                  size="profile"
                  queueSource={musicQueueSource}
                />
              ) : (
                <HomeRecentTrackCard
                  track={item.track}
                  index={index}
                  playableTracks={playableTracks}
                  subtitle={item.playedAgo}
                  size="profile"
                  href={`/library/${item.track.id}`}
                  showArchivingBadge={item.archiving}
                />
              )}
            </li>
          ))}
        </ProfileStrip>
      )}
    </StripSection>
  );
}

export type ProfilePlaylist = {
  id: string;
  title: string;
  trackCount: number;
  /** First tracks by position, for the cover mosaic. */
  tracks: Array<{ id: string; coverImage: { objectKey: string } | null }>;
};

/** Playlists: Home's playlist cards, linking to each playlist, with no hover play or date. */
export function PlaylistsStrip({ playlists }: { playlists: ProfilePlaylist[] }) {
  return (
    <StripSection title="Playlists">
      {(headingId) => (
        <ProfileStrip labelledBy={headingId}>
          {playlists.map((playlist) => (
            <li key={playlist.id} className="w-[136px] shrink-0 snap-start md:w-36">
              <PlaylistCard
                id={playlist.id}
                variant="grid"
                to={`/playlists/${playlist.id}`}
                title={playlist.title}
                description={null}
                tracks={playlist.tracks}
                trackCount={playlist.trackCount}
                showPlayOverlay={false}
                showUpdated={false}
                // A playlist opens at its top, not at the profile's scroll position.
                preventScrollReset={false}
              />
            </li>
          ))}
        </ProfileStrip>
      )}
    </StripSection>
  );
}
