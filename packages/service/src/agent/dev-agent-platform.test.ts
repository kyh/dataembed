import "../testing/dev-agent-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { agentUnavailableReason } from "./availability";
import { DEV_AGENT_REPLY, devAgentPlatform } from "./dev-agent-platform";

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

  test("next dev runs AI on it, and it answers each message of a thread", async () => {
    await asServer("development", async () => {
      assert.equal(agentUnavailableReason(), null);
      const platform = devAgentPlatform();
      assert.ok(platform);
      assert.equal(devAgentPlatform(), platform, "one per process");
      const vaultId = await platform.createVault({ displayName: "test", metadata: {} });
      const session = await platform.createSession({
        budgetCents: 100,
        mcpServerUrl: "https://www.dataembed.test/api/mcp",
        metadata: { kind: "thread" },
        title: "Thread",
        vaultIds: [vaultId],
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

  test("a job works until a cancel interrupts it and tells it to stop", async () => {
    await asServer("development", async () => {
      const platform = devAgentPlatform();
      assert.ok(platform);
      const session = await platform.createSession({
        budgetCents: 100,
        mcpServerUrl: "https://www.dataembed.test/api/mcp",
        metadata: { kind: "fill" },
        title: "Fill Domain",
        vaultIds: [],
      });
      await platform.sendEvents(session.id, [
        { kind: "system", text: "This session is a job." },
        { kind: "message", text: "Fill Domain" },
      ]);
      const working = await platform.getSession(session.id);
      assert.equal(working?.status, "running");
      await platform.sendEvents(session.id, [
        { kind: "interrupt" },
        { kind: "message", text: "This job was cancelled." },
      ]);
      const stopped = await platform.getSession(session.id);
      assert.equal(stopped?.status, "idle");
      const kinds: string[] = [];
      for await (const event of platform.listEvents(session.id)) {
        kinds.push(event.kind);
      }
      assert.equal(kinds.at(-1), "idle", "it ends its turn");
      assert.ok(!kinds.includes("agentMessage"), "it says nothing");
    });
  });
});
