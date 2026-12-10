import { invariantResponse } from "@epic-web/invariant";
import { type LoaderFunctionArgs, Link, useLoaderData } from "react-router";
import { GeneralErrorBoundary } from "#app/components/error-boundary.tsx";
import { MusicEntityHeader } from "#app/components/music-entity-header.tsx";
import {
  type MostPlayedData,
  type MostPlayedPeriod,
  MostPlayedSection,
} from "#app/components/profile/most-played-section.tsx";
import {
  PlaylistsStrip,
  RecentlyPlayedProfileStrip,
  TopArtistsStrip,
} from "#app/components/profile/profile-strips.tsx";
import { Button } from "#app/components/ui/button.tsx";
import { toast } from "#app/components/ui/use-toast.ts";
import {
  getHeavyRotationTracks,
  getProfileStats,
  getTopArtists,
  getTopGenres,
  getTopTracks,
} from "#app/features/listening-insights/index.server.ts";
import { badgesForCurators } from "#app/features/curator/badges.server.ts";
import { getRecentlyPlayedTracks } from "#app/features/recently-played/recently-played.server.ts";
import { getUserIdOrNull } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { getProfilePrivacy } from "#app/utils/profile-privacy.server.ts";
import { cn, getUserImgSrc } from "#app/utils/misc.tsx";
import { hasRole, ROLES } from "#app/utils/permissions.ts";
import { isPlayableTrack } from "#app/utils/playable-track.ts";
import { getAccessibleTrackIds } from "#app/utils/track-ownership.server.ts";
import { useOptionalUser } from "#app/utils/user.ts";
import { type Route } from "./+types/$username.ts";

// Fixed locale and time zone so server and client render the same "Month YYYY".
const joinedFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** `?period=month|all`; anything else counts as no choice. */
function parsePeriod(value: string | null): MostPlayedPeriod | null {
  return value === "month" || value === "all" ? value : null;
}

/**
 * The Most played section's data. This month is always fetched (it picks the default); all
 * time only when asked for or when the month is empty. Each row is `playable` only for a
 * signed-in viewer who may play the track under the audio routes' rule and when it has
 * audio; other rows ship no audio files. Undefined when neither list has a track.
 */
async function getMostPlayed({
  userId,
  viewerId,
  requested,
}: {
  userId: string;
  viewerId: string | null;
  requested: MostPlayedPeriod | null;
}): Promise<MostPlayedData | undefined> {
  const month = await getHeavyRotationTracks({ userId, window: "month", limit: 10 });
  const allTime =
    requested === "all" || month.length === 0 ? await getTopTracks({ userId, limit: 10 }) : [];
  if (month.length === 0 && allTime.length === 0) return undefined;

  const period: MostPlayedPeriod = requested ?? (month.length > 0 ? "month" : "all");
  const rows =
    period === "month"
      ? month.map((item) => ({ count: item.completedCount, track: item.track }))
      : allTime.map((item) => ({ count: item.count, track: item.track }));

  const accessible = viewerId
    ? await getAccessibleTrackIds({ userId: viewerId, trackIds: rows.map((row) => row.track.id) })
    : new Set<string>();

  return {
    period,
    tracks: rows.map((row) => {
      const playable = accessible.has(row.track.id) && isPlayableTrack(row.track);
      return {
        count: row.count,
        playable,
        track: playable ? row.track : { ...row.track, audioFiles: [] },
      };
    }),
  };
}

/** Playlist tracks used for the card's cover collage. */
const PLAYLIST_COVER_TRACKS = 4;

/**
 * Recently played, with each card `playable` under the same rule as Most played: a
 * signed-in viewer the audio route would serve, and the track has audio. Other cards ship
 * no audio files. `archiving` (no audio yet) is sent to the owner only.
 */
