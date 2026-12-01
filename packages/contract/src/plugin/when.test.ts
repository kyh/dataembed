import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  contributionStateOf,
  contributionWhenSchema,
  storedWhenSchema,
  whenFactsOf,
  whenHolds,
} from "./when.ts";

describe("whenHolds", () => {
  const facts = whenFactsOf({ slug: "deals" }, [{ type: "text" }, { type: "rating" }]);

  test("no condition always holds", () => {
    assert.equal(whenHolds(undefined, facts), true);
    assert.equal(whenHolds({}, facts), true);
  });

  test("field types hold when the object has a field of one of them", () => {
    assert.equal(whenHolds({ fieldTypes: ["rating"] }, facts), true);
    assert.equal(whenHolds({ fieldTypes: ["select", "text"] }, facts), true);
    assert.equal(whenHolds({ fieldTypes: ["select"] }, facts), false);
    assert.equal(whenHolds({ fieldTypes: ["select"] }, whenFactsOf(null, [])), false);
  });

  test("objects hold on the objects they name, and nowhere off a record page", () => {
    assert.equal(whenHolds({ objects: ["companies", "deals"] }, facts), true);
    assert.equal(whenHolds({ objects: ["people"] }, facts), false);
    assert.equal(whenHolds({ objects: ["deals"] }, whenFactsOf(null, [])), false);
  });

  test("every condition given must hold", () => {
    assert.equal(whenHolds({ fieldTypes: ["text"], objects: ["deals"] }, facts), true);
    assert.equal(whenHolds({ fieldTypes: ["select"], objects: ["deals"] }, facts), false);
  });
});

describe("contributionStateOf", () => {
  const facts = whenFactsOf({ slug: "deals" }, [{ type: "text" }]);
  const failing = { objects: ["people"] };

  test("a plugin that is off wins over when, holding or not", () => {
    assert.equal(contributionStateOf({ on: false, when: failing }, facts), "plugin_off");
    assert.equal(contributionStateOf({ on: false, when: undefined }, facts), "plugin_off");
  });

  test("on, it is available where its when holds and not applicable elsewhere", () => {
    assert.equal(contributionStateOf({ on: true, when: failing }, facts), "not_applicable");
    assert.equal(contributionStateOf({ on: true, when: undefined }, facts), "available");
  });
});

describe("contributionWhenSchema", () => {
  test("takes field types and object slugs, never an empty list", () => {
    const when = { fieldTypes: ["select", "date"], objects: ["deals"] };
    assert.deepEqual(contributionWhenSchema.parse(when), when);
    assert.equal(contributionWhenSchema.safeParse({ fieldTypes: ["selects"] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ fieldTypes: ["kanban/board"] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ objects: [] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ fieldTypes: [] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ objects: ["Deals"] }).success, false);
    assert.equal(contributionWhenSchema.safeParse({ views: ["board"] }).success, false);
  });
});

describe("storedWhenSchema", () => {
  test("reads a type this build lacks as written: it matches no field, the others still do", () => {
    const selects = whenFactsOf({ slug: "deals" }, [{ type: "select" }]);
    const mixed = storedWhenSchema.parse({ fieldTypes: ["select", "kanban/board"] });
    assert.deepEqual(mixed, { fieldTypes: ["select", "kanban/board"] });
    assert.equal(whenHolds(mixed, selects), true);
    const unknown = storedWhenSchema.parse({ fieldTypes: ["kanban/board"] });
    assert.equal(whenHolds(unknown, selects), false);
  });
});
