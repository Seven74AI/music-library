import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { type Navigation, useLocation, useNavigation } from "react-router";
import { isProfilePending, ProfileSkeleton } from "#app/components/profile/profile-skeleton.tsx";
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
                <div data-skeleton-actions className="flex w-full flex-col gap-3">
                  {/* Sized like the real action area: a prominent Play, then Add to playlist,
                      Download (from md) and More actions on a lighter row below. */}
                  <Skeleton className="h-12 w-full rounded-md md:w-44" />
                  <div className="flex w-full items-center gap-2">
                    <Skeleton className="h-11 flex-1 md:h-9 md:w-36 md:flex-none" />
                    <Skeleton className="hidden h-9 w-32 shrink-0 md:block" />
                    <Skeleton className="h-11 w-11 shrink-0 md:h-9 md:w-9" />
                  </div>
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
 * Wraps the shell outlet: while a track detail page or a profile loads, the current page is
 * hidden (kept mounted and laid out, so a cancelled navigation keeps its state) and that page's
 * skeleton is laid over it at the top of the viewport. One outlet picks the skeleton by target
 * path, so two outlets never nest and hide each other's children.
 *
 * The window never scrolls here. React Router saves the committed page's scroll position from
 * `window.scrollY` at the start of every navigation, including one that cancels this load (Back,
 * or another link), so moving or shortening the document would make the page restore at the top.
 * `visibility: hidden` keeps its height; `inert` keeps it out of focus and the accessibility tree.
 */
export function PagePendingOutlet({ children }: { children: ReactNode }) {
  const navigation = useNavigation();
  const location = useLocation();
  const pendingKind = isTrackDetailPending(navigation, location.pathname)
    ? "track"
    : isProfilePending(navigation, location.pathname)
      ? "profile"
      : null;
  const pending = pendingKind !== null;
  const containerRef = useRef<HTMLDivElement>(null);
  const skeletonRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{ top: number; minHeight: number } | null>(null);

  // Keyed on which skeleton shows: a pending track load can turn into a pending profile load.
  useLayoutEffect(() => {
    if (!pendingKind) {
      setPlacement(null);
      return;
    }
    const container = containerRef.current;
    const skeleton = skeletonRef.current;
    if (!container || !skeleton) return;
    // Start where the viewport is, never above the content area.
    const top = Math.max(0, -container.getBoundingClientRect().top);
    // Grow (never shrink) the area so the skeleton does not run over the footer.
    setPlacement({ top, minHeight: top + skeleton.offsetHeight });
  }, [pendingKind]);

  return (
    <div
      ref={containerRef}
      // `flow-root` keeps the hidden page's top margin inside this box, so the skeleton at
      // `top: 0` starts at the content area rather than below a collapsed margin.
      className={pending ? "relative flow-root" : "contents"}
      style={pending && placement ? { minHeight: placement.minHeight } : undefined}
    >
      <div
        className={pending ? "invisible contents" : "contents"}
        aria-hidden={pending || undefined}
        inert={pending || undefined}
      >
        {children}
      </div>
      {pending ? (
        <div ref={skeletonRef} className="absolute inset-x-0" style={{ top: placement?.top ?? 0 }}>
          {pendingKind === "track" ? <TrackDetailSkeleton /> : <ProfileSkeleton />}
        </div>
      ) : null}
    </div>
  );
}
