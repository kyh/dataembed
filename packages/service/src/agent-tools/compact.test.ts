import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { recordLabel } from "./compact.ts";

describe("recordLabel", () => {
  test("reads any field as the grid shows it, and an empty one as no label", () => {
    assert.equal(recordLabel("tags", { values: { tags: ["a", "b"] } }), "a, b");
    assert.equal(recordLabel("meta", { values: { meta: { plan: "pro" } } }), '{"plan":"pro"}');
    assert.equal(recordLabel("seats", { values: { seats: 0 } }), "0");
    assert.equal(recordLabel("tags", { values: { tags: [] } }), null);
    assert.equal(recordLabel(null, { values: { name: "Acme" } }), null);
  });
});
