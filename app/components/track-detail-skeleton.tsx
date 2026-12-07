import { type ReactNode, useLayoutEffect } from "react";
import { type Navigation, useLocation, useNavigation } from "react-router";
import { Skeleton } from "#app/components/ui/skeleton.tsx";

const TRACK_DETAIL_PATH = /^\/library\/[^/]+\/?$/;

/** True for the track detail page (`/library/:trackId`), not the library index or nested pages. */
export function isTrackDetailPath(pathname: string) {
  return TRACK_DETAIL_PATH.test(pathname);
}

function withoutTrailingSlash(pathname: string) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/**
 * True while an in-app GET navigation is loading a different track detail page. Submissions,
 * revalidation and search/hash changes on the same pathname keep the current page.
 */
export function isTrackDetailPending(
  navigation: Pick<Navigation, "state" | "location" | "formMethod">,
  currentPathname: string,
) {
  if (navigation.state !== "loading" || !navigation.location) return false;
  if (navigation.formMethod && navigation.formMethod.toUpperCase() !== "GET") return false;
  const target = navigation.location.pathname;
  return (
    withoutTrailingSlash(target) !== withoutTrailingSlash(currentPathname) &&
    isTrackDetailPath(target)
  );
}

/** One fact-rail card: a section heading line and two rows of facts. */
function CardBlock() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-6 w-32" />
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-5 w-24" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-5 w-20" />
        </div>
      </div>
    </div>
  );
}

/** Your history, Release, Credits & tags, in the order the real page shows them. */
function FactCards() {
  return (
    <>
      <CardBlock />
      <CardBlock />
      <CardBlock />
    </>
  );
}

/**
 * Placeholder shaped like the track detail page (library layout, header, fact rail) while its
 * loader runs. Static shapes only: no spinner, nothing focusable.
 */
export function TrackDetailSkeleton() {
  // The previous page's scroll position is saved before this renders, so back navigation still
  // restores it; the skeleton itself starts at the top like the page it stands in for.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <div
      className="container flex min-h-[400px] flex-1 px-0 pb-12"
      role="status"
      aria-busy="true"
      aria-label="Loading track"
      data-track-detail-skeleton
    >
      <span className="sr-only">Loading track</span>
      <div className="w-full" aria-hidden="true">
        <Skeleton className="mb-6 h-5 w-40" />
        <div className="py-8">
          <div className="mb-8 flex flex-col items-center gap-4 text-center md:flex-row md:items-end md:gap-6 md:text-left">
            <Skeleton data-skeleton-cover className="h-48 w-48 shrink-0 rounded-[10px] shadow-lg" />
            <div className="flex w-full min-w-0 flex-1 flex-col items-center gap-1 md:items-start">
              <Skeleton className="h-4 w-12" />
              <Skeleton data-skeleton-title className="my-1 h-8 w-3/4 max-w-[420px] md:h-9" />
              <div className="flex w-full flex-col items-center gap-4 md:items-start">
                <div className="flex w-full flex-col items-center gap-1 md:items-start">
                  <Skeleton className="h-5 w-56 max-w-full" />
                  <Skeleton className="h-5 w-40 max-w-full" />
                </div>
                <div data-skeleton-actions className="flex w-full items-center gap-2">
                  {/* Play, Add to playlist, Download (from md), More actions: sized like the real row. */}
                  <Skeleton className="h-11 flex-1 rounded-md md:h-10 md:w-24 md:flex-none" />
                  <Skeleton className="h-11 w-11 shrink-0 md:h-10 md:w-36" />
                  <Skeleton className="hidden h-10 w-32 shrink-0 md:block" />
                  <Skeleton className="h-11 w-11 shrink-0 md:h-10 md:w-10" />
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,1fr)_340px]">
            <div className="flex min-w-0 flex-col gap-10">
              <div data-skeleton-stacked className="flex flex-col gap-10 md:hidden">
                <FactCards />
              </div>
            </div>
            <div data-skeleton-rail className="hidden min-w-0 flex-col gap-8 md:flex">
              <FactCards />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Wraps the shell outlet: while a track detail page loads, the current page is hidden (kept
 * mounted, so a cancelled navigation keeps its state) and the skeleton shows in its place.
 */
export function TrackDetailPendingOutlet({ children }: { children: ReactNode }) {
  const navigation = useNavigation();
  const location = useLocation();
  const pending = isTrackDetailPending(navigation, location.pathname);
  return (
    <>
      <div className={pending ? "hidden" : "contents"}>{children}</div>
      {pending ? <TrackDetailSkeleton /> : null}
    </>
  );
}
