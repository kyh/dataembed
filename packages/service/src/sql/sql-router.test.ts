import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { Scope } from "@repo/contract/access";
import { runInOrder } from "@repo/contract/run-in-order";
import { sqlResultSchema } from "@repo/contract/sql/sql-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import { members, rateLimits } from "@repo/db/drizzle-schema-auth";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { callAgentTool } from "../agent-tools/call.ts";
import { LIST_TEXT_LIMIT, MAX_READ_RESULT_CHARS } from "../agent-tools/compact.ts";
import { findAgentTool } from "../agent-tools/registry.ts";
import { isORPCError } from "../error-status.ts";
import { RATE_LIMITS, rateLimitKey } from "../rate-limit.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  createTestWorkspace,
  testKeyPrincipal,
} from "../testing/workspace.fixture.ts";

const ROWS = 300;

const FIXTURE = (S: string) => `
  CREATE TABLE ${S}.deals (id int PRIMARY KEY, name text, notes text);
  INSERT INTO ${S}.deals SELECT g, 'Deal ' || g, repeat('x', 400) FROM generate_series(1, ${ROWS}) g;
  CREATE FUNCTION ${S}.make_table() RETURNS void LANGUAGE plpgsql
    AS $$ BEGIN EXECUTE 'CREATE TABLE ${S}.made (id int)'; END $$;
  CREATE FUNCTION ${S}.drop_deals() RETURNS void LANGUAGE plpgsql
    AS $$ BEGIN EXECUTE 'DROP TABLE ${S}.deals'; END $$;
  CREATE FUNCTION ${S}.blank_names() RETURNS void LANGUAGE plpgsql
    AS $$ BEGIN UPDATE ${S}.deals SET name = NULL; END $$;
`;

const countSchema = z.object({ n: z.number() });

const refusalOf = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    assert.ok(isORPCError(error), String(error));

    return error;
  }

  return assert.fail("it ran");
};

const sqlRefusal = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    assert.ok(isORPCError(error), String(error));
    assert.equal(error.code, "SQL_ERROR", error.message);
    assert.equal(error.defined, true);

    return { data: error.data, message: error.message };
  }

  return assert.fail("the query ran");
};

const presentedSchema = sqlResultSchema.extend({ note: z.string().optional() });

