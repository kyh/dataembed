import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { sqlExecuteErrorData, sqlExecuteResultSchema } from "@repo/contract/sql/sql-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, dataSources } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { agentPrincipal } from "../testing/agent-sessions.ts";
import { answerOnceApproved, heldAs } from "../testing/approvals.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { addMember, closeTestPools, testKeyPrincipal } from "../testing/workspace.fixture.ts";
import { MAX_SCRIPT_STATEMENTS } from "./sql.ts";

const countSchema = z.object({ n: z.number() });

const FIXTURE = (S: string) => `
  CREATE TABLE ${S}.deals (id int PRIMARY KEY, name text NOT NULL, amount int);
  INSERT INTO ${S}.deals SELECT g, 'Deal ' || g, g * 10 FROM generate_series(1, 20) g;
`;

const refusalOf = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    assert.ok(error instanceof ORPCError, String(error));

    return error;
  }

  return assert.fail("it ran");
};

describe("sql.execute", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let memberId = "";

  const workspace = () => fixture.owner.slug;
  const owner = () => sessionClientFor(fixture.owner.userId);

  const run = async (client: ReturnType<typeof sessionClientFor>, sql: string) =>
    await client.sql.execute({ dataSource: fixture.dataSourceId, sql, workspace: workspace() });

  const countWhere = async (where: string) => {
    const [row] = await fixture.customer.unsafe(
      `SELECT count(*)::int AS n FROM ${fixture.S}.deals WHERE ${where}`,
    );

    return countSchema.parse(row).n;
  };

  const setAccess = (accessMode: AccessMode) =>
    db.update(dataSources).set({ accessMode }).where(eq(dataSources.id, fixture.dataSourceId));

  const entriesOf = () =>
    db
      .select({ payload: activity.payload, userId: activity.userId })
      .from(activity)
      .where(
        and(eq(activity.workspaceId, fixture.owner.workspaceId), eq(activity.kind, "sql_executed")),
      );

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    memberId = await addMember(fixture.owner.workspaceId, "member", "Mia");
  });

  after(async () => {
    await db.delete(users).where(eq(users.id, memberId));
    await fixture.remove();
    await closeTestPools();
  });

  test("a member's script runs in one transaction, answering each command and its rows", async () => {
    const result = await run(
      sessionClientFor(memberId),
      `UPDATE ${fixture.S}.deals SET amount = 0 WHERE id <= 3;\n` +
        `INSERT INTO ${fixture.S}.deals VALUES (100, 'New', 1) RETURNING id, name;`,
    );

    assert.deepEqual(
      result.statements.map(({ command, rowCount, rows }) => ({ command, rowCount, rows })),
      [
        { command: "UPDATE", rowCount: 3, rows: [] },
        { command: "INSERT", rowCount: 1, rows: [["100", "New"]] },
      ],
    );

    assert.deepEqual(result.statements[1]?.columns, [
      { name: "id", type: "integer" },
      { name: "name", type: "text" },
    ]);

    assert.equal(await countWhere("amount = 0"), 3);
    assert.equal(result.activityIds.length, 1);
  });

  test("its one activity entry names the SQL, the rows and the source, and offers no undo", async () => {
    const page = await sessionClientFor(memberId).activity.list({
      kinds: ["sql_executed"],
      workspace: workspace(),
    });

    const [entry] = page.entries;
    assert.ok(entry?.kind === "sql_executed");
    assert.match(entry.sql, /^UPDATE .*SET amount = 0/u);
    assert.deepEqual(entry.statements, [
      { command: "UPDATE", rowCount: 3 },
      { command: "INSERT", rowCount: 1 },
    ]);
    assert.equal(entry.dataSource.id, fixture.dataSourceId);
    assert.deepEqual([entry.actor.kind, entry.actor.id], ["user", memberId]);
    assert.equal(entry.undo.state, "refused");
  });

  test("a failed statement rolls the lot back and says which it was, where", async () => {
    const logged = await entriesOf();

    const error = await refusalOf(
      run(
        owner(),
        `DELETE FROM ${fixture.S}.deals WHERE id = 1;\nUPDATE ${fixture.S}.deals SET nope = 1;`,
      ),
    );

    assert.equal(error.code, "SQL_ERROR");
    const data = sqlExecuteErrorData.parse(error.data);
    assert.equal(data.statement, 1);
    assert.equal(data.code, "42703");
    assert.match(error.message, /^Statement 2 of 2 failed, so nothing ran: .*nope/u);
    assert.match(error.message, /line 2, column/u);
    assert.equal(await countWhere("id = 1"), 1);
    const since = await entriesOf();
    assert.equal(since.length, logged.length);
  });

  test("a NOT NULL refusal at the second statement keeps the first's change out too", async () => {
    const error = await refusalOf(
      run(
        owner(),
        `UPDATE ${fixture.S}.deals SET amount = -1 WHERE id = 5; UPDATE ${fixture.S}.deals SET name = NULL WHERE id = 6`,
      ),
    );

    assert.equal(sqlExecuteErrorData.parse(error.data).code, "23502");
    assert.equal(await countWhere("amount = -1"), 0);
  });

  test("DDL never runs, for anyone, and a script holding it runs none of its statements", async () => {
    const statements = [
      `CREATE TABLE ${fixture.S}.notes (id int)`,
      `ALTER TABLE ${fixture.S}.deals ADD COLUMN note text`,
      `DROP TABLE ${fixture.S}.deals`,
      `TRUNCATE ${fixture.S}.deals`,
      `SELECT * INTO ${fixture.S}.deals_copy FROM ${fixture.S}.deals`,
      `WITH d AS (SELECT * FROM ${fixture.S}.deals) SELECT * INTO ${fixture.S}.deals_copy FROM d`,
      `(SELECT * INTO ${fixture.S}.deals_copy FROM ${fixture.S}.deals)`,
      `GRANT SELECT ON ${fixture.S}.deals TO PUBLIC`,
    ];

    await runInOrder(statements, async (statement) => {
      const refused = await refusalOf(run(owner(), statement));
      assert.equal(refused.code, "BAD_REQUEST", statement);
      assert.match(refused.message, /never changes a schema/u, statement);
    });

    const mixed = await refusalOf(
      run(owner(), `DELETE FROM ${fixture.S}.deals WHERE id = 3; DROP TABLE ${fixture.S}.deals`),
    );

    assert.equal(mixed.code, "BAD_REQUEST");
    assert.equal(await countWhere("id = 3"), 1);
    assert.equal(await countWhere("true"), 21);
  });

  test("a statement that reads as rows but changes the catalog rolls the run back", async () => {
    const { S } = fixture;
    await fixture.customer.unsafe(
      `CREATE FUNCTION ${S}.make_table() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
         AS $$ BEGIN EXECUTE 'CREATE TABLE ${S}.made (id int)'; END $$;
       CREATE FUNCTION ${S}.make_in_block() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
         AS $$ BEGIN
           BEGIN EXECUTE 'CREATE TABLE ${S}.made (id int)'; EXCEPTION WHEN others THEN NULL; END;
         END $$;
       CREATE FUNCTION ${S}.comment_on() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
         AS $$ BEGIN EXECUTE 'COMMENT ON TABLE ${S}.deals IS ''changed'''; END $$`,
    );

    const statements = [
      `DELETE FROM ${S}.deals WHERE id = 4; SELECT ${S}.make_table()`,
      `DELETE FROM ${S}.deals WHERE id = 4; SELECT ${S}.make_in_block()`,
      `DELETE FROM ${S}.deals WHERE id = 4; SELECT ${S}.comment_on()`,
    ];

    await runInOrder(statements, async (statement) => {
      const refused = await refusalOf(run(owner(), statement));
      assert.match(refused.message, /never changes a schema/u, statement);
    });

    const intoTable = await refusalOf(
      run(owner(), `WITH d AS (SELECT * FROM ${S}.deals) ((SELECT * INTO ${S}.made FROM d))`),
    );

    assert.match(intoTable.message, /permission denied for schema/u, "the role is the boundary");

    const [made] = await fixture.customer.unsafe(
      `SELECT count(*)::int AS n FROM pg_class WHERE relname = 'made'`,
    );

    assert.equal(countSchema.parse(made).n, 0);

    const [comment] = await fixture.customer.unsafe(
      `SELECT count(*)::int AS n FROM pg_description WHERE description = 'changed'`,
    );

    assert.equal(countSchema.parse(comment).n, 0);
    assert.equal(await countWhere("id = 4"), 1);
  });

  test("a read-only source refuses every write; transaction control is refused", async () => {
    await setAccess("read_only");

    try {
      const refused = await refusalOf(run(owner(), `DELETE FROM ${fixture.S}.deals`));
      assert.equal(refused.code, "FORBIDDEN");
      assert.match(refused.message, /is read-only/u);
    } finally {
      await setAccess("read_write");
    }

    const long = await refusalOf(run(owner(), "SELECT 1;".repeat(MAX_SCRIPT_STATEMENTS + 1)));
    assert.equal(long.code, "BAD_REQUEST");

    const control = await refusalOf(run(owner(), `BEGIN; DELETE FROM ${fixture.S}.deals; COMMIT`));
    assert.equal(control.code, "BAD_REQUEST");
    assert.equal(await countWhere("true"), 21);
  });

  test("a read key is refused; an agent's run waits for an admin, then runs as it", async () => {
    const reader = routerClientFor(
      testKeyPrincipal(
        { workspaceId: fixture.owner.workspaceId, userId: memberId },
        "read",
        "member",
      ),
    );

    const refused = await refusalOf(run(reader, `DELETE FROM ${fixture.S}.deals WHERE id = 2`));
    assert.equal(refused.code, "FORBIDDEN");

    const copilot = await agentPrincipal(fixture.owner.workspaceId, memberId, "member");
    const sql = `UPDATE ${fixture.S}.deals SET name = 'Agreed' WHERE id = 2`;
    const held = await heldAs(run(routerClientFor(copilot), sql));
    assert.match(held.summary, /sql/iu);
    assert.equal(await countWhere("name = 'Agreed'"), 0);

    const answer = sqlExecuteResultSchema.parse(
      await answerOnceApproved(
        routerClientFor(copilot),
        owner(),
        workspace(),
        run(routerClientFor(copilot), sql),
      ),
    );

    assert.equal(answer.statements[0]?.rowCount, 1);
    assert.equal(await countWhere("name = 'Agreed'"), 1);

    const byCopilot = await db.query.activity.findMany({
      where: { agentSessionId: copilot.agentSessionId, kind: "sql_executed" },
    });

    assert.equal(byCopilot.length, 1);
  });

  const explain = async (
    client: ReturnType<typeof sessionClientFor>,
    sql: string,
    analyze = false,
  ) =>
    await client.sql.explain({
      analyze,
      dataSource: fixture.dataSourceId,
      sql,
      workspace: workspace(),
    });

  test("explain answers the plan's steps in order, with costs, rows and, analyzed, times", async () => {
    const plain = await explain(
      sessionClientFor(memberId),
      `SELECT d.name FROM ${fixture.S}.deals d JOIN ${fixture.S}.deals e ON e.id = d.id WHERE d.amount > 50 ORDER BY d.name`,
    );

    assert.equal(plain.analyzed, false);
    assert.equal(plain.nodes[0]?.depth, 0);
    assert.ok(plain.nodes.length > 2);
    assert.ok(
      plain.nodes.every((node) => node.totalCost >= node.startupCost && node.actual === null),
    );
    assert.ok(plain.nodes.some((node) => node.relation === "deals d"));
    assert.ok(plain.nodes.some((node) => node.details.some(({ name }) => name === "Filter")));
    assert.equal(plain.executionMs, null);

    const analyzed = await explain(owner(), `SELECT count(*) FROM ${fixture.S}.deals`, true);
    assert.equal(analyzed.analyzed, true);
    assert.ok(analyzed.executionMs !== null);
    assert.equal(analyzed.nodes.at(-1)?.actual?.rows, 21);
  });

  test("explain analyze of a write runs it in a transaction that rolls back, for writers alone", async () => {
    const remove = `DELETE FROM ${fixture.S}.deals WHERE id > 10`;
    const analyzed = await explain(owner(), remove, true);
    assert.equal(analyzed.nodes[0]?.nodeType, "ModifyTable");
    assert.equal(await countWhere("id > 10"), 11);

    const reader = routerClientFor(
      testKeyPrincipal(
        { workspaceId: fixture.owner.workspaceId, userId: memberId },
        "read",
        "member",
      ),
    );

    const plain = await explain(reader, remove);
    assert.ok(plain.nodes.length > 1);
    const refused = await refusalOf(explain(reader, remove, true));
    assert.equal(refused.code, "FORBIDDEN");

    const typo = await refusalOf(explain(owner(), "SELECT 1 +"));
    assert.equal(typo.code, "SQL_ERROR");
    assert.match(typo.message, /SQLSTATE 42601, at line 1, column 11/u);
  });
});
