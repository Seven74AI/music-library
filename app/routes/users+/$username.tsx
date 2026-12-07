import { invariantResponse } from "@epic-web/invariant";
import { type LoaderFunctionArgs, Link, useLoaderData } from "react-router";
import { GeneralErrorBoundary } from "#app/components/error-boundary.tsx";
import { HomeRecentTrackCard } from "#app/components/home/home-recent-track-card.tsx";
import { MusicEntityHeader } from "#app/components/music-entity-header.tsx";
import { Button } from "#app/components/ui/button.tsx";
import { toast } from "#app/components/ui/use-toast.ts";
import {
  getHeavyRotationTracks,
  getProfileStats,
  getTopArtists,
  getTopTracks,
} from "#app/features/listening-insights/index.server.ts";
import { getRecentlyPlayedTracks } from "#app/features/recently-played/recently-played.server.ts";
import { getUserIdOrNull } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { getProfilePrivacy } from "#app/utils/profile-privacy.server.ts";
import { cn, getUserImgSrc } from "#app/utils/misc.tsx";
import { isPlayableTrack } from "#app/utils/playable-track.ts";
import { useOptionalUser } from "#app/utils/user.ts";
import { type Route } from "./+types/$username.ts";

// Fixed locale and time zone so server and client render the same "Month YYYY".
const joinedFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export async function loader({ params, request }: LoaderFunctionArgs) {
  const user = await prisma.user.findFirst({
    select: {
      id: true,
      name: true,
      username: true,
      bio: true,
      createdAt: true,
      image: { select: { id: true, objectKey: true } },
    },
    where: {
      username: params.username,
    },
  });

  invariantResponse(user, "User not found", { status: 404 });

  // Privacy is enforced at data time: a block whose toggle is off is never
  // computed and its key is omitted from the returned object entirely.
  const privacy = await getProfilePrivacy(user.id);
  const viewerId = await getUserIdOrNull(request);
  const isOwner = viewerId === user.id;

  const [topTracks, topArtists, totals, heavyRotation, recentlyPlayed, playlistRows] =
    await Promise.all([
      // One "Most played" switch gates both Top tracks and Heavy rotation (ADR-046).
      privacy.showMostPlayed ? getTopTracks({ userId: user.id }) : undefined,
      privacy.showTopArtists ? getTopArtists({ userId: user.id }) : undefined,
      privacy.showTotals ? getProfileStats({ userId: user.id }) : undefined,
      privacy.showMostPlayed
        ? getHeavyRotationTracks({ userId: user.id, window: "month", limit: 10 })
        : undefined,
      privacy.showRecentlyPlayed
        ? getRecentlyPlayedTracks({ userId: user.id, limit: 10 })
        : undefined,
      // Only PUBLIC playlists are listed (UNLISTED/PRIVATE never appear here, even
      // for the owner). Skipped entirely when the toggle is off.
      privacy.showPlaylists
        ? prisma.userPlaylist.findMany({
            where: { ownerId: user.id, visibility: "PUBLIC", deletedAt: null },
            select: {
              id: true,
              title: true,
              _count: { select: { tracks: true } },
            },
            orderBy: { updatedAt: "desc" },
          })
        : undefined,
    ]);
  const playlists = playlistRows?.map((row) => ({
    id: row.id,
    title: row.title,
    trackCount: row._count.tracks,
  }));

  return {
    user,
    userJoinedDisplay: joinedFormat.format(user.createdAt),
    ...(topTracks ? { topTracks } : {}),
    ...(topArtists ? { topArtists } : {}),
    ...(totals ? { totals } : {}),
    ...(heavyRotation ? { heavyRotation } : {}),
    ...(recentlyPlayed ? { recentlyPlayed } : {}),
    ...(playlists ? { playlists } : {}),
    // Only the owner learns which blocks are hidden (for the placeholder).
    ...(isOwner
      ? {
          hiddenBlocks: {
            mostPlayed: !privacy.showMostPlayed,
            topArtists: !privacy.showTopArtists,
            totals: !privacy.showTotals,
            recentlyPlayed: !privacy.showRecentlyPlayed,
            playlists: !privacy.showPlaylists,
          },
        }
      : {}),
  };
}

