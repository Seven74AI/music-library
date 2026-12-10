import { invariantResponse } from "@epic-web/invariant";
import { useId } from "react";
import {
  isRouteErrorResponse,
  type LoaderFunctionArgs,
  Link,
  useLoaderData,
  useParams,
  useRouteError,
  useSearchParams,
} from "react-router";
import { MusicEntityHeader } from "#app/components/music-entity-header.tsx";
import { PageErrorBoundary } from "#app/components/page-error.tsx";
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
import { SectionPrivacySwitch } from "#app/components/profile/section-privacy-switch.tsx";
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
import {
  getWeeklyWrap,
  type WeeklyWrapSummary,
} from "#app/features/weekly-wrap/weekly-wrap.server.ts";
import { getUserIdOrNull } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { getProfilePrivacy } from "#app/utils/profile-privacy.server.ts";
import {
  PROFILE_PRIVACY_FIELDS,
  PROFILE_SECTIONS,
  type ProfilePrivacyField,
  type ProfileVisibility,
} from "#app/utils/profile-privacy.ts";
import { cn, getUserImgSrc } from "#app/utils/misc.tsx";
import { hasRole, ROLES } from "#app/utils/permissions.ts";
import { isPlayableTrack } from "#app/utils/playable-track.ts";
import { getAccessibleTrackIds } from "#app/utils/track-ownership.server.ts";
import { type Route } from "./+types/$username.ts";

// Fixed locale and time zone so server and client render the same "Month YYYY".
const joinedFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * Who is looking: the owner, the owner previewing the visitor view (`?as=visitor`), or
 * anyone else. Decided from the session only; `?as=visitor` changes nothing for others.
 */
