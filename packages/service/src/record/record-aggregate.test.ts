import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { z } from "zod";

import { callAgentTool } from "../agent-tools/call.ts";
import { findAgentTool } from "../agent-tools/registry.ts";
import { getObject } from "../object/objects.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { asKey } from "../testing/people.ts";
import { sessionClientFor } from "../testing/router-client.ts";
import {
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
  testKeyPrincipal,
} from "../testing/workspace.fixture.ts";

const FIXTURE = (S: string) => `
  CREATE TYPE ${S}.stage AS ENUM ('lead', 'won', 'lost');
  CREATE TABLE ${S}.companies (id int PRIMARY KEY, name text NOT NULL);
  CREATE TABLE ${S}.deals (
    id int PRIMARY KEY,
    title text NOT NULL,
    stage ${S}.stage,
    amount numeric(12, 2),
    closed_on date,
    company_id int REFERENCES ${S}.companies (id),
    tags text[]
  );
  INSERT INTO ${S}.companies VALUES (1, 'Acme'), (2, 'Globex');
  INSERT INTO ${S}.deals
  SELECT i, CASE WHEN i % 3 = 0 THEN 'Big ' || i ELSE 'Deal ' || i END,
    (ARRAY['lead', 'won', 'lost'])[1 + i % 3]::${S}.stage,
    (i % 5) * 100.5,
    date '2024-01-15' + i * 11,
    CASE WHEN i % 4 = 0 THEN NULL ELSE 1 + i % 2 END,
    ARRAY['x']
  FROM generate_series(1, 30) AS i;
`;

const groupsSchema = z.object({
  groups: z.array(z.record(z.string(), z.unknown())),
  object: z.string(),
  truncated: z.boolean(),
});

