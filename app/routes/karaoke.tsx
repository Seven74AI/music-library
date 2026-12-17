import { useEffect, useRef, useState } from "react";
import { Link, useFetcher, useNavigation, useSearchParams } from "react-router";
import { InfiniteScrollSentinel } from "#app/components/infinite-scroll-sentinel.tsx";
import { languageName } from "#app/components/karaoke/karaoke-format.ts";
import { KaraokeListRow, type KaraokeListItem } from "#app/components/karaoke/karaoke-list-row.tsx";
import { KaraokeTrackPicker } from "#app/components/karaoke/karaoke-track-picker.tsx";
import { Button } from "#app/components/ui/button.tsx";
import { Icon } from "#app/components/ui/icon.tsx";
import { Input } from "#app/components/ui/input.tsx";
import { TrackListSkeleton } from "#app/components/ui/track-list-skeleton.tsx";
import { hasReadyKaraokeVersion, singReason } from "#app/features/track-video/karaoke-ready.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { cn } from "#app/utils/misc.tsx";
import { useIsMobile } from "#app/utils/use-mobile.ts";
import { type Route } from "./+types/karaoke.ts";

export const KARAOKE_LANGUAGES = ["all", "en", "fr"] as const;
export const KARAOKE_STATUSES = ["all", "ready", "draft"] as const;
type KaraokeLanguage = (typeof KARAOKE_LANGUAGES)[number];
type KaraokeStatus = (typeof KARAOKE_STATUSES)[number];

const PAGE_SIZE = 30;
const MAX_QUERY_LENGTH = 100;

function parseFilter<T extends string>(raw: string | null, allowed: readonly T[]): T {
  return allowed.includes(raw as T) ? (raw as T) : allowed[0]!;
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireUserId(request);
  const url = new URL(request.url);
  const language: KaraokeLanguage = parseFilter(
    url.searchParams.get("language"),
    KARAOKE_LANGUAGES,
  );
  const status: KaraokeStatus = parseFilter(url.searchParams.get("status"), KARAOKE_STATUSES);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);

  // Filters apply to the CURRENT version only; no current version never matches a filter.
  // "Ready to sing" means singable: ready AND a video (same rule as hasReadyKaraokeVersion).
  const versionWhere = {
    ...(language !== "all" ? { language } : {}),
    ...(status === "ready" ? { status: "ready", videoFileId: { not: null } } : {}),
    ...(status === "draft" ? { status: "draft" } : {}),
  };
  const where = {
    ...(Object.keys(versionWhere).length > 0 ? { currentVersion: { is: versionWhere } } : {}),
    ...(q
      ? {
          track: {
            OR: [{ title: { contains: q } }, { artist: { name: { contains: q } } }],
          },
        }
      : {}),
  };

  // An unknown cursor (row deleted, hand-edited URL) is treated as the first page.
  const cursorParam = url.searchParams.get("cursor");
  const cursor = cursorParam
    ? await prisma.trackKaraoke.findUnique({ where: { id: cursorParam }, select: { id: true } })
    : null;

  const rows = await prisma.trackKaraoke.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
    select: {
      id: true,
      trackId: true,
      track: {
        select: {
          title: true,
          artist: { select: { name: true } },
          coverImage: { select: { objectKey: true } },
          karaokeVersions: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true } },
        },
      },
      currentVersion: { select: { id: true, language: true, status: true, videoFileId: true } },
    },
  });

  const page = rows.slice(0, PAGE_SIZE);
  const nextCursor = rows.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null;
  const hasAnyKaraoke =
    page.length > 0 || (await prisma.trackKaraoke.findFirst({ select: { id: true } })) !== null;

  const items = page.map((row) => ({
    id: row.id,
    trackId: row.trackId,
    title: row.track.title,
    artist: row.track.artist.name,
    coverImage: row.track.coverImage,
    language: row.currentVersion?.language ?? null,
    languageLabel: row.currentVersion ? languageName(row.currentVersion.language) : null,
    status: row.currentVersion?.status ?? null,
    canStart: hasReadyKaraokeVersion(row.currentVersion),
    reason: singReason(row.currentVersion),
    badge: singReason(row.currentVersion) ?? "Ready",
    editorVersionId: row.currentVersion?.id ?? row.track.karaokeVersions[0]?.id ?? null,
  }));
  return { items, language, status, q, nextCursor, hasAnyKaraoke };
}

type LoaderData = Awaited<ReturnType<typeof loader>>;

const LANGUAGE_CHIPS = KARAOKE_LANGUAGES.map((value) => ({
  value,
  label: value === "all" ? "All" : languageName(value),
}));
const STATUS_CHIPS: { value: KaraokeStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "ready", label: "Ready to sing" },
  { value: "draft", label: "Drafts" },
];

