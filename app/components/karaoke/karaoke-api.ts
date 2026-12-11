/** POST form-encoded params to a karaoke resource route; never throws. */
export function postForm(url: string, params: Record<string, string>) {
  return postBody(url, new URLSearchParams(params));
}

/** POST any body (form-encoded or multipart) and read `{success, ...}` JSON; never throws. */
export async function postBody(url: string, body: BodyInit) {
  try {
    const res = await fetch(url, { method: "POST", body });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      // non-JSON body (e.g. a redirected login page)
    }
    return { ok: res.ok && json?.success === true, json, status: res.status };
  } catch {
    return { ok: false, json: { error: "Network error. Please try again." }, status: 0 };
  }
}

/** Shown when a video upload/attach is refused with 403 (curator-only). */
export const ONLY_CURATORS_VIDEO = "Only curators can add videos.";

/** `{success:false, error}` or zod `{errors:{field:[msg]}}` → one message. */
export function errorMessage(json: any, fallback: string): string {
  const fieldErrors = json?.errors;
  if (fieldErrors && typeof fieldErrors === "object") {
    const parts = Object.entries(fieldErrors).map(
      ([field, msgs]) => field + ": " + (Array.isArray(msgs) ? msgs.join(", ") : String(msgs)),
    );
    if (parts.length) return parts.join("; ");
  }
  return json?.error ?? fallback;
}
