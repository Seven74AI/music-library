/**
 * Search results — mixed feed with horizontal cards, sorted by relevance
 */

import { Link } from "react-router";
import { CoverArt } from "#app/components/cover-art.tsx";
import { InfiniteScrollSentinel } from "#app/components/infinite-scroll-sentinel.tsx";
import { TrackListItem } from "#app/components/track-list-item.tsx";
import { type SearchResult, type TrackSearchResult } from "#app/types/search.ts";
import { mapSearchTrackToListItem } from "#app/utils/map-search-track.ts";
import { Icon } from "./ui/icon.tsx";

interface SearchPlaylist {
  id: string;
  title: string;
  description: string | null;
  _count: { tracks: number };
}

interface SearchResultsProps {
  results?: SearchResult[];
  query: string;
  onLoadMore?: () => void;
  hasNext?: boolean;
  isLoading?: boolean;
  playlists?: SearchPlaylist[];
  scope?: "library" | "all";
  /** The YouTube section follows: show a compact empty line instead of the dead end. */
  youtubeActive?: boolean;
}

const EMPTY_RESULTS: SearchResult[] = [];
const EMPTY_PLAYLISTS: SearchPlaylist[] = [];

/** Per-entity configuration — single source of truth for links, icons, subtitles */
const ENTITY_CONFIG: Record<
  Exclude<SearchResult["type"], "track">,
  {
    link: (id: string) => string;
    subtitle: (r: SearchResult) => string;
  }
> = {
  album: {
    link: (id) => `/albums/${id}`,
    subtitle: (r) =>
      r.type === "album" ? `Album — ${r.artistName}${r.year ? ` · ${r.year}` : ""}` : "Album",
  },
  artist: {
    link: (id) => `/artists/${id}`,
    subtitle: (r) => (r.type === "artist" && r.genre ? `Artist · ${r.genre}` : "Artist"),
  },
  playlist: {
    link: (id) => `/playlists/${id}`,
    subtitle: (r) => (r.type === "playlist" ? `Playlist — ${r.trackCount} tracks` : "Playlist"),
  },
};

function ResultImage({ result }: { result: Exclude<SearchResult, TrackSearchResult> }) {
  const imageUrl = result.type === "playlist" ? result.thumbnailUrl : null;

  return (
    <CoverArt seed={{ title: result.name }} src={imageUrl} radius="list" className="h-12 w-12" />
  );
}

function EntityResultRow({ result }: { result: Exclude<SearchResult, TrackSearchResult> }) {
  const config = ENTITY_CONFIG[result.type];

  return (
    <div role="listitem">
      <Link
        to={config.link(result.id)}
        className="flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-muted/50"
      >
        <ResultImage result={result} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{result.name}</p>
          <p className="truncate text-xs text-muted-foreground">{config.subtitle(result)}</p>
        </div>
      </Link>
    </div>
  );
}

export function SearchResults({
  results = EMPTY_RESULTS,
  query,
  onLoadMore,
  hasNext = false,
  isLoading = false,
  playlists = EMPTY_PLAYLISTS,
  scope = "all",
  youtubeActive = false,
}: SearchResultsProps) {
  if (results.length === 0 && !isLoading && query.trim()) {
    if (youtubeActive) {
      return (
        <p className="py-4 text-sm text-muted-foreground">
          Nothing in the catalog for “{query.trim()}”.
        </p>
      );
    }
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <Icon name="magnifying-glass" className="mb-4 h-12 w-12 text-muted-foreground" />
        <h3 className="mb-2 text-lg font-semibold">No results found</h3>
        <p className="text-muted-foreground">
          No tracks, albums, artists, or playlists match "{query}"
        </p>
      </div>
    );
  }

  if (!query.trim() && results.length === 0) {
    return null;
  }

  let trackIndex = 0;

  return (
    <div role="list">
      {results.map((result) => {
        if (result.type === "track") {
          const currentTrackIndex = trackIndex;
          trackIndex += 1;

          const isInLibrary = Boolean(result.addedAt);

          return (
            <TrackListItem
              key={`track-${result.id}`}
              track={mapSearchTrackToListItem(result)}
              userTrack={{ createdAt: result.addedAt ?? new Date(0).toISOString() }}
              index={currentTrackIndex}
              playlists={playlists}
              variant="compact"
              showQuickAddToPlaylist
              showAddToLibrary={scope === "all"}
              showAudioFileDownload={isInLibrary}
              usePlaybackIndex={false}
              playlistContext={{ type: "track", trackId: result.id }}
              showDuration
            />
          );
        }

        return <EntityResultRow key={`${result.type}-${result.id}`} result={result} />;
      })}

      {hasNext && onLoadMore && results.length > 0 && (
        <div role="presentation">
          <InfiniteScrollSentinel
            enabled={!isLoading}
            onIntersect={onLoadMore}
            className="flex justify-center pt-4"
          >
            {isLoading ? (
              <Icon name="update" className="h-6 w-6 animate-spin text-muted-foreground" />
            ) : (
              <span className="text-sm text-muted-foreground">Scroll to load more</span>
            )}
          </InfiniteScrollSentinel>
        </div>
      )}
    </div>
  );
}
