import { type LoaderFunctionArgs } from "react-router";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";

/**
 * Music video presence for one track (docs/music-videos.md, arch AD-1). Loader only: any
 * signed-in user may ask, as `/resources/video/:trackId` already answers 404 for a track with
 * no video. An unknown track has no video. Never cached: a curator can attach or remove one.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  await requireUserId(request);
  const trackId = new URL(request.url).searchParams.get("trackId");
  if (!trackId) throw new Response("trackId is required", { status: 400 });

  const video = await prisma.trackVideoFile.findUnique({
    where: { trackId },
    select: { id: true },
  });
  return Response.json(
    { hasVideo: video !== null },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
