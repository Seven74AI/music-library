import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  data,
  isRouteErrorResponse,
  Link,
  useFetcher,
  useNavigate,
  useRevalidator,
  useRouteError,
} from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { type BreadcrumbHandle } from "#app/components/breadcrumbs.tsx";
import { CoverArt } from "#app/components/cover-art.tsx";
import { CuratorNotes } from "#app/components/curator-notes.tsx";
import { FlagForReviewDialog } from "#app/components/flag-for-review-dialog.tsx";
import { MusicEntityHeader } from "#app/components/music-entity-header.tsx";
import { OfflineRouteBlocker } from "#app/components/offline/offline-route-blocker.tsx";
import { TrackVideoSection } from "#app/components/track-video/track-video-section.tsx";
import { PageErrorBoundary } from "#app/components/page-error.tsx";
import { PlaylistCard } from "#app/components/playlist-card.tsx";
import { ReportIssueDialog } from "#app/components/report-issue-dialog.tsx";
import { TrackDetailsDialog } from "#app/components/track-details-dialog.tsx";
import { TrackListItem } from "#app/components/track-list-item.tsx";
import { type PlayBlocked, TrackDetailActions } from "#app/components/track-detail-actions.tsx";
import { SHEET_CLOSE_MS } from "#app/components/ui/bottom-sheet.tsx";
import { Button } from "#app/components/ui/button.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { ToastAction } from "#app/components/ui/toast.tsx";
import { toast } from "#app/components/ui/use-toast.ts";
import { selectBestAudioFile } from "#app/domain/audio-format.ts";
import {
  isAudioProcessing,
  isAudioUnavailable,
} from "#app/features/audio-archive/audio-processing.ts";
import {
  canListenerRetryArchiveJob,
  isAudioArchiveEnabled,
} from "#app/features/audio-archive/retry-failed-archive-job.server.ts";
import { useOptionalPartyRoom } from "#app/features/party-room/party-room-provider.tsx";
import { hasReadyKaraokeVersion, singReason } from "#app/features/track-video/karaoke-ready.ts";
import { useTrackVideoRemovedSignal } from "#app/features/track-video/video-presence.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { getTrackTitle } from "#app/utils/breadcrumb-utils.ts";
import { prisma } from "#app/utils/db.server.ts";
import { FILE_SIZE_DETAIL_FORMAT, formatBytes } from "#app/utils/format-bytes.ts";
import { formatDuration } from "#app/utils/format-duration.ts";
import { formatRelativeTime } from "#app/utils/format-relative-time.ts";
import { isPlayableTrack } from "#app/utils/playable-track.ts";
import { loadUserPlaylists } from "#app/utils/track-list-loader.server.ts";
import { getUserTrackPlayHistory } from "#app/utils/track-popularity.server.ts";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";
import { useTrackAudioFileDownload } from "#app/hooks/use-track-audio-file-download.ts";
import {
  coverImageUrl,
  entityHeaderCoverPixelSize,
  trackThumbnailPixelSizes,
} from "#app/utils/cover-image-url.ts";
import { cn } from "#app/utils/misc.tsx";
import { useOptionalUser, userIsCuratorOrAdmin } from "#app/utils/user.ts";
import { type Route } from "./+types/library.$trackId.ts";

const RELATED_TRACK_LIMIT = 8;
/** How often the track page checks the audio-status resource while the track's audio is processing. */
const AUDIO_PROCESSING_POLL_MS = 15_000;
/** How long the one-off "Audio ready." announcement stays before it is removed. */
const AUDIO_READY_ANNOUNCE_MS = 5_000;

export const handle: BreadcrumbHandle = {
  breadcrumb: ({ loaderData }) => getTrackTitle(loaderData),
};

/** Play on this page is this track only. Album and artist rows continue their own lists. */
export function playbackContextForTrack(trackId: string) {
  return { type: "track" as const, trackId };
}

export function chooseRelatedTracks<T>(input: {
  album: { id: string; name: string } | null;
  artist: { id: string; name: string };
  albumTracks: T[];
  artistTracks: T[];
}): { source: "album" | "artist"; id: string; name: string; tracks: T[] } | null {
  if (input.album && input.albumTracks.length > 0) {
    return {
      source: "album",
      id: input.album.id,
      name: input.album.name,
      tracks: input.albumTracks,
    };
  }
  if (input.artistTracks.length > 0) {
    return {
      source: "artist",
      id: input.artist.id,
      name: input.artist.name,
      tracks: input.artistTracks,
    };
  }
  return null;
}

export function orderedGenreNames(genres: ReadonlyArray<{ name: string }> | null | undefined) {
  return (genres ?? []).map((genre) => genre.name).filter((name) => name.length > 0);
}

/** The one genre the meta line shows: the first name alphabetically. */
export function mainGenreName(genres: ReadonlyArray<{ name: string }> | null | undefined) {
  const names = orderedGenreNames(genres);
  if (names.length === 0) return null;
  return [...names].sort((a, b) => a.localeCompare(b))[0] ?? null;
}

function formatAudioDetails(file: {
  format?: string | null;
  bitrate?: number | null;
  sampleRate?: number | null;
  fileSize?: number | null;
}) {
  const parts: string[] = [];
  if (file.format) parts.push(file.format.toUpperCase());
  if (file.bitrate) parts.push(`${file.bitrate} kbps`);
  if (file.sampleRate) parts.push(`${(file.sampleRate / 1000).toFixed(1)} kHz`);
  if (file.fileSize) parts.push(formatBytes(file.fileSize, FILE_SIZE_DETAIL_FORMAT));
  return parts.join(" · ") || "Audio file";
}

