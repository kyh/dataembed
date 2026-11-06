import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { whenFactsOf, whenHolds } from "./when";

describe("whenHolds", () => {
  const facts = whenFactsOf([{ type: "text" }, { type: "ai-enrich/ai" }]);

  test("no condition always holds", () => {
    assert.equal(whenHolds(undefined, facts), true);
    assert.equal(whenHolds({}, facts), true);
  });

  test("attribute types hold when the object has an attribute of one of them", () => {
    assert.equal(whenHolds({ attributeTypes: ["ai-enrich/ai"] }, facts), true);
    assert.equal(whenHolds({ attributeTypes: ["select", "text"] }, facts), true);
    assert.equal(whenHolds({ attributeTypes: ["select"] }, facts), false);
    assert.equal(whenHolds({ attributeTypes: ["select"] }, whenFactsOf([])), false);
  });
});
