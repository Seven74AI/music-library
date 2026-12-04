import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useFetcher, useRevalidator } from "react-router";
import { addTrackToPlaylistWithToast } from "#app/utils/add-to-playlist.client.tsx";
import { useDuplicatePlaylistDialog } from "./duplicate-playlist-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button, buttonVariants } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { ScrollArea } from "./ui/scroll-area";
import { Skeleton } from "./ui/skeleton";

const PLAYLIST_SKELETON_KEYS = ["playlist-skel-0", "playlist-skel-1", "playlist-skel-2"] as const;

/**
 * Playlist data structure for the add-to-playlist menu
 */
interface Playlist {
  id: string;
  title: string;
  description: string | null;
  _count: { tracks: number };
}

type CreatePlaylistResponse = {
  status: string;
  message?: string;
  existingTitle?: string;
  playlist?: Playlist;
};

/**
 * Props for the AddToPlaylistMenu component
 */
interface AddToPlaylistMenuProps {
  /** ID of the track to add to playlist */
  trackId: string;
  /** Title of the track for display purposes */
  trackTitle: string;
  /** Array of available playlists to add the track to. When omitted, fetches from /resources/playlists. */
  playlists?: Playlist[];
  /**
   * Optional callback when track is successfully added (used to close sheets on mobile).
   * In the `sheet` variant it runs once the add settles, whatever the outcome, because
   * the sheet always closes and the toast reports the result.
   */
  onSuccess?: () => void;
  /**
   * `menu` (default) is today's dropdown/dialog behaviour. `sheet` is the mobile bottom-sheet
   * list: playlists load fresh (most recently changed first), rows are 52px tall, and adding
   * reports through a toast instead of a duplicate dialog.
   */
  variant?: "menu" | "sheet";
  /**
   * Shrink the playlist list within a height-capped parent so "New playlist"
   * stays inside the sheet. Desktop dropdowns omit this and keep a fixed list.
   */
  constrainHeight?: boolean;
}

/**
 * Component for adding a track to a playlist with search functionality
 * Supports both dropdown (desktop) and sheet (mobile) contexts.
 * When playlists prop is omitted, self-fetches from /resources/playlists on mount.
 */
