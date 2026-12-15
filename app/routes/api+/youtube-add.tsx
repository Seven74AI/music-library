/**
 * Signed-in "add a YouTube video to my library" (gh-800, PRD R9).
 *
 * Guests are refused with `requireUserId`. Only the `videoId` form field is
 * read; any other field (title, artist...) is ignored, so metadata always
 * comes from YouTube server-side. The JSON body is the discriminated result
 * of `addYouTubeVideoToLibrary`; the HTTP status mirrors it.
 */

import {
  addYouTubeVideoToLibrary,
  type AddYouTubeVideoResult,
} from "#app/features/youtube-search/add-youtube-video.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/youtube-add.ts";

const HTTP_STATUS: Record<AddYouTubeVideoResult["status"], number> = {
  added: 200,
  invalid: 400,
  disabled: 403,
  "not-found": 404,
  "limit-reached": 429,
  unavailable: 503,
};

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

export async function action({ request }: Route.ActionArgs) {
  const userId = await requireUserId(request);
  const formData = await request.formData();
  const videoId = formData.get("videoId");

  const result = await addYouTubeVideoToLibrary({
    userId,
    videoId: typeof videoId === "string" ? videoId : "",
  });
  return Response.json(result, { status: HTTP_STATUS[result.status] });
}
