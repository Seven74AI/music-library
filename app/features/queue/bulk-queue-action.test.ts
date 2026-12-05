import { expect, test } from "vitest";
import { applyBulkQueueAction } from "./bulk-queue-action";

/** Records what each handler receives; the add actions append like the provider. */
function fakeQueue(initial: string[] = []) {
  const upNext = [...initial];
  const spine: string[] = [];
  const playNextBatches: string[][] = [];
  return {
    upNext,
    spine,
    playNextBatches,
    handlers: {
      playNextTracks: (tracks: readonly string[]) => {
        playNextBatches.push([...tracks]);
      },
      addToUpNext: (track: string) => {
        upNext.push(track);
      },
      addToQueue: (track: string) => {
        spine.push(track);
      },
    },
  };
}

test("bulk play next hands the whole selection, in selection order, to the batch handler in one call", () => {
  // One batch call lets the provider cue the first track when the player is idle
  // instead of replacing the current track once per track (#604).
  const queue = fakeQueue(["existing"]);
  applyBulkQueueAction(["a", "b", "c"], "playNext", queue.handlers);
  expect(queue.playNextBatches).toEqual([["a", "b", "c"]]);
  expect(queue.upNext).toEqual(["existing"]);
});

test("bulk add to up next appends in selection order", () => {
  const queue = fakeQueue(["existing"]);
  applyBulkQueueAction(["a", "b"], "addToUpNext", queue.handlers);
  expect(queue.upNext).toEqual(["existing", "a", "b"]);
});

test("bulk add to queue appends to the spine in selection order", () => {
  const queue = fakeQueue();
  applyBulkQueueAction(["a", "b"], "addToQueue", queue.handlers);
  expect(queue.spine).toEqual(["a", "b"]);
});

test("bulk play next does not mutate the caller's selection", () => {
  const queue = fakeQueue();
  const selection = ["a", "b"];
  applyBulkQueueAction(selection, "playNext", queue.handlers);
  expect(selection).toEqual(["a", "b"]);
});
