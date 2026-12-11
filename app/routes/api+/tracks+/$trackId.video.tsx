import { data } from "react-router";
import {
  attachFromYoutube,
  guardVideoChange,
  loadVideoState,
  removeTrackVideo,
  videoError,
} from "#app/features/track-video/track-editor-video.server.ts";
import { toYoutubeWatchUrl } from "#app/features/track-video/youtube-link.ts";
import { prisma } from "#app/utils/db.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/$trackId.video.ts";

/**
 * Track editor › Video tab (#737): the video's state (loader) and the
 * form-encoded changes (`intent` = attach-youtube | attach-own-youtube | remove).
 * Curators and admins only; file uploads go to `$trackId.video-upload`.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  await requireCuratorOrAdmin(request);
  const state = await loadVideoState(params.trackId);
  if (!state) return videoError("not_found", 404, "Track not found");
  return data(state, { headers: { "Cache-Control": "private, no-store" } });
}

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

export async function action({ request, params }: Route.ActionArgs) {
  const userId = await requireCuratorOrAdmin(request);
  const { trackId } = params;
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "attach-youtube") {
    const url = form.get("url");
    if (typeof url !== "string" || !toYoutubeWatchUrl(url)) {
      return videoError(
        "not_youtube",
        400,
        "Enter a YouTube link, like https://www.youtube.com/watch?v=…",
      );
    }
    const blocked = await guardVideoChange(trackId, userId);
    if (blocked) return blocked;
    return attachFromYoutube(trackId, userId, url);
  }

  if (intent === "attach-own-youtube") {
    const blocked = await guardVideoChange(trackId, userId);
    if (blocked) return blocked;
    const track = await prisma.track.findUnique({
      where: { id: trackId },
      select: { serviceUrl: true },
    });
    const url = toYoutubeWatchUrl(track?.serviceUrl);
    if (!url) return videoError("no_youtube_link", 400, "This track has no YouTube link.");
    return attachFromYoutube(trackId, userId, url);
  }

  if (intent === "remove") {
    const blocked = await guardVideoChange(trackId, userId);
    if (blocked) return blocked;
    return removeTrackVideo(trackId, userId);
  }

  return videoError("bad_request", 400, "Unknown intent");
}
