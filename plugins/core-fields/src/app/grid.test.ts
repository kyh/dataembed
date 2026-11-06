import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import { makeAttribute } from "@repo/plugin-sdk/testing";

import { CORE_FIELD_BINDINGS } from "./bindings";
import { jsonCodec } from "./grid";

const field = (type: keyof typeof CORE_FIELD_BINDINGS, config: Attribute["config"] = {}) =>
  makeAttribute({ config, slug: "field", type });

/** The grid's built-in cell of a core field; null for one that renders its own cell. */
const cellOf = (type: keyof typeof CORE_FIELD_BINDINGS, config: Attribute["config"] = {}) => {
  const { grid } = CORE_FIELD_BINDINGS[type];
  return "builtin" in grid ? grid.builtin(field(type, config)) : null;
};

describe("core fields in the grid", () => {
  test("map onto the grid's cell variants", () => {
    assert.deepEqual(cellOf("email"), { variant: "short-text" });
    assert.deepEqual(cellOf("json"), { variant: "long-text" });
    assert.deepEqual(cellOf("timestamp"), { variant: "date", withTime: true });
    assert.deepEqual(cellOf("date"), { variant: "date" });
    assert.deepEqual(cellOf("rating", { max: 10 }), {
      max: 10,
      min: 1,
      step: 1,
      variant: "number",
    });
    assert.deepEqual(cellOf("rating"), { max: 5, min: 1, step: 1, variant: "number" });
    assert.deepEqual(cellOf("currency", { currency: "EUR" }), {
      formatOptions: { currency: "EUR", style: "currency" },
      variant: "number",
    });
    assert.deepEqual(cellOf("select", { options: [{ color: "red", label: "A", value: "a" }] }), {
      options: [{ color: "red", label: "A", value: "a" }],
      variant: "select",
    });
  });

  test("a reference renders its own cell and edits in it", () => {
    const { grid } = CORE_FIELD_BINDINGS.record_reference;
    assert.equal(cellOf("record_reference"), null);
    assert.equal(grid.editsInCell, true);
    assert.ok(CORE_FIELD_BINDINGS.record_reference.Cell);
  });

  test("columns start at a width that fits their values", () => {
    const widths = Object.fromEntries(
      CORE_ATTRIBUTE_TYPES.map((type) => [type, CORE_FIELD_BINDINGS[type].grid.defaultWidth]),
    );
    assert.deepEqual(widths, {
      checkbox: 110,
      currency: 140,
      date: 140,
      email: 180,
      json: 260,
      long_text: 260,
      multi_select: 180,
      number: 140,
      phone: 180,
      rating: 110,
      record_reference: 180,
      select: 180,
      text: 180,
      timestamp: 180,
      url: 180,
    });
  });
});

describe("the JSON codec", () => {
  test("puts a value in its cell as compact JSON text, and nothing as an empty cell", () => {
    assert.equal(jsonCodec.toCell({ plan: "pro", seats: 3 }), '{"plan":"pro","seats":3}');
    assert.equal(jsonCodec.toCell("text"), '"text"');
    assert.equal(jsonCodec.toCell(null), null);
  });

  test("reads a cell's text back as its JSON: empty clears, text that isn't JSON is no value", () => {
    assert.deepEqual(jsonCodec.fromCell('{"plan":"pro","seats":3}'), { plan: "pro", seats: 3 });
    assert.equal(jsonCodec.fromCell(""), null);
    assert.equal(jsonCodec.fromCell(null), null);
    assert.equal(jsonCodec.fromCell("{plan: pro"), undefined);
    assert.equal(jsonCodec.expected.name, "JSON");
  });
});
