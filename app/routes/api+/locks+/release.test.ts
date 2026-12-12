import { beforeEach, expect, test, vi } from "vitest";
import { requireCuratorOrAdmin } from "#app/utils/permissions.server.ts";
import { releaseLock } from "#app/utils/locks.server.ts";
import { action } from "./release.ts";

vi.mock("#app/utils/permissions.server.ts", () => ({ requireCuratorOrAdmin: vi.fn() }));
vi.mock("#app/utils/locks.server.ts", () => ({ releaseLock: vi.fn() }));

function makeRequest(body: unknown) {
  return {
    request: new Request("http://localhost/api/locks/release", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireCuratorOrAdmin).mockResolvedValue("user-1");
});

test.each(["abc", "1", "2021-02-31T00:00:00.000Z"])(
  "rejects acquiredAt %j with 400 instead of building an Invalid Date",
  async (acquiredAt) => {
    try {
      await action(makeRequest({ entityType: "track", entityId: "t1", lockId: "l1", acquiredAt }));
      expect.unreachable("action should have thrown");
    } catch (e) {
      expect((e as { init: { status: number } }).init.status).toBe(400);
    }
    expect(releaseLock).not.toHaveBeenCalled();
  },
);

test("releases the lock when acquiredAt is an ISO timestamp", async () => {
  vi.mocked(releaseLock).mockResolvedValue("released" as never);
  const acquiredAt = "2026-06-01T00:00:00.000Z";
  const result = await action(
    makeRequest({ entityType: "track", entityId: "t1", lockId: "l1", acquiredAt }),
  );
  expect(result).toEqual({ success: true });
  expect(releaseLock).toHaveBeenCalledWith("track", "t1", "user-1", {
    lockId: "l1",
    acquiredAt: new Date(acquiredAt),
  });
});
