import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { pollWhile } from "./poll-while.ts";

describe("pollWhile", () => {
  test("reads once per value asked for, until going stops holding", async () => {
    let reads = 0;
    const seen: number[] = [];

    const counts = pollWhile(
      () => reads < 3,
      async () => {
        await Promise.resolve();
        reads += 1;

        return reads;
      },
    );

    for await (const count of counts) {
      seen.push(count);
      assert.equal(reads, count, "no read starts before the loop asks for it");
    }

    assert.deepEqual(seen, [1, 2, 3]);
  });

  test("reads nothing when going does not hold at the start", async () => {
    const seen: string[] = [];

    for await (const value of pollWhile(
      () => false,
      async () => await Promise.resolve("never"),
    )) {
      seen.push(value);
    }

    assert.deepEqual(seen, []);
  });
});
