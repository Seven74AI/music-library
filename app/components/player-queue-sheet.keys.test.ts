import { expect, test } from "vitest";
import { queueRowKeys } from "#app/components/player-queue-sheet";

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

test("queue row keys survive promoting the head and stay distinct for duplicate tracks", () => {
  // Promoting A shifts every index; the remaining rows keep their keys, so React keeps their
  // DOM nodes (and cover images) instead of remounting them.
  const before = queueRowKeys(rows("A", "B", "C"));
  const after = queueRowKeys(rows("B", "C"));
  expect(after).toEqual(before.slice(1));

  // The same track queued twice renders as two rows with distinct keys.
  const duplicates = queueRowKeys(rows("A", "B", "A"));
  expect(new Set(duplicates).size).toBe(3);
  expect(duplicates[0]).not.toBe(duplicates[2]);
});
