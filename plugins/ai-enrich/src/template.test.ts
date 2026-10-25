import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import { formatValue, promptReferences, renderPrompt } from "./template";

const values = new Map<string, JsonValue>([
  ["name", "Acme"],
  ["employees", 1200],
  ["public", true],
  ["tags", ["b2b", "saas"]],
  ["notes", null],
  ["meta", { tier: "gold" }],
]);

describe("renderPrompt", () => {
  it("replaces references with the record's values", () => {
    assert.equal(
      renderPrompt("Is {{name}} ({{ employees }} people, public: {{public}}) B2B?", values),
      "Is Acme (1200 people, public: true) B2B?",
    );
  });

  it("formats lists, objects and empty values", () => {
    assert.equal(
      renderPrompt("{{tags}} / {{meta}} / {{notes}}", values),
      'b2b, saas / {"tier":"gold"} / (empty)',
    );
  });

  it("flags references to fields the object doesn't have", () => {
    assert.equal(renderPrompt("Who runs {{ceo}}?", values), 'Who runs (unknown field "ceo")?');
  });

  it("leaves text that isn't a reference alone", () => {
    assert.equal(renderPrompt("{{Name}} {name} {{ }}", values), "{{Name}} {name} {{ }}");
  });
});

describe("promptReferences", () => {
  it("lists distinct slugs in order of appearance", () => {
    assert.deepEqual(promptReferences("{{b}} then {{a}} and {{ b }} again"), ["b", "a"]);
    assert.deepEqual(promptReferences("no references"), []);
  });
});

describe("formatValue", () => {
  it("renders blanks as (empty)", () => {
    assert.equal(formatValue(null), "(empty)");
    assert.equal(formatValue("   "), "(empty)");
    assert.equal(formatValue([]), "(empty)");
  });

  it("caps long values", () => {
    assert.equal(formatValue("x".repeat(5000)).length, 2000);
  });
});