async function getProfileRecentlyPlayed({
  userId,
  viewerId,
  isOwner,
}: {
  userId: string;
  viewerId: string | null;
  isOwner: boolean;
}) {
  const recent = await getRecentlyPlayedTracks({ userId, limit: 10 });
  const accessible = viewerId
    ? await getAccessibleTrackIds({ userId: viewerId, trackIds: recent.map((r) => r.track.id) })
    : new Set<string>();
  return recent.map((item) => {
    const hasAudio = isPlayableTrack(item.track);
    const playable = accessible.has(item.track.id) && hasAudio;
    const card: { playedAt: Date; playable: boolean; archiving?: true; track: typeof item.track } =
      {
        playedAt: item.playedAt,
        playable,
        track: playable ? item.track : { ...item.track, audioFiles: [] },
      };
    if (isOwner && !hasAudio) card.archiving = true;
    return card;
  });
}

export async function loader({ params, request }: LoaderFunctionArgs) {
  const found = await prisma.user.findFirst({
    select: {
      id: true,
      name: true,
      username: true,
      bio: true,
      createdAt: true,
      image: { select: { id: true, objectKey: true } },
      roles: { select: { name: true } },
    },
    where: {
      username: params.username,
    },
  });

  invariantResponse(found, "User not found", { status: 404 });
  // Roles only decide the curator label and badges; they are never sent to the page.
  const { roles, ...user } = found;
  const isCurator = hasRole({ roles }, ROLES.curator);

  // Privacy is enforced at data time: a block whose toggle is off is never
  // computed and its key is omitted from the returned object entirely.
  const privacy = await getProfilePrivacy(user.id);
  const viewerId = await getUserIdOrNull(request);
  const isOwner = viewerId === user.id;

  const requestedPeriod = parsePeriod(new URL(request.url).searchParams.get("period"));

  const [mostPlayed, topGenres, curatorBadges, topArtists, totals, recentlyPlayed, playlistRows] =
    await Promise.all([
      // One "Most played" switch gates the whole section and both of its queries (ADR-046).
      privacy.showMostPlayed
        ? getMostPlayed({ userId: user.id, viewerId, requested: requestedPeriod })
        : undefined,
      // Top genres are derived from the all-time most played tracks: the same switch hides them.
      privacy.showMostPlayed ? getTopGenres({ userId: user.id }) : undefined,
      // Read-only: the profile never awards badges. Leftover badges of a former curator stay hidden.
      isCurator
        ? badgesForCurators([user.id]).then((byCurator) => byCurator.get(user.id) ?? [])
        : undefined,
      privacy.showTopArtists ? getTopArtists({ userId: user.id }) : undefined,
      privacy.showTotals ? getProfileStats({ userId: user.id }) : undefined,
      privacy.showRecentlyPlayed
        ? getProfileRecentlyPlayed({ userId: user.id, viewerId, isOwner })
        : undefined,
      // Only PUBLIC playlists are listed (UNLISTED/PRIVATE never appear here, even
      // for the owner). Skipped entirely when the toggle is off.
      privacy.showPlaylists
        ? prisma.userPlaylist.findMany({
            where: { ownerId: user.id, visibility: "PUBLIC", deletedAt: null },
            select: {
              id: true,
              title: true,
              createdAt: true,
              updatedAt: true,
              _count: { select: { tracks: true } },
              tracks: {
                orderBy: { position: "asc" },
                take: PLAYLIST_COVER_TRACKS,
                select: {
                  track: {
                    select: {
                      id: true,
                      title: true,
                      duration: true,
                      artist: { select: { id: true, name: true } },
                      coverImage: { select: { objectKey: true } },
                    },
                  },
                },
              },
            },
            orderBy: { updatedAt: "desc" },
          })
        : undefined,
    ]);
  const playlists = playlistRows?.map((row) => ({
    id: row.id,
    title: row.title,
    trackCount: row._count.tracks,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    tracks: row.tracks.map((entry) => entry.track),
  }));

  return {
    user,
    userJoinedDisplay: joinedFormat.format(user.createdAt),
    isCurator,
    ...(curatorBadges?.length ? { curatorBadges } : {}),
    ...(mostPlayed ? { mostPlayed } : {}),
    ...(topGenres?.length ? { topGenres } : {}),
    ...(topArtists ? { topArtists } : {}),
    ...(totals ? { totals } : {}),
    // One clock for the relative "played" labels, so server and client render the same text.
    ...(recentlyPlayed ? { recentlyPlayed, now: Date.now() } : {}),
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

/** Neutral slate pills (never indigo, never links): genres and curator badges. */
function PillSection({
  id,
  title,
  items,
}: {
  id: string;
  title: string;
  items: ReadonlyArray<{ key: string; label: string }>;
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="heading-section mb-4">
        {title}
      </h2>
      <ul className="flex flex-wrap gap-2">
        {items.map((item) => (
          <li
            key={item.key}
            className="inline-flex min-h-7 items-center rounded-full bg-secondary px-3 py-1 text-sm text-secondary-foreground"
          >
            {item.label}
          </li>
        ))}
      </ul>
    </section>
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
  const topGenres = data.topGenres ?? [];
  const curatorBadges = data.curatorBadges ?? [];
  // Top genres and Curator show at every width (after Playlists below md); totals only in
  // the rail from md, since the phone row carries them below md.
  const hasDetails = topGenres.length > 0 || curatorBadges.length > 0;
  const hasRail = Boolean(totals) || totalsHidden || hasDetails;

  const hasTopArtists = Boolean(data.topArtists && data.topArtists.length > 0);
  const hasRecentlyPlayed = Boolean(data.recentlyPlayed && data.recentlyPlayed.length > 0);
  const hasPlaylists = Boolean(data.playlists && data.playlists.length > 0);
  const hidden = data.hiddenBlocks;
  const hasMainContent =
    Boolean(data.mostPlayed) ||
    hasTopArtists ||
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
        label={data.isCurator ? "Listener · Curator" : "Listener"}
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
          // The main column is empty: drop the gap above the full-width rail.
          !hasMainContent && "gap-0",
        )}
      >
        <div className="flex min-w-0 flex-col gap-10">
          {data.mostPlayed ? (
            // Keyed by listener: moving to another profile resets "Show all".
            <MostPlayedSection key={user.id} mostPlayed={data.mostPlayed} />
          ) : hidden?.mostPlayed ? (
            <HiddenSection title="Most played" />
          ) : null}

          {data.topArtists && hasTopArtists ? (
            <section aria-labelledby="top-artists-heading">
              <h2 id="top-artists-heading" className="heading-section mb-4">
                Top artists
              </h2>
              <TopArtistsStrip artists={data.topArtists} />
            </section>
          ) : hidden?.topArtists ? (
            <HiddenSection title="Top artists" />
          ) : null}

          {data.recentlyPlayed && hasRecentlyPlayed ? (
            <section aria-labelledby="recently-played-heading">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 id="recently-played-heading" className="heading-section">
                  Recently played
                </h2>
                {isLoggedInUser ? (
                  <Link
                    to="/history"
                    prefetch="intent"
                    className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:underline md:min-h-0"
                  >
                    View history
                  </Link>
                ) : null}
              </div>
              <RecentlyPlayedProfileStrip
                items={data.recentlyPlayed}
                now={data.now ?? Date.now()}
              />
            </section>
          ) : hidden?.recentlyPlayed ? (
            <HiddenSection title="Recently played" />
          ) : null}

          {data.playlists && hasPlaylists ? (
            <section aria-labelledby="playlists-heading">
              <h2 id="playlists-heading" className="heading-section mb-4">
                Playlists
              </h2>
              <PlaylistsStrip playlists={data.playlists} />
            </section>
          ) : hidden?.playlists ? (
            <HiddenSection title="Playlists" />
          ) : null}
        </div>

        {hasRail ? (
          <aside
            aria-label="Listener details"
            className={cn("min-w-0 flex-col gap-8", hasDetails ? "flex" : "hidden md:flex")}
          >
            <ListeningTotals
              totals={totals}
              hidden={totalsHidden}
              listeningSince={data.userJoinedDisplay}
              variant="rail"
              className="hidden md:block"
            />
            {topGenres.length > 0 ? (
              <PillSection
                id="top-genres-heading"
                title="Top genres"
                items={topGenres.map((genre) => ({ key: genre.id, label: genre.name }))}
              />
            ) : null}
            {curatorBadges.length > 0 ? (
              <PillSection
                id="curator-heading"
                title="Curator"
                items={curatorBadges.map((badge) => ({ key: badge.type, label: badge.label }))}
              />
            ) : null}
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
