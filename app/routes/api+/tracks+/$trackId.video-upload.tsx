import { createWriteStream, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { MaxFileSizeExceededError, parseFormData } from "@mjackson/form-data-parser";
import { getMaxVideoUploadBytes } from "#app/features/track-video/ingest-video.server.ts";
import {
  beginAttach,
  endAttach,
  guardVideoChange,
  ingestAndRecord,
  tooLargeError,
  videoError,
} from "#app/features/track-video/track-editor-video.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { VideoUploadTooLargeError } from "#app/utils/storage.server.ts";
import { type Route } from "./+types/$trackId.video-upload.ts";

function isTooLarge(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    if (e instanceof MaxFileSizeExceededError || e instanceof VideoUploadTooLargeError) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

/**
 * Track editor › Video tab: upload a file as the track's video (curators and
 * admins only). The attach slot is claimed before the body is read, so a
 * second attach for the track is refused at once. The multipart file is
 * streamed to a temp file under the size cap, never buffered in memory.
 */
export async function action({ request, params }: Route.ActionArgs) {
  const userId = await requireCuratorOrAdmin(request);
  const { trackId } = params;
  const blocked = await guardVideoChange(trackId, userId);
  if (blocked) return blocked;
  if (!beginAttach(trackId)) {
    return videoError(
      "attach_running",
      409,
      "A video is already being attached. Wait for it to finish, then try again.",
    );
  }

  const maxBytes = getMaxVideoUploadBytes();
  const workDir = mkdtempSync(join(tmpdir(), "track-editor-video-"));
  const tmpPath = join(workDir, "upload");
  let uploadedName: string | null = null;
  try {
    let formData: FormData;
    try {
      formData = await parseFormData(request, { maxFileSize: maxBytes }, async (fileUpload) => {
        if (fileUpload.fieldName !== "videoFile") return undefined;
        uploadedName = fileUpload.name || null;
        let size = 0;
        const counter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            size += chunk.length;
            if (size > maxBytes) cb(new VideoUploadTooLargeError(maxBytes));
            else cb(null, chunk);
          },
        });
        await pipeline(
          Readable.fromWeb(fileUpload.stream() as never),
          counter,
          createWriteStream(tmpPath),
        );
        return tmpPath;
      });
    } catch (error) {
      if (isTooLarge(error)) return tooLargeError(maxBytes);
      return videoError("invalid_upload", 400, "Couldn't attach the video. Try again.");
    }
    if (formData.get("videoFile") !== tmpPath) {
      return videoError("invalid_upload", 400, "Video file is required");
    }
    try {
      return await ingestAndRecord({ trackId, userId, inputPath: tmpPath, fileName: uploadedName });
    } catch (error) {
      if (error instanceof VideoUploadTooLargeError) return tooLargeError(maxBytes);
      throw error;
    }
  } finally {
    endAttach(trackId);
    rmSync(workDir, { recursive: true, force: true });
  }
}
