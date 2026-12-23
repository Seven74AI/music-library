import { describe, expect, test, vi } from "vitest";
import { acquireLock, getLockStatus } from "#app/utils/locks.server.ts";
import { requireKaraokeEditLock } from "./versions.server.ts";

vi.mock("#app/utils/locks.server.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#app/utils/locks.server.ts")>()),
  acquireLock: vi.fn(),
  getLockStatus: vi.fn(),
}));

async function refusal() {
  const res = (await requireKaraokeEditLock("track-1", "viewer")) as unknown as {
    init: { status: number };
    data: { error: string };
  };
  return { status: res.init.status, error: res.data.error };
}

describe("requireKaraokeEditLock", () => {
  test("a refused take names the holder", async () => {
    vi.mocked(acquireLock).mockResolvedValue(null);
    vi.mocked(getLockStatus).mockResolvedValue({ lockedByName: "Ann" } as never);
    expect(await refusal()).toEqual({ status: 409, error: expect.stringContaining("Ann") });
  });

  test("a lock that vanished between the take and the read falls back to Someone else", async () => {
    vi.mocked(acquireLock).mockResolvedValue(null);
    vi.mocked(getLockStatus).mockResolvedValue(null);
    expect(await refusal()).toEqual({ status: 409, error: expect.stringContaining("Someone else") });
  });
});
