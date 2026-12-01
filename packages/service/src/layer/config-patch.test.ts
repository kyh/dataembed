import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mergeConfigPatch } from "./config-patch.ts";

describe("mergeConfigPatch", () => {
  test("objects merge key by key, all the way down", () => {
    assert.deepEqual(
      mergeConfigPatch(
        { filter: { conditions: [{ a: 1 }], join: "and" }, rowHeight: "short" },
        { filter: { join: "or" } },
      ),
      { filter: { conditions: [{ a: 1 }], join: "or" }, rowHeight: "short" },
    );
    assert.deepEqual(
      mergeConfigPatch(
        { plugin: { options: ["A"], outputType: "select", prompt: "old" } },
        { plugin: { prompt: "new" } },
      ),
      { plugin: { options: ["A"], outputType: "select", prompt: "new" } },
    );
  });

  test("lists and values replace; left-out and undefined parts are kept", () => {
    assert.deepEqual(
      mergeConfigPatch(
        { columns: [{ id: "a" }, { id: "b" }], search: "x", sorts: [] },
        { columns: [{ id: "b" }], search: undefined },
      ),
      { columns: [{ id: "b" }], search: "x", sorts: [] },
    );
    assert.equal(mergeConfigPatch({ a: 1 }, null), null);
    assert.deepEqual(mergeConfigPatch(null, { a: 1 }), { a: 1 });
  });
});
