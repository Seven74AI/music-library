import { isRouteErrorResponse, useRevalidator, useRouteError } from "react-router";
import { Breadcrumbs } from "#app/components/breadcrumbs.tsx";
import { OfflineAwareErrorBoundary } from "#app/components/offline/offline-aware-error-boundary.tsx";
import { Button } from "#app/components/ui/button.tsx";

/**
 * Inline page-error message with one Retry action (EXPERIENCE.md > State Patterns > Error
 * loading a page). It sits inside the page, so navigation and the player stay usable. The copy
 * is short, never shows an error code, and is announced through `role="status"`.
 */
export function PageErrorMessage({
  onRetry,
  isRetrying = false,
}: {
  onRetry: () => void;
  isRetrying?: boolean;
}) {
  return (
    <div
      role="status"
      data-testid="page-error"
      className="flex flex-col items-center justify-center gap-4 py-12 text-center"
    >
      <p className="text-base">Couldn't load this page. Try again.</p>
      <Button type="button" onClick={onRetry} disabled={isRetrying}>
        Retry
      </Button>
    </div>
  );
}

function RetryingPageErrorMessage() {
  const revalidator = useRevalidator();
  return (
    <PageErrorMessage
      onRetry={() => void revalidator.revalidate()}
      isRetrying={revalidator.state === "loading"}
    />
  );
}

const renderRetryMessage = () => <RetryingPageErrorMessage />;

/**
 * Route `ErrorBoundary` for library, playlists and history. A server failure or unexpected
 * error shows the inline message with Retry (re-runs the loaders); a 4xx response and the
 * offline fallback keep their existing treatment. Rendering inside the route keeps the
 * app shell, navigation and player mounted.
 */
export function PageErrorBoundary({ withLayout = false }: { withLayout?: boolean }) {
  const error = useRouteError();
  const isClientError = isRouteErrorResponse(error) && error.status < 500;

  const boundary = (
    <OfflineAwareErrorBoundary
      defaultStatusHandler={isClientError ? undefined : renderRetryMessage}
      unexpectedErrorHandler={renderRetryMessage}
    />
  );

  if (!withLayout) return boundary;

  // The route's own layout is replaced by this boundary, so keep its landmark and breadcrumbs.
  return (
    <main className="container flex min-h-[400px] flex-1 px-0 pb-12">
      <div className="w-full">
        <Breadcrumbs />
        {boundary}
      </div>
    </main>
  );
}
