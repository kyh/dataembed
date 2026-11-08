import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { contributionWhenSchema, whenFactsOf, whenHolds } from "./when";

describe("whenHolds", () => {
  const facts = whenFactsOf({ slug: "deals" }, [{ type: "text" }, { type: "ai-enrich/ai" }]);

  test("no condition always holds", () => {
    assert.equal(whenHolds(undefined, facts), true);
    assert.equal(whenHolds({}, facts), true);
  });

  test("attribute types hold when the object has an attribute of one of them", () => {
    assert.equal(whenHolds({ attributeTypes: ["ai-enrich/ai"] }, facts), true);
    assert.equal(whenHolds({ attributeTypes: ["select", "text"] }, facts), true);
    assert.equal(whenHolds({ attributeTypes: ["select"] }, facts), false);
    assert.equal(whenHolds({ attributeTypes: ["select"] }, whenFactsOf(null, [])), false);
  });

  test("objects hold on the objects they name, and nowhere off a record page", () => {
    assert.equal(whenHolds({ objects: ["companies", "deals"] }, facts), true);
    assert.equal(whenHolds({ objects: ["people"] }, facts), false);
    assert.equal(whenHolds({ objects: ["deals"] }, whenFactsOf(null, [])), false);
  });

  test("every condition given must hold", () => {
    assert.equal(whenHolds({ attributeTypes: ["text"], objects: ["deals"] }, facts), true);
    assert.equal(whenHolds({ attributeTypes: ["select"], objects: ["deals"] }, facts), false);
  });
});

describe("contributionWhenSchema", () => {
  test("takes field types and object slugs, never an empty list", () => {
    const when = { attributeTypes: ["select", "kanban/board"], objects: ["deals"] };
    assert.deepEqual(contributionWhenSchema.parse(when), when);
    assert.equal(contributionWhenSchema.safeParse({ objects: [] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ attributeTypes: [] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ objects: ["Deals"] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ views: ["board"] }).success, false);
  });
});
