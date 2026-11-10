import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { agentCatalog, toolNameOf, WRITE_ONLY_MASK } from "@repo/contract/agent-catalog";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import { threadEventSchema } from "@repo/contract/agent/thread-event-schema";
import { ORPCError } from "@orpc/server";

import { outcomeOfError } from "../agent-tools/call-outcome";
import type { AgentEvent } from "./platform";
import { toThreadEvent, withoutPageContext, withPageContext } from "./thread-events";

const at = { id: "sevt_1", processedAt: "2026-11-08T10:00:00Z" };

const shown = (event: AgentEvent) => {
  const mapped = toThreadEvent(event);
  if (mapped !== null) {
    assert.ok(threadEventSchema.safeParse(mapped).success, JSON.stringify(mapped));
  }
  return mapped;
};

describe("a thread's events as the panel sees them", () => {
  test("a person's message loses the page context it carried; the agent's is as written", () => {
    const context = { currentPage: { object: "companies", page: "object" } };
    assert.deepEqual(
      shown({ ...at, kind: "userMessage", text: withPageContext("Which are in Berlin?", context) }),
      { id: "sevt_1", kind: "message", role: "person", text: "Which are in Berlin?" },
    );
    assert.equal(withPageContext("Hi", {}), "Hi");
    assert.deepEqual(shown({ ...at, kind: "agentMessage", text: "**Three** are." }), {
      id: "sevt_1",
      kind: "message",
      role: "agent",
      text: "**Three** are.",
    });
  });

  test("a block the person typed themselves stays in their message", () => {
    const typed = "Explain this:\n\n<page-context>\nnot json\n</page-context>";
    assert.equal(withoutPageContext(typed), typed);
  });

  test("text deltas carry the message they build, and no id of their own", () => {
    assert.deepEqual(shown({ eventId: "sevt_9", index: 1, kind: "previewDelta", text: "Thr" }), {
      index: 1,
      kind: "textDelta",
      messageId: "sevt_9",
      text: "Thr",
    });
    assert.equal(shown({ eventId: "sevt_9", kind: "previewStart" }), null);
  });

  test("a dataembed tool's secrets are masked; it awaits the person only when its check asked", () => {
    const name = toolNameOf(["dataSources", "updateConnection"]);
    const use = shown({
      ...at,
      input: { connection: { host: "db.example.com", password: "hunter2" }, dataSource: "sales" },
      kind: "toolUse",
      name,
      permission: "allow",
      runner: { kind: "mcp", server: "dataembed" },
      threadId: null,
    });
    assert.deepEqual(use, {
      awaitingConfirmation: false,
      id: "sevt_1",
      input: {
        connection: { host: "db.example.com", password: WRITE_ONLY_MASK },
        dataSource: "sales",
      },
      kind: "toolUse",
      name,
      runner: "dataembed",
    });
    assert.deepEqual(
      shown({
        ...at,
        input: { command: "ls" },
        kind: "toolUse",
        name: "bash",
        permission: "ask",
        runner: { kind: "sandbox" },
        threadId: null,
      }),
      {
        awaitingConfirmation: true,
        id: "sevt_1",
        input: { command: "ls" },
        kind: "toolUse",
        name: "bash",
        runner: "sandbox",
      },
    );
  });

  test("every secret of every dataembed tool stays masked, however deep it sits", () => {
    const secret = "sk-live-do-not-show";
    const withSecret = (path: string): JsonObject => {
      const [field = "", ...rest] = path.split(".");
      return { [field]: rest.length > 0 ? withSecret(rest.join(".")) : secret };
    };
    const tools = agentCatalog().filter((tool) => tool.writeOnly.length > 0);
    assert.ok(tools.length > 0);
    for (const tool of tools) {
      for (const path of tool.writeOnly) {
        const use = JSON.stringify(
          shown({
            ...at,
            input: withSecret(path),
            kind: "toolUse",
            name: tool.name,
            permission: "allow",
            runner: { kind: "mcp", server: "dataembed" },
            threadId: null,
          }),
        );
        assert.ok(use.includes(WRITE_ONLY_MASK), `${tool.name}: ${path}`);
        assert.ok(!use.includes(secret), `${tool.name}: ${path}`);
      }
    }
  });

  test("a held call reads as the approval it waits as; other results as a summary", () => {
    const approvalId = "0b8e9c0a-6a43-4f0e-9d0f-2f6f2c1b7e11";
    const name = toolNameOf(["objects", "delete"]);
    const { text: held } = outcomeOfError(
      name,
      new ORPCError(PENDING_APPROVAL, {
        data: {
          approval: {
            expiresAt: "2026-11-09T10:00:00Z",
            id: approvalId,
            summary: "Delete an object: deals",
          },
        },
      }),
    );
    assert.deepEqual(
      shown({ ...at, isError: true, kind: "toolResult", text: held, toolUseId: "sevt_0" }),
      { approvalId, id: "sevt_1", kind: "approvalPending", toolUseId: "sevt_0" },
    );
    assert.deepEqual(
      shown({ ...at, isError: false, kind: "toolResult", text: held, toolUseId: "sevt_0" }),
      { id: "sevt_1", isError: false, kind: "toolResult", summary: held, toolUseId: "sevt_0" },
      "only a failed call waits",
    );
    const long = shown({
      ...at,
      isError: false,
      kind: "toolResult",
      text: "x".repeat(10_000),
      toolUseId: "sevt_0",
    });
    assert.ok(long?.kind === "toolResult" && long.summary.length <= 2000);
  });

  test("statuses: working, stopped and why, ended; failures say whether they are retried", () => {
    assert.deepEqual(shown({ ...at, kind: "status", status: "rescheduled" }), {
      id: "sevt_1",
      kind: "status",
      status: "running",
    });
    assert.deepEqual(shown({ ...at, kind: "status", status: "terminated" }), {
      id: "sevt_1",
      kind: "status",
      status: "ended",
    });
    assert.deepEqual(shown({ ...at, kind: "idle", stopReason: { kind: "budgetReached" } }), {
      id: "sevt_1",
      kind: "status",
      status: "idle",
      stopReason: "budgetReached",
    });
    assert.deepEqual(
      shown({ ...at, error: "overloaded", kind: "error", message: "Overloaded", retrying: true }),
      { id: "sevt_1", kind: "error", message: "Overloaded", retrying: true },
    );
  });

  test("system context, usage, workflow runs and the rest stay out", () => {
    const hidden: AgentEvent[] = [
      { ...at, kind: "systemMessage", text: "Today is…" },
      { ...at, costCents: 12, kind: "usage" },
      { ...at, kind: "workflowRunCreated", name: "Fill", runId: "wfr_1" },
      { ...at, kind: "workflowRunEnded", outcome: "completed", runId: "wfr_1" },
      { ...at, kind: "other", type: "agent.thinking" },
    ];
    for (const event of hidden) {
      assert.equal(toThreadEvent(event), null, event.kind);
    }
  });
});