function ChipGroup<T extends string>({
  label,
  chips,
  selected,
  onSelect,
}: {
  label: string;
  chips: readonly { value: T; label: string }[];
  selected: T;
  onSelect: (value: T) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0 text-sm text-muted-foreground" aria-hidden="true">
        {label}
      </span>
      <div className="-m-1 flex gap-2 overflow-x-auto p-1" role="group" aria-label={label}>
        {chips.map((chip) => {
          const isSelected = chip.value === selected;
          return (
            <button
              key={chip.value}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(chip.value)}
              className={cn(
                "min-h-11 shrink-0 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                isSelected ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/80",
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function KaraokePage({ loaderData }: Route.ComponentProps) {
  const { language, status, q, hasAnyKaraoke } = loaderData;
  const [, setSearchParams] = useSearchParams();
  const navigation = useNavigation();
  const isMobile = useIsMobile();
  const fetcher = useFetcher<LoaderData>();

  const [items, setItems] = useState<KaraokeListItem[]>(loaderData.items);
  const [nextCursor, setNextCursor] = useState(loaderData.nextCursor);
  const [searchInput, setSearchInput] = useState(q);
  const [pickerOpen, setPickerOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A navigation re-ran the loader with a fresh first page: start over.
  useEffect(() => {
    setItems(loaderData.items);
    setNextCursor(loaderData.nextCursor);
  }, [loaderData.items, loaderData.nextCursor]);

  // Append the next page once the fetcher finishes (skip responses for other filters).
  // Each response is appended at most once, so returning to a filter never replays an old page.
  const appendedRef = useRef<LoaderData | null>(null);
  useEffect(() => {
    const next = fetcher.data;
    if (!next || next === appendedRef.current) return;
    if (next.q !== q || next.language !== language || next.status !== status) return;
    appendedRef.current = next;
    setItems((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      return [...prev, ...next.items.filter((item) => !seen.has(item.id))];
    });
    setNextCursor(next.nextCursor);
  }, [fetcher.data, q, language, status]);

  // Keep the search box in sync with the URL (back/forward, Clear filters), but never
  // overwrite what the listener is typing when `q` is just this input's own submission.
  const [syncedQ, setSyncedQ] = useState(q);
  const [submittedQ, setSubmittedQ] = useState<string | null>(null);
  if (q !== syncedQ) {
    setSyncedQ(q);
    if (q === submittedQ) setSubmittedQ(null);
    else setSearchInput(q);
  }

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  const updateParams = (mutate: (params: URLSearchParams) => void) => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        mutate(params);
        params.delete("cursor");
        return params;
      },
      { replace: true, preventScrollReset: true },
    );
  };

  const setFilter = (name: "language" | "status", value: string) => {
    updateParams((params) => {
      if (value === "all") params.delete(name);
      else params.set(name, value);
    });
  };

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSubmittedQ(value.trim());
      updateParams((params) => {
        if (value.trim()) params.set("q", value.trim());
        else params.delete("q");
      });
    }, 300);
  };

  const clearSearch = () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSearchInput("");
    setSubmittedQ("");
    updateParams((params) => params.delete("q"));
  };

  const pageLoading = fetcher.state !== "idle";
  const handleLoadMore = () => {
    if (pageLoading || !nextCursor) return;
    const params = new URLSearchParams({ cursor: nextCursor });
    if (q) params.set("q", q);
    if (language !== "all") params.set("language", language);
    if (status !== "all") params.set("status", status);
    void fetcher.load(`/karaoke?${params.toString()}`);
  };

  const listLoading = navigation.state === "loading" && navigation.location.pathname === "/karaoke";

  let content: React.ReactNode;
  if (listLoading) {
    content = <TrackListSkeleton />;
  } else if (!hasAnyKaraoke) {
    content = (
      <div className="flex flex-col items-start gap-3 py-6">
        <p className="text-muted-foreground">No karaoke yet.</p>
        <Button className="h-11" onClick={() => setPickerOpen(true)}>
          <Icon name="plus" className="h-4 w-4" />
          Add karaoke to a track
        </Button>
      </div>
    );
  } else if (items.length === 0) {
    content = (
      <div className="flex flex-col items-start gap-3 py-6">
        <p className="text-muted-foreground">Nothing matches.</p>
        <Button asChild variant="outline" className="h-11">
          <Link to="/karaoke">Clear filters</Link>
        </Button>
      </div>
    );
  } else {
    content = (
      <>
        <ul className="flex flex-col gap-0.5" aria-label="Karaoke tracks">
          {items.map((item) => (
            <KaraokeListRow key={item.id} item={item} isMobile={isMobile} />
          ))}
        </ul>
        {pageLoading ? <TrackListSkeleton /> : null}
        {nextCursor ? (
          <InfiniteScrollSentinel
            enabled={!pageLoading}
            onIntersect={handleLoadMore}
            className="h-px"
          />
        ) : null}
      </>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4">
      <h1 className="heading-page mb-4">Karaoke</h1>
      {hasAnyKaraoke ? (
        <div className="mb-4 space-y-3">
          <div className="relative">
            <label htmlFor="karaoke-search" className="sr-only">
              Search karaoke
            </label>
            <Icon
              name="magnifying-glass"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id="karaoke-search"
              type="search"
              value={searchInput}
              onChange={(event) => handleSearchChange(event.currentTarget.value)}
              placeholder="Search by title or artist"
              autoComplete="off"
              className="h-11 pl-9 pr-11 [&::-webkit-search-cancel-button]:hidden"
            />
            {searchInput ? (
              <Button
                type="button"
                variant="ghost"
                className="absolute right-0 top-0 h-11 w-11 p-0"
                aria-label="Clear search"
                onClick={clearSearch}
              >
                <Icon name="cross-1" className="h-4 w-4" />
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-4">
            <ChipGroup
              label="Language"
              chips={LANGUAGE_CHIPS}
              selected={language}
              onSelect={(value) => setFilter("language", value)}
            />
            <ChipGroup
              label="Status"
              chips={STATUS_CHIPS}
              selected={status}
              onSelect={(value) => setFilter("status", value)}
            />
          </div>
        </div>
      ) : null}
      {content}
      <KaraokeTrackPicker open={pickerOpen} onOpenChange={setPickerOpen} />
    </div>
  );
}
