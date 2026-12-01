import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, aiSpend } from "@repo/db/drizzle-schema";

import { saveEveSessionCost } from "../agent/session-state.ts";
import { createAgentSession } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { violatesCheck } from "../testing/errors.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { aiUsage } from "./usage.ts";

const costOf = async (workspace: TestWorkspace["workspace"], feature: string) => {
  const usage = await aiUsage(workspace);

  return usage.byFeature.find((row) => row.feature === feature);
};

describe("AI usage", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace("Jo");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("counts each increase once, when it was spent, and keeps it after its session is gone", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    await saveEveSessionCost(thread, 1, 30);
    await saveEveSessionCost(thread, 1, 50);
    await saveEveSessionCost(thread, 1, 40);
    assert.deepEqual(await costOf(fixture.workspace, "thread"), {
      costCents: 50,
      feature: "thread",
      uses: 1,
    });

    await db.delete(agentSessions).where(eq(agentSessions.id, thread));
    const usage = await aiUsage(fixture.workspace);
    assert.equal(usage.totalCents, 50);

    const nextMonth = await aiUsage(
      fixture.workspace,
      new Date(Date.now() + 40 * 24 * 60 * 60 * 1000),
    );

    assert.equal(nextMonth.totalCents, 0);
  });

  test("the total is the sum of the features as shown", async () => {
    const own = await createTestWorkspace("Ana");

    try {
      await db.insert(aiSpend).values([
        { cents: 0.6, feature: "sql_complete", workspaceId: own.workspaceId },
        { cents: 0.6, feature: "sql_fix", workspaceId: own.workspaceId },
      ]);

      const usage = await aiUsage(own.workspace);
      const shown = usage.byFeature.reduce((total, { costCents }) => total + costCents, 0);

      assert.deepEqual([usage.totalCents, shown], [2, 2]);
    } finally {
      await own.remove();
    }
  });

  test("a one-shot call is a use of its own, in fractions of a cent, and only it goes without a session", async () => {
    const { workspaceId } = fixture;
    await db.insert(aiSpend).values([
      { cents: 0.4, feature: "sql_complete", workspaceId },
      { cents: 0.35, feature: "sql_complete", workspaceId },
    ]);

    assert.deepEqual(await costOf(fixture.workspace, "sql_complete"), {
      costCents: 1,
      feature: "sql_complete",
      uses: 2,
    });

    await assert.rejects(
      db.insert(aiSpend).values({ cents: 1, feature: "thread", workspaceId }),
      violatesCheck("ai_spend_session_check"),
    );

    await assert.rejects(
      db
        .insert(aiSpend)
        .values({ agentSessionId: randomUUID(), cents: 1, feature: "filter", workspaceId }),
      violatesCheck("ai_spend_session_check"),
    );
  });
});