function formatTrackDate(value: string | Date | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatTrackPosition(
  trackNumber: number | null | undefined,
  totalTracks: number | null | undefined,
) {
  if (trackNumber == null) return null;
  if (totalTracks != null && totalTracks > 0) return `Track ${trackNumber} of ${totalTracks}`;
  return `Track ${trackNumber}`;
}

function utcYear(value: string | Date | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.getUTCFullYear();
}

/** "Released 2011 (original 1975)"; the original year only when it differs. */
function formatReleased(
  releaseDate: string | Date | null | undefined,
  year: number | null | undefined,
  originalYear: number | null | undefined,
) {
  const released = utcYear(releaseDate) ?? year ?? null;
  if (released == null) return null;
  if (originalYear && originalYear !== released) {
    return `Released ${released} (original ${originalYear})`;
  }
  return `Released ${released}`;
}

type RelatedTrackRow = {
  id: string;
  title: string;
  duration: number | null;
  createdAt: Date;
  serviceUrl: string | null;
  artist: { id: string; name: string };
  coverImage: { objectKey: string } | null;
  albumRecord: { id: string; name: string } | null;
  service: { displayName: string; logoUrl: string | null } | null;
  audioFiles: Array<{ id: string; format: string | null; objectKey: string }>;
  userTracks: Array<{ createdAt: Date }>;
};

function relatedTrackSelect(userId: string) {
  return {
    id: true,
    title: true,
    duration: true,
    createdAt: true,
    serviceUrl: true,
    artist: { select: { id: true, name: true } },
    albumRecord: { select: { id: true, name: true } },
    coverImage: { select: { objectKey: true } },
    service: { select: { displayName: true, logoUrl: true } },
    audioFiles: { select: { id: true, format: true, objectKey: true } },
    userTracks: {
      where: { userId, isActive: true, deletedAt: null },
      select: { createdAt: true },
      take: 1,
    },
  };
}

function withoutLibraryMembership(row: RelatedTrackRow) {
  const { userTracks, ...track } = row;
  return {
    ...track,
    isInUserLibrary: userTracks.length > 0,
  };
}

/**
 * Karaoke state for the page: the version the editor should open (the current one, else the
 * newest version), whether the track has a current version (pointer set), whether it can be
 * sung (`hasReadyKaraokeVersion` on the current version) and, when versions exist but it cannot
 * be sung, why (`singReason` on the version the editor opens).
 */
async function loadKaraokeVersions(trackId: string): Promise<{
  editorVersionId: string | null;
  hasCurrent: boolean;
  canSing: boolean;
  blockedReason: string | null;
}> {
  const versionSelect = { id: true, status: true, videoFileId: true } as const;
  const pointer = await prisma.trackKaraoke.findUnique({
    where: { trackId },
    select: { currentVersion: { select: versionSelect } },
  });
  const current = pointer?.currentVersion ?? null;
  const editorVersion =
    current ??
    (await prisma.trackKaraokeVersion.findFirst({
      where: { trackId },
      orderBy: { createdAt: "desc" },
      select: versionSelect,
    }));
  if (!editorVersion) {
    return { editorVersionId: null, hasCurrent: false, canSing: false, blockedReason: null };
  }
  const canSing = hasReadyKaraokeVersion(current);
  return {
    editorVersionId: editorVersion.id,
    hasCurrent: Boolean(current),
    canSing,
    blockedReason: canSing ? null : singReason(editorVersion),
  };
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const userId = await requireUserId(request);

  const trackRaw = await prisma.track.findUnique({
    where: { id: params.trackId },
    select: {
      id: true,
      title: true,
      artistId: true,
      artist: { select: { id: true, name: true } },
      albumId: true,
      albumRecord: {
        select: { id: true, name: true, coverImage: { select: { objectKey: true } } },
      },
      createdAt: true,
      updatedAt: true,
      duration: true,
      genres: { select: { id: true, name: true } },
      year: true,
      originalYear: true,
      trackNumber: true,
      totalTracks: true,
      albumArtist: true,
      bpm: true,
      label: true,
      isrc: true,
      releaseDate: true,
      lyrics: true,
      serviceUrl: true,
      service: { select: { displayName: true } },
      coverImage: { select: { objectKey: true } },
      audioFiles: {
        select: {
          id: true,
          format: true,
          objectKey: true,
          fileSize: true,
          bitrate: true,
          sampleRate: true,
        },
      },
      archiveJob: { select: { status: true, listenerRetryAt: true, errorHistory: true } },
      userTracks: {
        where: { userId, isActive: true, deletedAt: null },
        select: { id: true, createdAt: true },
        take: 1,
      },
      servicePlaylistTracks: {
        where: {
          isDeleted: false,
          deletedAt: null,
          playlist: { ownerId: userId, isActive: true },
        },
        select: { id: true },
        take: 1,
      },
    },
  });

  if (!trackRaw) {
    throw new Response("Track not found", { status: 404 });
  }

  const relatedSelect = relatedTrackSelect(userId);
  const noRelatedTracks: RelatedTrackRow[] = [];
  const [playlists, containingPlaylists, albumTracks, artistTracks, karaoke, plays, video] =
    await Promise.all([
      loadUserPlaylists(userId),
      prisma.userPlaylist.findMany({
        where: {
          ownerId: userId,
          deletedAt: null,
          tracks: { some: { trackId: trackRaw.id } },
        },
        // The playlists-index card shape: count label and a four-cover mosaic.
        select: {
          id: true,
          title: true,
          description: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { tracks: true } },
          tracks: {
            take: 4,
            orderBy: { position: "asc" },
            select: {
              track: { select: { id: true, coverImage: { select: { objectKey: true } } } },
            },
          },
        },
        orderBy: { title: "asc" },
      }),
      trackRaw.albumId
        ? prisma.track.findMany({
            where: { albumId: trackRaw.albumId, id: { not: trackRaw.id } },
            orderBy: [{ trackNumber: "asc" }, { title: "asc" }],
            take: RELATED_TRACK_LIMIT,
            select: relatedSelect,
          })
        : noRelatedTracks,
      prisma.track.findMany({
        where: { artistId: trackRaw.artistId, id: { not: trackRaw.id } },
        orderBy: { title: "asc" },
        take: RELATED_TRACK_LIMIT,
        select: relatedSelect,
      }),
      loadKaraokeVersions(trackRaw.id),
      getUserTrackPlayHistory(userId, trackRaw.id),
      prisma.trackVideoFile.findUnique({ where: { trackId: trackRaw.id }, select: { id: true } }),
    ]);

  const { userTracks, servicePlaylistTracks, audioFiles, archiveJob, ...trackRest } = trackRaw;
  const archiveJobStatus = archiveJob?.status ?? null;
  const audioUnavailable = isAudioUnavailable({
    hasAudioFile: audioFiles.length > 0,
    archiveJobStatus,
  });
  const isInUserLibrary = userTracks.length > 0;
  const canAccessAudio =
    isInUserLibrary || containingPlaylists.length > 0 || servicePlaylistTracks.length > 0;
  const track = {
    ...trackRest,
    audioFiles: canAccessAudio ? audioFiles : [],
  };

  return data({
    track,
    isInUserLibrary,
    canDownload: canAccessAudio,
    // Before the access filter: tells "no audio yet" apart from "add it to play it".
    hasAudioFile: audioFiles.length > 0,
    archiveJobStatus,
    // Before the access filter too: no audio file yet, and the archive worker still owes one.
    audioProcessing: isAudioProcessing({ hasAudioFile: audioFiles.length > 0, archiveJobStatus }),
    // Before the access filter too: no audio file and the download failed (gh-805).
    audioUnavailable,
    // Whether a listener retry would be accepted now (no listener retry in the last hour, not an auth/cookie failure,
    // downloads on); the page hides Retry otherwise.
    audioRetryable:
      audioUnavailable &&
      canListenerRetryArchiveJob({
        status: archiveJobStatus,
        listenerRetryAt: archiveJob?.listenerRetryAt,
        errorHistory: archiveJob?.errorHistory,
        now: new Date(),
        archiveEnabled: isAudioArchiveEnabled(),
      }),
    // Music video presence for this page (docs/music-videos.md); the player asks on demand.
    hasVideo: video !== null,
    karaokeVersionId: karaoke.editorVersionId,
    hasCurrentKaraoke: karaoke.hasCurrent,
    canSingKaraoke: karaoke.canSing,
    karaokeBlockedReason: karaoke.blockedReason,
    playlists,
    containingPlaylists,
    // The signed-in listener's own history only (ADR-043).
    history: {
      playCount: plays.playCount,
      lastPlayedAt: plays.lastPlayedAt,
      addedAt: userTracks[0]?.createdAt ?? null,
    },
    related: chooseRelatedTracks({
      album: track.albumRecord ? { id: track.albumRecord.id, name: track.albumRecord.name } : null,
      artist: track.artist,
      albumTracks: albumTracks.map(withoutLibraryMembership),
      artistTracks: artistTracks.map(withoutLibraryMembership),
    }),
  });
}

