import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Field } from "../field/field-schema.ts";
import { makeField } from "../field/field.fixture.ts";
import type { JsonValue } from "../value/value-schema.ts";
import {
  numberAt,
  optionAt,
  rowsOfAggregate,
  rowsOfRecords,
  rowsOfSql,
  textAt,
} from "./spec-rows.ts";

const format = (field: Field, value: JsonValue) =>
  field.config.options?.find((option) => option.value === value)?.label ?? JSON.stringify(value);

const stage = makeField({
  config: {
    options: [
      { color: "blue", label: "Lead", value: "lead" },
      { color: "green", label: "Won", value: "won" },
    ],
  },
  filterVariant: "select",
  slug: "stage",
  type: "select",
});

const amount = makeField({ filterVariant: "number", slug: "amount", type: "currency" });

describe("rowsOfSql", () => {
  it("reads numbers and booleans from Postgres's text", () => {
    const rows = rowsOfSql({
      columns: [
        { name: "owner", type: "text" },
        { name: "won", type: "numeric" },
        { name: "open", type: "bool" },
      ],
      durationMs: 1,
      rows: [
        ["Sam", "1200.5", "t"],
        [null, null, "f"],
      ],
      truncated: false,
    });

    assert.deepEqual(rows.columns, ["owner", "won", "open"]);
    assert.deepEqual(rows.rows, [
      { open: true, owner: "Sam", won: 1200.5 },
      { open: false, owner: null, won: null },
    ]);
  });
});

describe("rowsOfAggregate", () => {
  it("names groups by slug and measures by function, in the options' order", () => {
    const rows = rowsOfAggregate(
      {
        groups: [
          { keys: ["won"], values: [2, "300"] },
          { keys: ["lead"], values: [5, 100] },
        ],
        referenceLabels: {},
        truncated: false,
      },
      {
        fields: [stage, amount],
        format,
        groupBy: [{ field: "stage" }],
        measures: [{ fn: "count" }, { field: "amount", fn: "sum" }],
        sort: { by: "group", direction: "asc" },
      },
    );

    assert.deepEqual(rows.columns, ["stage", "count", "sum_amount"]);
    assert.deepEqual(rows.rows, [
      {
        count: 5,
        group1: "Lead",
        measure1: 5,
        measure2: 100,
        stage: "Lead",
        sum_amount: 100,
      },
      {
        count: 2,
        group1: "Won",
        measure1: 2,
        measure2: 300,
        stage: "Won",
        sum_amount: 300,
      },
    ]);
    assert.equal(optionAt(rows, "stage", "won")?.color, "green");
  });
});

describe("rowsOfRecords", () => {
  it("keys values by slug, an option by its label", () => {
    const rows = rowsOfRecords(
      [{ id: "r1", values: { "field-amount": 40, "field-stage": "won" } }],
      {
        fields: [stage, amount],
        format,
        referenceLabels: {},
        truncated: false,
      },
    );

    assert.deepEqual(rows.rows, [{ amount: 40, id: "r1", stage: "Won" }]);
    assert.equal(optionAt(rows, "stage", "Won")?.value, "won");
  });
});

describe("cells", () => {
  it("reads a number from a number or its text, and text from anything", () => {
    assert.equal(numberAt({ a: "12" }, "a"), 12);
    assert.equal(numberAt({ a: "twelve" }, "a"), null);
    assert.equal(numberAt({ a: null }, "a"), null);
    assert.equal(textAt({ a: true }, "a"), "Yes");
    assert.equal(textAt({}, "a"), "");
  });
});
