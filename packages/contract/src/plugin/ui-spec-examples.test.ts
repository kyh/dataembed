import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { accessAt } from "../index.ts";
import { UI_NODE_TYPES, UI_SPEC_EXAMPLES, uiNodeDescriptionOf } from "./ui-spec-examples.ts";
import { uiSpecSchema, validateUiSpec } from "./ui-spec.ts";

describe("the catalog's examples", () => {
  test("one for every node, each described", () => {
    assert.deepEqual(Object.keys(UI_SPEC_EXAMPLES).toSorted(), UI_NODE_TYPES.toSorted());

    for (const type of UI_NODE_TYPES) {
      assert.notEqual(uiNodeDescriptionOf(type), "", type);
    }
  });

  test("each is valid where it shows, against the contract's own access", () => {
    for (const [type, example] of Object.entries(UI_SPEC_EXAMPLES)) {
      const spec = uiSpecSchema.parse(example.spec);
      assert.deepEqual(validateUiSpec(spec, accessAt, example.place), [], type);
    }
  });
});
