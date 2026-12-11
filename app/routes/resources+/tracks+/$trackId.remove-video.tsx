import { data, type ActionFunctionArgs } from "react-router";
import { deleteUnreferencedVideoObjectKeys } from "#app/features/track-video/video-cleanup.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/$trackId.remove-video.ts";

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

/**
 * Curator-only: remove the track's music video. Deletes the row, then the
 * stored object (by the row's own `objectKey`) once nothing references it.
 * Karaoke versions pointing at the video lose it (`onDelete: SetNull`).
 */
export async function action({ request, params }: ActionFunctionArgs) {
  await requireCuratorOrAdmin(request);
  const trackId = params.trackId;
  if (!trackId) return data({ success: false, error: "trackId is required" }, { status: 400 });
  const row = await prisma.trackVideoFile.findUnique({
    where: { trackId },
    select: { id: true, objectKey: true },
  });
  if (!row) return data({ success: false, error: "This track has no video" }, { status: 404 });
  await prisma.trackVideoFile.delete({ where: { id: row.id } });
  await deleteUnreferencedVideoObjectKeys([row.objectKey]);
  return data({ success: true });
}
