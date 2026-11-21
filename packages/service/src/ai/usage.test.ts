import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { recordEveSessionCost } from "../agent/session-state";
import { createAgentSession } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace.fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture";
import { aiUsage } from "./usage";

const costOf = async (workspace: TestWorkspace["workspace"], kind: string) => {
  const usage = await aiUsage(workspace);

  return usage.byKind.find((row) => row.kind === kind);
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
      kind: "thread",
      sessions: 1,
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
});
