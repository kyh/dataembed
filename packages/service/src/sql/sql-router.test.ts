import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { Scope } from "@repo/contract/access";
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
`;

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
});
