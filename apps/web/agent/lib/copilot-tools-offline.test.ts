import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";

import { assertSafeRejection, callerFor } from "./copilot-test-helpers";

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

const caller = callerFor(COPILOT_AUTHENTICATOR, "org_unreachable", "user_unreachable");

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
        "The database isn't available right now. Try again in a moment.",
      );
      assert.equal(logged.mock.callCount(), 3);
      assert.match(String(logged.mock.calls[0]?.arguments[0]), /\[copilot\] membership check/u);
      assert.match(String(logged.mock.calls[0]?.arguments[1]), /Failed query/u);
      assert.match(
        String(logged.mock.calls[2]?.arguments[0]),
        /\[agent-tools\] database unavailable/u,
      );
    } finally {
      logged.mock.restore();
    }
  });
});
