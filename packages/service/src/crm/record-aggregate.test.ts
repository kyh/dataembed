// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { callAgentTool } from "../agent-tools/call";
import { findAgentTool } from "../agent-tools/registry";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { asKey } from "../testing/people";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import { closeTestPools, createTestWorkspace, insertTestKey } from "../testing/workspace-fixture";
import { getObject } from "./objects";

/**
 * `records.aggregate` through the router and as the `records_aggregate` tool: the source groups
 * and measures what the filter, search or view match (ground truth: hand-written SQL), reference
 * groupings come with their records' labels, and what can't be grouped or measured is refused.
 * The compiler's own cases are `datasource/postgres/aggregate.test.ts`'s.
 */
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

  const owner = () =>
    routerClientFor({
      kind: "session",
      session: fakeSession({ userId: fixture.owner.userId }),
    });

  /** An aggregate refused as BAD_REQUEST, with a message saying why. */
  const refused = async (input: JsonObject, message: RegExp) => {
    await assert.rejects(
      owner().records.aggregate({ object: "deals", workspace: fixture.owner.slug, ...input }),
      (error: Error) =>
        error instanceof ORPCError && error.code === "BAD_REQUEST" && message.test(error.message),
    );
  };

  /** Hand-written SQL's rows, every value as text. */
  const truth = async (sql: string) => {
    const rows = await fixture.customer.unsafe(sql);
    return rows.map((row) => z.record(z.string(), z.string().nullable()).parse({ ...row }));
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    const deals = await getObject(fixture.owner.workspace, "deals");
    slugOf = (column) => {
      const found = deals.attributes.find((attribute) => attribute.columnName === column);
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
        conditions: [{ attributeId: slugOf("title"), operator: "startsWith", value: "Deal" }],
        join: "and",
      },
      groupBy: [{ attributeId: slugOf("stage") }],
      measures: [{ fn: "count" }, { attributeId: slugOf("amount"), fn: "sum" }],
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
          conditions: [{ attributeId: slugOf("stage"), operator: "eq", value: "won" }],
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
      groupBy: [{ attributeId: slugOf("closed_on"), bucket: "quarter" }],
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

  test("a reference grouping comes with its records' labels", async () => {
    const result = await owner().records.aggregate({
      groupBy: [{ attributeId: slugOf("company_id") }],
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
    await refused({ groupBy: [{ attributeId: slugOf("tags") }] }, /can't be grouped by/u);
    await refused(
      { groupBy: [{ attributeId: slugOf("title"), bucket: "month" }] },
      /isn't a date, so it can't be grouped by month/u,
    );
    await refused(
      { measures: [{ attributeId: slugOf("title"), fn: "sum" }] },
      /sum takes a number field/u,
    );
    await refused({ groupBy: [{ attributeId: "nope" }] }, /nope/u);
  });

  test("a read key's agent gets each group by slug, with its reference's label", async () => {
    const { token } = await insertTestKey(fixture.owner, "read", { name: "Analyst" });
    await asKey(token).records.aggregate({ object: "deals", workspace: fixture.owner.slug });
    const tool = findAgentTool("records_aggregate");
    assert.ok(tool);
    const outcome = await callAgentTool(
      {
        key: {
          creatorId: fixture.owner.userId,
          creatorRole: "owner",
          expiresAt: null,
          id: randomUUID(),
          name: "Analyst",
          organizationId: fixture.owner.organizationId,
          scope: "read",
        },
        kind: "api_key",
      },
      tool,
      {
        groupBy: [{ attributeId: slugOf("company_id") }, { attributeId: slugOf("stage") }],
        measures: [
          { fn: "count" },
          { attributeId: slugOf("amount"), fn: "sum" },
          { attributeId: slugOf("amount"), fn: "max" },
        ],
        object: "deals",
      },
      "https://crm.example.com",
    );
    assert.ok(outcome.ok, outcome.ok ? "" : outcome.message);
    const presented = groupsSchema.parse(outcome.value);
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
        routerClientFor({
          kind: "session",
          session: fakeSession({ userId: elsewhere.userId }),
        }).records.aggregate({ object: "deals", workspace: elsewhere.slug }),
        (error: Error) => error instanceof ORPCError && error.code === "NOT_FOUND",
      );
    } finally {
      await elsewhere.remove();
    }
  });
});
