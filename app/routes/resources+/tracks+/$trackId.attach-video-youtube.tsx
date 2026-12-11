import { data, type ActionFunctionArgs } from "react-router";
import { z } from "zod";
import { attachYoutubeVideo } from "#app/features/track-video/attach-youtube.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/$trackId.attach-video-youtube.ts";

const AttachTrackVideoSchema = z.object({ url: z.string().min(1) });

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

/**
 * Curator-only: attach a YouTube video as the track's music video (track
 * editor's Video tab). Not tied to karaoke; same handler as the karaoke route.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const userId = await requireCuratorOrAdmin(request);
  const trackId = params.trackId;
  const parsed = AttachTrackVideoSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!trackId || !parsed.success) {
    return data({ success: false, error: "url is required" }, { status: 400 });
  }
  return attachYoutubeVideo({ userId, trackId, url: parsed.data.url });
}