function formatListeningTime(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours} h ${minutes} min`;
  return `${minutes} min`;
}

function formatTrackCount(count: number) {
  return `${count} ${count === 1 ? "track" : "tracks"}`;
}

const factLabel = "text-sm font-medium text-muted-foreground";

/** Placeholder the owner sees in place of a block hidden from visitors. */
function HiddenSection({ title, className }: { title: string; className?: string }) {
  return (
    <section className={className}>
      <h2 className="heading-section mb-4">{title}</h2>
      <p className="text-sm text-muted-foreground">Hidden from visitors.</p>
    </section>
  );
}

type Totals = { plays: number; librarySize: number; listeningTimeSeconds: number };

/**
 * Listening totals, rendered twice: a three-column row under the header below `md`
 * (`variant="row"`) and a section in the rail from `md` (`variant="rail"`). The hidden
 * copy is removed with `display: none`, never a JavaScript viewport check.
 */
function ListeningTotals({
  totals,
  hidden,
  listeningSince,
  variant,
  className,
}: {
  totals: Totals | null;
  hidden: boolean;
  listeningSince: string;
  variant: "row" | "rail";
  className?: string;
}) {
  if (!totals) {
    return hidden ? <HiddenSection title="Listening" className={className} /> : null;
  }
  if (variant === "row") {
    return (
      <section className={className}>
        <h2 className="sr-only">Listening</h2>
        <dl className="grid grid-cols-3 gap-2 border-y py-4">
          <div className="min-w-0">
            <dt className={factLabel}>Plays</dt>
            <dd className="text-base">{totals.plays}</dd>
          </div>
          <div className="min-w-0">
            <dt className={factLabel}>Listening</dt>
            <dd className="text-base">{formatListeningTime(totals.listeningTimeSeconds)}</dd>
          </div>
          <div className="min-w-0">
            <dt className={factLabel}>Library</dt>
            <dd className="text-base">{formatTrackCount(totals.librarySize)}</dd>
          </div>
        </dl>
      </section>
    );
  }
  return (
    <section className={className}>
      <h2 className="heading-section mb-4">Listening</h2>
      <dl className="grid grid-cols-2 gap-4">
        <div>
          <dt className={factLabel}>Completed plays</dt>
          <dd className="text-base">{totals.plays}</dd>
        </div>
        <div>
          <dt className={factLabel}>Listening time</dt>
          <dd className="text-base">{formatListeningTime(totals.listeningTimeSeconds)}</dd>
        </div>
        <div>
          <dt className={factLabel}>Library</dt>
          <dd className="text-base">{formatTrackCount(totals.librarySize)}</dd>
        </div>
        <div>
          <dt className={factLabel}>Listening since</dt>
          <dd className="text-base">{listeningSince}</dd>
        </div>
      </dl>
    </section>
  );
}

type CardTrack = Parameters<typeof HomeRecentTrackCard>[0]["track"];

/**
 * Profile-specific grid of track cards. Deliberately not the hub strips: those
 * link to owner-gated pages ("View history") that are wrong on a public profile.
 * Playback stays owner-gated server-side; visitors see the same cards.
 */
function TrackCardGrid({ tracks }: { tracks: CardTrack[] }) {
  const playableTracks = tracks.filter(isPlayableTrack);
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {tracks.map((track, index) => (
        // HomeRecentTrackCard hardcodes a strip width; force it to fill the grid cell.
        <li key={track.id} className="[&>button]:w-full">
          <HomeRecentTrackCard track={track} index={index} playableTracks={playableTracks} />
        </li>
      ))}
    </ul>
  );
}

const headerButtonClass = "h-11 md:h-10";

export default function ProfileRoute() {
  const data = useLoaderData<typeof loader>();
  const user = data.user;
  const userDisplayName = user.name ?? user.username;
  const loggedInUser = useOptionalUser();
  const isLoggedInUser = user.id === loggedInUser?.id;

  const copyProfileLink = async () => {
    const url = `${window.location.origin}/users/${user.username}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ description: "Link copied.", variant: "success" });
    } catch {
      toast({ description: "Couldn't copy the link. Try again.", variant: "destructive" });
    }
  };

  // Totals show under the same condition as before: data present and any value above zero.
  const totals =
    data.totals &&
    (data.totals.plays > 0 || data.totals.librarySize > 0 || data.totals.listeningTimeSeconds > 0)
      ? data.totals
      : null;
  const totalsHidden = Boolean(data.hiddenBlocks?.totals);
  const hasRail = Boolean(totals) || totalsHidden;

  const hasTopTracks = Boolean(data.topTracks && data.topTracks.length > 0);
  const hasTopArtists = Boolean(data.topArtists && data.topArtists.length > 0);
  const hasHeavyRotation = Boolean(data.heavyRotation && data.heavyRotation.length > 0);
  const hasRecentlyPlayed = Boolean(data.recentlyPlayed && data.recentlyPlayed.length > 0);
  const hasPlaylists = Boolean(data.playlists && data.playlists.length > 0);
  const hidden = data.hiddenBlocks;
  const hasMainContent =
    hasTopTracks ||
    hasTopArtists ||
    hasHeavyRotation ||
    hasRecentlyPlayed ||
    hasPlaylists ||
    Boolean(
      hidden &&
      (hidden.mostPlayed || hidden.topArtists || hidden.recentlyPlayed || hidden.playlists),
    );
  // The rail column only exists when both sides have something at md and up.
  const hasTwoColumns = hasRail && hasMainContent;

  return (
    <div className="py-8">
      <MusicEntityHeader
        label="Listener"
        title={userDisplayName}
        centerOnMobile
        imageShape="circle"
        imageUrl={getUserImgSrc(user.image?.objectKey)}
        // The name is the <h1> beside it: the photo adds nothing for screen readers.
        imageAlt=""
        // Generated covers are for music only: the default avatar is a transparent PNG, so
        // drop the generated layer under it and show the photo on a muted circle instead.
        imageClassName="h-28 w-28 bg-muted md:h-48 md:w-48 [&>img:first-child]:hidden"
        metadata={
          <p className="text-sm text-muted-foreground">
            @{user.username} · Joined {data.userJoinedDisplay}
          </p>
        }
        description={user.bio}
        actions={
          <div className="flex flex-wrap justify-center gap-2 md:justify-start">
            {isLoggedInUser ? (
              <Button variant="outline" asChild className={headerButtonClass}>
                <Link to="/settings/profile" prefetch="intent">
                  Edit profile
                </Link>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className={headerButtonClass}
              onClick={() => void copyProfileLink()}
            >
              Copy profile link
            </Button>
          </div>
        }
      />

      <ListeningTotals
        totals={totals}
        hidden={totalsHidden}
        listeningSince={data.userJoinedDisplay}
        variant="row"
        className="mb-8 md:hidden"
      />

      <div
        className={cn(
          "grid grid-cols-1 gap-10",
          hasTwoColumns && "md:grid-cols-[minmax(0,1fr)_340px]",
          // The main column is empty at md and up: drop the gap above the full-width rail.
          !hasMainContent && "md:gap-0",
        )}
      >
        <div className="flex min-w-0 flex-col gap-10">
          {data.topTracks && hasTopTracks ? (
            <section aria-labelledby="top-tracks-heading">
              <h2 id="top-tracks-heading" className="heading-section mb-4">
                Top tracks
              </h2>
              <ol className="flex flex-col gap-2">
                {data.topTracks.map((row, index) => (
                  <li key={row.track.id} className="flex items-baseline gap-3">
                    <span className="w-6 text-right text-muted-foreground">{index + 1}</span>
                    <span className="font-medium">{row.track.title}</span>
                    <span className="text-muted-foreground">{row.track.artist.name}</span>
                    <span className="ml-auto text-muted-foreground">
                      {row.count} {row.count === 1 ? "play" : "plays"}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : hidden?.mostPlayed ? (
            <HiddenSection title="Top tracks" />
          ) : null}

          {data.topArtists && hasTopArtists ? (
            <section aria-labelledby="top-artists-heading">
              <h2 id="top-artists-heading" className="heading-section mb-4">
                Top artists
              </h2>
              <ol className="flex flex-col gap-2">
                {data.topArtists.map((row, index) => (
                  <li key={row.artist.id} className="flex items-baseline gap-3">
                    <span className="w-6 text-right text-muted-foreground">{index + 1}</span>
                    <span className="font-medium">{row.artist.name}</span>
                    <span className="ml-auto text-muted-foreground">
                      {row.count} {row.count === 1 ? "play" : "plays"}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : hidden?.topArtists ? (
            <HiddenSection title="Top artists" />
          ) : null}

          {data.heavyRotation && hasHeavyRotation ? (
            <section aria-labelledby="heavy-rotation-heading">
              <h2 id="heavy-rotation-heading" className="heading-section mb-4">
                Heavy rotation
              </h2>
              <TrackCardGrid tracks={data.heavyRotation.map((item) => item.track as CardTrack)} />
            </section>
          ) : hidden?.mostPlayed ? (
            <HiddenSection title="Heavy rotation" />
          ) : null}

          {data.recentlyPlayed && hasRecentlyPlayed ? (
            <section aria-labelledby="recently-played-heading">
              <h2 id="recently-played-heading" className="heading-section mb-4">
                Recently played
              </h2>
              <TrackCardGrid tracks={data.recentlyPlayed.map((item) => item.track as CardTrack)} />
            </section>
          ) : hidden?.recentlyPlayed ? (
            <HiddenSection title="Recently played" />
          ) : null}

          {data.playlists && hasPlaylists ? (
            <section aria-labelledby="playlists-heading">
              <h2 id="playlists-heading" className="heading-section mb-4">
                Playlists
              </h2>
              <ul className="flex flex-col gap-2">
                {data.playlists.map((playlist) => (
                  <li key={playlist.id} className="flex items-baseline gap-3">
                    <Link
                      to={`/playlists/${playlist.id}`}
                      prefetch="intent"
                      className="font-medium hover:underline"
                    >
                      {playlist.title}
                    </Link>
                    <span className="ml-auto text-muted-foreground">
                      {formatTrackCount(playlist.trackCount)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : hidden?.playlists ? (
            <HiddenSection title="Playlists" />
          ) : null}
        </div>

        {hasRail ? (
          <aside aria-label="Listening" className="hidden min-w-0 flex-col gap-8 md:flex">
            <ListeningTotals
              totals={totals}
              hidden={totalsHidden}
              listeningSince={data.userJoinedDisplay}
              variant="rail"
            />
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export const meta: Route.MetaFunction = ({ loaderData, params }) => {
  const displayName = loaderData?.user.name ?? params.username;
  return [
    { title: `${displayName} | Music Library` },
    {
      name: "description",
      content: `Profile of ${displayName} on Music Library`,
    },
  ];
};

function UserNotFound404({
  params,
}: {
  error: { data?: unknown };
  params: Record<string, string | undefined>;
}) {
  return <p>No user with the username "{params.username}" exists</p>;
}

export function ErrorBoundary() {
  return <GeneralErrorBoundary statusHandlers={{ 404: UserNotFound404 }} />;
}
