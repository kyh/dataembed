import "../testing/dev-agent-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { agentUnavailableReason } from "./availability";
import { DEV_AGENT_REPLY, devAgentPlatform } from "./dev-agent-platform";

/** Runs `work` as a server whose NODE_ENV is `value`, then puts it back. */
const asServer = async (value: string, work: () => Promise<void> | void) => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = value;
  try {
    await work();
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, "NODE_ENV");
    } else {
      process.env.NODE_ENV = previous;
    }
  }
};

describe("the in-memory agent (AGENT_PLATFORM_FAKE)", () => {
  test("a production server ignores it: AI stays off", async () => {
    await asServer("production", () => {
      assert.equal(devAgentPlatform(), null);
      assert.notEqual(agentUnavailableReason(), null);
    });
  });

  test("next dev runs AI on it, and it answers each message", async () => {
    await asServer("development", async () => {
      assert.equal(agentUnavailableReason(), null);
      const platform = devAgentPlatform();
      assert.ok(platform);
      assert.equal(devAgentPlatform(), platform, "one per process");
      const vault = await platform.createVault({ displayName: "test", metadata: {} });
      const session = await platform.createSession({
        budgetCents: 100,
        title: "Thread",
        vaultIds: [vault.id],
      });
      await platform.sendEvents(session.id, [{ kind: "message", text: "Hello" }]);
      const said: string[] = [];
      for await (const event of platform.listEvents(session.id)) {
        if (event.kind === "agentMessage") {
          said.push(event.text);
        }
      }
      assert.deepEqual(said, [`${DEV_AGENT_REPLY}Hello`]);
      const answered = await platform.getSession(session.id);
      assert.equal(answered?.status, "idle");
    });
  });
});
