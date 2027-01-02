import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { JsonValue } from "@repo/contract/value/value-schema";

import { salvageSpec, UNDRAWABLE_NODE } from "./salvage-spec.ts";

const HEADING = { text: "Deals", type: "heading" };
const BINDING = { input: { object: "deals" }, procedure: "records.list" };

const splitWith = (part: JsonValue) => ({
  root: { aside: [HEADING, part], children: [HEADING], type: "split" },
});

describe("salvageSpec", () => {
  test("keeps a spec that parses as it is", () => {
    const spec = { data: { deals: BINDING }, root: HEADING };
    assert.deepEqual(salvageSpec(spec), spec);
  });

  test("stands a placeholder for each node it can't draw, keeping the rest", () => {
    const spec: JsonValue = {
      data: { deals: BINDING },
      root: {
        children: [
          HEADING,
          { type: "sparkline" },
          { children: [{ text: 7, type: "text" }], type: "stack" },
        ],
        type: "stack",
      },
    };

    assert.deepEqual(salvageSpec(spec), {
      data: { deals: BINDING },
      root: {
        children: [HEADING, UNDRAWABLE_NODE, { children: [UNDRAWABLE_NODE], type: "stack" }],
        type: "stack",
      },
    });
  });

  test("salvages a tab's node in place, inside a card", () => {
    const spec: JsonValue = {
      root: {
        children: [
          {
            tabs: [
              { content: HEADING, label: "One" },
              { content: { type: "sparkline" }, label: "Two" },
            ],
            type: "tabs",
          },
        ],
        title: "Deals",
        type: "card",
      },
    };

    assert.deepEqual(salvageSpec(spec), {
      root: {
        children: [
          {
            tabs: [
              { content: HEADING, label: "One" },
              { content: UNDRAWABLE_NODE, label: "Two" },
            ],
            type: "tabs",
          },
        ],
        title: "Deals",
        type: "card",
      },
    });
  });

  test("keeps a split around a part of its aside it can't draw", () => {
    assert.deepEqual(
      salvageSpec(splitWith({ type: "sparkline" })),
      splitWith({ ...UNDRAWABLE_NODE }),
    );
  });

  test("drops data it can't read, and gives up on a spec without a root", () => {
    assert.deepEqual(salvageSpec({ data: { deals: { procedure: 7 } }, root: HEADING }), {
      root: HEADING,
    });
    assert.deepEqual(salvageSpec({ root: { type: "sparkline" } }), { root: UNDRAWABLE_NODE });
    assert.equal(salvageSpec({ data: {} }), null);
    assert.equal(salvageSpec("heading"), null);
  });
});
