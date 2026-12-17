import { data, isRouteErrorResponse } from "react-router";

type ErrorBody = { error: string };

function isThrownData(value: unknown): value is { data: unknown; init: ResponseInit | null } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "DataWithResponseInit" &&
    "data" in value &&
    "init" in value
  );
}

function errorBody(value: unknown, fallback: string): ErrorBody {
  if (value && typeof value === "object" && typeof (value as ErrorBody).error === "string") {
    return value as ErrorBody;
  }
  return { error: fallback };
}

/**
 * Run an action for a `useFetcher` caller that must stay mounted when the write fails.
 *
 * React Router hands a thrown `data()` (or a server error decoded on the client) to the nearest
 * route error boundary, which unmounts the caller and loses its unsaved changes. This returns
 * those failures as `data({ error }, { status })` instead, so the caller reads them from
 * `fetcher.data`. Thrown `Response`s (redirects, e.g. to login) still propagate.
 */
export async function returnActionErrorsAsData<T>(
  run: () => Promise<T>,
  fallbackMessage = "Something went wrong",
) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Response) throw error;
    if (isThrownData(error)) {
      return data(errorBody(error.data, fallbackMessage), {
        ...error.init,
        status: error.init?.status ?? 500,
      });
    }
    if (isRouteErrorResponse(error)) {
      return data(errorBody(error.data, fallbackMessage), { status: error.status });
    }
    return data({ error: fallbackMessage }, { status: 500 });
  }
}
