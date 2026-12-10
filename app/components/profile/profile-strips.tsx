import { type ReactNode } from "react";
import { Link } from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { CoverArt } from "#app/components/cover-art.tsx";
import { NowPlayingBars } from "#app/components/now-playing-bars.tsx";
import { PlaylistCard } from "#app/components/playlist-card.tsx";
import { TrackThumbnail } from "#app/components/track-thumbnail.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { type TopArtist } from "#app/features/listening-insights/top-artists.server.ts";
import { type RecentlyPlayedTrack } from "#app/features/recently-played/recently-played.server.ts";
import { coverImageUrl, nowPlayingCoverPixelSize } from "#app/utils/cover-image-url.ts";
import { cn } from "#app/utils/misc.tsx";

const focusRing =
  "outline-hidden ring-ring ring-offset-background ring-offset-2 focus-visible:ring-2";

/** Retina size for the round artist covers (`size-28` = 112px at md). */
const artistCoverPixelSize = 224;

/**
 * Horizontal strip for the profile: scrolls sideways, never auto-advances, and keeps
 * bottom padding so a scrollbar never covers content. Items are links or buttons, so
 * Tab scrolls them into view. Copied from Home's strips rather than shared: Home's carry
 * the History link and hover card.
 */
function ProfileStrip({ children }: { children: ReactNode }) {
  return (
    // role="list" keeps list semantics where `list-style: none` would drop them (Safari).
    <ul role="list" className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-3">
      {children}
    </ul>
  );
}

