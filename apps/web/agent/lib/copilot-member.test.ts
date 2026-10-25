import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, mock, test } from "node:test";

import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";

/**
 * The membership check while the database is down: nothing listens on port 1, so every query
 * fails the way an outage does. Set before the database client loads (hence the dynamic imports).
 */
process.env.POSTGRES_URL = "postgresql://postgres:postgres@127.0.0.1:1/unreachable";

const { COPILOT_AUTHENTICATOR } = await import("@repo/service/agent-tools/copilot-auth");
const { queryRecords } = await import("@repo/service/agent-tools/query-records");
const { runAction } = await import("@repo/service/agent-tools/run-action");
const { ACCESS_CHECK_FAILED_MESSAGE } = await import("./copilot-member");
const { stepModel } = await import("./copilot-model");
const { callApprovalStatus, executeCopilotCall } = await import("./copilot-tool");

const caller: CopilotCaller = {
  attributes: { organizationId: "org_unreachable", threadId: randomUUID() },
  authenticator: COPILOT_AUTHENTICATOR,
  principalId: "user_unreachable",
  principalType: "user",
};

/** Rejects with the safe message only: no SQL, no query text. */
const assertSafeRejection = async (work: Promise<unknown>) => {
  let rejected: Error | null = null;
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Error);
    rejected = error;
  }
  assert.ok(rejected, "the call should have been refused");
  assert.equal(rejected.message, ACCESS_CHECK_FAILED_MESSAGE);
  assert.equal(rejected.cause, undefined);
  assert.doesNotMatch(rejected.message, /failed query|select/iu);
};

describe("a membership check that fails", () => {
  test("refuses tool calls, approvals and model steps in safe words, logging the cause", async () => {
    const logged = mock.method(console, "error", () => null);
    try {
      await assertSafeRejection(
        executeCopilotCall(
          queryRecords,
          caller,
          queryRecords.inputSchema.parse({ object: "people" }),
        ),
      );
      await assertSafeRejection(
        callApprovalStatus(runAction, caller, {
          actionId: "web-search",
          input: { query: "acme" },
          pluginId: "web-search",
        }),
      );
      await assertSafeRejection(stepModel(caller));
      assert.equal(logged.mock.callCount(), 3);
      assert.match(String(logged.mock.calls[0]?.arguments[0]), /\[copilot\] membership check/u);
      assert.match(String(logged.mock.calls[0]?.arguments[1]), /Failed query/u);
    } finally {
      logged.mock.restore();
    }
  });
});
