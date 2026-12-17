import { MaxFileSizeExceededError, parseFormData } from "@mjackson/form-data-parser";
import {
  beginCoverAttach,
  coverAttachRunningError,
  coverError,
  endCoverAttach,
  guardCoverChange,
  linkUploadedCover,
  MAX_COVER_UPLOAD_BYTES,
  tooLargeCoverError,
} from "#app/features/track-cover/track-editor-cover.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/$trackId.cover-upload.ts";

function isTooLarge(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    if (e instanceof MaxFileSizeExceededError) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

export async function clientAction(args: Route.ClientActionArgs) {
  return proxyClientActionToServer(args);
}

/**
 * Track editor › Cover tab: upload an image as the track's cover (curators and
 * admins only). The cover slot is claimed before the body is read, so a second
 * attach for the track is refused at once. Only the `coverFile` field is kept;
 * the parser stops at the size cap.
 */
export async function action({ request, params }: Route.ActionArgs) {
  const userId = await requireCuratorOrAdmin(request);
  const { trackId } = params;
  const blocked = await guardCoverChange(trackId, userId);
  if (blocked) return blocked;
  if (!beginCoverAttach(trackId)) return coverAttachRunningError();

  const maxBytes = MAX_COVER_UPLOAD_BYTES;
  try {
    let imageBuffer = null as Buffer | null;
    let fileType = "" as string;
    try {
      await parseFormData(request, { maxFileSize: maxBytes }, async (fileUpload) => {
        if (fileUpload.fieldName !== "coverFile") return undefined;
        fileType = fileUpload.type;
        imageBuffer = Buffer.from(await fileUpload.arrayBuffer());
        return undefined;
      });
    } catch (error) {
      if (isTooLarge(error)) return tooLargeCoverError(maxBytes);
      return coverError("invalid_upload", 400, "Couldn't upload the cover. Try again.");
    }
    if (!imageBuffer) return coverError("invalid_upload", 400, "Cover file is required");
    if (fileType && !fileType.startsWith("image/")) {
      return coverError("invalid_image", 400, "That file isn't an image we can read. Try another.");
    }
    return await linkUploadedCover(trackId, userId, imageBuffer);
  } finally {
    endCoverAttach(trackId);
  }
}
