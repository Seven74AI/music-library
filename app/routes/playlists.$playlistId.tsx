import { useState, useMemo } from "react";
import { data, redirect, Link, useFetcher, useParams, useSubmit } from "react-router";
import { useAudioPlayer } from "#app/components/audio-player-provider.tsx";
import { type BreadcrumbHandle } from "#app/components/breadcrumbs.tsx";
import { OfflinePlaylistDownloadButton } from "#app/components/offline/offline-playlist-download-button.tsx";
import { OfflinePlaylistView } from "#app/components/offline/offline-playlist-view.tsx";

import { PlaylistHero, type PlaylistVisibility } from "#app/components/playlist-hero";
import { ReadOnlyPlaylistTrackList } from "#app/components/read-only-playlist-track-list.tsx";
import { SortDirectionToggle } from "#app/components/sort-direction-toggle.tsx";
import { SortableTrackList } from "#app/components/sortable-track-list";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#app/components/ui/alert-dialog";
import { Icon } from "#app/components/ui/icon.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#app/components/ui/select.tsx";
import { toast } from "#app/components/ui/use-toast.ts";
import { type PlaylistDetailOfflineLoaderData } from "#app/features/offline-app/offline-route-policies.client.ts";
import {
  applyBulkQueueAction as applyBulkQueueActionToQueue,
  type BulkQueueAction,
} from "#app/features/queue/bulk-queue-action.ts";
import {
  recordUsageEvent,
  USAGE_EVENT_TYPES,
} from "#app/features/usage-analytics/record-usage.server.ts";
import { type FullTrack } from "#app/types/frontend/shared.ts";
import { getUserIdOrNull, requireUserId } from "#app/utils/auth.server.ts";
import { SHARED_PLAYLIST_VISIBILITIES } from "#app/utils/shared-playlist-access.server.ts";
import { getPlaylistTitle } from "#app/utils/breadcrumb-utils.ts";
import { findAllUserPlaylistTracks } from "#app/features/user-playlist/user-playlist-track-queries.server.ts";
import { chunkArray } from "#app/utils/chunk-array.ts";
import { prisma } from "#app/utils/db.server.ts";
import { loadLibraryStatusByTrackId } from "#app/utils/track-list-loader.server.ts";
import { filterPlayableTracks } from "#app/utils/playable-track.ts";
import { isUniqueConstraintError } from "#app/utils/prisma-errors.ts";
import {
  defaultPlaylistTrackSortDirection,
  parsePlaylistTrackSort,
  sortPlaylistTracks,
  type PlaylistTrackSortOption,
} from "#app/utils/playlist-track-sort.ts";
import { type SortDirection } from "#app/utils/sort-direction.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { createToastHeaders } from "#app/utils/toast.server.ts";
import {
  bumpUserPlaylistUpdatedAt,
  userPlaylistTitleTaken,
} from "#app/utils/user-playlist.server.ts";
import { type Route } from "./+types/playlists.$playlistId.ts";

export const handle: BreadcrumbHandle = {
  breadcrumb: ({ loaderData }) => getPlaylistTitle(loaderData),
};

const PLAYLIST_TRACK_BASE_SELECT = {
  id: true,
  title: true,
  artist: { select: { id: true, name: true } },
  duration: true,
  coverImage: { select: { objectKey: true } },
  albumRecord: { select: { id: true, name: true } },
  serviceUrl: true,
  createdAt: true,
  releaseDate: true,
  originalDate: true,
  service: { select: { displayName: true, logoUrl: true } },
} as const;

const sharedPlaylistVisibilities: readonly string[] = SHARED_PLAYLIST_VISIBILITIES;

export const meta: Route.MetaFunction = ({ loaderData }) => {
  const playlist = loaderData && "playlist" in loaderData ? loaderData.playlist : null;
  if (!playlist) return [{ title: "Playlist | Music Library" }];
  return [
    { title: `${playlist.title} | Music Library` },
    {
      name: "description",
      content: playlist.description || `Playlist ${playlist.title} on Music Library`,
    },
  ];
};

