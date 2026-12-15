import { expect, test, vi } from "vitest";
import {
  canListenerRetryArchiveJob,
  LISTENER_RETRY_COOLDOWN_MS,
} from "./retry-failed-archive-job.server.ts";

vi.mock("./worker.server.ts", () => ({ scheduleQueueTick: vi.fn() }));

test("a listener may retry only a failed job, with downloads on, after the cooldown, and never after an auth or cookie failure", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const cooledDown = new Date(now.getTime() - LISTENER_RETRY_COOLDOWN_MS);
  const eligible = {
    status: "failed",
    lastAttemptAt: cooledDown,
    errorHistory: JSON.stringify([{ category: "AUTH" }, { category: "VIDEO_UNAVAILABLE" }]),
    now,
    archiveEnabled: true,
  };

  expect(canListenerRetryArchiveJob(eligible)).toBe(true);
  // Never attempted, empty or unparseable history: still eligible.
  expect(canListenerRetryArchiveJob({ ...eligible, lastAttemptAt: null })).toBe(true);
  expect(canListenerRetryArchiveJob({ ...eligible, errorHistory: "[]" })).toBe(true);
  expect(canListenerRetryArchiveJob({ ...eligible, errorHistory: "not json" })).toBe(true);

  // Refusals, one reason each.
  for (const status of ["pending", "processing", "completed", null]) {
    expect(canListenerRetryArchiveJob({ ...eligible, status })).toBe(false);
  }
  expect(canListenerRetryArchiveJob({ ...eligible, archiveEnabled: false })).toBe(false);
  expect(
    canListenerRetryArchiveJob({ ...eligible, lastAttemptAt: new Date(cooledDown.getTime() + 1) }),
  ).toBe(false);
  for (const category of ["AUTH", "COOKIE_EXPIRED"]) {
    expect(
      canListenerRetryArchiveJob({
        ...eligible,
        errorHistory: JSON.stringify([{ category: "NETWORK" }, { category }]),
      }),
    ).toBe(false);
  }
});
