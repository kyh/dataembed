/**
 * The Postgres reader's aggregates against a real database, in a throwaway schema of the customer
 * database (TEST_DATASOURCE_URL, else TEST_POSTGRES_URL); skipped without TEST_POSTGRES_URL.
 * Every expectation comes from hand-written SQL run directly, never from the compiler under test.
 */
import "../../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { AggregateKey, AggregateValue } from "@repo/contract/record/aggregate-schema";
import postgres from "postgres";
import { z } from "zod";

import { customerDatabaseUrl, customerEndpoint } from "../../testing/customer-database";
import { dbSuiteSkip } from "../../testing/db-suite";
import type { AggregateQuery, AggregateRow, ObjectBinding } from "../source";
import { createExternalSource } from "./open";
import { closeExternalPools } from "./pool-cache";
import { postgresTypeMap } from "./type-map";

const schema = `agg_it_${randomBytes(4).toString("hex")}`;
const S = `"${schema}"`;

const FIXTURE = `
CREATE TYPE ${S}.stage AS ENUM ('lead', 'won', 'lost');
CREATE TABLE ${S}.deals (
  id int PRIMARY KEY,
  title text NOT NULL,
  stage ${S}.stage,
  amount numeric,
  score int,
  huge numeric,
  due date,
  closed_at timestamptz,
  local_at timestamp,
  tags text[]
);
INSERT INTO ${S}.deals
SELECT
  i,
  CASE WHEN i % 4 = 0 THEN 'Acme ' || i ELSE 'Deal ' || i END,
  CASE WHEN i % 7 = 0 THEN NULL ELSE (ARRAY['lead', 'won', 'lost'])[1 + i % 3]::${S}.stage END,
  CASE WHEN i % 5 = 0 THEN NULL ELSE (i % 6) * 125.25 END,
  CASE WHEN i % 6 = 0 THEN NULL ELSE i % 9 END,
  12345678901234567890.5,
  date '2024-01-29' + i * 3,
  CASE WHEN i % 8 = 0 THEN NULL ELSE timestamptz '2024-03-31 08:00:00+00' + i * interval '41 minutes' * 9 END,
  timestamp '2024-03-31 20:00:00' + i * interval '6 hours',
  ARRAY['x']
FROM generate_series(1, 40) AS i;
`;

/**
 * A text from the database as the reader reads a measure: the number it is when that number
 * writes back as the same digits, else the text.
 */
const numberOf = (text: string | null): AggregateValue => {
  if (text === null) {
    return null;
  }
  const value = Number(text);
  const digits = text.includes(".") ? text.replace(/\.?0+$/u, "") : text;
  return Number.isFinite(value) && String(value) === digits ? value : text;
};

const textSchema = z.string().nullable();

