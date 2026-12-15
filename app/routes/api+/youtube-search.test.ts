import { beforeEach, describe, expect, test, vi } from "vitest";
import { searchYouTubeCapped } from "#app/features/youtube-search/capped-youtube-search.server.ts";
import { requireUserId } from "#app/utils/auth.server.ts";
import { loader } from "./youtube-search.tsx";

vi.mock("#app/features/youtube-search/capped-youtube-search.server.ts", () => ({
  searchYouTubeCapped: vi.fn(),
}));

vi.mock("#app/utils/auth.server.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/auth.server.ts")>();
  return { ...actual, requireUserId: vi.fn() };
});

const realAuth = await vi.importActual<typeof import("#app/utils/auth.server.ts")>(
  "#app/utils/auth.server.ts",
);

function load(url: string) {
  return loader({ request: new Request(url) } as never);
}

describe("GET /api/youtube-search", () => {
  beforeEach(() => {
    // The real guard: a request without a session cookie is redirected to login.
    vi.mocked(requireUserId).mockImplementation(realAuth.requireUserId);
    vi.mocked(searchYouTubeCapped).mockResolvedValue({
      status: "ok",
      results: [],
      fetchedAt: "2026-01-01T00:00:00.000Z",
      fromCache: false,
    });
  });

  test("guests are refused, signed-in users get the capped result, bad queries get 400", async () => {
    const refused = await load("http://localhost/api/youtube-search?q=foo").catch((e) => e);
    expect(refused).toBeInstanceOf(Response);
    expect((refused as Response).status).toBe(302);
    expect(searchYouTubeCapped).not.toHaveBeenCalled();

    vi.mocked(requireUserId).mockResolvedValue("user-1");
    const ok = await load("http://localhost/api/youtube-search?q=%20foo%20&refresh=1");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: "ok", fromCache: false });
    expect(searchYouTubeCapped).toHaveBeenCalledWith({
      userId: "user-1",
      query: "foo",
      refresh: true,
    });

    vi.mocked(searchYouTubeCapped).mockResolvedValueOnce({
      status: "limit-reached",
      reason: "daily-cap",
    });
    const limited = await load("http://localhost/api/youtube-search?q=bar");
    expect(await limited.json()).toEqual({ status: "limit-reached", reason: "daily-cap" });
    expect(searchYouTubeCapped).toHaveBeenLastCalledWith({
      userId: "user-1",
      query: "bar",
      refresh: false,
    });

    vi.mocked(searchYouTubeCapped).mockClear();
    expect((await load("http://localhost/api/youtube-search?q=%20%20")).status).toBe(400);
    expect((await load("http://localhost/api/youtube-search")).status).toBe(400);
    expect((await load(`http://localhost/api/youtube-search?q=${"a".repeat(201)}`)).status).toBe(
      400,
    );
    expect(searchYouTubeCapped).not.toHaveBeenCalled();
  });
});
