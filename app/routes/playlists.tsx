import { data, Outlet } from "react-router";
import { Breadcrumbs, type BreadcrumbHandle } from "#app/components/breadcrumbs.tsx";
import { PageErrorBoundary } from "#app/components/page-error.tsx";
import { Icon } from "#app/components/ui/icon.tsx";

export const handle: BreadcrumbHandle = {
  breadcrumb: <Icon name="file-text">Playlists</Icon>,
};

export function loader() {
  return data({});
}

export default function PlaylistsLayout() {
  return (
    <main className="container flex min-h-[400px] flex-1 px-0 pb-12">
      <div className="w-full">
        <Breadcrumbs />
        <Outlet />
      </div>
    </main>
  );
}

export function ErrorBoundary() {
  return <PageErrorBoundary withLayout />;
}