function MetaLine({ items }: { items: Array<{ key: string; node: ReactNode } | null> }) {
  const present = items.filter((item): item is { key: string; node: ReactNode } => item !== null);
  if (present.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-muted-foreground md:justify-start">
      {present.map((item, index) => (
        <Fragment key={item.key}>
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          {item.node}
        </Fragment>
      ))}
    </div>
  );
}

const factLabel = "text-sm font-medium text-muted-foreground";

type ReleaseFacts = {
  album: { id: string; name: string; coverUrl: string | null } | null;
  position: string | null;
  released: string | null;
  label: string | null;
};

function hasReleaseFacts(facts: ReleaseFacts) {
  return Boolean(facts.album || facts.position || facts.released || facts.label);
}

function ReleaseCard({ facts, className }: { facts: ReleaseFacts; className?: string }) {
  if (!hasReleaseFacts(facts)) return null;
  const lines = (["position", "released", "label"] as const).flatMap((key) =>
    facts[key] ? [{ key, text: facts[key] }] : [],
  );
  return (
    <section className={className}>
      <h2 className="heading-section mb-4">Release</h2>
      {facts.album ? (
        <div className={cn("flex items-center gap-3", lines.length > 0 && "mb-3")}>
          <CoverArt
            seed={{ title: facts.album.name }}
            src={facts.album.coverUrl}
            className="size-12"
          />
          <Link to={`/albums/${facts.album.id}`} className="min-w-0 font-medium hover:underline">
            {facts.album.name}
          </Link>
        </div>
      ) : null}
      {lines.length > 0 ? (
        <ul className="flex flex-col gap-1 text-base">
          {lines.map((line) => (
            <li key={line.key}>{line.text}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

type CreditFacts = {
  genres: string[];
  bpm: number | null;
  albumArtist: string | null;
  isrc: string | null;
};

function hasCreditFacts(facts: CreditFacts) {
  return Boolean(facts.genres.length > 0 || facts.bpm || facts.albumArtist || facts.isrc);
}

function CreditsCard({ facts, className }: { facts: CreditFacts; className?: string }) {
  if (!hasCreditFacts(facts)) return null;
  const hasFactList = Boolean(facts.bpm || facts.albumArtist);
  return (
    <section className={cn("flex flex-col gap-4", className)}>
      <h2 className="heading-section">Credits &amp; tags</h2>
      {facts.genres.length > 0 ? (
        <ul aria-label="Genres" className="flex flex-wrap gap-2">
          {facts.genres.map((genre) => (
            <li
              key={genre}
              className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground"
            >
              {genre}
            </li>
          ))}
        </ul>
      ) : null}
      {hasFactList ? (
        <dl className="grid grid-cols-2 gap-4">
          {facts.bpm ? (
            <div>
              <dt className={factLabel}>BPM</dt>
              <dd className="text-base">{facts.bpm}</dd>
            </div>
          ) : null}
          {facts.albumArtist ? (
            <div>
              <dt className={factLabel}>Album artist</dt>
              <dd className="text-base">{facts.albumArtist}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {facts.isrc ? (
        <details className="group">
          <summary className={disclosureSummaryClass}>
            More details
            <DisclosureChevron />
          </summary>
          <dl className="mt-2">
            <dt className={factLabel}>ISRC</dt>
            <dd className="font-mono text-sm">{facts.isrc}</dd>
          </dl>
        </details>
      ) : null}
    </section>
  );
}

type ContainingPlaylist = {
  id: string;
  title: string;
  description: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  _count: { tracks: number };
  tracks: Array<{ track: { id: string; coverImage: { objectKey: string } | null } }>;
};

function PlaylistsSection({
  playlists,
  className,
}: {
  playlists: ContainingPlaylist[];
  className?: string;
}) {
  if (playlists.length === 0) return null;
  return (
    <section className={className}>
      <h2 className="heading-section mb-4">In your playlists</h2>
      <ul className="flex flex-col gap-1">
        {playlists.map((playlist) => (
          <li key={playlist.id}>
            {/* Absolute `to`: the card's default (a bare id) would resolve under /library. */}
            <PlaylistCard
              id={playlist.id}
              variant="list"
              showPlayButton
              to={`/playlists/${playlist.id}`}
              title={playlist.title}
              description={playlist.description}
              tracks={playlist.tracks.map((playlistTrack) => playlistTrack.track)}
              trackCount={playlist._count.tracks}
              createdAt={new Date(playlist.createdAt).toISOString()}
              updatedAt={new Date(playlist.updatedAt).toISOString()}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type TrackHistory = {
  playCount: number;
  lastPlayedAt: string | Date | null;
  addedAt: string | Date | null;
};

function YourHistory({ history, className }: { history: TrackHistory; className?: string }) {
  const added = formatTrackDate(history.addedAt);
  const plays =
    history.playCount === 0
      ? "Not played yet"
      : history.playCount === 1
        ? "Played once"
        : `Played ${history.playCount} times`;
  const lastPlayedAt =
    history.playCount > 0 && history.lastPlayedAt ? new Date(history.lastPlayedAt) : null;
  // Within a week: relative time. Older: the same en-US UTC date format as Added.
  const lastPlayedIsRecent = lastPlayedAt !== null && Date.now() - lastPlayedAt.getTime() < WEEK_MS;
  const lastPlayed = lastPlayedAt
    ? lastPlayedIsRecent
      ? formatRelativeTime(lastPlayedAt)
      : formatTrackDate(lastPlayedAt)
    : null;
  // One sentence of the facts that exist; never added and never played reads as two gentle facts.
  const facts = [
    added
      ? `Added to your library ${added}`
      : history.playCount === 0
        ? "Not in your library yet"
        : null,
    plays,
  ].filter((fact): fact is string => fact !== null);
  return (
    <section className={className}>
      <h2 className="heading-section mb-4">Your history</h2>
      <p className="text-base">
        {facts.join(" · ")}
        {lastPlayed ? (
          <>
            {" · Last played "}
            <span suppressHydrationWarning={lastPlayedIsRecent}>{lastPlayed}</span>
          </>
        ) : null}
      </p>
    </section>
  );
}

const disclosureSummaryClass =
  "flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-md text-base font-medium ring-ring ring-offset-background ring-offset-2 outline-hidden focus-visible:ring-2 [&::-webkit-details-marker]:hidden";

function DisclosureChevron() {
  return (
    <Icon
      name="chevron-down"
      aria-hidden="true"
      className="h-4 w-4 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(.2,.8,.2,1)] group-open:rotate-180 motion-reduce:transition-none"
    />
  );
}

type FileInfoAudioFile = Parameters<typeof formatAudioDetails>[0] & { id: string };

function FileInfo({
  audioFiles,
  bestAudioId,
  className,
}: {
  audioFiles: FileInfoAudioFile[];
  bestAudioId: string | undefined;
  className?: string;
}) {
  if (audioFiles.length === 0) return null;
  return (
    <details className={cn("group", className)}>
      <summary className={disclosureSummaryClass}>
        File info
        <DisclosureChevron />
      </summary>
      <ul className="mt-2 divide-y rounded-lg border">
        {audioFiles.map((file) => (
          <li key={file.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span>{formatAudioDetails(file)}</span>
            {audioFiles.length > 1 && file.id === bestAudioId ? (
              <span className="text-xs text-muted-foreground">Playback</span>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Neutral slate pill (never indigo) with a 44 px hit area on coarse pointers, as on `Button`. */
const availableAsBadgeClass =
  "relative inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground hover:bg-secondary/80 pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 pointer-coarse:after:content-['']";

// Not "lyrics": the track edit dialog's lyrics field already uses that id.
const LYRICS_SECTION_ID = "track-lyrics";
const LYRICS_HEADING_ID = "track-lyrics-heading";

type AvailableAsProps = {
  /** Track title, for the Karaoke badge's accessible name. */
  title: string;
  hasKaraoke: boolean;
  /** The current version can be sung: the badge starts a room instead of opening the editor. */
  canSing: boolean;
  singPending: boolean;
  onSing: () => void;
  /** Where the badge leads when the current version cannot be sung yet. */
  editorHref: string | null;
  hasLyrics: boolean;
  source: { url: string; service: string | null } | null;
};

/** "Available as" badges: Karaoke, Lyrics and the source, each only when it exists (#623). */
function AvailableAs({ className, ...props }: AvailableAsProps & { className?: string }) {
  const { title, hasKaraoke, canSing, singPending, onSing, editorHref, hasLyrics, source } = props;
  const karaokeBadgeContent = (
    <>
      <Icon name="microphone" aria-hidden="true" className="h-3.5 w-3.5" />
      Karaoke
    </>
  );
  if (!hasKaraoke && !hasLyrics && !source) return null;

  const goToLyrics = (event: MouseEvent<HTMLAnchorElement>) => {
    const section = document.getElementById(LYRICS_SECTION_ID);
    if (!section) return;
    event.preventDefault();
    section.scrollIntoView({ block: "start" });
    section.focus({ preventScroll: true });
  };

  return (
    <ul aria-label="Available as" className={cn("flex flex-wrap gap-2", className)}>
      {hasKaraoke && canSing ? (
        <li>
          <button
            type="button"
            aria-label={`Sing ${title}`}
            className={cn(
              availableAsBadgeClass,
              "disabled:pointer-events-none disabled:opacity-50",
            )}
            disabled={singPending}
            onClick={onSing}
          >
            {karaokeBadgeContent}
          </button>
        </li>
      ) : hasKaraoke && editorHref ? (
        <li>
          <Link
            to={editorHref}
            aria-label={`Edit karaoke for ${title}`}
            className={availableAsBadgeClass}
          >
            {karaokeBadgeContent}
          </Link>
        </li>
      ) : null}
      {hasLyrics ? (
        <li>
          <a
            href={`#${LYRICS_SECTION_ID}`}
            aria-label="Go to lyrics"
            className={availableAsBadgeClass}
            onClick={goToLyrics}
          >
            <Icon name="file-text" aria-hidden="true" className="h-3.5 w-3.5" />
            Lyrics
          </a>
        </li>
      ) : null}
      {source ? (
        <li>
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={source.service ? `Open on ${source.service}` : "Open source"}
            className={availableAsBadgeClass}
          >
            <Icon name="link-2" aria-hidden="true" className="h-3.5 w-3.5" />
            {source.service ? `From ${source.service}` : "Source"}
          </a>
        </li>
      ) : null}
    </ul>
  );
}

const LYRICS_TEXT_ID = "track-lyrics-text";
const LYRICS_PREVIEW_LINES = 6;

/**
 * Lyrics preview (#624): the first six lines with a decorative fade and a "Show all lyrics"
 * button that expands them in place. Nothing in the section scrolls by itself, and expanding
 * is instant (no height animation).
 */
function LyricsSection({ lyrics }: { lyrics: string }) {
  const [expanded, setExpanded] = useState(false);
  const lines = lyrics.split(/\r?\n/);
  const isLong = lines.length > LYRICS_PREVIEW_LINES;
  const collapsed = isLong && !expanded;

  return (
    <section id={LYRICS_SECTION_ID} tabIndex={-1} aria-labelledby={LYRICS_HEADING_ID}>
      <h2 id={LYRICS_HEADING_ID} className="heading-section mb-4">
        Lyrics
      </h2>
      <div className="relative">
        <p id={LYRICS_TEXT_ID} className="whitespace-pre-wrap text-sm leading-relaxed">
          {collapsed ? lines.slice(0, LYRICS_PREVIEW_LINES).join("\n").trimEnd() : lyrics}
        </p>
        {collapsed ? (
          <div
            aria-hidden="true"
            data-testid="lyrics-fade"
            className="from-background pointer-events-none absolute inset-x-0 bottom-0 h-[1lh] bg-linear-to-t to-transparent text-sm leading-relaxed"
          />
        ) : null}
      </div>
      {isLong ? (
        <Button
          type="button"
          variant="outline"
          className="mt-4"
          aria-expanded={expanded}
          aria-controls={LYRICS_TEXT_ID}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show less" : "Show all lyrics"}
        </Button>
      ) : null}
    </section>
  );
}

const SING_FAILED_MESSAGE = "Couldn't start the karaoke room. Try again.";

type StartRoomResult = { success: boolean; code?: string; error?: string };

/**
 * Sing from the track page (#674): POSTs the track to the start-room action, goes to the new
 * room on success and toasts the reason otherwise, once per result. Shared by the Karaoke badge
 * and ⋯ › Sing so both see one pending state.
 */
function useSingKaraoke(trackId: string) {
  const fetcher = useFetcher<StartRoomResult>();
  const navigate = useNavigate();
  // Set while a submission is in flight: its settled result is handled once, then cleared.
  const inFlight = useRef(false);
  const pending = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state !== "idle") {
      inFlight.current = true;
      return;
    }
    if (!inFlight.current) return;
    inFlight.current = false;
    const result = fetcher.data;
    if (result?.success && result.code) {
      void navigate(`/rooms/${result.code}`);
      return;
    }
    toast({
      variant: "destructive",
      description: (result && !result.success && result.error) || SING_FAILED_MESSAGE,
    });
  }, [fetcher.state, fetcher.data, navigate]);

  const sing = () => {
    if (pending) return;
    void fetcher.submit({ trackId }, { method: "post", action: "/resources/karaoke/start-room" });
  };

  return { sing, pending };
}

type RetryState = "idle" | "retrying" | "failed";

/**
 * The failed-download line (gh-805, ux-placement §5.3): "Audio unavailable." and, for a listener
 * with the track in their library, "Retry download". A plain fetch, not a fetcher: a refused
 * retry (403, 409) or a network failure must show the inline error, never the route
 * ErrorBoundary. On success the page revalidates its loader, which swaps this line for the
 * processing line and its polling.
 */
function AudioUnavailableLine({
  id,
  trackId,
  canRetry,
}: {
  id: string;
  trackId: string;
  canRetry: boolean;
}) {
  const revalidator = useRevalidator();
  const [state, setState] = useState<RetryState>("idle");
  // A same-tick double click still sends one request.
  const inFlight = useRef(false);

  const retry = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setState("retrying");
    let retried = false;
    try {
      const response = await fetch("/resources/track-audio-retry", {
        method: "POST",
        body: new URLSearchParams({ trackId }),
        headers: { Accept: "application/json" },
      });
      const body = (await response.json().catch(() => null)) as { status?: unknown } | null;
      retried = response.ok && body?.status === "retried";
    } catch {
      retried = false;
    }
    // On success stay "Retrying…" until the loader answer replaces this line with the
    // processing line; if the line is still here after that, offer the button again.
    if (retried) await revalidator.revalidate().catch(() => undefined);
    inFlight.current = false;
    setState(retried ? "idle" : "failed");
  };

  return (
    <div role="alert" id={id} className="flex flex-wrap items-center gap-2 text-sm">
      <span className="flex items-center gap-2 text-destructive">
        <Icon name="speaker-x-mark" className="h-4 w-4" aria-hidden />
        Audio unavailable.
      </span>
      {canRetry ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={state === "retrying"}
          onClick={() => void retry()}
        >
          {state === "retrying" ? "Retrying…" : "Retry download"}
        </Button>
      ) : null}
      {state === "failed" ? (
        // Inside the alert region above, so it is announced when it appears.
        <span className="w-full text-destructive">Couldn't retry. Try again.</span>
      ) : null}
    </div>
  );
}

export default function TrackRoute({ loaderData }: Route.ComponentProps) {
  const { track } = loaderData;
  const isInUserLibrary = loaderData.isInUserLibrary ?? false;
  const playlists = loaderData.playlists ?? [];
  const containingPlaylists = loaderData.containingPlaylists ?? [];
  const canDownload = loaderData.canDownload ?? (isInUserLibrary || containingPlaylists.length > 0);
  const related = loaderData.related ?? null;
  const history = loaderData.history ?? null;
  const user = useOptionalUser();
  const canCurate = userIsCuratorOrAdmin(user);
  const { playTrack, playNextTrack, addToUpNext, addToQueue, isLoadingNext } = useAudioPlayer();
  const {
    isDownloading,
    downloadAudioFile,
    label: downloadLabel,
  } = useTrackAudioFileDownload({
    id: track.id,
    title: track.title,
  });
  const libraryFetcher = useFetcher();
  const { sing: singKaraoke, pending: singPending } = useSingKaraoke(track.id);
  const [inLibrary, setInLibrary] = useState(isInUserLibrary);
  const [editOpen, setEditOpen] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const isOnline = useOnlineStatus();
  const partyRoom = useOptionalPartyRoom();
  const inPartyRoom = partyRoom?.room?.status === "open";
  // The fetcher result the failed-add toast was last raised for: one toast per result.
  const handledLibraryResult = useRef<unknown>(null);

  // Another track starts from its own loader value, even when the flag is the same.
  const [syncedLibrary, setSyncedLibrary] = useState({ trackId: track.id, isInUserLibrary });
  if (syncedLibrary.trackId !== track.id || syncedLibrary.isInUserLibrary !== isInUserLibrary) {
    setSyncedLibrary({ trackId: track.id, isInUserLibrary });
    setInLibrary(isInUserLibrary);
  }

  // The track id of the add in flight: a failed result belongs to it, not to the track shown.
  const submittedTrackId = useRef(track.id);
  // Latest track and fetcher state, read by the toast's Retry after later renders.
  const latest = useRef({ trackId: track.id, idle: libraryFetcher.state === "idle" });
  latest.current = { trackId: track.id, idle: libraryFetcher.state === "idle" };

  const submitAdd = (trackId: string) => {
    submittedTrackId.current = trackId;
    if (trackId === latest.current.trackId) setInLibrary(true);
    // `toast: "client"`: this page shows its own failure toast (with Retry), so the server
    // does not flash a second one.
    void libraryFetcher.submit(
      { trackId, action: "add", toast: "client" },
      { method: "post", action: "/resources/track-library" },
    );
  };
  const submitAddRef = useRef(submitAdd);
  submitAddRef.current = submitAdd;

  useEffect(() => {
    const result = libraryFetcher.data;
    if (!result || typeof result !== "object" || !("status" in result)) return;
    if (result.status !== "error" || handledLibraryResult.current === result) return;
    handledLibraryResult.current = result;
    setInLibrary(isInUserLibrary);
    const failedTrackId = submittedTrackId.current;
    toast({
      description: "Couldn't add it. Try again.",
      variant: "error",
      action: (
        <ToastAction
          altText="Retry"
          onClick={() => {
            if (!latest.current.idle) return;
            submitAddRef.current(failedTrackId);
          }}
        >
          Retry
        </ToastAction>
      ),
    });
  }, [libraryFetcher.data, isInUserLibrary]);

  const artist = track.artist ?? { id: "", name: "" };
  const album = track.albumRecord ?? null;
  const audioFiles = track.audioFiles ?? [];
  const hasAudio = isPlayableTrack({ audioFiles });
  const genreNames = orderedGenreNames(track.genres);
  const mainGenre = mainGenreName(track.genres);
  const bestAudio = selectBestAudioFile(audioFiles);
  const headerCoverUrl =
    coverImageUrl(track.coverImage?.objectKey, entityHeaderCoverPixelSize) || null;
  const lyrics = track.lyrics?.trim() ? track.lyrics.trim() : null;
  const libraryPending = libraryFetcher.state !== "idle";
  const hasAudioFile = loaderData.hasAudioFile ?? false;
  const audioProcessing = loaderData.audioProcessing ?? false;
  const audioUnavailable = loaderData.audioUnavailable ?? false;
  const audioRetryable = loaderData.audioRetryable ?? false;
  const playBlocked: PlayBlocked = hasAudio
    ? null
    : hasAudioFile && !canDownload
      ? "no-access"
      : audioProcessing && canDownload
        ? "processing"
        : audioUnavailable && canDownload
          ? "unavailable"
          : "no-audio";
  const isProcessing = playBlocked === "processing";
  const processingLineId = useId();

  const playable = {
    id: track.id,
    title: track.title,
    artist: { id: artist.id, name: artist.name },
    duration: track.duration ?? null,
    coverImage: track.coverImage?.objectKey ? { objectKey: track.coverImage.objectKey } : null,
    audioFiles: audioFiles.map((file) => ({
      id: file.id,
      format: file.format ?? null,
      objectKey: file.objectKey,
    })),
  };

  const handlePlay = () => {
    if (!hasAudio) return;
    void playTrack(playable, playbackContextForTrack(track.id));
  };

  const queueAndToast = (action: (trackToQueue: typeof playable) => void, description: string) => {
    if (!hasAudio) return;
    action(playable);
    toast({ description, variant: "success" });
  };

  const addToLibrary = () => {
    if (libraryPending || inLibrary) return;
    submitAdd(track.id);
  };

  const releaseFacts: ReleaseFacts = {
    album: album
      ? {
          id: album.id,
          name: album.name,
          coverUrl: coverImageUrl(album.coverImage?.objectKey, trackThumbnailPixelSizes.md) || null,
        }
      : null,
    position: formatTrackPosition(track.trackNumber, track.totalTracks),
    released: formatReleased(track.releaseDate, track.year, track.originalYear),
    label: track.label || null,
  };
  const creditFacts: CreditFacts = {
    genres: genreNames,
    bpm: track.bpm || null,
    albumArtist: track.albumArtist && track.albumArtist !== artist.name ? track.albumArtist : null,
    isrc: track.isrc || null,
  };

  const hasRail =
    Boolean(history) ||
    hasReleaseFacts(releaseFacts) ||
    hasCreditFacts(creditFacts) ||
    containingPlaylists.length > 0 ||
    hasAudio;

  const karaokeVersionId = loaderData.karaokeVersionId ?? null;
  const canSingKaraoke = loaderData.canSingKaraoke ?? false;
  const availableAs: AvailableAsProps = {
    title: track.title,
    hasKaraoke: loaderData.hasCurrentKaraoke ?? false,
    canSing: canSingKaraoke,
    singPending,
    onSing: singKaraoke,
    editorHref: karaokeVersionId ? `/library/${track.id}/karaoke/${karaokeVersionId}` : null,
    hasLyrics: Boolean(lyrics),
    source: track.serviceUrl
      ? { url: track.serviceUrl, service: track.service?.displayName || null }
      : null,
  };
  // Opening a dialog in the same turn as a menu close loops Radix focus restoration; from a
  // mobile sheet, also wait for its close animation so its overlay does not cover the dialog.
  const openReportDialog = (fromSheet: boolean) => {
    window.setTimeout(() => setReportOpen(true), fromSheet ? SHEET_CLOSE_MS : 0);
  };
  const relatedHref = related
    ? related.source === "album"
      ? `/albums/${related.id}`
      : `/artists/${related.id}`
    : null;
  const relatedContext = related
    ? related.source === "album"
      ? { type: "album" as const, albumId: related.id }
      : { type: "artist" as const, artistId: related.id }
    : null;
  const hasRelated = Boolean(related && related.tracks.length > 0 && relatedHref && relatedContext);
  // Music video: never offline (MV-5, AC13). A track with no playable audio is watched on video
  // sound only (R16, arch AD-8), which a Party Room never offers (C2): no section there.
  // MV-21: a watcher found this track's video removed. Hide the section for the loader answer
  // we have and ask for a fresh one; the next loader answer decides again.
  const videoRemovedSignal = useTrackVideoRemovedSignal(track.id);
  const seenVideoRemovedSignal = useRef(videoRemovedSignal);
  const [videoHiddenFor, setVideoHiddenFor] = useState<unknown>(null);
  const revalidator = useRevalidator();
  useEffect(() => {
    if (seenVideoRemovedSignal.current === videoRemovedSignal) return;
    seenVideoRemovedSignal.current = videoRemovedSignal;
    setVideoHiddenFor(loaderData);
    void revalidator.revalidate();
  }, [videoRemovedSignal, loaderData, revalidator]);
  // Audio processing (gh-804): while the processing line shows, ask the audio-status resource
  // every poll interval (and once when the page becomes visible again). Only when it says the
  // audio is no longer processing does the page revalidate its loader, so a failed poll never
  // reaches the route ErrorBoundary: it keeps the current state and the next tick tries again.
  // A check is skipped while the page is hidden or a check or revalidation is in flight.
  const latestRevalidator = useRef(revalidator);
  useEffect(() => {
    latestRevalidator.current = revalidator;
  });
  const shownTrackId = track.id;
  useEffect(() => {
    if (!isProcessing) return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (checking || controller.signal.aborted) return;
      if (document.visibilityState !== "visible") return;
      if (latestRevalidator.current.state !== "idle") return;
      checking = true;
      try {
        const response = await fetch(
          `/resources/track-audio-status?trackId=${encodeURIComponent(shownTrackId)}`,
          { signal: controller.signal, headers: { Accept: "application/json" } },
        );
        if (!response.ok) return;
        const body = (await response.json()) as { audioProcessing?: unknown };
        if (body.audioProcessing === false && !controller.signal.aborted) {
          void latestRevalidator.current.revalidate();
        }
      } catch {
        // Network or parse failure: keep the processing line; the next tick retries.
      } finally {
        checking = false;
      }
    }
    const interval = window.setInterval(() => void check(), AUDIO_PROCESSING_POLL_MS);
    function onVisibilityChange() {
      if (document.visibilityState === "visible") void check();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isProcessing, shownTrackId]);
  // "Audio ready." only on a real processing → playable change for the same track.
  const wasProcessing = useRef({ shownTrackId, processing: isProcessing });
  const [audioReadyFor, setAudioReadyFor] = useState<string | null>(null);
  useEffect(() => {
    const previous = wasProcessing.current;
    wasProcessing.current = { shownTrackId, processing: isProcessing };
    if (
      previous.shownTrackId === shownTrackId &&
      previous.processing &&
      !isProcessing &&
      hasAudio
    ) {
      setAudioReadyFor(shownTrackId);
    }
  }, [isProcessing, hasAudio, shownTrackId]);
  useEffect(() => {
    if (!audioReadyFor) return;
    const timeout = window.setTimeout(() => setAudioReadyFor(null), AUDIO_READY_ANNOUNCE_MS);
    return () => window.clearTimeout(timeout);
  }, [audioReadyFor]);
  const showVideo =
    Boolean(loaderData.hasVideo) &&
    videoHiddenFor !== loaderData &&
    isOnline &&
    (hasAudio || !inPartyRoom);
  // Two columns only when both sides have something to show at md and up.
  const hasMainContent = Boolean(showVideo || lyrics || hasRelated || (canCurate && user));
  const hasTwoColumns = hasRail && hasMainContent;

  return (
    <OfflineRouteBlocker>
      <div className="py-8">
        <MusicEntityHeader
          label="Track"
          title={track.title}
          centerOnMobile
          imageUrl={headerCoverUrl}
          // The title is the <h1> beside it: the artwork adds nothing for screen readers.
          imageAlt=""
          coverArtist={artist.name}
          metadata={
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <MetaLine
                  items={[
                    artist.name
                      ? {
                          key: "artist",
                          node: (
                            <Link
                              to={`/artists/${artist.id}`}
                              className="font-medium text-foreground hover:underline"
                            >
                              {artist.name}
                            </Link>
                          ),
                        }
                      : null,
                    album
                      ? {
                          key: "album",
                          node: (
                            <Link
                              to={`/albums/${album.id}`}
                              className="font-medium text-foreground hover:underline"
                            >
                              {album.name}
                            </Link>
                          ),
                        }
                      : null,
                  ]}
                />
                <MetaLine
                  items={[
                    track.duration != null
                      ? { key: "duration", node: <span>{formatDuration(track.duration)}</span> }
                      : null,
                    track.year ? { key: "year", node: <span>{track.year}</span> } : null,
                    mainGenre ? { key: "genre", node: <span>{mainGenre}</span> } : null,
                  ]}
                />
              </div>
              {isProcessing ? (
                <p
                  id={processingLineId}
                  role="status"
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                >
                  <Icon name="clock" className="h-4 w-4" aria-hidden />
                  Audio is processing. This track will be playable when the download finishes.
                </p>
              ) : null}
              {playBlocked === "unavailable" ? (
                <AudioUnavailableLine
                  key={track.id}
                  id={processingLineId}
                  trackId={track.id}
                  // OQ-5: only a listener who has the track in their library may retry, and only
                  // while a retry would be accepted (no listener retry in the last hour, no auth
                  // failure, downloads on).
                  canRetry={Boolean(user) && isInUserLibrary && audioRetryable}
                />
              ) : null}
              {/* Always present so screen readers pick up the text when it arrives. */}
              <p role="status" className="sr-only">
                {audioReadyFor === track.id ? "Audio ready." : ""}
              </p>
              <AvailableAs {...availableAs} className="hidden md:flex" />
              <TrackDetailActions
                track={{ id: track.id, title: track.title }}
                playlists={playlists}
                hasAudio={hasAudio}
                playBlocked={playBlocked}
                playBlockedDescriptionId={processingLineId}
                canDownload={canDownload}
                inLibrary={inLibrary}
                libraryPending={libraryPending}
                isLoadingNext={isLoadingNext}
                isDownloading={isDownloading}
                downloadLabel={downloadLabel}
                signedIn={Boolean(user)}
                karaokeVersionId={karaokeVersionId}
                canSing={canSingKaraoke}
                singBlockedReason={loaderData.karaokeBlockedReason ?? null}
                singPending={singPending}
                onSing={singKaraoke}
                onPlay={handlePlay}
                onPlayNext={() => queueAndToast(playNextTrack, `“${track.title}” will play next.`)}
                onAddToUpNext={() =>
                  queueAndToast(addToUpNext, `“${track.title}” added to up next.`)
                }
                onAddToQueue={() => queueAndToast(addToQueue, `“${track.title}” added to queue.`)}
                onAddToLibrary={addToLibrary}
                onDownload={downloadAudioFile}
                onReportIssue={openReportDialog}
              />
            </div>
          }
        />

        {/* Mobile interleaves both columns, so the rail sections render twice: once in the main
            column below md and once in the rail from md. display:none drops the hidden copy from
            the tab order and the accessibility tree. */}
        <div
          data-track-detail-columns
          className={cn(
            "grid grid-cols-1 gap-10",
            hasTwoColumns && "md:grid-cols-[minmax(0,1fr)_340px]",
            // The main column is empty at md and up: drop the gap above the full-width rail.
            !hasMainContent && "md:gap-0",
          )}
        >
          <div className="flex min-w-0 flex-col gap-10">
            {history ? <YourHistory history={history} className="md:hidden" /> : null}

            {/* After Your history on a phone; first in the main column from 768 px. */}
            {showVideo ? (
              <TrackVideoSection
                key={`video-${track.id}`}
                track={{
                  id: track.id,
                  title: track.title,
                  artist: artist.name,
                  artistId: artist.id,
                  coverImage: track.coverImage,
                }}
                onPlay={handlePlay}
                playable={hasAudio}
              />
            ) : null}

            <AvailableAs {...availableAs} className="md:hidden" />

            {lyrics ? <LyricsSection key={track.id} lyrics={lyrics} /> : null}

            <ReleaseCard facts={releaseFacts} className="md:hidden" />
            <CreditsCard facts={creditFacts} className="md:hidden" />

            {related && hasRelated && relatedHref && relatedContext ? (
              <section>
                <div className="mb-4 flex items-baseline justify-between gap-4">
                  <h2 className="heading-section">More from {related.name || "this artist"}</h2>
                  <Link to={relatedHref} className="shrink-0 text-sm font-medium hover:underline">
                    See all
                  </Link>
                </div>
                <div role="list" aria-label={`More from ${related.name}`}>
                  {related.tracks.map((relatedTrack, index) => (
                    <TrackListItem
                      key={relatedTrack.id}
                      track={{
                        ...relatedTrack,
                        album:
                          related.source === "artist" && relatedTrack.albumRecord
                            ? relatedTrack.albumRecord
                            : null,
                      }}
                      userTrack={{ createdAt: relatedTrack.createdAt }}
                      index={index}
                      playlists={playlists}
                      showQuickAddToPlaylist
                      showAddToLibrary
                      showAudioFileDownload={relatedTrack.isInUserLibrary}
                      playlistContext={relatedContext}
                      showDuration
                    />
                  ))}
                </div>
              </section>
            ) : null}

            <PlaylistsSection playlists={containingPlaylists} className="md:hidden" />
            <FileInfo audioFiles={audioFiles} bestAudioId={bestAudio?.id} className="md:hidden" />

            {canCurate && user ? (
              <section>
                <h2 className="heading-section mb-4">Curator notes</h2>
                <div className="mb-4 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
                    <Icon name="pencil-1" className="mr-2 h-4 w-4" />
                    Edit track
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setFlagOpen(true)}>
                    <Icon name="file-text" className="mr-2 h-4 w-4" />
                    Flag for review
                  </Button>
                </div>
                <CuratorNotes entityType="track" entityId={track.id} currentUserId={user.id} />
              </section>
            ) : null}
          </div>

          {hasRail ? (
            <aside aria-label="Track facts" className="hidden min-w-0 flex-col gap-8 md:flex">
              {history ? <YourHistory history={history} /> : null}
              <ReleaseCard facts={releaseFacts} />
              <CreditsCard facts={creditFacts} />
              <PlaylistsSection playlists={containingPlaylists} />
              <FileInfo audioFiles={audioFiles} bestAudioId={bestAudio?.id} />
            </aside>
          ) : null}
        </div>

        {reportOpen ? (
          <ReportIssueDialog
            trackId={track.id}
            trackTitle={track.title}
            open={reportOpen}
            onOpenChange={setReportOpen}
          />
        ) : null}
        {canCurate ? (
          <>
            <TrackDetailsDialog trackId={track.id} open={editOpen} onOpenChange={setEditOpen} />
            <FlagForReviewDialog
              entityType="track"
              entityId={track.id}
              entityName={track.title}
              open={flagOpen}
              onOpenChange={setFlagOpen}
            />
          </>
        ) : null}
      </div>
    </OfflineRouteBlocker>
  );
}

/** A bad or removed track id: one line and two ways back, inside the library layout. */
function TrackNotFound() {
  return (
    <div className="flex flex-col items-center gap-4 py-12 text-center">
      <p className="text-base">This track isn't in the library any more.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild>
          <Link to="/library">My Library</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/search">Search</Link>
        </Button>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <TrackNotFound />;
  return <PageErrorBoundary />;
}
