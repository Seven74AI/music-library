/**
 * Signed-in YouTube search (gh-799, PRD R2).
 *
 * Guests are refused with `requireUserId` (never `getUserIdOrNull`). The search
 * itself is capped, cached and deduped by `searchYouTubeCapped`; the JSON body
 * is its discriminated result (`ok` | `limit-reached` | `unavailable`).
 */

import { searchYouTubeCapped } from "#app/features/youtube-search/capped-youtube-search.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { type Route } from "./+types/youtube-search.ts";

const MAX_QUERY_LENGTH = 200;

export async function loader({ request }: Route.LoaderArgs) {
  const userId = await requireUserId(request);
  const url = new URL(request.url);

  const query = (url.searchParams.get("q") ?? "").trim();
  if (!query || query.length > MAX_QUERY_LENGTH) {
    return Response.json({ error: "Invalid search query" }, { status: 400 });
  }

  const result = await searchYouTubeCapped({
    userId,
    query,
    refresh: url.searchParams.get("refresh") === "1",
  });
  return Response.json(result);
}
