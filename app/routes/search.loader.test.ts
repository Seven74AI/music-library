import { afterEach, expect, test, vi } from "vitest";
import { getUserIdOrNull } from "#app/utils/auth.server.ts";
import { loader } from "./search.tsx";

vi.mock("#app/utils/auth.server.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("#app/utils/auth.server.ts")>();
  return {
    ...actual,
    getUserIdOrNull: vi.fn(),
    getStaleAuthSessionDestroyCookie: vi.fn(async () => null),
  };
});

const ENV_KEYS = ["AUDIO_ARCHIVE_ENABLED", "YOUTUBE_MOCKS", "MOCKS", "YOUTUBE_API_KEY"] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

async function youtubeFlag(userId: string | null) {
  vi.mocked(getUserIdOrNull).mockResolvedValue(userId);
  const result = await loader({ request: new Request("http://localhost/search") } as never);
  return (result as unknown as { data: { youtubeSearchAvailable: boolean } }).data
    .youtubeSearchAvailable;
}

test("the YouTube filter is offered only to a signed-in user with audio downloads on and search configured", async () => {
  process.env.AUDIO_ARCHIVE_ENABLED = "true";
  process.env.YOUTUBE_MOCKS = "true";

  // Guests never get it, even when everything else is on (PRD R2).
  expect(await youtubeFlag(null)).toBe(false);
  // Signed in, archive on, mocks on.
  expect(await youtubeFlag("user-1")).toBe(true);

  // Audio downloads off: an add could never play (R16).
  process.env.AUDIO_ARCHIVE_ENABLED = "false";
  expect(await youtubeFlag("user-1")).toBe(false);

  // No key and no mocks: the search cannot run (R17).
  process.env.AUDIO_ARCHIVE_ENABLED = "true";
  process.env.YOUTUBE_MOCKS = "false";
  delete process.env.YOUTUBE_API_KEY;
  expect(await youtubeFlag("user-1")).toBe(false);
});