describe("sql.query", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let colleague: TestWorkspace;

  const keyWith = (scope: Scope) =>
    testKeyPrincipal(
      { userId: colleague.userId, workspaceId: fixture.owner.workspaceId },
      scope,
      "member",
    );

  const asTool = async (args: JsonObject) => {
    const tool = findAgentTool("sql_query");
    assert.ok(tool);

    return await callAgentTool(
      keyWith("read"),
      tool,
      { dataSource: fixture.dataSourceId, ...args },
      "https://crm.example.com",
    );
  };

  const countOf = async (sql: string) => {
    const [row] = await fixture.customer.unsafe(sql);

    return countSchema.parse(row).n;
  };

  const untouched = async () => {
    const { S } = fixture;
    assert.equal(
      await countOf(`SELECT count(*)::int AS n FROM ${S}.deals WHERE name IS NOT NULL`),
      ROWS,
    );
    assert.equal(
      await countOf(`SELECT count(*)::int AS n FROM pg_class WHERE relname IN ('made', 'copy')`),
      0,
    );
  };

  const explain = async (sql: string, analyze = false) =>
    await sessionClientFor(fixture.owner.userId).sql.explain({
      analyze,
      dataSource: fixture.dataSourceId,
      sql,
      workspace: fixture.owner.slug,
    });

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    colleague = await createTestWorkspace("Colleague");
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      role: "member",
      userId: colleague.userId,
      workspaceId: fixture.owner.workspaceId,
    });
  });

  after(async () => {
    await colleague.remove();
    await fixture.remove();
    await closeTestPools();
  });

  test("a member runs a read and gets its columns and rows as text", async () => {
    const result = await sessionClientFor(colleague.userId).sql.query({
      dataSource: fixture.dataSourceId,
      sql: `SELECT count(*) AS n, max(name) AS last FROM ${fixture.S}.deals`,
      workspace: fixture.owner.slug,
    });

    assert.deepEqual(result.columns, [
      { name: "n", type: "bigint" },
      { name: "last", type: "text" },
    ]);
    assert.deepEqual(result.rows, [[String(ROWS), "Deal 99"]]);
    assert.equal(result.truncated, false);
  });

  test("a key with the read scope does too, up to its limit", async () => {
    const result = await routerClientFor(keyWith("read")).sql.query({
      dataSource: fixture.dataSourceId,
      limit: 10,
      sql: `SELECT id FROM ${fixture.S}.deals ORDER BY id`,
      workspace: fixture.owner.slug,
    });

    assert.equal(result.rows.length, 10);
    assert.equal(result.truncated, true);
  });

  test("what the database refuses is SQL_ERROR, with its SQLSTATE, line and column", async () => {
    const client = sessionClientFor(colleague.userId);
    const input = { dataSource: fixture.dataSourceId, workspace: fixture.owner.slug };

    const unknown = await sqlRefusal(
      client.sql.query({ ...input, sql: `SELECT nope FROM ${fixture.S}.deals` }),
    );

    assert.deepEqual(unknown.data, { code: "42703", position: 8 });
    assert.match(unknown.message, /nope.*SQLSTATE 42703, at line 1, column 8/u);
    const unfinished = await sqlRefusal(client.sql.query({ ...input, sql: "SELECT 1 +" }));
    assert.deepEqual(unfinished.data, { code: "42601", position: 11 });
    assert.match(unfinished.message, /SQLSTATE 42601, at line 1, column 11/u);

    const write = await sqlRefusal(
      client.sql.query({ ...input, sql: `DELETE FROM ${fixture.S}.deals` }),
    );

    assert.deepEqual(write.data, { code: "25006", position: null });
    assert.match(write.message, /^Only queries that read run here: .*\(SQLSTATE 25006\)$/u);
    const typo = await sqlRefusal(client.sql.query({ ...input, sql: "SELEC 1" }));
    assert.match(
      typo.message,
      /^syntax error at or near "SELEC" \(SQLSTATE 42601, at line 1, column 1\)$/u,
    );

    const atEnd = await sqlRefusal(
      client.sql.query({ ...input, sql: `SELECT id FROM ${fixture.S}.deals\nWHERE` }),
    );

    assert.match(atEnd.message, /SQLSTATE 42601, at line 2, column 6\)$/u);

    const [row] = await fixture.customer.unsafe(
      `SELECT count(*)::int AS n FROM ${fixture.S}.deals`,
    );

    assert.equal(row?.n, ROWS);
  });

  test("a data source of another workspace isn't found", async () => {
    const elsewhere = await createTestWorkspace("Elsewhere");

    try {
      await assert.rejects(
        sessionClientFor(elsewhere.userId).sql.query({
          dataSource: fixture.dataSourceId,
          sql: "SELECT 1",
          workspace: elsewhere.slug,
        }),
        (error: Error) => error instanceof ORPCError && error.code === "NOT_FOUND",
      );
    } finally {
      await elsewhere.remove();
    }
  });

  test("as a tool, values are cut and rows left out to fit the read limit", async () => {
    const outcome = await asTool({
      limit: 1000,
      sql: `SELECT id, notes FROM ${fixture.S}.deals ORDER BY id`,
    });

    assert.ok(outcome.kind === "ran", outcome.text);
    assert.ok(outcome.text.length <= MAX_READ_RESULT_CHARS);
    const presented = presentedSchema.parse(JSON.parse(outcome.text));
    assert.ok(presented.rows.length > 0 && presented.rows.length < ROWS);
    assert.equal(presented.rows[0]?.[1]?.length, LIST_TEXT_LIMIT);
    assert.equal(presented.truncated, true);
    assert.ok(presented.note !== undefined && presented.note !== "");
  });

  test("a person past the limit is refused until the minute is up", async () => {
    const key = rateLimitKey(RATE_LIMITS.sqlQuery, { person: fixture.owner.userId });
    await db.insert(rateLimits).values({
      count: RATE_LIMITS.sqlQuery.max,
      id: randomUUID(),
      key,
      lastRequest: Date.now(),
    });

    try {
      await assert.rejects(
        sessionClientFor(fixture.owner.userId).sql.query({
          dataSource: fixture.dataSourceId,
          sql: "SELECT 1",
          workspace: fixture.owner.slug,
        }),
        (error: Error) => error instanceof ORPCError && error.code === "TOO_MANY_REQUESTS",
      );
    } finally {
      await db.delete(rateLimits).where(eq(rateLimits.key, key));
    }
  });

  test("as a tool, a refusal names the SQLSTATE, line and column", async () => {
    const outcome = await asTool({ sql: `SELECT nope FROM ${fixture.S}.deals` });
    assert.equal(outcome.kind, "failed");
    assert.match(outcome.text, /SQLSTATE 42703, at line 1, column 8/u);
  });

  test("there's no procedure that runs SQL that writes", () => {
    assert.equal("execute" in sessionClientFor(fixture.owner.userId).sql, false);
    assert.equal(findAgentTool("sql_execute"), undefined);
  });

  test("an owner's query that writes rows or changes the schema is refused, in a function too", async () => {
    const { S } = fixture;
    const client = sessionClientFor(fixture.owner.userId);

    const statements = [
      `DELETE FROM ${S}.deals`,
      `UPDATE ${S}.deals SET name = NULL`,
      `INSERT INTO ${S}.deals VALUES (1000, 'New', '')`,
      `CREATE TABLE ${S}.made (id int)`,
      `DROP TABLE ${S}.deals`,
      `TRUNCATE ${S}.deals`,
      `SELECT * INTO ${S}.copy FROM ${S}.deals`,
      `WITH gone AS (DELETE FROM ${S}.deals RETURNING id) SELECT count(*) FROM gone`,
      `SELECT ${S}.make_table()`,
      `SELECT ${S}.drop_deals()`,
      `SELECT ${S}.blank_names()`,
    ];

    await runInOrder(statements, async (sql) => {
      const refused = await sqlRefusal(
        client.sql.query({ dataSource: fixture.dataSourceId, sql, workspace: fixture.owner.slug }),
      );

      assert.match(refused.message, /SQLSTATE 25006/u, sql);
    });

    await untouched();
  });

  test("explain answers the plan's steps in order, with costs, rows and, analyzed, times", async () => {
    const plain = await explain(
      `SELECT d.name FROM ${fixture.S}.deals d JOIN ${fixture.S}.deals e ON e.id = d.id WHERE d.id > 50 ORDER BY d.name`,
    );

    assert.equal(plain.analyzed, false);
    assert.equal(plain.nodes[0]?.depth, 0);
    assert.ok(plain.nodes.length > 2);
    assert.ok(
      plain.nodes.every((node) => node.totalCost >= node.startupCost && node.actual === null),
    );
    assert.ok(plain.nodes.some((node) => node.relation === "deals d"));
    assert.equal(plain.executionMs, null);

    const analyzed = await explain(`SELECT count(*) FROM ${fixture.S}.deals`, true);
    assert.equal(analyzed.analyzed, true);
    assert.ok(analyzed.executionMs !== null);
    assert.equal(analyzed.nodes.at(-1)?.actual?.rows, ROWS);
  });

  test("explain plans a write without running it, and never analyzes one", async () => {
    const remove = `DELETE FROM ${fixture.S}.deals WHERE id > 10`;
    const plain = await explain(remove);
    assert.equal(plain.nodes[0]?.nodeType, "ModifyTable");

    const refused = await refusalOf(explain(remove, true));
    assert.equal(refused.code, "BAD_REQUEST");
    assert.match(refused.message, /only reads/u);
    const control = await refusalOf(explain("COMMIT"));
    assert.equal(control.code, "BAD_REQUEST");

    const typo = await refusalOf(explain("SELECT 1 +"));
    assert.equal(typo.code, "SQL_ERROR");
    assert.match(typo.message, /SQLSTATE 42601, at line 1, column 11/u);
    await untouched();
  });
});
