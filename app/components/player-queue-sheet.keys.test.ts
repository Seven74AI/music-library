import { expect, test } from "vitest";
import { queueRowKeys } from "#app/components/player-queue-sheet";

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

/** Keys for `next` after rendering `before`, as the queue sheet's lists remember them. */
function rekey(before: string[], next: string[]) {
  const previousKeys = queueRowKeys(rows(...before));
  const previous = before.map((id, index) => ({ id, key: previousKeys[index]! }));
  return { previousKeys, keys: queueRowKeys(rows(...next), previous) };
}

test("queue rows that remain keep their keys, so their covers stay mounted", () => {
  // Promoting the head shifts every index; the remaining rows keep their keys.
  const promoted = rekey(["A", "B", "C"], ["B", "C"]);
  expect(promoted.keys).toEqual(promoted.previousKeys.slice(1));

  // The same track queued twice renders as two rows with distinct keys.
  const duplicates = queueRowKeys(rows("A", "B", "A"));
  expect(new Set(duplicates).size).toBe(3);

  // Dropping the earlier copy keeps the later copy's key (and B's)...
  const earlierDropped = rekey(["A", "B", "A"], ["B", "A"]);
  expect(earlierDropped.keys).toEqual(earlierDropped.previousKeys.slice(1));

  // ...and dropping the later copy keeps the earlier one's.
  const laterDropped = rekey(["A", "B", "A"], ["A", "B"]);
  expect(laterDropped.keys).toEqual(laterDropped.previousKeys.slice(0, 2));

  // Reordering (shuffle) keeps each row's key; a newly added row gets a new, distinct key.
  const shuffled = rekey(["A", "B", "C"], ["C", "A", "B", "A"]);
  const [a, b, c] = shuffled.previousKeys;
  expect(shuffled.keys.slice(0, 3)).toEqual([c, a, b]);
  expect(new Set(shuffled.keys).size).toBe(4);
});
