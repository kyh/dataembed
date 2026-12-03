import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Field } from "../field/field-schema.ts";
import { makeField } from "../field/field.fixture.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { valueText } from "../value/value-text.ts";
import type { AggregateResult, AggregateSort } from "./aggregate-schema.ts";
import { aggregateSeries, aggregateTitle, bucketLabel, measureLabel } from "./aggregate-series.ts";

const STAGE = makeField({
  config: {
    options: [
      { color: "blue", label: "Lead", value: "lead" },
      { color: "green", label: "Won", value: "won" },
    ],
  },
  filterVariant: "select",
  id: "stage",
  label: "Stage",
  slug: "stage",
  type: "select",
});

const AMOUNT = makeField({
  filterVariant: "number",
  id: "amount",
  label: "Amount",
  slug: "amount",
  type: "number",
});

const CLOSED = makeField({
  filterVariant: "date",
  id: "closed",
  label: "Closed",
  slug: "closed",
  type: "date",
});

const COMPANY = makeField({
  config: {
    reference: {
      columns: ["company_id"],
      targetColumns: ["id"],
      targetObjectId: "object-companies",
    },
  },
  filterVariant: "select",
  id: "company",
  label: "Company",
  slug: "company",
  type: "record_reference",
});

const FIELDS = [STAGE, AMOUNT, CLOSED, COMPANY];

const format = (target: Field, value: JsonValue) =>
  target.config.options?.find((option) => option.value === value)?.label ?? valueText(value);

const BY_GROUP: AggregateSort = { by: "group", direction: "asc" };

const result = (groups: AggregateResult["groups"]) =>
  ({
    groups,
    referenceLabels: { "object-companies": { 1: "Acme" } },
    truncated: false,
  }) satisfies AggregateResult;

describe("aggregateSeries", () => {
  test("one grouping: a row per group in its option's color, a series per measure", () => {
    const series = aggregateSeries(
      result([
        { keys: ["lead"], values: [3, "1200.50"] },
        { keys: [null], values: [1, null] },
      ]),
      {
        fields: FIELDS,
        format,
        groupBy: [{ field: "stage" }],
        measures: [{ fn: "count" }, { field: "amount", fn: "sum" }],
        sort: BY_GROUP,
      },
    );

    assert.deepEqual(series, {
      rows: [
        { color: "blue", key: '"lead"', label: "Lead", values: [3, 1200.5] },
        { color: null, key: "null", label: "No Stage", values: [1, null] },
      ],
      series: [
        { color: null, key: "0", label: "Count" },
        { color: null, key: "1", label: "Sum of Amount" },
      ],
      truncated: false,
    });
  });

  test("no grouping is one row; a reference reads as its record's label, a bucket as its period", () => {
    const options = {
      fields: FIELDS,
      format,
      measures: [{ fn: "count" as const }],
      sort: BY_GROUP,
    };

    assert.deepEqual(
      aggregateSeries(result([{ keys: [], values: [7] }]), {
        ...options,
        groupBy: [],
      }).rows,
      [{ color: null, key: "null", label: "All", values: [7] }],
    );
    assert.deepEqual(
      aggregateSeries(
        result([
          { keys: [1], values: [2] },
          { keys: [9], values: [1] },
        ]),
        {
          ...options,
          groupBy: [{ field: "company" }],
        },
      ).rows.map((row) => row.label),
      ["Acme", "9"],
    );
    assert.deepEqual(
      aggregateSeries(result([{ keys: ["2024-04-01"], values: [2] }]), {
        ...options,
        groupBy: [{ field: "closed", bucket: "quarter" }],
      }).rows.map((row) => row.label),
      ["Q2 2024"],
    );
  });

  test("two groupings split the first measure by the second in its options' colors, holes as null", () => {
    const series = aggregateSeries(
      result([
        { keys: ["2024-01-01", "lead"], values: [2] },
        { keys: ["2024-01-01", "won"], values: [1] },
        { keys: ["2024-02-01", "won"], values: [4] },
      ]),
      {
        fields: FIELDS,
        format,
        groupBy: [{ field: "closed", bucket: "month" }, { field: "stage" }],
        measures: [{ fn: "count" }],
        sort: BY_GROUP,
      },
    );

    assert.deepEqual(series.series, [
      { color: "blue", key: '"lead"', label: "Lead" },
      { color: "green", key: '"won"', label: "Won" },
    ]);
    assert.deepEqual(
      series.rows.map(({ label, values }) => [label, values]),
      [
        ["Jan 2024", [2, 1]],
        ["Feb 2024", [null, 4]],
      ],
    );
  });

  test("a select's groups follow its options, values it doesn't list after, no value last", () => {
    const groups = result([
      { keys: [null], values: [1] },
      { keys: ["lost"], values: [2] },
      { keys: ["won"], values: [3] },
      { keys: ["lead"], values: [4] },
    ]);

    const order = (sort: AggregateSort) =>
      aggregateSeries(groups, {
        fields: FIELDS,
        format,
        groupBy: [{ field: "stage" }],
        measures: [{ fn: "count" }],
        sort,
      }).rows.map((row) => row.label);

    assert.deepEqual(order(BY_GROUP), ["Lead", "Won", "lost", "No Stage"]);
    assert.deepEqual(order({ by: "group", direction: "desc" }), [
      "Won",
      "Lead",
      "lost",
      "No Stage",
    ]);
    assert.deepEqual(
      order({ by: "measure", direction: "desc" }),
      ["No Stage", "lost", "Won", "Lead"],
      "by a measure, the source's order",
    );
  });
});

test("bucketLabel names each period by its first day, whatever the zone", () => {
  assert.deepEqual(
    (["day", "week", "month", "quarter", "year"] as const).map((bucket) =>
      bucketLabel("2024-12-30", bucket),
    ),
    ["Dec 30, 2024", "Week of Dec 30, 2024", "Dec 2024", "Q4 2024", "2024"],
  );
});

test("aggregateTitle names the measures and what they're grouped by", () => {
  assert.equal(
    aggregateTitle(
      {
        groupBy: [{ field: "closed", bucket: "month" }, { field: "stage" }],
        measures: [{ field: "amount", fn: "sum" }],
      },
      FIELDS,
    ),
    "Sum of Amount by Closed and Stage",
  );
  assert.equal(aggregateTitle({ groupBy: [], measures: [{ fn: "count" }] }, FIELDS), "Count");
});

test("measureLabel names the measured field, or the field ref as written", () => {
  assert.equal(measureLabel({ field: "amount", fn: "avg" }, FIELDS), "Average of Amount");
  assert.equal(measureLabel({ field: "gone", fn: "max" }, FIELDS), "Max of gone");
});
