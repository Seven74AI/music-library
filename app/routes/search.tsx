/**
 * Search page — full-screen overlay with Spotify-like UX
 * Debounced results, mixed feed, type filter, recent searches
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  data,
  useFetcher,
  useLoaderData,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import { OfflineRouteBlocker } from "#app/components/offline/offline-route-blocker.tsx";
import { InRoomChip } from "#app/components/party-room/in-room-chip.tsx";
import { SearchResults } from "#app/components/search-results.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { Input } from "#app/components/ui/input.tsx";
import {
  type YoutubeAddState,
  YoutubeSearchSection,
  normaliseYoutubeQuery,
} from "#app/components/youtube-search-section.tsx";
import { isCurrentHost, splitRoomQueue } from "#app/features/party-room/index.ts";
import { useOptionalPartyRoom } from "#app/features/party-room/party-room-provider.tsx";
import { type RoomSnapshot } from "#app/features/party-room/types.ts";
import { isYouTubeSearchAvailable } from "#app/features/youtube-search/capped-youtube-search.server.ts";
import { type SearchResponse, type SearchResult, isSearchResponse } from "#app/types/search.ts";
import { getStaleAuthSessionDestroyCookie, getUserIdOrNull } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { cn } from "#app/utils/misc.tsx";
import { type Route } from "./+types/search.ts";

/**
 * Listener now-playing bar sits at z-50, above the bottom nav and below dialogs (z-53).
 * Inset this overlay (z-52) by the bar offset plus the bar height instead of raising the bar.
 */
const ROOM_BAR_CLEARANCE =
  "calc(var(--bottom-bar-height, 64px) + var(--player-error-height, 0px) + env(safe-area-inset-bottom) + 4rem)";

function listenerRoomBarVisible(room: RoomSnapshot | null): boolean {
  if (!room || room.status !== "open" || isCurrentHost(room)) return false;
  return splitRoomQueue(room).nowPlaying != null;
}

const RECENT_SEARCHES_KEY = "music-library:recent-searches";
const SEARCH_SCOPE_KEY = "music-library:search-scope";
const MAX_RECENT = 8;

function getRecentSearches(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as string[];
  } catch {
    return [];
  }
}

function getSearchScope(): "library" | "all" {
  if (typeof window === "undefined") return "all";
  try {
    const raw = localStorage.getItem(SEARCH_SCOPE_KEY);
    if (raw === "library" || raw === "all") return raw;
    return "all";
  } catch {
    return "all";
  }
}

function setSearchScope(scope: "library" | "all") {
  if (typeof window === "undefined") return;
  localStorage.setItem(SEARCH_SCOPE_KEY, scope);
}

function addRecentSearch(query: string) {
  if (typeof window === "undefined") return;
  const trimmed = query.trim();
  if (!trimmed) return;
  const current = getRecentSearches().filter((q) => q !== trimmed);
  current.unshift(trimmed);
  localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(current.slice(0, MAX_RECENT)));
}

function removeRecentSearch(query: string) {
  if (typeof window === "undefined") return;
  const current = getRecentSearches().filter((q) => q !== query);
  localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(current));
}

/** Keyboard gap (layout minus visual viewport height) that means an overlaying keyboard is open. */
const KEYBOARD_GAP_PX = 150;

/**
 * iOS Safari overlays the keyboard on the page instead of resizing it, which would hide
 * the bottom search dock. While the visual viewport is much shorter than the layout
 * viewport, return its box so the overlay can be pinned to it. Android Chrome resizes the
 * layout viewport (`interactive-widget=resizes-content`), so the gap stays small and this
 * returns null.
 */
/** Tailwind's `md` breakpoint: at and above it the input sits above the body. */
const MD_QUERY = "(min-width: 48rem)";

/** Tracks the `md` breakpoint live, not just on first paint. False when matchMedia is missing. */
function useIsMdUp() {
  const [isMdUp, setIsMdUp] = useState(false);
  useLayoutEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(MD_QUERY);
    const update = () => setIsMdUp(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);
  return isMdUp;
}

