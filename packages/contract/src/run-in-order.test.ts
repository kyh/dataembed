import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { runInOrder } from "./run-in-order.ts";

describe("runInOrder", () => {
  test("starts each step only once the one before has settled", async () => {
    const events: string[] = [];

    const results = await runInOrder(["a", "b", "c"], async (item, index) => {
      events.push(`start ${item}`);

      await Promise.resolve();

      events.push(`end ${item}`);

      return `${item}${index}`;
    });

    assert.deepEqual(results, ["a0", "b1", "c2"]);
    assert.deepEqual(events, ["start a", "end a", "start b", "end b", "start c", "end c"]);
  });

  test("stops at the first step that rejects", async () => {
    const started: number[] = [];

    await assert.rejects(
      runInOrder([1, 2, 3], async (item) => {
        started.push(item);
        await Promise.resolve();

        if (item === 2) {
          throw new Error("two");
        }

        return item;
      }),
      { message: "two" },
    );
    assert.deepEqual(started, [1, 2]);
  });

  test("takes any iterable, and resolves to nothing for none", async () => {
    assert.deepEqual(
      await runInOrder(new Map([["k", 1]]), async ([key, value]) => {
        await Promise.resolve();

        return `${key}=${value}`;
      }),
      ["k=1"],
    );
    assert.deepEqual(await runInOrder([], async () => await Promise.resolve(1)), []);
  });
});
