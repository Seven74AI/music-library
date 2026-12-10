import { invariantResponse } from "@epic-web/invariant";
import { type SEOHandle } from "#app/utils/seo.ts";
import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { Breadcrumbs, type BreadcrumbHandle } from "#app/components/breadcrumbs.tsx";
import { OfflineAwareErrorBoundary } from "#app/components/offline/offline-aware-error-boundary.tsx";
import { OfflineUnavailableView } from "#app/components/offline/offline-unavailable-view.tsx";
import { useOnlineStatus } from "#app/hooks/use-online-status.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { cn } from "#app/utils/misc.tsx";
import { useOptionalUser } from "#app/utils/user.ts";
import { type Route } from "./+types/profile.ts";

// Sub-pages import the handle type from here; it is the shared breadcrumbs contract.
export { BreadcrumbHandle } from "#app/components/breadcrumbs.tsx";

export const handle: BreadcrumbHandle & SEOHandle = {
  breadcrumb: "Settings",
  getSitemapEntries: () => null,
};

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await requireUserId(request);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true },
  });
  invariantResponse(user, "User not found", { status: 404 });
  return {};
}

const SETTINGS_PATH = "/settings/profile";

const SECTIONS = [
  { id: "profile", label: "Profile" },
  { id: "privacy", label: "Privacy" },
  { id: "security", label: "Security" },
  { id: "your-data", label: "Your data" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function isSectionId(value: string): value is SectionId {
  return SECTIONS.some((section) => section.id === value);
}

/**
 * The section list's current item. On the index it follows the URL hash (read after
 * hydration, since the server never sees it); a sub-page belongs to the card that links to it.
 */
function useActiveSection(isIndex: boolean): SectionId {
  const { hash, pathname } = useLocation();
  const [indexSection, setIndexSection] = useState<SectionId>("profile");
  useEffect(() => {
    const id = hash.replace(/^#/, "");
    setIndexSection(isSectionId(id) ? id : "profile");
  }, [hash]);
  if (isIndex) return indexSection;
  return pathname.startsWith(`${SETTINGS_PATH}/photo`) ? "profile" : "security";
}

function SettingsSectionNav({ active }: { active: SectionId }) {
  return (
    <nav aria-label="Settings sections" className="hidden md:block">
      <ul className="sticky top-24 flex flex-col gap-1">
        {SECTIONS.map((section) => {
          const isActive = section.id === active;
          return (
            <li key={section.id}>
              <Link
                to={`${SETTINGS_PATH}#${section.id}`}
                aria-current={isActive ? "true" : undefined}
                className={cn(
                  "flex min-h-11 items-center rounded-md px-3 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-brand-tint text-brand-ink"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                {section.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default function SettingsFrame() {
  const isOnline = useOnlineStatus();
  const user = useOptionalUser();
  const { pathname } = useLocation();
  const isIndex = pathname.replace(/\/+$/, "") === SETTINGS_PATH;
  const active = useActiveSection(isIndex);

  let content: React.ReactNode;
  if (!isOnline || !user) {
    content = <OfflineUnavailableView headingLevel="h2" />;
  } else if (isIndex) {
    content = <Outlet />;
  } else {
    content = (
      <div className="rounded-lg border bg-card p-6">
        <Outlet />
      </div>
    );
  }

  return (
    <main className="container pt-6 pb-24">
      <Breadcrumbs
        leading={user ? [{ to: `/users/${user.username}`, label: user.name ?? user.username }] : []}
      />
      <h1 className="heading-page">Settings</h1>
      <div className="mt-6 md:grid md:grid-cols-[200px_minmax(0,720px)] md:gap-10">
        <SettingsSectionNav active={active} />
        <div className="min-w-0">{content}</div>
      </div>
    </main>
  );
}

export function ErrorBoundary() {
  return <OfflineAwareErrorBoundary />;
}