export async function loader({ request, params }: Route.LoaderArgs) {
  const userId = await getUserIdOrNull(request);
  // Fetched without an owner filter: the owner/viewer/404 branching happens
  // below (ADR-045). A PRIVATE playlist is indistinguishable from a missing one.
  const playlistMeta = await prisma.userPlaylist.findFirst({
    where: { id: params.playlistId, deletedAt: null },
    select: {
      id: true,
      title: true,
      description: true,
      createdAt: true,
      updatedAt: true,
      visibility: true,
      ownerId: true,
      owner: { select: { username: true, name: true } },
    },
  });

  if (!playlistMeta) {
    throw new Response("Playlist not found", { status: 404 });
  }

  if (userId === null || playlistMeta.ownerId !== userId) {
    if (!sharedPlaylistVisibilities.includes(playlistMeta.visibility)) {
      throw new Response("Playlist not found", { status: 404 });
    }

    const viewerTracks = await findAllUserPlaylistTracks(prisma, {
      where: { playlistId: params.playlistId },
      select: {
        id: true,
        position: true,
        createdAt: true,
        track: {
          select: {
            ...PLAYLIST_TRACK_BASE_SELECT,
            // Never hand S3 keys to viewers (possibly logged out).
            audioFiles: { select: { id: true, format: true } },
          },
        },
      },
    });

    const { ownerId: _viewerOwnerId, ...viewerPlaylistMeta } = playlistMeta;
    return data({
      isOwner: false as const,
      isLoggedIn: userId !== null,
      playlist: { ...viewerPlaylistMeta, tracks: viewerTracks },
    });
  }

  const playlistTracks = await findAllUserPlaylistTracks(prisma, {
    where: { playlistId: params.playlistId },
    select: {
      id: true,
      position: true,
      createdAt: true,
      track: {
        select: {
          ...PLAYLIST_TRACK_BASE_SELECT,
          audioFiles: { select: { id: true, format: true, objectKey: true } },
        },
      },
    },
  });

  const { owner: _owner, ownerId: _ownerId, ...ownerPlaylistMeta } = playlistMeta;
  const playlist = { ...ownerPlaylistMeta, tracks: playlistTracks };

  const playlistTrackIds = playlist.tracks.map((pt) => pt.track.id);
  const { libraryTrackIds } = await loadLibraryStatusByTrackId(userId, playlistTrackIds);

  // Add isInUserLibrary to each track
  const tracksWithLibraryStatus = playlist.tracks.map((pt) => ({
    ...pt,
    track: {
      ...pt.track,
      isInUserLibrary: libraryTrackIds.has(pt.track.id),
    },
  }));

  // Get user's playlists for TrackListItem component
  const userPlaylists = await prisma.userPlaylist.findMany({
    where: { ownerId: userId, deletedAt: null },
    select: {
      id: true,
      title: true,
      description: true,
      _count: {
        select: { tracks: true },
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  return data({
    isOwner: true as const,
    isLoggedIn: true as const,
    playlist: { ...playlist, tracks: tracksWithLibraryStatus },
    playlists: userPlaylists,
  });
}

type TrackOrderEntry = { id: string; position: number };

/**
 * Runtime type guard for the reorder payload. `JSON.parse` returns `unknown`
 * (per `@epic-web/config/reset.d.ts`), so the parsed value is narrowed here
 * rather than force-cast. Rejects non-arrays, empty arrays, entries with a
 * missing/empty `id`, non-integer or negative `position`, and duplicate
 * positions — before anything is written to the database.
 */
function isTrackOrderData(value: unknown): value is TrackOrderEntry[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  for (const entry of value) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof (entry as { id?: unknown }).id !== "string" ||
      ((entry as { id?: unknown }).id as string).length === 0 ||
      !Number.isInteger((entry as { position?: unknown }).position) ||
      ((entry as { position?: unknown }).position as number) < 0
    ) {
      return false;
    }
  }
  const positions = value.map((entry) => (entry as { position: number }).position);
  if (new Set(positions).size !== value.length) return false;
  const ids = value.map((entry) => (entry as { id: string }).id);
  return new Set(ids).size === value.length;
}

function sortedStringArray(values: string[]) {
  return [...values].sort();
}

function areSameStringSets(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const sortedA = sortedStringArray(a);
  const sortedB = sortedStringArray(b);
  return sortedA.every((value, index) => value === sortedB[index]);
}

export async function action({ request, params }: Route.ActionArgs) {
  const userId = await requireUserId(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "delete") {
    try {
      // Soft delete: the row (and its tracks) stay until the retention
      // sweeper purges it. Already-deleted rows are treated as not found.
      const existing = await prisma.userPlaylist.findFirst({
        where: { id: params.playlistId, ownerId: userId, deletedAt: null },
        select: { title: true },
      });
      if (!existing) return redirect("/playlists");
      await prisma.userPlaylist.update({
        where: {
          id: params.playlistId,
          ownerId: userId,
          deletedAt: null,
        },
        data: { deletedAt: new Date() },
      });
      // The delete already committed; a failed analytics write must not
      // turn it into an error response.
      try {
        await recordUsageEvent({
          type: USAGE_EVENT_TYPES.playlist_deleted,
          userId,
          meta: { playlistId: params.playlistId, title: existing.title },
        });
      } catch (eventError) {
        console.error("Failed to record playlist_deleted event:", eventError);
      }
    } catch (error) {
      // Playlist already gone (concurrent delete) or not owned — treat as
      // success rather than 500ing on Prisma's P2025.
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        (error as { code?: string }).code === "P2025"
      ) {
        return redirect("/playlists");
      }
      throw error;
    }
    return redirect("/playlists");
  }

  if (intent === "update") {
    const title = formData.get("title");
    const description = formData.get("description");

    if (typeof title !== "string" || !title.trim()) {
      return data(
        { error: "Title is required" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Title is required",
            type: "error",
          }),
        },
      );
    }

    if (typeof description !== "string") {
      return data(
        { error: "Description must be a string" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Description must be a string",
            type: "error",
          }),
        },
      );
    }

    const duplicate = await userPlaylistTitleTaken({
      userId,
      title: title.trim(),
      excludePlaylistId: params.playlistId,
    });

    if (duplicate.taken) {
      return data(
        {
          error: `You already have a playlist named "${duplicate.existingTitle}"`,
        },
        {
          status: 409,
          headers: await createToastHeaders({
            title: "Duplicate playlist",
            description: `You already have a playlist named "${duplicate.existingTitle}"`,
            type: "error",
          }),
        },
      );
    }

    const newTitle = title.trim();
    try {
      await prisma.userPlaylist.update({
        where: {
          id: params.playlistId,
          ownerId: userId,
          deletedAt: null,
        },
        data: {
          title: newTitle,
          description: description.trim() || null,
        },
      });
    } catch (error) {
      // Atomic guard via the DB unique index on (ownerId, lower(trim(title))).
      if (isUniqueConstraintError(error)) {
        return data(
          { error: `You already have a playlist named "${newTitle}"` },
          {
            status: 409,
            headers: await createToastHeaders({
              title: "Duplicate playlist",
              description: `You already have a playlist named "${newTitle}"`,
              type: "error",
            }),
          },
        );
      }
      throw error;
    }

    return data(
      { success: true, message: "Playlist updated successfully" },
      {
        headers: await createToastHeaders({
          title: "Success",
          description: "Playlist updated successfully",
          type: "success",
        }),
      },
    );
  }

  if (intent === "update-visibility") {
    const visibility = formData.get("visibility");
    if (visibility !== "PRIVATE" && visibility !== "PUBLIC" && visibility !== "UNLISTED") {
      return data({ error: "Invalid visibility" }, { status: 400 });
    }
    try {
      await prisma.userPlaylist.update({
        where: { id: params.playlistId, ownerId: userId, deletedAt: null },
        data: { visibility },
      });
    } catch (error) {
      // Playlist gone or not owned (forged/racing POST): no-op, not a 500.
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        (error as { code?: string }).code === "P2025"
      ) {
        return data({ success: true, visibility });
      }
      throw error;
    }
    return data({ success: true, visibility });
  }

  if (intent === "reorder") {
    const trackOrder = formData.get("trackOrder");

    if (typeof trackOrder !== "string") {
      return data({ error: "Track order is required" }, { status: 400 });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trackOrder);
    } catch {
      return data(
        { error: "Invalid track order data" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Invalid track order data",
            type: "error",
          }),
        },
      );
    }

    // Validate before writing: every entry must carry a non-empty string id and
    // a non-negative integer position, with no duplicate positions. A malformed
    // payload must not be able to write negative/duplicate positions to the
    // caller's own playlist.
    if (!isTrackOrderData(parsed)) {
      return data(
        { error: "Invalid track order data" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Invalid track order data",
            type: "error",
          }),
        },
      );
    }

    const playlistTracks = await prisma.userPlaylistTrack.findMany({
      where: {
        playlist: {
          id: params.playlistId,
          ownerId: userId,
          deletedAt: null,
        },
      },
      select: { id: true },
    });
    const playlistTrackIds = playlistTracks.map((track) => track.id);
    const payloadTrackIds = parsed.map((entry) => entry.id);
    if (!areSameStringSets(playlistTrackIds, payloadTrackIds)) {
      return data(
        { error: "Invalid track order data" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Invalid track order data",
            type: "error",
          }),
        },
      );
    }

    // Update all track positions in a transaction. DB errors are NOT caught
    // here — they propagate as 500 rather than being masked as a 400.
    await prisma.$transaction(
      parsed.map(({ id, position }) =>
        prisma.userPlaylistTrack.update({
          where: {
            id,
            playlist: {
              ownerId: userId,
              id: params.playlistId,
              deletedAt: null,
            },
          },
          data: { position },
        }),
      ),
    );

    await bumpUserPlaylistUpdatedAt({
      playlistId: params.playlistId,
      userId,
    });

    return data(
      { success: true, message: "Tracks reordered successfully" },
      {
        headers: await createToastHeaders({
          title: "Success",
          description: "Tracks reordered successfully",
          type: "success",
        }),
      },
    );
  }

  if (intent === "remove-track") {
    const trackId = formData.get("trackId");

    if (typeof trackId !== "string") {
      return data(
        { error: "Track ID is required" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Track ID is required",
            type: "error",
          }),
        },
      );
    }

    // First verify the playlist track exists and belongs to the user
    const playlistTrack = await prisma.userPlaylistTrack.findFirst({
      where: {
        id: trackId,
        playlist: {
          ownerId: userId,
          id: params.playlistId,
          deletedAt: null,
        },
      },
    });

    if (!playlistTrack) {
      return data(
        { error: "Track not found in playlist" },
        {
          status: 404,
          headers: await createToastHeaders({
            title: "Error",
            description: "Track not found in playlist",
            type: "error",
          }),
        },
      );
    }

    // Delete the playlist track
    await prisma.userPlaylistTrack.delete({
      where: {
        id: trackId,
      },
    });

    await bumpUserPlaylistUpdatedAt({
      playlistId: params.playlistId,
      userId,
    });

    return data(
      { success: true, message: "Track removed successfully" },
      {
        headers: await createToastHeaders({
          title: "Success",
          description: "Track removed successfully",
          type: "success",
        }),
      },
    );
  }

  if (intent === "bulk-remove-tracks") {
    const trackIds = formData.get("trackIds");

    if (typeof trackIds !== "string") {
      return data(
        { error: "Track IDs are required" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Track IDs are required",
            type: "error",
          }),
        },
      );
    }

    let trackIdArray: string[];
    try {
      trackIdArray = JSON.parse(trackIds) as string[];
    } catch (error) {
      if (error instanceof SyntaxError) {
        return data(
          { error: "Invalid track IDs format" },
          {
            status: 400,
            headers: await createToastHeaders({
              title: "Error",
              description: "Invalid track IDs format",
              type: "error",
            }),
          },
        );
      }
      throw error;
    }

    if (!Array.isArray(trackIdArray) || trackIdArray.length === 0) {
      return data(
        { error: "Invalid track IDs format" },
        {
          status: 400,
          headers: await createToastHeaders({
            title: "Error",
            description: "Invalid track IDs format",
            type: "error",
          }),
        },
      );
    }

    try {
      // First verify all playlist tracks exist and belong to the user
      const playlistTracks = [];
      for (const idChunk of chunkArray(trackIdArray)) {
        const batch = await prisma.userPlaylistTrack.findMany({
          where: {
            id: { in: idChunk },
            playlist: {
              ownerId: userId,
              id: params.playlistId,
              deletedAt: null,
            },
          },
        });
        playlistTracks.push(...batch);
      }

      if (playlistTracks.length !== trackIdArray.length) {
        return data(
          { error: "Some tracks not found in playlist" },
          {
            status: 404,
            headers: await createToastHeaders({
              title: "Error",
              description: "Some tracks not found in playlist",
              type: "error",
            }),
          },
        );
      }

      await prisma.$transaction(async (tx) => {
        for (const idChunk of chunkArray(trackIdArray)) {
          await tx.userPlaylistTrack.deleteMany({
            where: {
              id: { in: idChunk },
              playlistId: params.playlistId,
              playlist: { ownerId: userId, deletedAt: null },
            },
          });
        }

        await tx.userPlaylist.update({
          where: { id: params.playlistId, ownerId: userId, deletedAt: null },
          data: { updatedAt: new Date() },
        });
      });

      return data(
        {
          success: true,
          message: `${trackIdArray.length} tracks removed successfully`,
        },
        {
          headers: await createToastHeaders({
            title: "Success",
            description: `${trackIdArray.length} tracks removed successfully`,
            type: "success",
          }),
        },
      );
    } catch (error) {
      console.error("bulk-remove-tracks failed:", error);
      return data(
        { error: "Failed to remove tracks" },
        {
          status: 500,
          headers: await createToastHeaders({
            title: "Error",
            description: "Failed to remove tracks",
            type: "error",
          }),
        },
      );
    }
  }

  return data(
    { error: "Invalid intent" },
    {
      status: 400,
      headers: await createToastHeaders({
        title: "Error",
        description: "Invalid intent",
        type: "error",
      }),
    },
  );
}

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

