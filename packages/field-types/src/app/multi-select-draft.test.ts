import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { draftToCommit, unlistedValues } from "./multi-select-draft.ts";

const options = [
  { color: "blue" as const, label: "A", value: "a" },
  { color: "green" as const, label: "B", value: "b" },
];

const config = { options };

describe("a multi-select's draft", () => {
  test("lists saved values the field no longer offers, and only those", () => {
    assert.deepEqual(unlistedValues(options, ["a", "c"]), ["c"]);
    assert.deepEqual(unlistedValues(options, ["a", "b"]), []);
    assert.deepEqual(unlistedValues([], ["a"]), ["a"]);
  });

  test("ticking an option saves the list without what the field removed", () => {
    assert.deepEqual(draftToCommit(config, ["a", "c", "b"], ["a", "c"]), ["a", "b"]);
  });

  test("unticking saves what's left, the removed value included in what goes", () => {
    assert.deepEqual(draftToCommit(config, ["c"], ["a", "c"]), []);
    assert.deepEqual(draftToCommit(config, ["a"], ["a", "c"]), ["a"]);
    assert.deepEqual(draftToCommit(config, [], ["c"]), []);
  });

  test("saves nothing when the menu closes as it opened", () => {
    assert.equal(draftToCommit(config, ["a", "c"], ["a", "c"]), undefined);
    assert.equal(draftToCommit(config, [], []), undefined);
  });

  test("keeps every value of a field with no options: any value goes", () => {
    assert.deepEqual(draftToCommit({}, ["x"], ["x", "y"]), ["x"]);
  });
});