describe("records.aggregate", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let slugOf: (column: string) => string;

  const owner = () => sessionClientFor(fixture.owner.userId);

  const refused = async (input: JsonObject, message: RegExp) => {
    await assert.rejects(
      owner().records.aggregate({ object: "deals", workspace: fixture.owner.slug, ...input }),
      (error: Error) =>
        error instanceof ORPCError && error.code === "BAD_REQUEST" && message.test(error.message),
    );
  };

  const truth = async (sql: string) => {
    const rows = await fixture.customer.unsafe(sql);

    return rows.map((row) => z.record(z.string(), z.string().nullable()).parse(row));
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    const deals = await getObject(fixture.owner.workspace, "deals");
    slugOf = (column) => {
      const found = deals.fields.find((field) => field.sourceColumn === column);
      assert.ok(found, column);

      return found.slug;
    };
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("groups and measures what the filter matches, as the SQL does", async () => {
    const result = await owner().records.aggregate({
      filter: {
        conditions: [{ field: slugOf("title"), operator: "startsWith", value: "Deal" }],
        join: "and",
      },
      groupBy: [{ field: slugOf("stage") }],
      measures: [{ fn: "count" }, { field: slugOf("amount"), fn: "sum" }],
      object: "deals",
      workspace: fixture.owner.slug,
    });

    const expected = await truth(
      `SELECT stage::text AS s, count(*)::text AS n, sum(amount)::text AS total
       FROM ${fixture.S}.deals WHERE title ILIKE 'Deal%' GROUP BY stage ORDER BY stage`,
    );

    assert.deepEqual(
      result.groups,
      expected.map((row) => ({ keys: [row.s], values: [Number(row.n), Number(row.total)] })),
    );
    assert.equal(result.truncated, false);
  });

  test("a view's filter applies unless the call gives one; months bucket in the zone given", async () => {
    const { view } = await owner().views.create({
      config: {
        columns: [],
        filter: {
          conditions: [{ field: slugOf("stage"), operator: "eq", value: "won" }],
          join: "and",
        },
        rowHeight: "short",
        sorts: [],
      },
      name: "Won",
      object: "deals",
      type: "table",
      workspace: fixture.owner.slug,
    });

    const result = await owner().records.aggregate({
      groupBy: [{ field: slugOf("closed_on"), bucket: "quarter" }],
      object: "deals",
      sort: { by: "group", direction: "desc" },
      timeZone: "Europe/Berlin",
      viewId: view.id,
      workspace: fixture.owner.slug,
    });

    const expected = await truth(
      `SELECT date_trunc('quarter', closed_on)::date::text AS q, count(*)::text AS n
       FROM ${fixture.S}.deals WHERE stage = 'won' GROUP BY 1 ORDER BY 1 DESC`,
    );

    assert.deepEqual(
      result.groups,
      expected.map((row) => ({ keys: [row.q], values: [Number(row.n)] })),
    );
  });

  test("a calendar month narrows a saved OR view identically for records and totals", async () => {
    const workspace = fixture.owner.slug;
    const object = "deals";

    const { view } = await owner().views.create({
      config: {
        columns: [],
        filter: {
          conditions: [
            { field: slugOf("stage"), operator: "eq", value: "won" },
            { field: slugOf("stage"), operator: "eq", value: "lost" },
          ],
          join: "or",
        },
        rowHeight: "short",
        sorts: [],
      },
      name: "Closed",
      object,
      type: "table",
      workspace,
    });

    const selection = {
      dateRange: { field: slugOf("closed_on"), from: "2024-02-01", to: "2024-02-29" },
      object,
      viewId: view.id,
      workspace,
    };

    const page = await owner().records.list(selection);
    const result = await owner().records.aggregate(selection);
    assert.deepEqual(
      page.records.map((record) => record.id),
      ["2", "4"],
    );
    assert.deepEqual(result.groups, [{ keys: [], values: [2] }]);
  });

  test("agents can narrow a month by slug, and a range requires a real date field", async () => {
    const range = { from: "2024-02-01", to: "2024-02-29" };
    const tool = findAgentTool("records_aggregate");
    assert.ok(tool);

    const outcome = await callAgentTool(
      testKeyPrincipal(fixture.owner, "read"),
      tool,
      { dateRange: { ...range, field: slugOf("closed_on") }, object: "deals" },
      "https://dataembed.example.com",
    );

    assert.ok(outcome.kind === "ran", outcome.text);
    assert.deepEqual(groupsSchema.parse(JSON.parse(outcome.text)).groups, [{ count: 3 }]);
    await refused({ dateRange: { ...range, field: slugOf("amount") } }, /date or timestamp/u);
  });

  test("a reference grouping comes with its records' labels", async () => {
    const result = await owner().records.aggregate({
      groupBy: [{ field: slugOf("company_id") }],
      object: "deals",
      workspace: fixture.owner.slug,
    });

    assert.deepEqual(
      result.groups.map((group) => group.keys[0]),
      [1, 2, null],
    );
    const companies = await getObject(fixture.owner.workspace, "companies");
    assert.deepEqual(result.referenceLabels, {
      [companies.object.id]: { 1: "Acme", 2: "Globex" },
    });
  });

  test("refuses what can't be grouped or measured, saying why", async () => {
    await refused({ groupBy: [{ field: slugOf("tags") }] }, /can't be grouped by/u);
    await refused(
      { groupBy: [{ field: slugOf("title"), bucket: "month" }] },
      /isn't a date, so it can't be grouped by month/u,
    );
    await refused(
      { measures: [{ field: slugOf("title"), fn: "sum" }] },
      /sum takes a number field/u,
    );
    await refused({ groupBy: [{ field: "nope" }] }, /nope/u);
  });

  test("a read key's agent gets each group by slug, with its reference's label", async () => {
    const { token } = await insertTestKey(fixture.owner, "read", { name: "Analyst" });
    await asKey(token).records.aggregate({ object: "deals", workspace: fixture.owner.slug });
    const tool = findAgentTool("records_aggregate");
    assert.ok(tool);

    const outcome = await callAgentTool(
      testKeyPrincipal(fixture.owner, "read"),
      tool,
      {
        groupBy: [{ field: slugOf("company_id") }, { field: slugOf("stage") }],
        measures: [
          { fn: "count" },
          { field: slugOf("amount"), fn: "sum" },
          { field: slugOf("amount"), fn: "max" },
        ],
        object: "deals",
      },
      "https://crm.example.com",
    );

    assert.ok(outcome.kind === "ran", outcome.text);
    const presented = groupsSchema.parse(JSON.parse(outcome.text));
    const [first] = presented.groups;
    const company = slugOf("company_id");
    const amount = slugOf("amount");
    assert.deepEqual(Object.keys(first ?? {}), [
      company,
      slugOf("stage"),
      "count",
      `sum_${amount}`,
      `max_${amount}`,
    ]);
    assert.deepEqual(first?.[company], { id: "1", label: "Acme" });
    assert.equal(presented.object, "deals");
  });

  test("another workspace's object isn't found", async () => {
    const elsewhere = await createTestWorkspace("Elsewhere");

    try {
      await assert.rejects(
        sessionClientFor(elsewhere.userId).records.aggregate({
          object: "deals",
          workspace: elsewhere.slug,
        }),
        (error: Error) => error instanceof ORPCError && error.code === "NOT_FOUND",
      );
    } finally {
      await elsewhere.remove();
    }
  });
});
