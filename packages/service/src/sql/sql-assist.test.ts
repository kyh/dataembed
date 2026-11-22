import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import { db } from "@repo/db/drizzle-client";

import { aiUsage } from "../ai/usage";
import { AGENT_UNAVAILABLE_MESSAGE } from "../agent/availability";
import { budgetSpent, sessionContext } from "../agent/eve-agent";
import type { AgentRuntime } from "../agent/runtime";
import { fakeEveRuntime } from "../testing/agent-sessions";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import { eveAuthOf, replyLines } from "../testing/fake-agent-platform";
import { closeTestPools } from "../testing/workspace.fixture";
import { setPluginEnabled } from "../plugin/runtime";
import { answerSql, assistSql, SQL_ASSIST_BUDGET_CENTS } from "./sql-assist";

const FIXTURE = (S: string) => `CREATE TABLE ${S}.deals (id int PRIMARY KEY, name text);`;

describe("answerSql", () => {
  test("takes off a fence the model was told to leave out, keeping a completion's leading space", () => {
    assert.equal(answerSql("```sql\nSELECT 1\n```", "edit"), "SELECT 1");
    assert.equal(answerSql("  SELECT 2  \n", "fix"), "SELECT 2");
    assert.equal(answerSql(" FROM deals\n", "complete"), " FROM deals");
  });
});

describe("sql.assist", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;
  let afterResponse: () => Promise<void>;

  const ask = (instruction = "only the first ten") =>
    assistSql(runtime, fixture.owner.workspace, {
      dataSource: fixture.dataSourceId,
      task: { instruction, kind: "edit", sql: `SELECT * FROM ${fixture.S}.deals` },
    });

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  beforeEach(() => {
    ({ afterResponse, platform: fake, runtime } = fakeEveRuntime());
    fake.respond((_message, turnId) =>
      replyLines("```sql\nSELECT * FROM deals LIMIT 10\n```", turnId),
    );
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("an edit is a short session of the agent with no tools, answering the SQL alone", async () => {
    const { sql } = await ask();
    assert.equal(sql, "SELECT * FROM deals LIMIT 10");

    const row = await db.query.agentSession.findFirst({
      orderBy: { createdAt: "desc" },
      where: { kind: "sql", organizationId: fixture.owner.organizationId },
    });

    assert.ok(row?.eveSessionId);
    assert.equal(row.budgetCents, SQL_ASSIST_BUDGET_CENTS);
    assert.equal(row.title, "Edit SQL");
    const session = fake.session(row.eveSessionId);
    const [sent] = session.sent;
    assert.match(sent?.text ?? "", /deals \((?:id, name|name, id)\)/u);
    assert.match(sent?.text ?? "", /What to change: only the first ten/u);

    const context = await sessionContext(eveAuthOf(session.caller));
    assert.match(context, /SQL console/u);
    assert.doesNotMatch(context, /activity_list/u);

    await afterResponse();
    const ended = await db.query.agentSession.findFirst({ where: { id: row.id } });
    assert.equal(ended?.status, "ended");
    assert.equal(fake.session(row.eveSessionId).ended, true);
  });

  test("its spend is the workspace's AI use, under its own kind, and its budget stops it", async () => {
    await ask();

    const row = await db.query.agentSession.findFirst({
      orderBy: { createdAt: "desc" },
      where: { kind: "sql", organizationId: fixture.owner.organizationId },
    });

    assert.ok(row?.eveSessionId);
    const auth = eveAuthOf(fake.session(row.eveSessionId).caller);
    assert.equal(await budgetSpent(auth, 0.1), false);
    assert.equal(await budgetSpent(auth, SQL_ASSIST_BUDGET_CENTS / 100), true);

    const usage = await aiUsage(fixture.owner.workspace);
    assert.ok(
      (usage.byKind.find(({ kind }) => kind === "sql")?.costCents ?? 0) >= SQL_ASSIST_BUDGET_CENTS,
    );
  });

  test("with AI off, or the copilot plugin off, it's refused", async () => {
    await assert.rejects(
      assistSql(null, fixture.owner.workspace, {
        dataSource: fixture.dataSourceId,
        task: { after: "", before: "SELECT ", kind: "complete" },
      }),
      (error: Error) => error instanceof ORPCError && error.message === AGENT_UNAVAILABLE_MESSAGE,
    );

    await setPluginEnabled(fixture.owner.workspace, { enabled: false, pluginId: "copilot" });

    try {
      await assert.rejects(
        ask(),
        (error: Error) => error instanceof ORPCError && error.code === "PRECONDITION_FAILED",
      );
    } finally {
      await setPluginEnabled(fixture.owner.workspace, { enabled: true, pluginId: "copilot" });
    }
  });
});
