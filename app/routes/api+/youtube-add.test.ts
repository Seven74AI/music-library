import { beforeEach, describe, expect, test, vi } from "vitest";
import { addYouTubeVideoToLibrary } from "#app/features/youtube-search/add-youtube-video.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { action } from "./youtube-add.tsx";

vi.mock("#app/features/youtube-search/add-youtube-video.server.ts", () => ({
  addYouTubeVideoToLibrary: vi.fn(),
}));

vi.mock("#app/utils/auth.server.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/auth.server.ts")>();
  return { ...actual, requireUserId: vi.fn() };
});

const realAuth = await vi.importActual<typeof import("#app/utils/auth.server.ts")>(
  "#app/utils/auth.server.ts",
);

function post(fields: Record<string, string>) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return action({
    request: new Request("http://localhost/api/youtube-add", { method: "POST", body }),
  } as never);
}

describe("POST /api/youtube-add", () => {
  beforeEach(() => {
    // The real guard: a request without a session cookie is redirected to login.
    vi.mocked(requireUserId).mockImplementation(realAuth.requireUserId);
    vi.mocked(addYouTubeVideoToLibrary).mockResolvedValue({
      status: "added",
      trackId: "track-1",
      created: true,
    });
  });

  test("guests are refused; a signed-in add forwards only the video id and mirrors the result status", async () => {
    const refused = await post({ videoId: "dQw4w9WgXcQ" }).catch((e) => e);
    expect(refused).toBeInstanceOf(Response);
    expect((refused as Response).status).toBe(302);
    expect(addYouTubeVideoToLibrary).not.toHaveBeenCalled();

    vi.mocked(requireUserId).mockResolvedValue("user-1");
    const added = await post({ videoId: "dQw4w9WgXcQ", title: "Client title", artist: "Client" });
    expect(added.status).toBe(200);
    expect(await added.json()).toEqual({ status: "added", trackId: "track-1", created: true });
    expect(addYouTubeVideoToLibrary).toHaveBeenCalledWith({
      userId: "user-1",
      videoId: "dQw4w9WgXcQ",
    });

    // A missing field is forwarded as an empty id (the server function rejects it).
    vi.mocked(addYouTubeVideoToLibrary).mockResolvedValueOnce({ status: "invalid" });
    expect((await post({})).status).toBe(400);
    expect(addYouTubeVideoToLibrary).toHaveBeenLastCalledWith({ userId: "user-1", videoId: "" });

    const cases = [
      [{ status: "disabled" }, 403],
      [{ status: "not-found" }, 404],
      [{ status: "limit-reached", reason: "quota" }, 429],
      [{ status: "unavailable" }, 503],
    ] as const;
    for (const [result, httpStatus] of cases) {
      vi.mocked(addYouTubeVideoToLibrary).mockResolvedValueOnce(result);
      const response = await post({ videoId: "dQw4w9WgXcQ" });
      expect(response.status).toBe(httpStatus);
      expect(await response.json()).toEqual(result);
    }
  });
});
