import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { humanizeKey } from "./humanize";

describe("humanizeKey", () => {
  test("turns property keys and tool ids into sentence case", () => {
    assert.equal(humanizeKey("onlyEmpty"), "Only empty");
    assert.equal(humanizeKey("max_results"), "Max results");
    assert.equal(humanizeKey("find-records"), "Find records");
    assert.equal(humanizeKey("skills/load"), "Skills load");
    assert.equal(humanizeKey(""), "");
  });
});
