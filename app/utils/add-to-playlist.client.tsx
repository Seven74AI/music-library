import { ToastAction } from "#app/components/ui/toast.tsx";
import { toast } from "#app/components/ui/use-toast.ts";

/** Toast with an action stays until dismissed or this long (EXPERIENCE.md > Toast). */
const ACTION_TOAST_MS = 8000;
/** A plain toast stays at least 4 s; Radix pauses the timer while hovered or focused. */
const PLAIN_TOAST_MS = 5000;

type AddResult = "added" | "duplicate" | "failed";

type AddToPlaylistRequest = {
  trackId: string;
  playlistId: string;
  playlistTitle: string;
  /** Called after a successful add (or forced duplicate) so callers can refresh counts. */
  onAdded?: () => void;
  force?: boolean;
};

/**
 * Adds a track to a playlist for the bottom-sheet flow and shows its toast. A
 * plain `fetch` keeps an offline failure from reaching the route error boundary.
 * It never touches component state, so it still works after the sheet unmounts
 * and the Retry action can call it again.
 */
export async function addTrackToPlaylistWithToast(
  request: AddToPlaylistRequest,
): Promise<AddResult> {
  const { trackId, playlistId, playlistTitle, onAdded, force = false } = request;
  let result: AddResult = "failed";
  try {
    const body = new FormData();
    body.set("trackId", trackId);
    body.set("playlistId", playlistId);
    body.set("forceDuplicate", force ? "true" : "false");
    body.set("silent", "true");
    const response = await fetch("/resources/add-track-to-playlist", {
      method: "POST",
      body,
      credentials: "same-origin",
    });
    if (response.ok) {
      const payload = (await response.json()) as { status?: string };
      if (payload.status === "success") result = "added";
      else if (payload.status === "duplicate") result = "duplicate";
    }
  } catch {
    result = "failed";
  }

  if (result === "added") {
    onAdded?.();
    toast({
      description: `Added to "${playlistTitle}".`,
      variant: "success",
      check: true,
      duration: PLAIN_TOAST_MS,
    });
  } else if (result === "duplicate") {
    toast({
      description: `Already in "${playlistTitle}".`,
      variant: "default",
      duration: ACTION_TOAST_MS,
      action: (
        <ToastAction
          altText={`Add to "${playlistTitle}" anyway`}
          onClick={() => void addTrackToPlaylistWithToast({ ...request, force: true })}
        >
          Add anyway
        </ToastAction>
      ),
    });
  } else {
    toast({
      description: "Couldn't add it. Try again.",
      variant: "error",
      duration: ACTION_TOAST_MS,
      action: (
        <ToastAction
          altText="Retry adding to playlist"
          onClick={() => void addTrackToPlaylistWithToast(request)}
        >
          Retry
        </ToastAction>
      ),
    });
  }
  return result;
}
