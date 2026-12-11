import { data, type ActionFunctionArgs } from "react-router";
import { z } from "zod";
import { attachYoutubeVideo } from "#app/features/track-video/attach-youtube.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/attach-youtube.ts";

export const AttachYoutubeSchema = z.object({
  trackId: z.string().min(1),
  url: z.string().min(1),
  /** Set by the karaoke editor's Add/Replace video: gate on that version before ingest. */
  versionId: z.string().min(1).optional(),
});

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

/**
 * Curator-only YouTube video attach from the karaoke editor. Same handler as
 * the track editor's `/resources/tracks/:trackId/attach-video-youtube`.
 */
export async function action({ request }: ActionFunctionArgs) {
  const userId = await requireCuratorOrAdmin(request);
  const parsed = AttachYoutubeSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) {
    return data({ success: false, error: "trackId and url are required" }, { status: 400 });
  }
  return attachYoutubeVideo({ userId, ...parsed.data });
}
