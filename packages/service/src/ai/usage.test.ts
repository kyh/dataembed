import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, aiSpend } from "@repo/db/drizzle-schema";

import { recordEveSessionCost } from "../agent/session-state";
import { createAgentSession } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import { violatesCheck } from "../testing/errors";
import type { TestWorkspace } from "../testing/workspace.fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture";
import { aiUsage } from "./usage";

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
    const thread = await createAgentSession(fixture.organizationId, fixture.userId);
    await recordEveSessionCost(thread, 1, 30);
    await recordEveSessionCost(thread, 1, 50);
    await recordEveSessionCost(thread, 1, 40);
    assert.deepEqual(await costOf(fixture.workspace, "thread"), {
      costCents: 50,
      feature: "thread",
      uses: 1,
    });

    await db.delete(agentSession).where(eq(agentSession.id, thread));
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
        { cents: 0.6, feature: "sql_complete", organizationId: own.organizationId },
        { cents: 0.6, feature: "sql_fix", organizationId: own.organizationId },
      ]);

      const usage = await aiUsage(own.workspace);
      const shown = usage.byFeature.reduce((total, { costCents }) => total + costCents, 0);

      assert.deepEqual([usage.totalCents, shown], [2, 2]);
    } finally {
      await own.remove();
    }
  });

  test("a one-shot call is a use of its own, in fractions of a cent, and only it goes without a session", async () => {
    const { organizationId } = fixture;
    await db.insert(aiSpend).values([
      { cents: 0.4, feature: "sql_complete", organizationId },
      { cents: 0.35, feature: "sql_complete", organizationId },
    ]);

    assert.deepEqual(await costOf(fixture.workspace, "sql_complete"), {
      costCents: 1,
      feature: "sql_complete",
      uses: 2,
    });

    await assert.rejects(
      db.insert(aiSpend).values({ cents: 1, feature: "thread", organizationId }),
      violatesCheck("ai_spend_session_check"),
    );

    await assert.rejects(
      db
        .insert(aiSpend)
        .values({ agentSessionId: randomUUID(), cents: 1, feature: "filter", organizationId }),
      violatesCheck("ai_spend_session_check"),
    );
  });
});