export function AddToPlaylistMenu({
  trackId,
  trackTitle,
  playlists,
  onSuccess,
  constrainHeight = false,
  variant = "menu",
}: AddToPlaylistMenuProps) {
  const isSheet = variant === "sheet";
  const [searchQuery, setSearchQuery] = useState("");
  const [duplicatePlaylist, setDuplicatePlaylist] = useState<Playlist | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [localPlaylists, setLocalPlaylists] = useState(isSheet ? [] : (playlists ?? []));
  const [sheetLoad, setSheetLoad] = useState<"loading" | "done" | "failed">("loading");
  const [isSheetAdding, setIsSheetAdding] = useState(false);
  const fetcher = useFetcher<{
    status: string;
    message?: string;
    playlistId?: string;
    removedCount?: number;
  }>();
  const createFetcher = useFetcher<CreatePlaylistResponse>();
  const { revalidate } = useRevalidator();
  // Prefer host outside dropdown/sheet so AlertDialog survives menu unmount on desktop.
  const duplicateDialog = useDuplicatePlaylistDialog();

  // Self-fetch playlists from resource route when not provided as prop
  const playlistsFetcher = useFetcher<{ playlists: Playlist[] }>();
  const shouldFetchPlaylists = playlists === undefined && !isSheet;
  useEffect(() => {
    if (shouldFetchPlaylists && playlistsFetcher.state === "idle" && !playlistsFetcher.data) {
      playlistsFetcher.load("/resources/playlists");
    }
  }, [shouldFetchPlaylists, playlistsFetcher]);
  useEffect(() => {
    if (playlistsFetcher.data?.playlists) {
      setLocalPlaylists(playlistsFetcher.data.playlists);
    }
  }, [playlistsFetcher.data]);

  useEffect(() => {
    if (playlists !== undefined && !isSheet) {
      setLocalPlaylists(playlists);
    }
  }, [playlists, isSheet]);

  // Sheet variant: always load fresh so the order is most recently changed first. A plain
  // fetch keeps an offline failure out of the route error boundary; the `playlists` prop
  // is the fallback if it fails.
  const fallbackPlaylistsRef = useRef(playlists);
  fallbackPlaylistsRef.current = playlists;
  useEffect(() => {
    if (!isSheet) return;
    const controller = new AbortController();
    setSheetLoad("loading");
    fetch("/resources/playlists", { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("playlists request failed");
        const payload = (await response.json()) as { playlists: Playlist[] };
        setLocalPlaylists(payload.playlists);
        setSheetLoad("done");
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLocalPlaylists(fallbackPlaylistsRef.current ?? []);
        setSheetLoad("failed");
      });
    return () => controller.abort();
  }, [isSheet]);

  const filteredPlaylists = useMemo(() => {
    if (!searchQuery) return localPlaylists;
    return localPlaylists.filter((p) => p.title.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [localPlaylists, searchQuery]);

  // Skeleton rows while the self-fetch is in flight and no data has arrived yet.
  const isLoadingPlaylists = isSheet
    ? sheetLoad === "loading"
    : shouldFetchPlaylists && playlistsFetcher.state !== "idle" && !playlistsFetcher.data;

  const handleAddToPlaylist = useCallback(
    (playlist: Playlist, force = false) => {
      if (isSheet) {
        setIsSheetAdding(true);
        void addTrackToPlaylistWithToast({
          trackId,
          playlistId: playlist.id,
          playlistTitle: playlist.title,
          force,
          onAdded: () => void revalidate(),
        }).then(() => {
          setIsSheetAdding(false);
          onSuccess?.();
        });
        return;
      }
      void fetcher.submit(
        {
          trackId,
          playlistId: playlist.id,
          forceDuplicate: force ? "true" : "false",
        },
        {
          method: "POST",
          action: "/resources/add-track-to-playlist",
        },
      );
    },
    [fetcher, isSheet, onSuccess, revalidate, trackId],
  );

  const handleRemoveFromPlaylist = useCallback(
    (playlist: Playlist) => {
      void fetcher.submit(
        {
          trackId,
          playlistId: playlist.id,
        },
        {
          method: "POST",
          action: "/resources/remove-track-from-playlist",
        },
      );
    },
    [fetcher, trackId],
  );

  const handleStartCreate = useCallback(() => {
    setIsCreating(true);
    setCreateError(null);
    setNewPlaylistTitle("");
  }, []);

  const handleCancelCreate = useCallback(() => {
    setIsCreating(false);
    setCreateError(null);
    setNewPlaylistTitle("");
  }, []);

  const handleCreatePlaylist = useCallback(() => {
    const title = newPlaylistTitle.trim();
    if (!title) {
      setCreateError("Playlist name is required");
      return;
    }

    setCreateError(null);
    void createFetcher.submit(
      { title, trackId },
      {
        method: "POST",
        action: "/resources/create-playlist-with-track",
      },
    );
  }, [createFetcher, newPlaylistTitle, trackId]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) {
      if (fetcher.data.status === "success") {
        const removedCount = fetcher.data.removedCount;
        const playlistId = fetcher.data.playlistId;
        if (typeof removedCount === "number" && playlistId) {
          setLocalPlaylists((current) =>
            current.map((playlist) =>
              playlist.id === playlistId
                ? {
                    ...playlist,
                    _count: {
                      tracks: Math.max(0, playlist._count.tracks - removedCount),
                    },
                  }
                : playlist,
            ),
          );
          void revalidate();
        }
        setDuplicatePlaylist(null);
        if (onSuccess) {
          onSuccess();
        }
      } else if (fetcher.data.status === "duplicate") {
        const playlist = localPlaylists.find((p) => p.id === fetcher.data?.playlistId);
        if (playlist) {
          if (duplicateDialog) {
            duplicateDialog.requestConfirm({
              trackId,
              trackTitle,
              playlist,
              onSuccess,
            });
          } else {
            setDuplicatePlaylist(playlist);
          }
        }
      }
    }
  }, [
    duplicateDialog,
    fetcher.state,
    fetcher.data,
    localPlaylists,
    onSuccess,
    revalidate,
    trackId,
    trackTitle,
  ]);

  useEffect(() => {
    if (createFetcher.state === "idle" && createFetcher.data) {
      if (createFetcher.data.status === "success" && createFetcher.data.playlist) {
        const playlist = createFetcher.data.playlist;
        setLocalPlaylists((current) =>
          current.some((p) => p.id === playlist.id) ? current : [playlist, ...current],
        );
        setIsCreating(false);
        setNewPlaylistTitle("");
        setCreateError(null);
        void revalidate();
        if (onSuccess) {
          onSuccess();
        }
      } else if (createFetcher.data.status === "duplicate_title") {
        setCreateError(
          createFetcher.data.message ??
            `You already have a playlist named "${createFetcher.data.existingTitle ?? "this name"}"`,
        );
      } else if (createFetcher.data.status === "invalid_title") {
        setCreateError("Playlist name is required");
      }
    }
  }, [createFetcher.state, createFetcher.data, onSuccess, revalidate]);

  const isBusy = isSheetAdding || fetcher.state !== "idle" || createFetcher.state !== "idle";

  const playlistListBody = isLoadingPlaylists ? (
    <div role="status" aria-label="Loading playlists" className="space-y-1">
      {PLAYLIST_SKELETON_KEYS.map((key) => (
        <div key={key} className="px-2 py-2" aria-hidden="true">
          <Skeleton className="h-4 w-2/3 mb-1.5" />
          <Skeleton className="h-3 w-1/4" />
        </div>
      ))}
    </div>
  ) : filteredPlaylists.length === 0 ? (
    <div
      className="py-8 text-center text-sm text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      {searchQuery
        ? "No playlists found"
        : isSheet && sheetLoad === "failed" && localPlaylists.length === 0
          ? "Couldn't load playlists."
          : "No playlists yet"}
    </div>
  ) : (
    <div role="list" aria-label="Available playlists" className="space-y-1">
      {filteredPlaylists.map((playlist) => (
        <button
          key={playlist.id}
          onClick={() => handleAddToPlaylist(playlist)}
          disabled={isBusy}
          role="listitem"
          aria-label={`Add "${trackTitle}" to ${playlist.title}`}
          aria-describedby={`playlist-info-${playlist.id}`}
          className={`flex w-full flex-col justify-center rounded px-2 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 ${isSheet ? "min-h-[52px]" : ""}`}
        >
          <div className="font-medium text-sm">{playlist.title}</div>
          <div id={`playlist-info-${playlist.id}`} className="text-xs text-muted-foreground">
            {playlist._count.tracks} {playlist._count.tracks === 1 ? "track" : "tracks"}
          </div>
        </button>
      ))}
    </div>
  );

  return (
    <>
      <div
        className={constrainHeight ? "flex min-h-0 w-full shrink flex-col p-2" : "w-full p-2"}
        role={isSheet ? undefined : "dialog"}
        aria-label={isSheet ? undefined : "Add to playlist"}
      >
        <label htmlFor="playlist-search" className="sr-only">
          Search playlists
        </label>
        <Input
          id="playlist-search"
          placeholder="Search playlists..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="mb-2 shrink-0"
          aria-describedby="playlist-count"
        />

        <div id="playlist-count" className="sr-only">
          {filteredPlaylists.length} {filteredPlaylists.length === 1 ? "playlist" : "playlists"}{" "}
          available
        </div>

        {constrainHeight ? (
          <div className="h-64 min-h-0 shrink overflow-y-auto" data-testid="add-to-playlist-list">
            {playlistListBody}
          </div>
        ) : (
          <ScrollArea className="h-64" data-testid="add-to-playlist-list">
            {playlistListBody}
          </ScrollArea>
        )}

        <div className="mt-2 shrink-0 border-t pt-2">
          {isCreating ? (
            <div
              className="space-y-2"
              // Keep the Radix submenu open while focusing nested inputs; same pointerdown
              // family of workarounds as track-list-item handleMenuPointerDown.
              // See: https://github.com/radix-ui/primitives/issues/1242
              onPointerDown={(e) => e.preventDefault()}
            >
              <label htmlFor="new-playlist-title" className="sr-only">
                New playlist name
              </label>
              <Input
                id="new-playlist-title"
                placeholder="Playlist name"
                value={newPlaylistTitle}
                onChange={(e) => {
                  setNewPlaylistTitle(e.target.value);
                  setCreateError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleCreatePlaylist();
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    handleCancelCreate();
                  }
                }}
                autoFocus
                disabled={isBusy}
                aria-invalid={!!createError}
                aria-describedby={createError ? "new-playlist-error" : undefined}
              />
              {createError && (
                <p id="new-playlist-error" className="text-xs text-destructive" role="alert">
                  {createError}
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  className="flex-1"
                  onClick={handleCreatePlaylist}
                  disabled={isBusy}
                >
                  <Icon name="check" className="h-4 w-4 mr-1" />
                  Create playlist
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCancelCreate}
                  disabled={isBusy}
                  aria-label="Cancel new playlist"
                >
                  <Icon name="cross-1" className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleStartCreate}
              className={`flex w-full items-center gap-2 rounded px-2 py-2 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${isSheet ? "min-h-[52px]" : "min-h-11"}`}
            >
              <Icon name="plus" className="h-4 w-4" />
              New playlist
            </button>
          )}
        </div>

        {isBusy && (
          <div className="sr-only" role="status" aria-live="assertive">
            {createFetcher.state !== "idle" ? "Creating playlist..." : "Updating playlist..."}
          </div>
        )}
      </div>

      <AlertDialog open={!!duplicatePlaylist} onOpenChange={() => setDuplicatePlaylist(null)}>
        <AlertDialogContent className="z-[9999]">
          <AlertDialogHeader>
            <AlertDialogTitle>Track already in playlist</AlertDialogTitle>
            <AlertDialogDescription>
              The track "{trackTitle}" is already in the playlist "{duplicatePlaylist?.title}". You
              can add it again as a duplicate, or remove it from the playlist.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                if (duplicatePlaylist) {
                  void handleRemoveFromPlaylist(duplicatePlaylist);
                }
              }}
            >
              Remove from Playlist
            </AlertDialogAction>
            <AlertDialogAction
              onClick={() => {
                if (duplicatePlaylist) {
                  void handleAddToPlaylist(duplicatePlaylist, true);
                }
              }}
            >
              Add Duplicate
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