export default function PlaylistRoute({
  loaderData,
}: {
  loaderData: Route.ComponentProps["loaderData"] | PlaylistDetailOfflineLoaderData;
}) {
  if ("offline" in loaderData && loaderData.offline === true) {
    return (
      <OfflinePlaylistView
        playlistId={loaderData.offlinePlaylistMeta.id}
        title={loaderData.offlinePlaylistMeta.title}
        description={loaderData.offlinePlaylistMeta.description}
        tracks={loaderData.offlineTracks}
      />
    );
  }

  const onlineData = loaderData as OnlineLoaderData;
  if (!onlineData.isOwner) {
    return <ReadOnlyPlaylistRoute loaderData={onlineData} />;
  }
  return <OnlinePlaylistRoute loaderData={onlineData} />;
}

type OnlineLoaderData = Extract<Route.ComponentProps["loaderData"], { playlist: object }>;
type OnlinePlaylistLoaderData = Extract<OnlineLoaderData, { isOwner: true }>;
type ReadOnlyPlaylistLoaderData = Extract<OnlineLoaderData, { isOwner: false }>;

/** Non-owner view of a PUBLIC/UNLISTED playlist: no mutation affordances (ADR-045). */
function ReadOnlyPlaylistRoute({ loaderData }: { loaderData: ReadOnlyPlaylistLoaderData }) {
  const { playlist, isLoggedIn } = loaderData;
  const ownerLabel = playlist.owner.name ?? `@${playlist.owner.username}`;
  return (
    <div className="space-y-8">
      <PlaylistHero
        readOnly
        title={playlist.title}
        description={playlist.description}
        ownerLabel={ownerLabel}
        tracks={playlist.tracks.map((pt) => pt.track)}
        createdAt={playlist.createdAt.toISOString()}
      />
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="heading-section">Tracks</h2>
          <span className="text-sm text-muted-foreground">
            {playlist.tracks.length} track
            {playlist.tracks.length !== 1 ? "s" : ""}
          </span>
        </div>
        {!isLoggedIn ? (
          <p className="text-sm text-muted-foreground">
            <Link to="/login" className="underline">
              Log in
            </Link>{" "}
            to play this playlist.
          </p>
        ) : null}
        {playlist.tracks.length === 0 ? (
          <p className="py-16 text-center text-muted-foreground">No tracks in this playlist.</p>
        ) : (
          <ReadOnlyPlaylistTrackList
            playlistId={playlist.id}
            tracks={playlist.tracks}
            canPlay={isLoggedIn}
          />
        )}
      </div>
    </div>
  );
}

