import { expect, test } from "vitest";
import { getStableRowKeys } from "./queue-sheet-ui";

test("a track keeps its key when earlier rows are removed", () => {
  const before = getStableRowKeys([{ id: "a" }, { id: "b" }, { id: "c" }]);
  const after = getStableRowKeys([{ id: "b" }, { id: "c" }]);
  expect(after).toEqual([before[1], before[2]]);
});

test("duplicate tracks get distinct keys", () => {
  const keys = getStableRowKeys([{ id: "a" }, { id: "b" }, { id: "a" }]);
  expect(new Set(keys).size).toBe(3);
});
