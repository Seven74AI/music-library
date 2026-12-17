import { data } from "react-router";
import {
  attachOwnYoutubeCover,
  coverError,
  guardCoverChange,
  loadCoverState,
  removeTrackCover,
} from "#app/features/track-cover/track-editor-cover.server.ts";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { proxyClientActionToServer } from "#app/utils/server-proxy-client-action.ts";
import { type Route } from "./+types/$trackId.cover.ts";

/**
 * Track editor › Cover tab (#849): the cover's state (loader) and the
 * form-encoded changes (`intent` = attach-own-youtube-cover | remove).
 * Curators and admins only; file uploads go to `$trackId.cover-upload`.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  await requireCuratorOrAdmin(request);
  const state = await loadCoverState(params.trackId);
  if (!state) return coverError("not_found", 404, "Track not found");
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

  if (intent === "attach-own-youtube-cover") {
    const blocked = await guardCoverChange(trackId, userId);
    if (blocked) return blocked;
    return attachOwnYoutubeCover(trackId, userId);
  }

  if (intent === "remove") {
    const blocked = await guardCoverChange(trackId, userId);
    if (blocked) return blocked;
    return removeTrackCover(trackId, userId);
  }

  return coverError("bad_request", 400, "Unknown intent");
}
