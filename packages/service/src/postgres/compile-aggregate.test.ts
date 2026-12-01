import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { compileAggregate, readAggregate } from "./compile-aggregate.ts";
import type { AggregateQuery, ObjectBinding } from "./source.ts";

const deals: ObjectBinding = {
  columns: [
    { column: "id", isArray: false, kind: "number", sourceType: "int8" },
    { column: "title", isArray: false, kind: "text", sourceType: "text" },
    { column: "amount", isArray: false, kind: "number", sourceType: "numeric" },
    { column: "score", isArray: false, kind: "number", sourceType: "int4" },
    { column: "won", isArray: false, kind: "boolean", sourceType: "bool" },
    { column: "due", isArray: false, kind: "date", sourceType: "date" },
    { column: "closed_at", isArray: false, kind: "timestamp", sourceType: "timestamptz" },
    { column: "local_at", isArray: false, kind: "timestamp", sourceType: "timestamp" },
    { column: "stage", isArray: false, kind: "enum", sourceType: '"crm"."stage"' },
    { column: "ip", isArray: false, kind: "other", sourceType: "inet" },
    { column: "tags", isArray: true, kind: "text", sourceType: "text" },
    { column: "meta", isArray: false, kind: "json", sourceType: "jsonb" },
  ],
  keyColumns: ["id"],
  schema: "crm",
  table: "deals",
};

const NOW = new Date("2024-03-09T12:00:00Z");

const query = (overrides: Partial<AggregateQuery> = {}) =>
  ({
    filter: null,
    groupBy: [],
    limit: 100,
    measures: [{ fn: "count" }],
    now: NOW,
    object: deals,
    search: null,
    sort: { by: "group", direction: "asc" },
    timeZone: "UTC",
    ...overrides,
  }) satisfies AggregateQuery;

const VALIDATION_ERROR = { code: "validation", name: "DataSourceError" };

const refused = (overrides: Partial<AggregateQuery>) => {
  assert.throws(() => compileAggregate(query(overrides)), VALIDATION_ERROR);
};

describe("compileAggregate", () => {
  test("a type without an ordering of its own groups and sorts by its text", () => {
    const compiled = compileAggregate(query({ groupBy: [{ bucket: null, column: "ip" }] }));
    assert.match(compiled.text, /GROUP BY "ip"::text ORDER BY "ip"::text ASC NULLS LAST/u);
  });

  test("refuses what can't be grouped or measured", () => {
    refused({ groupBy: [{ bucket: null, column: "tags" }] });
    refused({ groupBy: [{ bucket: null, column: "meta" }] });
    refused({ groupBy: [{ bucket: "month", column: "title" }] });
    refused({ groupBy: [{ bucket: null, column: "nope" }] });
    refused({ measures: [{ column: "title", fn: "sum" }] });
    refused({ measures: [{ column: "due", fn: "avg" }] });
    refused({ measures: [{ column: "won", fn: "max" }] });
    refused({ measures: [{ column: "tags", fn: "min" }] });
    refused({ measures: [] });
    refused({ limit: 0 });
    refused({ limit: 501 });
    refused({ timeZone: "Mars/Olympus" });
    refused({
      groupBy: [
        { bucket: null, column: "stage" },
        { bucket: null, column: "won" },
        { bucket: null, column: "title" },
      ],
    });
  });
});

describe("readAggregate", () => {
  test("reads keys and measures as their columns' values, at most limit groups", () => {
    const compiled = compileAggregate(
      query({
        groupBy: [
          { bucket: null, column: "won" },
          { bucket: "month", column: "closed_at" },
        ],
        limit: 2,
        measures: [
          { fn: "count" },
          { column: "amount", fn: "sum" },
          { column: "closed_at", fn: "max" },
        ],
      }),
    );

    const result = readAggregate(compiled, [
      { g0: "true", g1: "2024-03-01", m0: "2", m1: "1500.50", m2: "2024-03-09 10:00:00+00" },
      { g0: null, g1: null, m0: "1", m1: "12345678901234567890.5", m2: null },
      { g0: "false", g1: "2024-04-01", m0: "1", m1: null, m2: null },
    ]);

    assert.deepEqual(result, {
      rows: [
        { keys: [true, "2024-03-01"], values: [2, 1500.5, "2024-03-09T10:00:00Z"] },
        { keys: [null, null], values: [1, "12345678901234567890.5", null] },
      ],
      truncated: true,
    });
  });
});