describe("aggregates (integration)", { skip: dbSuiteSkip }, () => {
  const admin = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
  const { password, ...endpoint } = customerEndpoint();
  const source = createExternalSource(
    {
      ...endpoint,
      accessMode: "read_write",
      ca: null,
      cacheKey: `test:${randomUUID()}`,
      maxConnections: 2,
      password: () => password,
      sslMode: "disable",
      statementTimeoutMs: 5000,
    },
    { allowPrivateHosts: true },
  );
  const deals: ObjectBinding = {
    columns: [
      { isArray: false, name: "id", sourceType: "int4" },
      { isArray: false, name: "title", sourceType: "text" },
      { isArray: false, name: "stage", sourceType: `"${schema}"."stage"` },
      { isArray: false, name: "amount", sourceType: "numeric" },
      { isArray: false, name: "score", sourceType: "int4" },
      { isArray: false, name: "huge", sourceType: "numeric" },
      { isArray: false, name: "due", sourceType: "date" },
      { isArray: false, name: "closed_at", sourceType: "timestamptz" },
      { isArray: false, name: "local_at", sourceType: "timestamp" },
      { isArray: true, name: "tags", sourceType: "text" },
    ].map((column) => postgresTypeMap.bindColumn(column)),
    primaryKey: ["id"],
    schema,
    table: "deals",
  };

  const aggregate = (overrides: Partial<AggregateQuery>) =>
    source.reader.aggregate({
      filter: null,
      groupBy: [],
      limit: 100,
      measures: [{ fn: "count" }],
      now: new Date(),
      object: deals,
      search: null,
      sort: { by: "group", direction: "asc" },
      timeZone: "UTC",
      ...overrides,
    });

  /** Hand-written SQL's rows as groups: `k0…` keys as text, `m0…` measures as text. */
  const truth = async (
    sql: string,
    keys: number,
    readKey: (text: string) => AggregateKey = (text) => text,
  ): Promise<AggregateRow[]> => {
    const rows = await admin.unsafe(sql);
    return rows.map((row) => {
      const textAt = (name: string) => textSchema.parse(row[name] ?? null);
      const measures = Object.keys(row).filter((name) => name.startsWith("m"));
      return {
        keys: Array.from({ length: keys }, (_, index) => {
          const text = textAt(`k${index}`);
          return text === null ? null : readKey(text);
        }),
        values: measures.map((name) => numberOf(textAt(name))),
      };
    });
  };

  before(async () => {
    await admin.unsafe(`CREATE SCHEMA ${S}`);
    await admin.unsafe(FIXTURE);
  });

  after(async () => {
    await admin.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await admin.end();
    await closeExternalPools();
  });

  test("counts, sums, averages and extremes by a column match the SQL", async () => {
    const result = await aggregate({
      groupBy: [{ bucket: null, column: "stage" }],
      measures: [
        { fn: "count" },
        { column: "amount", fn: "sum" },
        { column: "score", fn: "avg" },
        { column: "amount", fn: "min" },
        { column: "score", fn: "max" },
      ],
    });
    const expected = await truth(
      `SELECT stage::text AS k0, count(*)::text AS m0, sum(amount)::text AS m1,
         avg(score)::float8::text AS m2, min(amount)::text AS m3, max(score)::text AS m4
       FROM ${S}.deals GROUP BY stage ORDER BY stage NULLS LAST`,
      1,
    );
    assert.deepEqual(result, { rows: expected, truncated: false });
    assert.equal(result.rows.at(-1)?.keys[0], null);
  });

  test("month buckets follow the query's zone", async () => {
    const counts = new Set<string>();
    for (const timeZone of ["UTC", "Pacific/Auckland", "America/Los_Angeles"]) {
      const result = await aggregate({
        groupBy: [{ bucket: "month", column: "closed_at" }],
        measures: [{ fn: "count" }, { column: "closed_at", fn: "min" }],
        timeZone,
      });
      const expected = await truth(
        `SELECT date_trunc('month', closed_at AT TIME ZONE '${timeZone}')::date::text AS k0,
           count(*)::text AS m0,
           to_char(min(closed_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS m1
         FROM ${S}.deals GROUP BY 1 ORDER BY 1 NULLS LAST`,
        1,
      );
      assert.deepEqual(result.rows, expected, timeZone);
      counts.add(JSON.stringify(result.rows.map((row) => row.values[0])));
    }
    assert.equal(counts.size, 3, "each zone splits the months differently");
  });

  test("a timestamp without zone is UTC wall time; dates bucket as themselves", async () => {
    const wall = await aggregate({
      groupBy: [{ bucket: "day", column: "local_at" }],
      timeZone: "Asia/Tokyo",
    });
    assert.deepEqual(
      wall.rows,
      await truth(
        `SELECT date_trunc('day', (local_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tokyo')::date::text AS k0,
           count(*)::text AS m0
         FROM ${S}.deals GROUP BY 1 ORDER BY 1`,
        1,
      ),
    );
    const weeks = await aggregate({
      groupBy: [{ bucket: "week", column: "due" }],
      timeZone: "Pacific/Auckland",
    });
    assert.deepEqual(
      weeks.rows,
      await truth(
        `SELECT date_trunc('week', due)::date::text AS k0, count(*)::text AS m0
         FROM ${S}.deals GROUP BY 1 ORDER BY 1`,
        1,
      ),
    );
  });

  test("the filter and search narrow the rows before they are grouped", async () => {
    const result = await aggregate({
      filter: {
        conditions: [
          { column: "stage", operator: "ne", value: "lost" },
          { column: "score", operator: "gte", value: "2" },
        ],
        join: "and",
      },
      groupBy: [
        { bucket: null, column: "stage" },
        { bucket: "quarter", column: "due" },
      ],
      measures: [{ fn: "count" }, { column: "amount", fn: "sum" }],
      search: { columns: ["title"], text: "acme" },
    });
    const expected = await truth(
      `SELECT stage::text AS k0, date_trunc('quarter', due)::date::text AS k1,
         count(*)::text AS m0, sum(amount)::text AS m1
       FROM ${S}.deals
       WHERE stage IS DISTINCT FROM 'lost' AND score >= 2 AND title ILIKE '%acme%'
       GROUP BY stage, date_trunc('quarter', due)
       ORDER BY stage NULLS LAST, date_trunc('quarter', due) NULLS LAST`,
      2,
    );
    assert.ok(expected.length > 1);
    assert.deepEqual(result.rows, expected);
  });

  test("sorted by the first measure, the biggest groups come first, past the limit truncated", async () => {
    const result = await aggregate({
      groupBy: [{ bucket: null, column: "score" }],
      limit: 3,
      sort: { by: "measure", direction: "desc" },
    });
    const expected = await truth(
      `SELECT score::text AS k0, count(*)::text AS m0
       FROM ${S}.deals GROUP BY score ORDER BY count(*) DESC, score NULLS LAST LIMIT 3`,
      1,
      Number,
    );
    assert.deepEqual(result, { rows: expected, truncated: true });
  });

  test("without groupings, one group; a sum too big for a number stays text", async () => {
    const result = await aggregate({
      measures: [{ fn: "count" }, { column: "huge", fn: "sum" }],
    });
    const [row] = await admin.unsafe(`SELECT sum(huge)::text AS s FROM ${S}.deals`);
    assert.deepEqual(result, {
      rows: [{ keys: [], values: [40, String(row?.s)] }],
      truncated: false,
    });
  });

  test("an empty match is one group of nothing, or no groups", async () => {
    const filter = {
      conditions: [{ column: "title", operator: "eq" as const, value: "nobody" }],
      join: "and" as const,
    };
    const all = await aggregate({
      filter,
      measures: [{ fn: "count" }, { column: "amount", fn: "sum" }],
    });
    assert.deepEqual(all.rows, [{ keys: [], values: [0, null] }]);
    const grouped = await aggregate({ filter, groupBy: [{ bucket: null, column: "stage" }] });
    assert.deepEqual(grouped, { rows: [], truncated: false });
  });
});