export type ProfileViewMode = "owner" | "preview" | "visitor";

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

  const privacy = await getProfilePrivacy(user.id);
  const viewerId = await getUserIdOrNull(request);
  const searchParams = new URL(request.url).searchParams;
  const mode: ProfileViewMode =
    viewerId !== user.id ? "visitor" : searchParams.get("as") === "visitor" ? "preview" : "owner";
  const isOwnerView = mode === "owner";
  // Privacy is enforced at data time: for a visitor (and the owner's preview) a block whose
  // switch is off is never computed and its key is omitted entirely. The owner sees it all.
  const show = (field: ProfilePrivacyField) => isOwnerView || privacy[field];

  const requestedPeriod = parsePeriod(searchParams.get("period"));

  const [
    mostPlayed,
    topGenres,
    curatorBadges,
    topArtists,
    totals,
    recentlyPlayed,
    playlistRows,
    thisWeek,
  ] = await Promise.all([
    // One "Most played" switch gates the whole section and both of its queries (ADR-046).
    show("showMostPlayed")
      ? getMostPlayed({ userId: user.id, viewerId, requested: requestedPeriod })
      : undefined,
    // Top genres are derived from the all-time most played tracks: the same switch hides them.
    show("showMostPlayed") ? getTopGenres({ userId: user.id }) : undefined,
    // Read-only: the profile never awards badges. Leftover badges of a former curator stay hidden.
    isCurator
      ? badgesForCurators([user.id]).then((byCurator) => byCurator.get(user.id) ?? [])
      : undefined,
    show("showTopArtists") ? getTopArtists({ userId: user.id }) : undefined,
    show("showTotals") ? getProfileStats({ userId: user.id }) : undefined,
    show("showRecentlyPlayed")
      ? getProfileRecentlyPlayed({ userId: user.id, viewerId, isOwner: isOwnerView })
      : undefined,
    // Only PUBLIC playlists are listed (UNLISTED/PRIVATE never appear here, even
    // for the owner). Skipped entirely when the toggle is off.
    show("showPlaylists")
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
    // The private This week card: the owner only, never the preview.
    isOwnerView ? getWeeklyWrap(user.id) : undefined,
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
    mode,
    // Only the owner learns which sections are hidden, and their week.
    ...(isOwnerView
      ? {
          visibility: Object.fromEntries(
            PROFILE_PRIVACY_FIELDS.map((field) => [PROFILE_SECTIONS[field].key, privacy[field]]),
          ) as ProfileVisibility,
          thisWeek: thisWeek ?? null,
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

type Totals = { plays: number; librarySize: number; listeningTimeSeconds: number };

/** The owner's switch for one section; null for a visitor or the preview. */
function privacySwitch(visibility: ProfileVisibility | undefined, field: ProfilePrivacyField) {
  return visibility ? (
    <SectionPrivacySwitch field={field} saved={visibility[PROFILE_SECTIONS[field].key]} />
  ) : null;
}

/** On the owner's view, a section hidden from visitors is dimmed (never its switch). */
function isDimmed(visibility: ProfileVisibility | undefined, field: ProfilePrivacyField) {
  return visibility ? !visibility[PROFILE_SECTIONS[field].key] : false;
}

/**
 * A main-column section: the heading with optional actions beside it (the owner's switch,
 * View history), then the content. `dimmed` fades the heading and content, not the actions.
 */
function ProfileSection({
  title,
  actions,
  dimmed = false,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  dimmed?: boolean;
  children: React.ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className={cn("heading-section", dimmed && "opacity-50")}>
          {title}
        </h2>
        {actions ? <div className="flex flex-wrap items-center gap-x-4">{actions}</div> : null}
      </div>
      <div className={cn(dimmed && "opacity-50")}>{children}</div>
    </section>
  );
}

/**
 * Listening totals, rendered twice: a three-column row under the header below `md`
 * (`variant="row"`) and a section in the rail from `md` (`variant="rail"`). The hidden
 * copy is removed with `display: none`, never a JavaScript viewport check. On the owner's
 * view both copies carry the Listening switch.
 */
function ListeningTotals({
  totals,
  listeningSince,
  variant,
  visibility,
  className,
}: {
  totals: Totals;
  listeningSince: string;
  variant: "row" | "rail";
  visibility: ProfileVisibility | undefined;
  className?: string;
}) {
  const dimmed = isDimmed(visibility, "showTotals");
  const toggle = privacySwitch(visibility, "showTotals");
  if (variant === "row") {
    return (
      <section className={className}>
        <h2 className="sr-only">Listening</h2>
        {toggle ? <div className="flex justify-end">{toggle}</div> : null}
        <dl className={cn("grid grid-cols-3 gap-2 border-y py-4", dimmed && "opacity-50")}>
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
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className={cn("heading-section", dimmed && "opacity-50")}>Listening</h2>
        {toggle}
      </div>
      <dl className={cn("grid grid-cols-2 gap-4", dimmed && "opacity-50")}>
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

/** The owner's private weekly summary; never sent to a visitor or the preview. */
function ThisWeekCard({ wrap, className }: { wrap: WeeklyWrapSummary; className?: string }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={cn("rounded-2xl border p-4", className)}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className="heading-section">
          This week
        </h2>
        <p className="text-sm text-muted-foreground">Only you see this</p>
      </div>
      <dl className={cn("grid gap-2", wrap.dayStreak != null ? "grid-cols-3" : "grid-cols-2")}>
        <div className="min-w-0">
          <dt className={factLabel}>Finishes</dt>
          <dd className="text-base">{wrap.finishes}</dd>
        </div>
        <div className="min-w-0">
          <dt className={factLabel}>Tracks</dt>
          <dd className="text-base">{wrap.uniqueTracks}</dd>
        </div>
        {wrap.dayStreak != null ? (
          <div className="min-w-0">
            <dt className={factLabel}>Day streak</dt>
            <dd className="text-base">{wrap.dayStreak}</dd>
          </div>
        ) : null}
      </dl>
      <Link
        to="/history"
        prefetch="intent"
        className="mt-2 inline-flex min-h-11 items-center text-sm text-muted-foreground hover:underline md:min-h-0"
      >
        View history
      </Link>
    </section>
  );
}

/** Neutral slate pills (never indigo, never links): genres and curator badges. */
function PillSection({
  id,
  title,
  items,
  dimmed = false,
}: {
  id: string;
  title: string;
  items: ReadonlyArray<{ key: string; label: string }>;
  dimmed?: boolean;
}) {
  return (
    <section aria-labelledby={id} className={cn(dimmed && "opacity-50")}>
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
const quietLinkClass =
  "inline-flex min-h-11 items-center text-sm text-muted-foreground hover:underline md:min-h-0";

export default function ProfileRoute() {
  const data = useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();
  const user = data.user;
  const userDisplayName = user.name ?? user.username;
  const isOwnerView = data.mode === "owner";
  const visibility = data.visibility;
  const profilePath = `/users/${user.username}`;

  // Entering and leaving the visitor preview keeps the other params (such as `?period=`).
  const previewParams = new URLSearchParams(searchParams);
  previewParams.set("as", "visitor");
  const ownerParams = new URLSearchParams(searchParams);
  ownerParams.delete("as");
  const ownerSearch = ownerParams.toString();

  const copyProfileLink = async () => {
    const url = `${window.location.origin}${profilePath}`;
    try {
      await navigator.clipboard.writeText(url);
      toast({ description: "Link copied.", variant: "success" });
    } catch {
      toast({ description: "Couldn't copy the link. Try again.", variant: "destructive" });
    }
  };

  // Totals show under the same condition as before: data present and any value above zero.
  const anyTotals =
    data.totals &&
    (data.totals.plays > 0 || data.totals.librarySize > 0 || data.totals.listeningTimeSeconds > 0)
      ? data.totals
      : null;
  const thisWeek = data.thisWeek ?? null;
  const topGenres = data.topGenres ?? [];
  const curatorBadges = data.curatorBadges ?? [];

  const hasTopArtists = Boolean(data.topArtists && data.topArtists.length > 0);
  const hasRecentlyPlayed = Boolean(data.recentlyPlayed && data.recentlyPlayed.length > 0);
  const hasPlaylists = Boolean(data.playlists && data.playlists.length > 0);
  const hasMainContent =
    Boolean(data.mostPlayed) || hasTopArtists || hasRecentlyPlayed || hasPlaylists;
  // Decided from what the loader returned, so a visitor cannot tell hidden sections from
  // a listener with nothing to show. Library size alone is not content (no plays yet), and
  // curator badges are not listening content.
  const isEmpty =
    !hasMainContent && !(anyTotals && anyTotals.plays > 0) && topGenres.length === 0 && !thisWeek;
  // An empty profile shows the empty line instead of the Listening totals.
  const totals = isEmpty ? null : anyTotals;
  // Top genres and Curator show at every width (after Playlists below md); This week and
  // totals only in the rail from md, since they sit under the header below md.
  const hasDetails = topGenres.length > 0 || curatorBadges.length > 0;
  const hasRail = Boolean(totals) || Boolean(thisWeek) || hasDetails;
  // The rail column only exists when both sides have something at md and up.
  const hasTwoColumns = hasRail && hasMainContent;
  const visibleCount = visibility ? Object.values(visibility).filter(Boolean).length : 0;

  return (
    <div className="py-8">
      {data.mode === "preview" ? (
        <section
          aria-label="Visitor preview"
          className="mb-6 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b pb-2"
        >
          <p className="text-sm">This is how visitors see your profile.</p>
          <Link
            to={{ pathname: profilePath, search: ownerSearch ? `?${ownerSearch}` : "" }}
            className={cn(quietLinkClass, "text-foreground underline")}
          >
            Back to your view
          </Link>
        </section>
      ) : null}

      <MusicEntityHeader
        label={data.isCurator ? "Listener · Curator" : "Listener"}
        title={userDisplayName}
        centerOnMobile
        imageShape="circle"
        // No photo, or a photo that fails to load: the generated cover seeded from the
        // username shows in the round frame, never the default silhouette.
        imageUrl={user.image ? getUserImgSrc(user.image.objectKey) : null}
        coverSeed={{ title: user.username }}
        // The name is the <h1> beside it: the photo adds nothing for screen readers.
        imageAlt=""
        imageClassName="h-28 w-28 md:h-48 md:w-48"
        metadata={
          <p className="text-sm text-muted-foreground">
            @{user.username} · Joined {data.userJoinedDisplay}
          </p>
        }
        description={user.bio}
        actions={
          <div className="flex flex-wrap justify-center gap-2 md:justify-start">
            {isOwnerView ? (
              <>
                <Button variant="outline" asChild className={headerButtonClass}>
                  <Link to="/settings/profile" prefetch="intent">
                    Edit profile
                  </Link>
                </Button>
                <Button variant="outline" asChild className={headerButtonClass}>
                  <Link to={{ pathname: profilePath, search: `?${previewParams.toString()}` }}>
                    View as visitor
                  </Link>
                </Button>
              </>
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

      {isEmpty ? (
        <ProfileEmpty name={userDisplayName} isOwner={isOwnerView} />
      ) : visibility ? (
        <div className="mb-8 text-sm text-muted-foreground">
          <p>
            This is your profile. Switch a section off to hide it from visitors; you still see it
            here.
          </p>
          <p>
            {visibleCount} of {PROFILE_PRIVACY_FIELDS.length} sections visible
          </p>
        </div>
      ) : null}

      {totals ? (
        <ListeningTotals
          totals={totals}
          listeningSince={data.userJoinedDisplay}
          variant="row"
          visibility={visibility}
          className="mb-8 md:hidden"
        />
      ) : null}
      {thisWeek ? <ThisWeekCard wrap={thisWeek} className="mb-8 md:hidden" /> : null}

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
            <MostPlayedSection
              key={user.id}
              mostPlayed={data.mostPlayed}
              headerAction={privacySwitch(visibility, "showMostPlayed")}
              dimmed={isDimmed(visibility, "showMostPlayed")}
            />
          ) : null}

          {data.topArtists && hasTopArtists ? (
            <ProfileSection
              title="Top artists"
              actions={privacySwitch(visibility, "showTopArtists")}
              dimmed={isDimmed(visibility, "showTopArtists")}
            >
              <TopArtistsStrip artists={data.topArtists} />
            </ProfileSection>
          ) : null}

          {data.recentlyPlayed && hasRecentlyPlayed ? (
            <ProfileSection
              title="Recently played"
              actions={
                isOwnerView ? (
                  <>
                    <Link to="/history" prefetch="intent" className={quietLinkClass}>
                      View history
                    </Link>
                    {privacySwitch(visibility, "showRecentlyPlayed")}
                  </>
                ) : null
              }
              dimmed={isDimmed(visibility, "showRecentlyPlayed")}
            >
              <RecentlyPlayedProfileStrip
                items={data.recentlyPlayed}
                now={data.now ?? Date.now()}
              />
            </ProfileSection>
          ) : null}

          {data.playlists && hasPlaylists ? (
            <ProfileSection
              title="Playlists"
              actions={privacySwitch(visibility, "showPlaylists")}
              dimmed={isDimmed(visibility, "showPlaylists")}
            >
              <PlaylistsStrip playlists={data.playlists} />
            </ProfileSection>
          ) : null}
        </div>

        {hasRail ? (
          <aside
            aria-label="Listener details"
            className={cn("min-w-0 flex-col gap-8", hasDetails ? "flex" : "hidden md:flex")}
          >
            {thisWeek ? <ThisWeekCard wrap={thisWeek} className="hidden md:block" /> : null}
            {totals ? (
              <ListeningTotals
                totals={totals}
                listeningSince={data.userJoinedDisplay}
                variant="rail"
                visibility={visibility}
                className="hidden md:block"
              />
            ) : null}
            {topGenres.length > 0 ? (
              <PillSection
                id="top-genres-heading"
                title="Top genres"
                items={topGenres.map((genre) => ({ key: genre.id, label: genre.name }))}
                // Top genres follow Most played: dimmed with it, no switch of their own.
                dimmed={isDimmed(visibility, "showMostPlayed")}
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

/** A profile with nothing to show: one line, and for the owner one way to start listening. */
function ProfileEmpty({ name, isOwner }: { name: string; isOwner: boolean }) {
  return (
    <div className="mb-8 flex flex-col items-center gap-4 text-center md:items-start md:text-left">
      {isOwner ? (
        <>
          <p className="text-base">Nothing here yet.</p>
          <Button asChild className={headerButtonClass}>
            <Link to="/library">Go to My Library</Link>
          </Button>
        </>
      ) : (
        <p className="text-base">{name} hasn't played anything yet.</p>
      )}
    </div>
  );
}

export const meta: Route.MetaFunction = ({ loaderData, error }) => {
  if (!loaderData) {
    const notFound = isRouteErrorResponse(error) && error.status === 404;
    return [{ title: notFound ? "Listener not found | 7D Music" : "Profile | 7D Music" }];
  }
  const displayName = loaderData.user.name ?? loaderData.user.username;
  return [
    { title: `${displayName} | 7D Music` },
    { name: "description", content: `Profile of ${displayName} on 7D Music` },
  ];
};

/** An unknown username: one line and two ways on, inside the app frame. */
function ProfileNotFound({ username }: { username: string }) {
  return (
    <div className="flex flex-col items-center gap-4 py-12 text-center">
      <p className="text-base">No listener called “{username}”.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild className={headerButtonClass}>
          <Link to="/users">Find people</Link>
        </Button>
        <Button asChild variant="outline" className={headerButtonClass}>
          <Link to="/">Home</Link>
        </Button>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const params = useParams();
  if (isRouteErrorResponse(error) && error.status === 404) {
    return <ProfileNotFound username={params.username ?? ""} />;
  }
  return <PageErrorBoundary />;
}
