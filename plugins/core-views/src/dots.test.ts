import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeField } from "@repo/plugin-sdk/testing";

import { colorFieldOf, legendOf, numberOf, paintOf } from "./dots.ts";

const STAGE = makeField({
  config: {
    options: [
      { color: "blue", label: "Planned", value: "planned" },
      { color: "green", label: "Running", value: "running" },
      { color: "red", label: "Retired", value: "retired" },
    ],
  },
  id: "00000000-0000-4000-8000-00000000000a",
  label: "Stage",
  slug: "stage",
  type: "select",
});

const NAME = makeField({ slug: "name" });

const at = (stage: string | null) => ({ id: String(stage), values: { [STAGE.id]: stage } });

describe("coloring dots", () => {
  test("the select the view names, else the first a person sees", () => {
    const other = { ...STAGE, id: "00000000-0000-4000-8000-00000000000b" };
    assert.equal(colorFieldOf([NAME, STAGE, other], other.id), other);
    assert.equal(colorFieldOf([NAME, STAGE, other], undefined), STAGE);
    assert.equal(colorFieldOf([NAME, { ...STAGE, hidden: true }], undefined), null);
  });

  test("the legend counts the options there are, in the field's order, those without one last", () => {
    const paint = paintOf(STAGE);
    const dots = [at("running"), at(null), at("planned"), at("running"), at("gone")].map(paint);

    assert.deepEqual(
      legendOf(STAGE, dots).map(({ count, label }) => [label, count]),
      [
        ["Planned", 1],
        ["Running", 2],
        ["No stage", 2],
      ],
    );
    assert.deepEqual(legendOf(null, dots), []);
  });
});

test("a number is read from the text a decimal arrives as, and nothing else is one", () => {
  assert.equal(numberOf(40.5), 40.5);
  assert.equal(numberOf("-73.95"), -73.95);

  for (const value of ["", "north", null, undefined, true]) {
    assert.equal(numberOf(value), null);
  }
});