function formatPlays(count: number) {
  return `${count} ${count === 1 ? "play" : "plays"}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Fixed locale and time zone so server and client render the same date.
const playedDateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** "Just now", "12 min ago", "3 h ago", "Yesterday", "4 days ago", else "Dec 3". */
export function formatPlayedAgo(playedAt: Date | string, now: number) {
  const played = new Date(playedAt);
  const elapsed = Math.max(0, now - played.getTime());
  if (elapsed < MINUTE) return "Just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  const days = Math.floor(elapsed / DAY);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return playedDateFormat.format(played);
}

/** Top artists: round covers linking to the artist page. */
export function TopArtistsStrip({ artists }: { artists: TopArtist[] }) {
  return (
    <ProfileStrip>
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
              alt=""
              className="size-24 rounded-full bg-muted md:size-28"
            />
            <span className="mt-2 line-clamp-2 text-sm font-medium leading-snug group-hover:underline">
              {artist.name}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {formatPlays(count)}
            </span>
          </Link>
        </li>
      ))}
    </ProfileStrip>
  );
}

export type ProfileRecentItem = {
  playedAt: Date | string;
  /** The viewer may play this track (audio route rule) and it has audio. */
  playable: boolean;
  /** Owner only: the track has no audio yet. */
  archiving?: boolean;
  track: RecentlyPlayedTrack["track"];
};

type RecentTrack = ProfileRecentItem["track"];

const recentCardClass = cn(
  "press-feedback group block w-[136px] rounded-md text-left md:w-36",
  focusRing,
);

function RecentCover({ track, children }: { track: RecentTrack; children?: ReactNode }) {
  return (
    <div className="relative aspect-square overflow-hidden rounded-[10px] bg-muted">
      <TrackThumbnail
        title={track.title}
        artist={track.artist.name}
        coverImage={track.coverImage}
        alt=""
        size="lg"
        radius="grid"
        pixelSize={nowPlayingCoverPixelSize}
        className="h-full w-full"
      />
      {children}
    </div>
  );
}

function RecentText({
  item,
  now,
  isCurrent,
}: {
  item: ProfileRecentItem;
  now: number;
  isCurrent: boolean;
}) {
  return (
    <span className="mt-2 block space-y-0.5">
      <span
        className={cn(
          "line-clamp-2 text-sm font-medium leading-snug",
          isCurrent ? "text-brand-ink" : "group-hover:underline",
        )}
      >
        {item.track.title}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {item.track.artist.name} · {formatPlayedAgo(item.playedAt, now)}
      </span>
    </span>
  );
}

function PlayableRecentCard({
  item,
  now,
  playableTracks,
}: {
  item: ProfileRecentItem;
  now: number;
  playableTracks: RecentTrack[];
}) {
  const { currentTrack, isPlaying, isBuffering, pauseTrack, resumeTrack, playPlaylist } =
    useAudioPlayer();
  const { track } = item;
  const isCurrent = currentTrack?.id === track.id;
  const showPause = isCurrent && isPlaying;

  const handleClick = () => {
    if (isCurrent && isPlaying) {
      pauseTrack();
      return;
    }
    if (isCurrent) {
      resumeTrack();
      return;
    }
    const startIndex = playableTracks.findIndex((candidate) => candidate.id === track.id);
    if (startIndex < 0) return;
    // "music" has no spine reconstruction: a reload never rebuilds the viewer's library.
    playPlaylist(playableTracks, { type: "music" }, startIndex);
  };

  return (
    <button
      type="button"
      className={recentCardClass}
      onClick={handleClick}
      aria-label={`${showPause ? "Pause" : "Play"} ${track.title} by ${track.artist.name}, ${formatPlayedAgo(item.playedAt, now)}${isCurrent ? ", Now playing" : ""}`}
    >
      <RecentCover track={track}>
        {isCurrent ? (
          <NowPlayingBars
            playing={isPlaying && !isBuffering}
            chip
            className="absolute top-1.5 right-1.5 z-10"
          />
        ) : null}
        {/* Always visible: tap to act, no hover needed. */}
        <span
          aria-hidden="true"
          data-testid="recent-play-badge"
          className="absolute right-1.5 bottom-1.5 flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md"
        >
          <Icon name={showPause ? "pause" : "play"} className="size-4" />
        </span>
      </RecentCover>
      <RecentText item={item} now={now} isCurrent={isCurrent} />
    </button>
  );
}

function LinkRecentCard({ item, now }: { item: ProfileRecentItem; now: number }) {
  const { track } = item;
  return (
    <Link
      to={`/library/${track.id}`}
      prefetch="intent"
      className={recentCardClass}
      aria-label={`${track.title} by ${track.artist.name}, ${formatPlayedAgo(item.playedAt, now)}${item.archiving ? ", Archiving" : ""}`}
    >
      <RecentCover track={track}>
        {item.archiving ? (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
            Archiving
          </span>
        ) : null}
      </RecentCover>
      <RecentText item={item} now={now} isCurrent={false} />
    </Link>
  );
}

/**
 * Recently played on the profile: a card plays the strip's playable tracks from it for a
 * viewer who may play it (pause or resume when current), and links to the track page
 * otherwise. `now` comes from the loader so server and client agree on the relative time.
 */
export function RecentlyPlayedProfileStrip({
  items,
  now,
}: {
  items: ProfileRecentItem[];
  now: number;
}) {
  const playableTracks = items.filter((item) => item.playable).map((item) => item.track);
  return (
    <ProfileStrip>
      {items.map((item) => (
        <li key={item.track.id} className="shrink-0 snap-start">
          {item.playable ? (
            <PlayableRecentCard item={item} now={now} playableTracks={playableTracks} />
          ) : (
            <LinkRecentCard item={item} now={now} />
          )}
        </li>
      ))}
    </ProfileStrip>
  );
}

export type ProfilePlaylist = {
  id: string;
  title: string;
  trackCount: number;
  createdAt: Date | string;
  updatedAt: Date | string;
  tracks: Array<{
    id: string;
    title: string;
    duration: number | null;
    artist: { id: string; name: string };
    coverImage: { objectKey: string } | null;
  }>;
};

/** PUBLIC playlists as grid cards that link to the playlist (no play overlay). */
export function PlaylistsStrip({ playlists }: { playlists: ProfilePlaylist[] }) {
  return (
    <ProfileStrip>
      {playlists.map((playlist) => (
        <li key={playlist.id} className="w-[136px] shrink-0 snap-start md:w-36">
          <PlaylistCard
            id={playlist.id}
            variant="grid"
            showPlayButton={false}
            to={`/playlists/${playlist.id}`}
            title={playlist.title}
            description={null}
            tracks={playlist.tracks}
            trackCount={playlist.trackCount}
            createdAt={new Date(playlist.createdAt).toISOString()}
            updatedAt={new Date(playlist.updatedAt).toISOString()}
          />
        </li>
      ))}
    </ProfileStrip>
  );
}