function useKeyboardViewport() {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      setBox(
        // Pinch zoom also shrinks the visual viewport; only an unzoomed gap is a keyboard.
        Math.abs(vv.scale - 1) < 0.01 && window.innerHeight - vv.height >= KEYBOARD_GAP_PX
          ? { top: vv.offsetTop, height: vv.height }
          : null,
      );
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return box;
}

const TYPE_FILTERS = [
  { value: "all", label: "All" },
  { value: "tracks", label: "Tracks" },
  { value: "albums", label: "Albums" },
  { value: "artists", label: "Artists" },
  { value: "playlists", label: "Playlists" },
] as const;

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await getUserIdOrNull(request);
  const staleCookie = await getStaleAuthSessionDestroyCookie(request, userId);
  const loaderHeaders = staleCookie ? { headers: { "set-cookie": staleCookie } } : undefined;
  if (!userId) {
    return data({ playlists: [], youtubeSearchAvailable: false }, loaderHeaders);
  }

  const playlists = await prisma.userPlaylist.findMany({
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

  return data({ playlists, youtubeSearchAvailable: isYouTubeSearchAvailable() }, loaderHeaders);
}

export default function SearchPage() {
  const { playlists, youtubeSearchAvailable } = useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();
  const party = useOptionalPartyRoom();
  const fetcher = useFetcher<SearchResponse>({ key: "search" });
  const navigate = useNavigate();
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const initialQuery = searchParams.get("q") ?? "";
  const initialType = searchParams.get("type") ?? "all";

  const [query, setQuery] = useState(initialQuery);
  const [activeType, setActiveType] = useState(initialType);
  const [activeScope, setActiveScope] = useState<"library" | "all">(() => getSearchScope());
  const [recentSearches, setRecentSearches] = useState<string[]>(() => getRecentSearches());
  // Plain state on purpose (PRD R1): off on every visit, never in localStorage or the URL.
  const [youtubeOn, setYoutubeOn] = useState(false);
  const [youtubeAnnouncement, setYoutubeAnnouncement] = useState("");
  const [submittedYoutubeQuery, setSubmittedYoutubeQuery] = useState<string | null>(null);
  const [youtubeRefreshing, setYoutubeRefreshing] = useState(false);
  // A plain fetch, not a fetcher: React Router revalidates fetchers after any action on the
  // page (e.g. quick-add to a playlist), which would silently re-run a capped search.
  const [youtubeData, setYoutubeData] = useState<unknown>(undefined);
  const [youtubeLoading, setYoutubeLoading] = useState(false);
  const youtubeAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => youtubeAbortRef.current?.abort(), []);
  // Add state per video id (gh-803). Kept here, not in the row, because the rows unmount
  // whenever the input stops matching the submitted query. The ref guards a same-tick
  // double click before the "adding" state renders.
  const [youtubeAdds, setYoutubeAdds] = useState<Record<string, YoutubeAddState>>({});
  const queryClient = useQueryClient();
  const youtubeAddsInFlight = useRef(new Set<string>());
  const youtubeAddsRef = useRef(youtubeAdds);
  youtubeAddsRef.current = youtubeAdds;
  // Added ids a catalog search has returned since the add: the catalog now lists them, so the
  // held YouTube payload must not show them again (one entry per track, PRD R8).
  const [youtubeCatalogued, setYoutubeCatalogued] = useState<ReadonlySet<string>>(() => new Set());
  // Added ids at the moment the in-flight catalog search was started.
  const catalogSearchAddedIds = useRef<string[]>([]);

  // The loader decides availability (signed in, audio downloads on, search configured).
  const showYoutubeToggle = youtubeSearchAvailable && activeScope === "all";
  const youtubeAppliesTo = (type: string) =>
    youtubeOn && showYoutubeToggle && (type === "all" || type === "tracks");

  const searchData = fetcher.data as SearchResponse | undefined;
  const isLoadMore = useRef(false);
  const [accumulated, setAccumulated] = useState<SearchResult[]>([]);

  // Merge fetcher results: replace on new search, append on load more
  useEffect(() => {
    if (!searchData) return;
    if (!isSearchResponse(searchData)) {
      if (!isLoadMore.current) {
        setAccumulated([]);
      }
      isLoadMore.current = false;
      return;
    }
    if (isLoadMore.current) {
      setAccumulated((prev) => [...prev, ...searchData.results]);
      isLoadMore.current = false;
    } else {
      setAccumulated(searchData.results);
      const catalogued = catalogSearchAddedIds.current;
      catalogSearchAddedIds.current = [];
      if (catalogued.length > 0) {
        setYoutubeCatalogued((ids) => new Set([...ids, ...catalogued]));
      }
    }
  }, [searchData]);

  const results = accumulated;
  const hasNext = isSearchResponse(searchData) ? searchData.pagination.hasNext : false;
  const isLoading = fetcher.state === "loading";
  const hasError =
    fetcher.state === "idle" &&
    query.trim().length > 0 &&
    searchData != null &&
    typeof searchData === "object" &&
    "error" in searchData &&
    Boolean((searchData as { error?: unknown }).error);

  // Auto-focus the input on every navigation to the search page: once per location entry.
  const focusedLocationKey = useRef<string | null>(null);
  useEffect(() => {
    if (focusedLocationKey.current === location.key) return;
    focusedLocationKey.current = location.key;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [location.key]);

  /** Starts a new catalog search (not load more), noting which videos were added by then. */
  const loadCatalog = useCallback(
    (url: string) => {
      catalogSearchAddedIds.current = Object.entries(youtubeAddsRef.current)
        .filter(([, state]) => state === "added")
        .map(([id]) => id);
      fetcher.load(url);
    },
    [fetcher],
  );

  // Debounced search
  const doSearch = useCallback(
    (q: string, type: string, scope: "library" | "all", options?: { immediate?: boolean }) => {
      if (debounceRef.current) clearTimeout(debounceRef.current);

      // Reset accumulated results for new search
      setAccumulated([]);
      isLoadMore.current = false;

      if (!q.trim()) {
        fetcher.load("/api/search");
        return;
      }

      const run = () => {
        const params = new URLSearchParams({ q: q.trim(), type, scope });
        loadCatalog(`/api/search?${params}`);
      };

      if (options?.immediate) {
        run();
        return;
      }

      debounceRef.current = setTimeout(run, 400);
    },
    [fetcher, loadCatalog],
  );

  const queryFromUrl = searchParams.get("q") ?? "";
  const typeFromUrl = searchParams.get("type") ?? "all";
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;
  const doSearchRef = useRef(doSearch);
  doSearchRef.current = doSearch;

  // Opening /search?q=... runs that search without another keystroke.
  useEffect(() => {
    if (!queryFromUrl.trim()) return;
    setQuery(queryFromUrl);
    setActiveType(typeFromUrl);
    doSearchRef.current(queryFromUrl, typeFromUrl, activeScopeRef.current, { immediate: true });
  }, [queryFromUrl, typeFromUrl]);

  const roomOpen = party?.room?.status === "open";
  const roomBarVisible = listenerRoomBarVisible(party?.room ?? null);
  const keyboardBox = useKeyboardViewport();
  const isMdUp = useIsMdUp();

  // Handle input changes
  const handleInputChange = (value: string) => {
    setQuery(value);
    doSearch(value, activeType, activeScope);
  };

  // Handle type filter change
  const handleTypeChange = (type: string) => {
    setActiveType(type);
    doSearch(query, type, activeScope);
  };

  // Handle scope change
  const handleScopeChange = (scope: "library" | "all") => {
    setActiveScope(scope);
    setSearchScope(scope);
    doSearch(query, activeType, scope);
  };

  // Handle cancel / back
  const handleCancel = () => {
    navigate(-1);
  };

  /** Ids of the YouTube rows currently held (the last successful search). */
  function shownYoutubeIds(): string[] {
    const held = (youtubeData as { results?: unknown } | undefined)?.results;
    if (!Array.isArray(held)) return [];
    return held.map((video) => String((video as { id?: unknown } | null)?.id));
  }

  /** True when a held YouTube row has been added to the library. */
  const shownYoutubeAdded = () => shownYoutubeIds().some((id) => youtubeAdds[id] === "added");

  // YouTube is only ever fetched from an explicit submit (Enter, a recent, Refresh, Try
  // again), never from typing, the debounce, the URL effect or the toggle (PRD R4).
  const loadYoutube = (q: string, options?: { refresh?: boolean }) => {
    const refresh = options?.refresh ?? false;
    // Re-submitting the query already shown keeps its rows instead of re-requesting them.
    const alreadyShown =
      !refresh &&
      !youtubeLoading &&
      submittedYoutubeQuery != null &&
      normaliseYoutubeQuery(q) === normaliseYoutubeQuery(submittedYoutubeQuery) &&
      (youtubeData as { status?: unknown } | undefined)?.status === "ok" &&
      // After an add, re-request so the server drops the now-catalog video (usually a cache hit).
      !shownYoutubeAdded();
    if (alreadyShown) return;
    setSubmittedYoutubeQuery(q);
    setYoutubeRefreshing(refresh);
    const params = new URLSearchParams({ q });
    if (refresh) params.set("refresh", "1");
    youtubeAbortRef.current?.abort();
    const controller = new AbortController();
    youtubeAbortRef.current = controller;
    setYoutubeLoading(true);
    void fetch(`/api/youtube-search?${params}`, { signal: controller.signal })
      .then(async (response) => (response.ok ? response.json() : { status: "unavailable" }))
      .catch(() => (controller.signal.aborted ? undefined : ({ status: "unavailable" } as const)))
      .then((result) => {
        if (controller.signal.aborted) return;
        setYoutubeData(result);
        setYoutubeLoading(false);
      });
  };

  // A plain fetch, not a fetcher action: an action submit would revalidate the catalog
  // fetcher and the page loader. Only `{ status: "added" }` counts as success.
  const addYoutubeVideo = (videoId: string) => {
    const inFlight = youtubeAddsInFlight.current;
    if (inFlight.has(videoId) || youtubeAdds[videoId] === "added") return;
    inFlight.add(videoId);
    setYoutubeAdds((states) => ({ ...states, [videoId]: "adding" }));
    const body = new FormData();
    body.set("videoId", videoId);
    void fetch("/api/youtube-add", { method: "POST", body })
      .then((response) => response.json())
      .then((result: unknown) => (result as { status?: unknown } | null)?.status === "added")
      .catch(() => false)
      .then((ok) => {
        inFlight.delete(videoId);
        setYoutubeAdds((states) => ({ ...states, [videoId]: ok ? "added" : "failed" }));
        // The library list caches its pages (react-query, 5-minute staleTime) and ignores the
        // loader's fresh initialData while a cache entry exists: remove them so /library shows
        // the new track at once, with its Archiving chip (gh-841).
        if (ok) queryClient.removeQueries({ queryKey: ["user-tracks"] });
      });
  };

  const submitQuery = () => {
    const trimmed = query.trim();
    if (!trimmed) return;

    // Save to recent searches
    addRecentSearch(trimmed);
    setRecentSearches(getRecentSearches());

    // Update URL
    const params = new URLSearchParams({ q: trimmed, type: activeType });
    navigate(`/search?${params}`, { replace: true });
    if (youtubeAppliesTo(activeType)) {
      // The URL may not change, so the URL effect would not re-run the catalog search;
      // after an add it must, or the added video would show nowhere.
      if (shownYoutubeAdded()) doSearch(trimmed, activeType, activeScope, { immediate: true });
      loadYoutube(trimmed);
    }
  };

  // Handle search submission (Enter key)
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitQuery();
  };

  const handleYoutubeToggle = () => {
    const next = !youtubeOn;
    setYoutubeOn(next);
    setYoutubeAnnouncement(
      next ? "YouTube results on. Press Enter to search YouTube." : "YouTube results off.",
    );
  };

  // Handle clicking a recent search
  const handleRecentClick = (q: string) => {
    setQuery(q);
    addRecentSearch(q);
    setRecentSearches(getRecentSearches());
    setAccumulated([]);
    isLoadMore.current = false;
    const params = new URLSearchParams({ q, type: activeType, scope: activeScope });
    navigate(`/search?${params}`, { replace: true });
    loadCatalog(`/api/search?${params}`);
    if (youtubeAppliesTo(activeType)) loadYoutube(q);
  };

  // Handle load more
  const handleLoadMore = () => {
    const cursor = isSearchResponse(searchData) ? searchData.pagination.nextCursor : null;
    if (!cursor) return;
    isLoadMore.current = true;
    const params = new URLSearchParams({
      q: query.trim(),
      type: activeType,
      scope: activeScope,
      cursor,
    });
    fetcher.load(`/api/search?${params}`);
  };

  const showRecentSearches = !query.trim() && !isLoading;
  const showResults = query.trim().length > 0;
  const showYoutubeSection = showResults && youtubeAppliesTo(activeType);
  // The newest recent sits nearest the input. Below md the input is under the list, so show
  // oldest first (DOM order equals visual order); at md and up keep storage order (newest first).
  const recentsInOrder = isMdUp ? recentSearches : [...recentSearches].reverse();

  // Below md Recent is bottom-aligned: when it overflows, open scrolled to the newest (nearest
  // the dock). At md and up open at the top so the "Recent" heading and newest row show.
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinRecentsToEnd = showRecentSearches && recentSearches.length > 0 && !isMdUp;
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || !showRecentSearches || recentSearches.length === 0) return;
    body.scrollTop = isMdUp ? 0 : body.scrollHeight;
    // keyboardBox: an overlaying keyboard shrinks the body, so scroll to the newest again.
    // eslint-disable-next-line react/exhaustive-effect-dependencies
  }, [showRecentSearches, recentSearches, keyboardBox, isMdUp]);

  // Any body resize (Android's resizes-content keyboard shrinks the layout viewport without a
  // keyboard box) keeps the newest recent next to the dock while recents show below md.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !pinRecentsToEnd || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => {
      body.scrollTop = body.scrollHeight;
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [pinRecentsToEnd]);

  // Recents and results share the scroller. When recents give way to results, loading, or the
  // empty/error state, start at the top once; later result updates (load more) keep their place.
  const wasShowingRecents = useRef(showRecentSearches);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (wasShowingRecents.current && !showRecentSearches && body) body.scrollTop = 0;
    wasShowingRecents.current = showRecentSearches;
  }, [showRecentSearches]);

  const overlayStyle: React.CSSProperties | undefined = keyboardBox
    ? { top: keyboardBox.top, height: keyboardBox.height, bottom: "auto" }
    : roomBarVisible
      ? { bottom: ROOM_BAR_CLEARANCE }
      : undefined;

  const pillClass = (selected: boolean) =>
    cn(
      "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm transition-colors",
      selected
        ? "bg-primary font-semibold text-primary-foreground"
        : "bg-muted font-medium hover:bg-muted/80",
    );

  return (
    <OfflineRouteBlocker>
      <div
        data-testid="search-overlay"
        className={cn(
          "fixed z-52 flex flex-col bg-background",
          roomBarVisible ? "inset-x-0 top-0" : "inset-0 h-dvh",
        )}
        style={overlayStyle}
      >
        {/* Top strip: informational only, stays at the top at every size */}
        {roomOpen ? (
          <div className="container flex shrink-0 items-center pt-3 md:order-1">
            <InRoomChip />
          </div>
        ) : null}

        {/* Scrollable content (below the dock on md+, above it on mobile) */}
        <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto md:order-3">
          <div className="container flex flex-1 flex-col py-4">
            {/* Recent searches (only when no query is entered), bottom-aligned above the dock */}
            {showRecentSearches && recentSearches.length > 0 && (
              <div className="mt-auto md:mt-0">
                <h2 className="heading-section mb-3">Recent</h2>
                <ul
                  aria-label={isMdUp ? "Recent searches" : "Recent searches, newest last"}
                  className="space-y-1"
                >
                  {recentsInOrder.map((q) => (
                    <li
                      key={q}
                      className="flex min-h-12 items-center gap-3 rounded-lg pl-3 hover:bg-muted/50"
                    >
                      <button
                        type="button"
                        onClick={() => handleRecentClick(q)}
                        className="flex min-h-12 flex-1 items-center gap-3 text-left"
                      >
                        <Icon name="magnifying-glass" className="h-4 w-4 text-muted-foreground" />
                        <span className="truncate">{q}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          removeRecentSearch(q);
                          setRecentSearches(getRecentSearches());
                        }}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-muted"
                        aria-label={`Remove "${q}" from recent searches`}
                      >
                        <Icon name="cross-1" className="h-3 w-3 text-muted-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Empty state when no query and no recent searches */}
            {showRecentSearches && recentSearches.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
                <Icon name="magnifying-glass" className="mb-4 h-16 w-16 text-muted-foreground/30" />
                <p className="text-lg text-muted-foreground">
                  Search for tracks, albums, artists, and playlists
                </p>
              </div>
            )}

            {/* Results */}
            {showResults && !hasError && (
              <SearchResults
                results={results}
                query={query}
                onLoadMore={handleLoadMore}
                hasNext={hasNext}
                isLoading={isLoading}
                playlists={playlists}
                scope={activeScope}
                youtubeActive={showYoutubeSection}
              />
            )}

            {/* Error state */}
            {hasError && (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Icon name="magnifying-glass" className="mb-4 h-12 w-12 text-muted-foreground" />
                <h3 className="mb-2 text-lg font-semibold">Something went wrong</h3>
                <p className="text-muted-foreground">
                  Could not complete your search. Please try again.
                </p>
              </div>
            )}

            {/* Loading state for initial search */}
            {isLoading && showResults && results.length === 0 && (
              <div className="flex items-center justify-center py-12">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              </div>
            )}

            {/* YouTube results: own section below the catalog, never interleaved */}
            {showYoutubeSection && (
              <YoutubeSearchSection
                query={query}
                submittedQuery={submittedYoutubeQuery}
                data={withoutCatalogued(youtubeData, youtubeCatalogued)}
                isLoading={youtubeLoading}
                isRefreshing={youtubeLoading && youtubeRefreshing}
                onSearch={submitQuery}
                onRefresh={() => {
                  if (!submittedYoutubeQuery) return;
                  // The refreshed payload drops an added video (it is in the catalog now), so
                  // the catalog must be re-run too or the track would show nowhere.
                  if (shownYoutubeAdded()) {
                    doSearch(submittedYoutubeQuery, activeType, activeScope, { immediate: true });
                  }
                  loadYoutube(submittedYoutubeQuery, { refresh: true });
                }}
                onRetry={() => {
                  if (submittedYoutubeQuery) loadYoutube(submittedYoutubeQuery);
                }}
                addStates={youtubeAdds}
                onAdd={addYoutubeVideo}
              />
            )}
          </div>
        </div>

        {/* Search dock: bottom on mobile (thumb reach), top on md+ via CSS order */}
        <div
          role="search"
          aria-label="Search music library"
          className={cn(
            "flex shrink-0 flex-col gap-2 border-t bg-background pt-2 md:order-2 md:border-t-0 md:border-b md:pb-2",
            roomBarVisible || keyboardBox ? "pb-2" : "pb-[max(env(safe-area-inset-bottom),0.5rem)]",
          )}
        >
          {/* Scope row: scope group (exclusive) + YouTube add-on toggle (additive) */}
          <div className="container flex flex-wrap items-center gap-2 md:border-b md:pb-2">
            <div role="group" aria-label="Search scope" className="flex gap-2">
              {(
                [
                  { value: "all", label: "All Tracks", ariaLabel: "Search all tracks" },
                  { value: "library", label: "My Library", ariaLabel: "Search my library" },
                ] as const
              ).map((s) => {
                const selected = activeScope === s.value;
                return (
                  <button
                    key={s.value}
                    type="button"
                    onClick={() => handleScopeChange(s.value)}
                    aria-label={s.ariaLabel}
                    aria-pressed={selected}
                    className={pillClass(selected)}
                  >
                    {selected ? <Icon name="check" className="h-4 w-4" /> : null}
                    {s.label}
                  </button>
                );
              })}
            </div>

            {showYoutubeToggle ? (
              <button
                type="button"
                aria-pressed={youtubeOn}
                aria-label="Include YouTube results"
                onClick={handleYoutubeToggle}
                className={cn(
                  "ml-auto inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm transition-colors",
                  youtubeOn
                    ? "bg-primary font-semibold text-primary-foreground"
                    : "border border-input bg-background font-medium hover:bg-muted/60",
                )}
              >
                <Icon
                  name={youtubeOn ? "check" : "youtube"}
                  className={cn("h-4 w-4", !youtubeOn && "text-red-500")}
                />
                YouTube
              </button>
            ) : null}
          </div>
          <div role="status" aria-live="polite" className="sr-only">
            {youtubeAnnouncement}
          </div>

          {/* Type filter pills */}
          <div
            role="group"
            aria-label="Result type"
            className="container flex scroll-px-4 gap-2 overflow-x-auto"
          >
            {TYPE_FILTERS.map((f) => {
              const selected = activeType === f.value;
              return (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => handleTypeChange(f.value)}
                  aria-label={`Filter by ${f.label.toLowerCase()}`}
                  aria-pressed={selected}
                  className={pillClass(selected)}
                >
                  {selected ? <Icon name="check" className="h-4 w-4" /> : null}
                  {f.label}
                </button>
              );
            })}
          </div>

          {/* Input row: [Back][input + Clear]; first row on md+ */}
          <div className="container flex items-center gap-2 md:order-first md:gap-3 md:py-1">
            <button
              type="button"
              onClick={handleCancel}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-muted"
              aria-label="Back"
            >
              <Icon name="arrow-left" className="h-5 w-5" />
            </button>

            <form onSubmit={handleSubmit} className="relative flex-1">
              <Icon
                name="magnifying-glass"
                className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                ref={inputRef}
                type="search"
                name="q"
                placeholder="What do you want to listen to?"
                value={query}
                onChange={(e) => handleInputChange(e.target.value)}
                className="h-12 pl-10 pr-12 text-lg [&::-webkit-search-cancel-button]:appearance-none"
                autoComplete="off"
                autoCapitalize="off"
                enterKeyHint="search"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setActiveType("all");
                    inputRef.current?.focus();
                  }}
                  className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full hover:bg-muted"
                  aria-label="Clear search"
                >
                  <Icon name="cross-1" className="h-4 w-4" />
                </button>
              )}
            </form>
          </div>
        </div>
      </div>
    </OfflineRouteBlocker>
  );
}

/** The held YouTube payload minus videos the catalog list already shows. */
function withoutCatalogued(payload: unknown, catalogued: ReadonlySet<string>): unknown {
  const results = (payload as { results?: unknown } | undefined)?.results;
  if (catalogued.size === 0 || !Array.isArray(results)) return payload;
  const kept = results.filter(
    (video) => !catalogued.has(String((video as { id?: unknown } | null)?.id)),
  );
  return kept.length === results.length ? payload : { ...(payload as object), results: kept };
}
