import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "../crm/attribute-schema";
import { makeAttribute } from "../crm/crm.fixture";
import type { JsonValue } from "../crm/value-schema";
import type { AggregateResult, AggregateSort } from "./aggregate-schema";
import { aggregateSeries, aggregateTitle, bucketLabel, measureLabel } from "./aggregate-series";

const STAGE = makeAttribute({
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
const AMOUNT = makeAttribute({
  filterVariant: "number",
  id: "amount",
  label: "Amount",
  slug: "amount",
  type: "number",
});
const CLOSED = makeAttribute({
  filterVariant: "date",
  id: "closed",
  label: "Closed",
  slug: "closed",
  type: "date",
});
const COMPANY = makeAttribute({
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
const ATTRIBUTES = [STAGE, AMOUNT, CLOSED, COMPANY];

/** Options by their labels, the rest as their text: what the host's format does for these. */
const format = (target: Attribute, value: JsonValue) =>
  target.config.options?.find((option) => option.value === value)?.label ?? String(value);

const BY_GROUP: AggregateSort = { by: "group", direction: "asc" };

const result = (groups: AggregateResult["groups"]): AggregateResult => ({
  groups,
  referenceLabels: { "object-companies": { 1: "Acme" } },
  truncated: false,
});

describe("aggregateSeries", () => {
  test("one grouping: a row per group, a series per measure", () => {
    const series = aggregateSeries(
      result([
        { keys: ["lead"], values: [3, "1200.50"] },
        { keys: [null], values: [1, null] },
      ]),
      {
        attributes: ATTRIBUTES,
        format,
        groupBy: [{ attributeId: "stage" }],
        measures: [{ fn: "count" }, { attributeId: "amount", fn: "sum" }],
        sort: BY_GROUP,
      },
    );
    assert.deepEqual(series, {
      rows: [
        { key: '"lead"', label: "Lead", values: [3, 1200.5] },
        { key: "null", label: "No Stage", values: [1, null] },
      ],
      series: [
        { key: "0", label: "Count" },
        { key: "1", label: "Sum of Amount" },
      ],
      truncated: false,
    });
  });

  test("no grouping is one row; a reference reads as its record's label, a bucket as its period", () => {
    const options = {
      attributes: ATTRIBUTES,
      format,
      measures: [{ fn: "count" as const }],
      sort: BY_GROUP,
    };
    assert.deepEqual(
      aggregateSeries(result([{ keys: [], values: [7] }]), {
        ...options,
        groupBy: [],
      }).rows,
      [{ key: "null", label: "All", values: [7] }],
    );
    assert.deepEqual(
      aggregateSeries(
        result([
          { keys: [1], values: [2] },
          { keys: [9], values: [1] },
        ]),
        {
          ...options,
          groupBy: [{ attributeId: "company" }],
        },
      ).rows.map((row) => row.label),
      ["Acme", "9"],
    );
    assert.deepEqual(
      aggregateSeries(result([{ keys: ["2024-04-01"], values: [2] }]), {
        ...options,
        groupBy: [{ attributeId: "closed", bucket: "quarter" }],
      }).rows.map((row) => row.label),
      ["Q2 2024"],
    );
  });

  test("two groupings split the first measure by the second, holes as null", () => {
    const series = aggregateSeries(
      result([
        { keys: ["2024-01-01", "lead"], values: [2] },
        { keys: ["2024-01-01", "won"], values: [1] },
        { keys: ["2024-02-01", "won"], values: [4] },
      ]),
      {
        attributes: ATTRIBUTES,
        format,
        groupBy: [{ attributeId: "closed", bucket: "month" }, { attributeId: "stage" }],
        measures: [{ fn: "count" }],
        sort: BY_GROUP,
      },
    );
    assert.deepEqual(series.series, [
      { key: '"lead"', label: "Lead" },
      { key: '"won"', label: "Won" },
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
        attributes: ATTRIBUTES,
        format,
        groupBy: [{ attributeId: "stage" }],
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
        groupBy: [{ attributeId: "closed", bucket: "month" }, { attributeId: "stage" }],
        measures: [{ attributeId: "amount", fn: "sum" }],
      },
      ATTRIBUTES,
    ),
    "Sum of Amount by Closed and Stage",
  );
  assert.equal(aggregateTitle({ groupBy: [], measures: [{ fn: "count" }] }, ATTRIBUTES), "Count");
});

test("measureLabel names the measured field, or the attribute ref as written", () => {
  assert.equal(measureLabel({ attributeId: "amount", fn: "avg" }, ATTRIBUTES), "Average of Amount");
  assert.equal(measureLabel({ attributeId: "gone", fn: "max" }, ATTRIBUTES), "Max of gone");
});
