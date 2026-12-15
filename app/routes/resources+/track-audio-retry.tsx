import { retryFailedArchiveJob } from "#app/features/audio-archive/retry-failed-archive-job.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/track-audio-retry.ts";

/**
 * Retry a track's failed download (gh-805, PRD R15, OQ-5).
 *
 * POST /resources/track-audio-retry, form data `trackId`. Any signed-in listener who has the track
 * in their library (active, not deleted) may retry; nobody else, admins included (they have the
 * audio queue). Only a job `canListenerRetryArchiveJob` allows is reset; anything else (not
 * failed, a listener retry within the last hour, last error AUTH/COOKIE_EXPIRED, downloads switched
 * off) is 409.
 */
export async function action({ request }: Route.ActionArgs) {
  const userId = await requireUserId(request);
  if (request.method !== "POST") {
    return Response.json({ status: "error", error: "Method not allowed" }, { status: 405 });
  }

  const formData = await request.formData();
  const trackId = formData.get("trackId");
  if (typeof trackId !== "string" || !trackId) {
    return Response.json({ status: "error", error: "trackId is required" }, { status: 400 });
  }

  const inLibrary = await prisma.userTrack.findFirst({
    where: { userId, trackId, isActive: true, deletedAt: null },
    select: { id: true },
  });
  if (!inLibrary) {
    return Response.json(
      { status: "error", error: "Track is not in your library" },
      { status: 403 },
    );
  }

  const retried = await retryFailedArchiveJob(trackId);
  if (!retried) {
    return Response.json(
      { status: "error", error: "This download cannot be retried now" },
      { status: 409 },
    );
  }
  return Response.json({ status: "retried" });
}

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}
