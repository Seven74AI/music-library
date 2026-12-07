import { describe, expect, test } from "vitest";
import { computeArchiveQueueSuccessRate } from "./queue-stats";

describe("computeArchiveQueueSuccessRate", () => {
  test("computes the finished-jobs success rate, guarding zero denominators", () => {
    // 10 completed / (10 + 5) finished ≈ 67%.
    expect(computeArchiveQueueSuccessRate(10, 5)).toBe(67);
    expect(computeArchiveQueueSuccessRate(42, 0)).toBe(100);
    expect(computeArchiveQueueSuccessRate(0, 0)).toBe(0);
    expect(computeArchiveQueueSuccessRate(0, 8)).toBe(0);
  });
});
