import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, mock, test } from "node:test";

import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";

/**
 * The copilot while the database is down: nothing listens on port 1, so every query fails the way
 * an outage does. Set before the database client loads (hence the dynamic imports).
 */
process.env.POSTGRES_URL = "postgresql://postgres:postgres@127.0.0.1:1/unreachable";

const { COPILOT_AUTHENTICATOR } = await import("@repo/service/agent-tools/copilot-auth");
const { findAgentTool } = await import("@repo/service/agent-tools/registry");
const { ACCESS_CHECK_FAILED_MESSAGE, resolveCopilotTools, runCopilotCall } =
  await import("./copilot-tools");
const { stepModel } = await import("./copilot-model");

const caller: CopilotCaller = {
  attributes: { organizationId: "org_unreachable", threadId: randomUUID() },
  authenticator: COPILOT_AUTHENTICATOR,
  principalId: "user_unreachable",
  principalType: "user",
};

/** Rejects with `message` only: no SQL, no query text, no cause. */
const assertSafeRejection = async (work: Promise<unknown>, message: string) => {
  let rejected: Error | null = null;
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Error);
    rejected = error;
  }
  assert.ok(rejected, "the call should have been refused");
  assert.equal(rejected.message, message);
  assert.equal(rejected.cause, undefined);
  assert.doesNotMatch(rejected.message, /failed query|select/iu);
};

describe("the copilot when its access can't be checked", () => {
  test("turns, tool calls and model steps refuse in safe words, logging the cause", async () => {
    const logged = mock.method(console, "error", () => null);
    try {
      await assertSafeRejection(resolveCopilotTools(caller), ACCESS_CHECK_FAILED_MESSAGE);
      await assertSafeRejection(stepModel(caller), ACCESS_CHECK_FAILED_MESSAGE);
      const tool = findAgentTool("records_list");
      assert.ok(tool);
      await assertSafeRejection(
        runCopilotCall(tool, { object: "people" }, caller),
        "records_list failed unexpectedly. Try again, or tell the person it isn't working.",
      );
      assert.equal(logged.mock.callCount(), 3);
      assert.match(String(logged.mock.calls[0]?.arguments[0]), /\[copilot\] membership check/u);
      assert.match(String(logged.mock.calls[0]?.arguments[1]), /Failed query/u);
      assert.match(String(logged.mock.calls[2]?.arguments[0]), /\[agent-tools\] records_list/u);
    } finally {
      logged.mock.restore();
    }
  });
});
