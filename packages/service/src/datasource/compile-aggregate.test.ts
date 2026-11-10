import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AggregateQuery, ObjectBinding } from "./source";
import { compileAggregate, readAggregate } from "./compile-aggregate";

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
  primaryKey: ["id"],
  schema: "crm",
  table: "deals",
};

const NOW = new Date("2024-03-09T12:00:00Z");

const query = (overrides: Partial<AggregateQuery> = {}): AggregateQuery => ({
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
});

const VALIDATION_ERROR = { code: "validation", name: "DataSourceError" };

const refused = (overrides: Partial<AggregateQuery>) =>
  assert.throws(() => compileAggregate(query(overrides)), VALIDATION_ERROR);

describe("compileAggregate", () => {
  test("without groupings, one row measures every matching row", () => {
    const compiled = compileAggregate(query());
    assert.equal(
      compiled.text,
      'SELECT (count(*))::text AS "m0" FROM "crm"."deals" LIMIT $1::text::int8',
    );
    assert.deepEqual(compiled.params, ["101"]);
  });

  test("groups by a column's value and orders by it, empty groups last", () => {
    const compiled = compileAggregate(
      query({
        groupBy: [{ bucket: null, column: "stage" }],
        measures: [{ fn: "count" }, { column: "amount", fn: "sum" }],
      }),
    );
    assert.equal(
      compiled.text,
      'SELECT ("stage")::text AS "g0", (count(*))::text AS "m0", (sum("amount"))::text AS "m1" FROM "crm"."deals" GROUP BY "stage" ORDER BY "stage" ASC NULLS LAST LIMIT $1::text::int8',
    );
  });

  test("a type without an ordering of its own groups and sorts by its text", () => {
    const compiled = compileAggregate(query({ groupBy: [{ bucket: null, column: "ip" }] }));
    assert.match(compiled.text, /GROUP BY "ip"::text ORDER BY "ip"::text ASC NULLS LAST/u);
  });

  test("sorting by the first measure keeps the groups' order for ties", () => {
    const compiled = compileAggregate(
      query({
        groupBy: [
          { bucket: null, column: "stage" },
          { bucket: null, column: "won" },
        ],
        sort: { by: "measure", direction: "desc" },
      }),
    );
    assert.match(
      compiled.text,
      /ORDER BY count\(\*\) DESC NULLS LAST, "stage" ASC NULLS LAST, "won" ASC NULLS LAST/u,
    );
  });

  test("buckets a date by its unit, a timestamptz in the query's zone, a timestamp as UTC wall time", () => {
    const date = compileAggregate(query({ groupBy: [{ bucket: "month", column: "due" }] }));
    assert.match(date.text, /GROUP BY date_trunc\('month', "due"::timestamp\)::date/u);
    assert.deepEqual(date.params, ["101"]);

    const zoned = compileAggregate(
      query({ groupBy: [{ bucket: "week", column: "closed_at" }], timeZone: "Europe/Berlin" }),
    );
    assert.equal(
      zoned.text,
      `SELECT (date_trunc('week', "closed_at" AT TIME ZONE $1::text)::date)::text AS "g0", (count(*))::text AS "m0" FROM "crm"."deals" GROUP BY date_trunc('week', "closed_at" AT TIME ZONE $1::text)::date ORDER BY date_trunc('week', "closed_at" AT TIME ZONE $1::text)::date ASC NULLS LAST LIMIT $2::text::int8`,
    );
    assert.deepEqual(zoned.params, ["Europe/Berlin", "101"]);

    const wall = compileAggregate(
      query({ groupBy: [{ bucket: "quarter", column: "local_at" }], timeZone: "Asia/Tokyo" }),
    );
    assert.match(
      wall.text,
      /date_trunc\('quarter', \("local_at" AT TIME ZONE 'UTC'\) AT TIME ZONE \$1::text\)::date/u,
    );
  });

  test("the filter and search run as a list's, sharing the bucket's zone", () => {
    const compiled = compileAggregate(
      query({
        filter: {
          conditions: [{ column: "due", operator: "eq", value: "2024-03-01" }],
          join: "and",
        },
        groupBy: [{ bucket: "day", column: "closed_at" }],
        search: { columns: ["title"], text: "acme" },
        timeZone: "America/New_York",
      }),
    );
    assert.match(
      compiled.text,
      / WHERE \("due" >= \$1::text::date AND "due" < \$1::text::date \+ 1\) AND "title"::text ILIKE \$2::text ESCAPE '!' GROUP BY date_trunc\('day', "closed_at" AT TIME ZONE \$3::text\)/u,
    );
    assert.deepEqual(compiled.params, ["2024-03-01", "%acme%", "America/New_York", "101"]);
  });

  test("an average is a float, a least or most keeps the column's type", () => {
    const compiled = compileAggregate(
      query({
        measures: [
          { column: "score", fn: "avg" },
          { column: "due", fn: "min" },
          { column: "closed_at", fn: "max" },
        ],
      }),
    );
    assert.match(
      compiled.text,
      /\(avg\("score"\)::float8\)::text AS "m0", \(min\("due"\)\)::text AS "m1", \(max\("closed_at"\)\)::text AS "m2"/u,
    );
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
