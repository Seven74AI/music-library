import { type LoaderFunctionArgs } from "react-router";
import { isAudioProcessing } from "#app/features/audio-archive/audio-processing.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";

/**
 * Whether one track's audio is still processing (gh-804). Loader only: the track page polls it
 * while it shows the processing line, and Home's "Recently added" row polls it for its
 * archiving tracks (gh-879). Each revalidates its own loader only once this says the audio is
 * no longer processing, so a failed poll never reaches the route ErrorBoundary. An
 * unknown track is not processing. Never cached: the archive worker changes the answer.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  await requireUserId(request);
  const trackId = new URL(request.url).searchParams.get("trackId");
  if (!trackId) throw new Response("trackId is required", { status: 400 });

  const track = await prisma.track.findUnique({
    where: { id: trackId },
    select: {
      audioFiles: { select: { id: true }, take: 1 },
      archiveJob: { select: { status: true } },
    },
  });
  const audioProcessing = track
    ? isAudioProcessing({
        hasAudioFile: track.audioFiles.length > 0,
        archiveJobStatus: track.archiveJob?.status,
      })
    : false;
  return Response.json({ audioProcessing }, { headers: { "Cache-Control": "private, no-store" } });
}
