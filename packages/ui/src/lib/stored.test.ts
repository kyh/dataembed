import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { storedValue } from "./stored.ts";

const counts = storedValue({
  keyOf: (workspace: string) => `test:counts:${workspace}`,
  onServer: { count: -1 },
  parse: (text) => ({ count: text === null ? 0 : Number(text) }),
  scope: "browser",
  text: ({ count }) => String(count),
});

describe("a browser-kept value", () => {
  test("before any update it is what parse makes of nothing stored", () => {
    assert.deepEqual(counts("fresh").get(), { count: 0 });
    assert.deepEqual(counts("fresh").onServer, { count: -1 });
  });

  test("updates in one tick each see the one before", () => {
    const value = counts("tick");
    value.update(({ count }) => ({ count: count + 1 }));
    value.update(({ count }) => ({ count: count * 10 }));

    assert.deepEqual(value.get(), { count: 10 });
  });

  test("one key is one value, kept by reference between updates", () => {
    assert.equal(counts("same"), counts("same"));
    assert.equal(counts("same").get(), counts("same").get());
  });

  test("each key keeps its own value and tells only its own subscribers", () => {
    const told: string[] = [];

    const stopA = counts("a").subscribe(() => {
      told.push("a");
    });

    const stopB = counts("b").subscribe(() => {
      told.push("b");
    });

    counts("a").update(({ count }) => ({ count: count + 5 }));
    stopA();
    stopB();
    counts("a").update(({ count }) => ({ count: count + 1 }));

    assert.deepEqual(told, ["a"]);
    assert.deepEqual(counts("a").get(), { count: 6 });
    assert.deepEqual(counts("b").get(), { count: 0 });
  });
});
