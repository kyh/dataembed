import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import { agentCatalog, toolNameOf, WRITE_ONLY_MASK } from "@repo/contract/agent-catalog";
import { PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import { threadEventSchema } from "@repo/contract/thread/thread-event-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { CallSettledData, Fact, JsonValue } from "eve/events";

import { outcomeOfError } from "../agent-tools/call-outcome.ts";
import { jobEndedNotice } from "../agent/job-events.ts";
import {
  BUDGET_HOOK,
  comparePositions,
  cursorOf,
  parseCursor,
  recordedThreadEvent,
  textStreamer,
} from "./thread-events.ts";

const at = { index: 1, line: 7, session: 2 };

const shown = (fact: Fact) => {
  const mapped = recordedThreadEvent(fact, at);

  if (mapped !== null) {
    assert.ok(threadEventSchema.safeParse(mapped).success, JSON.stringify(mapped));
  }

  return mapped;
};

const requested = (name: string, input: JsonValue, kind: "control" | "tool" = "tool") =>
  ({
    data: { callId: "call_1", capability: { kind, name }, input, owner: { turnId: "turn_1" } },
    type: "call.requested",
  }) satisfies Fact;

const settled: (data: Omit<CallSettledData, "callId">) => Fact = (
  data: Omit<CallSettledData, "callId">,
) => ({
  data: { ...data, callId: "call_1" },
  type: "call.settled",
});

const idle = (stopReason: string) => ({ id: "2.7.1", kind: "status", status: "idle", stopReason });

const turnSettled = (data: Omit<Extract<Fact, { type: "turn.settled" }>["data"], "turnId">) =>
  shown({ data: { ...data, turnId: "turn_1" }, type: "turn.settled" });

describe("a thread's events as the panel sees them", () => {
  test("a recorded event's place is its cursor; anything else is no cursor at all", () => {
    assert.equal(cursorOf(at), "2.7.1");
    assert.deepEqual(parseCursor("2.7.1"), at);

    for (const cursor of [null, "", "sevt_1", "2.7", "2.7.1.0", "-1.0.0", "a.b.c"]) {
      assert.equal(parseCursor(cursor), null, String(cursor));
    }

    const later = [
      { index: 0, line: 8, session: 2 },
      { index: 2, line: 7, session: 2 },
      { index: 0, line: 0, session: 3 },
    ];

    for (const position of later) {
      assert.ok(comparePositions(position, at) > 0, cursorOf(position));
      assert.ok(comparePositions(at, position) < 0, cursorOf(position));
    }

    assert.equal(comparePositions(at, { ...at }), 0);
  });

  test("a message no turn read says so, under the id it would have shown with", () => {
    for (const outcome of ["ignored", "refused", "failed"] as const) {
      assert.deepEqual(
        shown({ data: { deliveryId: "dlv_2", outcome }, type: "delivery.settled" }),
        { id: "2.7.1", kind: "messageUnread", messageId: "2:dlv_2" },
        outcome,
      );
    }

    for (const outcome of ["handled", "applied", "awaiting-input"] as const) {
      assert.equal(
        shown({ data: { deliveryId: "dlv_2", outcome }, type: "delivery.settled" }),
        null,
        outcome,
      );
    }
  });

  test("a job's end notice reaches the model, never the thread as the person's message", () => {
    assert.equal(
      shown({
        data: {
          deliveryId: "dlv_3",
          parts: [{ kind: "text", text: jobEndedNotice(randomUUID(), "{}") }],
          turnId: "turn_3",
        },
        type: "delivery.consumed",
      }),
      null,
    );
  });

  test("messages carry their eve session's number, since eve's ids repeat across sessions", () => {
    assert.deepEqual(
      shown({
        data: {
          deliveryId: "dlv_1",
          parts: [
            { kind: "text", text: "Which are" },
            { kind: "file", mediaType: "image/png" },
            { kind: "text", text: "in Berlin?" },
          ],
          turnId: "turn_1",
        },
        type: "delivery.consumed",
      }),
      { id: "2:dlv_1", kind: "message", role: "user", text: "Which are\nin Berlin?" },
    );
    assert.deepEqual(
      shown({
        data: { kind: "text", partId: "part_1", phase: "reply", value: "**Three** are." },
        type: "content.completed",
      }),
      { id: "2:part_1", kind: "message", role: "agent", text: "**Three** are." },
    );
    assert.equal(
      shown({
        data: { kind: "reasoning", partId: "part_2", phase: "narration", value: "Hmm" },
        type: "content.completed",
      }),
      null,
    );
  });

  test("a call says which runner ran it, and a dataembed tool's secrets are masked", () => {
    const name = toolNameOf(["dataSources", "updateConnection"]);
    assert.deepEqual(
      shown(
        requested(name, {
          connection: { host: "db.example.com", password: "hunter2" },
          dataSource: "sales",
        }),
      ),
      {
        id: "2:call_1",
        input: {
          connection: { host: "db.example.com", password: WRITE_ONLY_MASK },
          dataSource: "sales",
        },
        kind: "toolUse",
        name,
        runner: "dataembed",
      },
    );
    assert.deepEqual(shown(requested("bash", { command: "ls" })), {
      id: "2:call_1",
      input: { command: "ls" },
      kind: "toolUse",
      name: "bash",
      runner: "sandbox",
    });
    assert.deepEqual(shown(requested("web_search", "not an object")), {
      id: "2:call_1",
      input: {},
      kind: "toolUse",
      name: "web_search",
      runner: "other",
    });
    assert.equal(shown(requested("load_skill", {}, "control")), null);
  });

  test("every secret of every dataembed tool stays masked, however deep it sits", () => {
    const secret = "sk-live-do-not-show";

    const withSecret: (path: string) => JsonObject = (path: string) => {
      const [field = "", ...rest] = path.split(".");

      return { [field]: rest.length > 0 ? withSecret(rest.join(".")) : secret };
    };

    const tools = agentCatalog().filter((tool) => tool.writeOnly.length > 0);
    assert.ok(tools.length > 0);

    for (const tool of tools) {
      for (const path of tool.writeOnly) {
        const use = JSON.stringify(shown(requested(tool.name, withSecret(path))));
        assert.ok(use.includes(WRITE_ONLY_MASK), `${tool.name}: ${path}`);
        assert.ok(!use.includes(secret), `${tool.name}: ${path}`);
      }
    }
  });

  test("a dataembed call's result is its outcome: done, failed or held, never read out of its words", () => {
    const approvalId = "0b8e9c0a-6a43-4f0e-9d0f-2f6f2c1b7e11";

    const held = outcomeOfError(
      toolNameOf(["objects", "delete"]),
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

    const result = { id: "2.7.1", kind: "toolResult", toolUseId: "2:call_1" };
    assert.deepEqual(shown(settled({ outcome: "completed", output: held })), {
      ...result,
      approvalId,
      outcome: "held",
    });
    assert.deepEqual(
      shown(settled({ outcome: "completed", output: { kind: "ran", text: '{"rows":3}' } })),
      { ...result, outcome: "done", summary: '{"rows":3}' },
    );
    assert.deepEqual(
      shown(settled({ outcome: "completed", output: { kind: "failed", text: "No such object." } })),
      { ...result, outcome: "failed", summary: "No such object." },
    );
    assert.deepEqual(shown(settled({ outcome: "completed", output: held.text })), {
      ...result,
      outcome: "done",
      summary: held.text,
    });
    assert.deepEqual(
      shown(settled({ error: { code: "tool_failed", message: held.text }, outcome: "failed" })),
      { ...result, outcome: "failed", summary: held.text },
    );
  });

  test("an eve tool's result is what it answered, or why it failed", () => {
    const result = { id: "2.7.1", kind: "toolResult", toolUseId: "2:call_1" };
    assert.deepEqual(shown(settled({ outcome: "completed", output: { rows: 3 } })), {
      ...result,
      outcome: "done",
      summary: '{"rows":3}',
    });
    assert.deepEqual(shown(settled({ outcome: "rejected", reason: "Not allowed" })), {
      ...result,
      outcome: "failed",
      summary: "Not allowed",
    });
    const long = shown(settled({ outcome: "completed", output: "x".repeat(10_000) }));
    assert.ok(long?.kind === "toolResult" && long.outcome === "done");
    assert.ok(long.summary.length <= 2000);
  });

  test("a bash call reads as its model read it: a non-zero exit failed", () => {
    const result = { id: "2.7.1", kind: "toolResult", toolUseId: "2:call_1" };

    const ran = (exitCode: number, stdout: string, stderr = "") =>
      shown(
        settled({
          outcome: "completed",
          output: { exitCode, status: "completed", stderr, stdout, truncated: false },
        }),
      );

    assert.deepEqual(ran(0, "3 rows"), { ...result, outcome: "done", summary: "3 rows\n" });
    assert.deepEqual(ran(0, ""), { ...result, outcome: "done", summary: "(no output)" });
    assert.deepEqual(ran(2, "", "No such file"), {
      ...result,
      outcome: "failed",
      summary: "[stderr]\nNo such file\n[exit code: 2]",
    });

    const running = {
      message: "Still running as process 42.",
      outputDirectory: "/tmp/bash-42",
      pid: 42,
      status: "running",
      stderr: "",
      stdout: "Fetching\n",
      truncated: false,
    };

    assert.deepEqual(shown(settled({ outcome: "completed", output: running })), {
      ...result,
      outcome: "done",
      summary: "Fetching\nStill running as process 42.",
    });
    assert.deepEqual(
      shown(settled({ outcome: "completed", output: { exitCode: 1, extra: true } })),
      { ...result, outcome: "done", summary: '{"exitCode":1,"extra":true}' },
      "another tool's output that only looks alike",
    );
  });

  test("a call its turn stopped, or a retry replaced, is stopped, not failed", () => {
    const stopped: Omit<CallSettledData, "callId">[] = [
      { outcome: "interrupted", reason: "turn-cancelled" },
      { outcome: "abandoned" },
    ];

    for (const data of stopped) {
      assert.deepEqual(
        shown(settled(data)),
        { id: "2.7.1", kind: "toolResult", outcome: "stopped", toolUseId: "2:call_1" },
        data.outcome,
      );
    }
  });

  test("a turn runs, then rests and says why; a model failure says whether it is retried", () => {
    assert.deepEqual(
      shown({
        data: { cause: { deliveryId: "dlv_1" }, follows: null, turnId: "turn_1" },
        type: "turn.started",
      }),
      { id: "2.7.1", kind: "status", status: "running" },
    );
    assert.deepEqual(turnSettled({ outcome: "completed" }), idle("endTurn"));
    assert.deepEqual(turnSettled({ outcome: "cancelled" }), idle("endTurn"));
    assert.deepEqual(
      turnSettled({ cause: { hook: BUDGET_HOOK }, outcome: "cancelled" }),
      idle("budgetReached"),
    );
    assert.deepEqual(turnSettled({ outcome: "failed" }), idle("retriesExhausted"));
    assert.deepEqual(
      shown({
        data: {
          error: { code: "MODEL_SELECTION_FAILED", message: "No window" },
          outcome: "failed",
        },
        type: "session.ended",
      }),
      idle("other"),
      "a failure that ends the session settles no turn",
    );
    assert.deepEqual(
      shown({
        data: { attempt: 1, error: { code: "overloaded", message: "Overloaded" }, runId: "run_1" },
        type: "model.retried",
      }),
      { id: "2.7.1", kind: "error", message: "Overloaded", retrying: true },
    );
    assert.deepEqual(
      shown({
        data: {
          error: { code: "overloaded", message: "Gave up" },
          outcome: "failed",
          runId: "run_1",
        },
        type: "model.settled",
      }),
      { id: "2.7.1", kind: "error", message: "Gave up", retrying: false },
    );
  });

  test("the session's own bookkeeping stays out", () => {
    const hidden: Fact[] = [
      { data: {}, type: "session.started" },
      { data: { outcome: "completed" }, type: "session.ended" },
      { data: { deliveryId: "dlv_1" }, type: "delivery.admitted" },
      { data: { outcome: "completed", runId: "run_1" }, type: "model.settled" },
    ];

    for (const fact of hidden) {
      assert.equal(shown(fact), null, fact.type);
    }
  });

  test("text streams only for a part this stream saw begin", () => {
    const stream = textStreamer(2);
    assert.deepEqual(
      stream({ data: { delta: "the middle", partId: "part_0" }, type: "content.delta" }),
      [],
    );
    assert.deepEqual(
      stream({ data: { delta: "Ber", kind: "text", partId: "part_1" }, type: "content.delta" }),
      [
        { kind: "textStart", messageId: "2:part_1" },
        { kind: "textDelta", messageId: "2:part_1", text: "Ber" },
      ],
    );
    assert.deepEqual(stream({ data: { delta: "lin", partId: "part_1" }, type: "content.delta" }), [
      { kind: "textDelta", messageId: "2:part_1", text: "lin" },
    ]);
    assert.deepEqual(
      stream({
        data: { delta: "plan", kind: "reasoning", partId: "part_2" },
        type: "content.delta",
      }),
      [],
    );
    assert.deepEqual(stream({ data: {}, type: "session.started" }), []);
  });
});
