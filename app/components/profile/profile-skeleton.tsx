import { type Navigation } from "react-router";
import { Skeleton } from "#app/components/ui/skeleton.tsx";

const PROFILE_PATH = /^\/users\/[^/]+\/?$/;

/** True for a listener's profile (`/users/:username`), not the people search or nested pages. */
export function isProfilePath(pathname: string) {
  return PROFILE_PATH.test(pathname);
}

function withoutTrailingSlash(pathname: string) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/**
 * True while an in-app GET navigation is loading a different profile. Submissions, revalidation
 * and search changes on the same pathname (`?as=visitor`, `?period=`) keep the current page.
 */
export function isProfilePending(
  navigation: Pick<Navigation, "state" | "location" | "formMethod">,
  currentPathname: string,
) {
  if (navigation.state !== "loading" || !navigation.location) return false;
  if (navigation.formMethod && navigation.formMethod.toUpperCase() !== "GET") return false;
  const target = navigation.location.pathname;
  return (
    withoutTrailingSlash(target) !== withoutTrailingSlash(currentPathname) && isProfilePath(target)
  );
}

/** One main-column section: a heading line over a strip of cover squares. */
function SectionBlock() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-6 w-36" />
      <div className="flex gap-4 overflow-hidden">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="size-28 shrink-0 rounded-[10px]" />
        ))}
      </div>
    </div>
  );
}

/** One rail section: a heading line and two rows of facts. */
function RailBlock() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-6 w-28" />
      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-5 w-20" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-5 w-24" />
        </div>
      </div>
    </div>
  );
}

/**
 * Placeholder shaped like the profile (round photo header, sections, rail) while its loader
 * runs. Static shapes only: no spinner, nothing focusable.
 */
export function ProfileSkeleton() {
  return (
    <div
      className="py-8"
      role="status"
      aria-busy="true"
      aria-label="Loading profile"
      data-profile-skeleton
    >
      <span className="sr-only">Loading profile</span>
      <div aria-hidden="true">
        <div className="mb-8 flex flex-col items-center gap-4 text-center md:flex-row md:items-end md:gap-6 md:text-left">
          <Skeleton
            data-skeleton-photo
            className="h-28 w-28 shrink-0 rounded-full shadow-lg md:h-48 md:w-48"
          />
          <div className="flex w-full min-w-0 flex-1 flex-col items-center gap-1 md:items-start">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="my-1 h-8 w-3/4 max-w-[320px] md:h-9" />
            <Skeleton className="h-5 w-56 max-w-full" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,1fr)_340px]">
          <div data-skeleton-sections className="flex min-w-0 flex-col gap-10">
            <SectionBlock />
            <SectionBlock />
            <SectionBlock />
          </div>
          <div data-skeleton-rail className="hidden min-w-0 flex-col gap-8 md:flex">
            <RailBlock />
            <RailBlock />
          </div>
        </div>
      </div>
    </div>
  );
}
