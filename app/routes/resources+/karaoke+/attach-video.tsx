import { data, type ActionFunctionArgs } from "react-router";
import { z } from "zod";
import {
  jsonError,
  requireKaraokeEditLock,
} from "#app/features/karaoke-generation/versions.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { prisma } from "#app/utils/db.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/attach-video.ts";

export const AttachVideoSchema = z.object({
  versionId: z.string().min(1),
  videoFileId: z.string().min(1),
});

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

/**
 * Copy-on-write: creates a NEW draft version with the source's language, source,
 * lyrics text and lines plus `videoFileId`; the source row is never touched.
 * The video must already be ingested for the same track (upload-video or
 * attach-youtube).
 */
export async function action({ request }: ActionFunctionArgs) {
  const userId = await requireUserId(request);
  const form = await request.formData();
  const parsed = AttachVideoSchema.safeParse(Object.fromEntries(form.entries()));
  if (!parsed.success) {
    return data({ success: false, errors: parsed.error.flatten().fieldErrors }, { status: 400 });
  }
  const { versionId, videoFileId } = parsed.data;
  const source = await prisma.trackKaraokeVersion.findUnique({
    where: { id: versionId },
    include: { generationJob: { select: { status: true } } },
  });
  if (!source) return jsonError("Version not found", 404);

  const jobStatus = source.generationJob?.status;
  if (jobStatus && jobStatus !== "completed" && jobStatus !== "failed") {
    return jsonError("Version generation has not completed", 409);
  }

  const videoFile = await prisma.trackVideoFile.findUnique({
    where: { id: videoFileId },
    select: { trackId: true },
  });
  if (!videoFile || videoFile.trackId !== source.trackId) {
    return jsonError("videoFileId does not belong to this track", 400);
  }

  const blocked = await requireKaraokeEditLock(source.trackId, userId);
  if (blocked) return blocked;

  const created = await prisma.trackKaraokeVersion.create({
    data: {
      trackId: source.trackId,
      language: source.language,
      source: source.source,
      videoFileId,
      lyricsText: source.lyricsText,
      lines: source.lines,
      status: "draft",
      createdBy: userId,
    },
    select: { id: true },
  });
  return data({ success: true, versionId: created.id });
}