function OnlinePlaylistRoute({ loaderData }: { loaderData: OnlinePlaylistLoaderData }) {
  const params = useParams();
  const { playlist, playlists } = loaderData;
  const submit = useSubmit();
  const visibilityFetcher = useFetcher();
  // Optimistic: reflect the in-flight selection immediately.
  const submittedVisibility = visibilityFetcher.formData?.get("visibility");
  const visibility = (
    typeof submittedVisibility === "string" ? submittedVisibility : playlist.visibility
  ) as PlaylistVisibility;
  const handleVisibilityChange = (next: PlaylistVisibility) => {
    void visibilityFetcher.submit(
      { intent: "update-visibility", visibility: next },
      { method: "post" },
    );
  };

  // Audio player context (audio playback disabled)
  const { playNextTracks, addToUpNext, addToQueue } = useAudioPlayer();

  // Fetchers for progressive enhancement
  const reorderFetcher = useFetcher();
  const removeTrackFetcher = useFetcher();
  const updateFetcher = useFetcher();

  // Optimistic state for tracks
  const [optimisticTracks, setOptimisticTracks] = useState(playlist.tracks);
  const [optimisticPlaylist, setOptimisticPlaylist] = useState(playlist);
  const [trackSort, setTrackSort] = useState<PlaylistTrackSortOption>("custom");
  const [trackSortDirection, setTrackSortDirection] = useState<SortDirection>(
    defaultPlaylistTrackSortDirection("custom"),
  );

  const displayedTracks = useMemo(
    () => sortPlaylistTracks(optimisticTracks, trackSort, trackSortDirection),
    [optimisticTracks, trackSort, trackSortDirection],
  );

  // Update optimistic state when loader data changes
  const [syncedPlaylist, setSyncedPlaylist] = useState(playlist);
  if (syncedPlaylist !== playlist) {
    setSyncedPlaylist(playlist);
    setOptimisticTracks(playlist.tracks);
    setOptimisticPlaylist(playlist);
  }

  // Handle success messages from fetchers
  // Fetcher data changes are handled by toast notifications, no need for console logs

  const handleTitleUpdate = (newTitle: string) => {
    // Optimistic update
    setOptimisticPlaylist((prev) => ({ ...prev, title: newTitle }));

    // Submit with fetcher
    void updateFetcher.submit(
      {
        intent: "update",
        title: newTitle,
        description: optimisticPlaylist.description || "",
      },
      { method: "post" },
    );
  };

  const handleDescriptionUpdate = (newDescription: string) => {
    // Optimistic update
    setOptimisticPlaylist((prev) => ({ ...prev, description: newDescription }));

    // Submit with fetcher
    void updateFetcher.submit(
      {
        intent: "update",
        title: optimisticPlaylist.title,
        description: newDescription,
      },
      { method: "post" },
    );
  };

  const [bulkQueueDialogAction, setBulkQueueDialogAction] = useState<
    "playNext" | "addToUpNext" | "addToQueue" | null
  >(null);

  const bulkQueueActionLabels = {
    playNext: "Play next",
    addToUpNext: "Add to up next",
    addToQueue: "Add to queue",
  } as const;

  const applyBulkQueueAction = (tracks: FullTrack[], queueAction: BulkQueueAction) => {
    applyBulkQueueActionToQueue(tracks, queueAction, {
      playNextTracks,
      addToUpNext,
      addToQueue,
    });
  };

  const showBulkQueueToast = (
    playableCount: number,
    skippedCount: number,
    queueAction: "playNext" | "addToUpNext" | "addToQueue",
  ) => {
    const actionLabel = bulkQueueActionLabels[queueAction].toLowerCase();
    toast({
      title: "Success",
      description:
        skippedCount > 0
          ? `${playableCount} track(s) ${actionLabel} (${skippedCount} skipped — no audio)`
          : `${playableCount} track(s) ${actionLabel}`,
      variant: "success",
    });
  };

  const handleBulkPlayNext = () => {
    setBulkQueueDialogAction("playNext");
  };

  const handleBulkAddToUpNext = () => {
    setBulkQueueDialogAction("addToUpNext");
  };

  const handleBulkAddToQueue = () => {
    setBulkQueueDialogAction("addToQueue");
  };

  const confirmBulkQueueAction = () => {
    if (!bulkQueueDialogAction) return;

    const tracks = displayedTracks.map((pt) => pt.track as FullTrack);
    const playable = filterPlayableTracks(tracks);
    applyBulkQueueAction(playable, bulkQueueDialogAction);

    const skippedCount = tracks.length - playable.length;
    showBulkQueueToast(playable.length, skippedCount, bulkQueueDialogAction);
    setBulkQueueDialogAction(null);
  };

  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isBulkRemoveDialogOpen, setIsBulkRemoveDialogOpen] = useState(false);
  const [tracksToRemove, setTracksToRemove] = useState<string[]>([]);

  const handleDelete = () => {
    setIsDeleteDialogOpen(true);
  };

  const confirmDelete = () => {
    void submit({ intent: "delete" }, { method: "post" });
  };

  const handleReorder = (newOrder: Array<{ id: string; position: number }>) => {
    // Optimistic update - reorder tracks immediately
    const reorderedTracks = [...optimisticTracks].sort((a, b) => {
      const aOrder = newOrder.find((order) => order.id === a.id)?.position || 0;
      const bOrder = newOrder.find((order) => order.id === b.id)?.position || 0;
      return aOrder - bOrder;
    });
    setOptimisticTracks(reorderedTracks);

    // Submit with fetcher
    void reorderFetcher.submit(
      {
        intent: "reorder",
        trackOrder: JSON.stringify(newOrder),
      },
      { method: "post" },
    );
  };

  const handleRemoveTrack = (playlistTrackId: string) => {
    // Optimistic update - remove track immediately
    setOptimisticTracks((prev) =>
      prev.filter((playlistTrack) => playlistTrack.id !== playlistTrackId),
    );

    // Submit with fetcher
    void removeTrackFetcher.submit(
      {
        intent: "remove-track",
        trackId: playlistTrackId,
      },
      { method: "post" },
    );
  };

  const handleBulkRemove = (playlistTrackIds: string[]) => {
    // Store tracks to remove and open confirmation dialog
    setTracksToRemove(playlistTrackIds);
    setIsBulkRemoveDialogOpen(true);
  };

  const confirmBulkRemove = () => {
    // Optimistic update - remove all tracks immediately
    setOptimisticTracks((prev) =>
      prev.filter((playlistTrack) => !tracksToRemove.includes(playlistTrack.id)),
    );

    // Submit bulk removal with fetcher
    void removeTrackFetcher.submit(
      {
        intent: "bulk-remove-tracks",
        trackIds: JSON.stringify(tracksToRemove),
      },
      { method: "post" },
    );

    // Close dialog and reset state
    setIsBulkRemoveDialogOpen(false);
    setTracksToRemove([]);
  };

  const handleBulkPlayNextSelection = (playlistTrackIds: string[]) => {
    const selectedTracks = displayedTracks.filter((pt) => playlistTrackIds.includes(pt.id));
    const tracks = selectedTracks.map((pt) => pt.track as FullTrack);
    const playable = filterPlayableTracks(tracks);

    if (playable.length === 0) {
      console.warn("No playable tracks found in selection");
      return;
    }

    applyBulkQueueAction(playable, "playNext");
    showBulkQueueToast(playable.length, tracks.length - playable.length, "playNext");
  };

  const handleBulkAddToUpNextSelection = (playlistTrackIds: string[]) => {
    const selectedTracks = displayedTracks.filter((pt) => playlistTrackIds.includes(pt.id));
    const tracks = selectedTracks.map((pt) => pt.track as FullTrack);
    const playable = filterPlayableTracks(tracks);

    if (playable.length === 0) {
      console.warn("No playable tracks found in selection");
      return;
    }

    applyBulkQueueAction(playable, "addToUpNext");
    showBulkQueueToast(playable.length, tracks.length - playable.length, "addToUpNext");
  };

  const handleBulkAddToQueueSelection = (playlistTrackIds: string[]) => {
    const selectedTracks = displayedTracks.filter((pt) => playlistTrackIds.includes(pt.id));
    const tracks = selectedTracks.map((pt) => pt.track as FullTrack);
    const playable = filterPlayableTracks(tracks);

    if (playable.length === 0) {
      console.warn("No playable tracks found in selection");
      return;
    }

    applyBulkQueueAction(playable, "addToQueue");
    showBulkQueueToast(playable.length, tracks.length - playable.length, "addToQueue");
  };

  return (
    <div className="space-y-8">
      {/* Back Button */}
      <div className="flex items-center gap-4">
        <Link
          to="/playlists"
          className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
        >
          <Icon name="arrow-left" className="h-4 w-4" />
          Back to Playlists
        </Link>
      </div>

      {/* Hero Section */}
      <div className="space-y-4">
        <PlaylistHero
          title={optimisticPlaylist.title}
          description={optimisticPlaylist.description}
          tracks={optimisticTracks.map((pt) => pt.track)}
          createdAt={optimisticPlaylist.createdAt.toISOString()}
          playlistId={optimisticPlaylist.id}
          visibility={visibility}
          onVisibilityChange={handleVisibilityChange}
          onTitleUpdate={handleTitleUpdate}
          onDescriptionUpdate={handleDescriptionUpdate}
          onBulkPlayNext={handleBulkPlayNext}
          onBulkAddToUpNext={handleBulkAddToUpNext}
          onBulkAddToQueue={handleBulkAddToQueue}
          onDelete={handleDelete}
          isUpdating={updateFetcher.state === "submitting"}
        />
        <OfflinePlaylistDownloadButton
          playlistId={optimisticPlaylist.id}
          title={optimisticPlaylist.title}
          description={optimisticPlaylist.description}
          tracks={optimisticTracks.map((playlistTrack) => playlistTrack.track)}
        />
      </div>

      {/* Tracks Section */}
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="heading-section">Tracks</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon name="file-text" className="h-4 w-4" />
              <span>
                {optimisticTracks.length} track
                {optimisticTracks.length !== 1 ? "s" : ""}
              </span>
              {(reorderFetcher.state === "submitting" ||
                removeTrackFetcher.state === "submitting") && (
                <Icon name="update" className="h-3 w-3 animate-spin text-primary" />
              )}
            </div>
            <Select
              value={trackSort}
              onValueChange={(value) => {
                const nextSort = parsePlaylistTrackSort(value);
                setTrackSort(nextSort);
                setTrackSortDirection(defaultPlaylistTrackSortDirection(nextSort));
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label="Sort tracks">
                <SelectValue placeholder="Sort" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="custom">Custom order</SelectItem>
                <SelectItem value="title">Title</SelectItem>
                <SelectItem value="artist">Artist</SelectItem>
                <SelectItem value="duration">Duration</SelectItem>
                <SelectItem value="dateAdded">Date added</SelectItem>
              </SelectContent>
            </Select>
            {trackSort !== "custom" ? (
              <SortDirectionToggle
                value={trackSortDirection}
                onValueChange={setTrackSortDirection}
                aria-label="Track sort direction"
              />
            ) : null}
          </div>
        </div>

        {optimisticTracks.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground">
            <Icon name="file-text" className="h-16 w-16 mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">No tracks yet</h3>
            <p className="mb-6">Start building your playlist by adding tracks from your library.</p>
            <Link
              to="/library"
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-6 py-3 text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              <Icon name="plus" className="h-5 w-5" />
              Add Tracks from Library
            </Link>
          </div>
        ) : (
          <SortableTrackList
            key={`${trackSort}-${trackSortDirection}`}
            tracks={displayedTracks.map((pt) =>
              Object.assign({}, pt, {
                track: Object.assign({}, pt.track, {
                  createdAt: pt.track.createdAt.toISOString(),
                  releaseDate: pt.track.releaseDate?.toISOString() ?? null,
                  originalDate: pt.track.originalDate?.toISOString() ?? null,
                }),
              }),
            )}
            playlists={playlists}
            onReorder={handleReorder}
            onRemoveTrack={handleRemoveTrack}
            onBulkRemove={handleBulkRemove}
            onBulkPlayNext={handleBulkPlayNextSelection}
            onBulkAddToUpNext={handleBulkAddToUpNextSelection}
            onBulkAddToQueue={handleBulkAddToQueueSelection}
            isReordering={reorderFetcher.state === "submitting"}
            isRemoving={removeTrackFetcher.state === "submitting"}
            playlistId={params.playlistId!}
            trackSort={trackSort}
            sortDirection={trackSortDirection}
            allowReorder={trackSort === "custom"}
          />
        )}
      </div>

      {/* Bulk queue confirmation dialog */}
      <AlertDialog
        open={bulkQueueDialogAction !== null}
        onOpenChange={(open) => {
          if (!open) setBulkQueueDialogAction(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bulkQueueDialogAction
                ? bulkQueueActionLabels[bulkQueueDialogAction]
                : "Queue playlist"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to{" "}
              {bulkQueueDialogAction
                ? bulkQueueActionLabels[bulkQueueDialogAction].toLowerCase()
                : "queue"}{" "}
              all playable tracks from "{optimisticPlaylist.title}"?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmBulkQueueAction}>
              {bulkQueueDialogAction ? bulkQueueActionLabels[bulkQueueDialogAction] : "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Playlist</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{optimisticPlaylist.title}"? This action cannot be
              undone and will remove all tracks from this playlist.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete Playlist
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk Remove Confirmation Dialog */}
      <AlertDialog open={isBulkRemoveDialogOpen} onOpenChange={setIsBulkRemoveDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Tracks</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to remove {tracksToRemove.length} track
              {tracksToRemove.length !== 1 ? "s" : ""} from "{optimisticPlaylist.title}"? This
              action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmBulkRemove}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remove Tracks
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
