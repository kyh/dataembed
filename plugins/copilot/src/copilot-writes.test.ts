import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { toolNameOf } from "@repo/contract/agent-catalog";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";

import { followFinishedCalls } from "./copilot-writes";

const use = (
  id: string,
  path: readonly [string, string],
): Extract<ThreadEvent, { kind: "toolUse" }> => ({
  id,
  input: {},
  kind: "toolUse",
  name: toolNameOf(path),
  runner: "dataembed",
});

const result = (toolUseId: string, outcome: "done" | "failed" = "done"): ThreadEvent => ({
  id: `${toolUseId}_result`,
  kind: "toolResult",
  outcome,
  summary: "{}",
  toolUseId,
});

/**
 * The calls a look at `events` counts, a failed one marked so, catching up before the event at
 * `caughtUpAt` (null: never).
 */
const callsOf = (
  threadId: string,
  events: readonly ThreadEvent[],
  caughtUpAt: number | null = 0,
) => {
  const finished = followFinishedCalls(threadId);
  const calls: string[] = [];
  for (const [index, event] of [...events, null].entries()) {
    if (index === caughtUpAt) {
      finished.caughtUp();
    }
    const call = event === null ? null : finished.next(event);
    if (call !== null) {
      calls.push(`${call.path.join(".")}${call.failed ? " (failed)" : ""}`);
    }
  }
  return calls;
};

describe("the copilot's writes reach the page", () => {
  test("a call that finishes live counts once; the history a first look replays doesn't", () => {
    const thread = randomUUID();
    const history = [use("a", ["records", "update"]), result("a")];
    const live = [use("b", ["views", "update"]), result("b"), result("b")];
    assert.deepEqual(callsOf(thread, [...history, ...live], history.length), ["views.update"]);
  });

  test("looking again counts what finished since, and nothing twice", () => {
    const thread = randomUUID();
    const first = [use("a", ["records", "update"]), result("a")];
    assert.deepEqual(callsOf(thread, first, first.length), []);
    const since = [...first, use("b", ["records", "delete"]), result("b")];
    assert.deepEqual(callsOf(thread, since, since.length), ["records.delete"]);
    assert.deepEqual(callsOf(thread, since, since.length), []);
  });

  test("a look closed before it caught up counts nothing", () => {
    const thread = randomUUID();
    const history = [use("a", ["records", "update"]), result("a")];
    callsOf(thread, history, null);
    assert.deepEqual(callsOf(thread, history, history.length), []);
  });

  test("a failed call counts as failed, as a failed mutation does; the sandbox's calls and tools it doesn't know count for nothing", () => {
    const thread = randomUUID();
    const events: ThreadEvent[] = [
      use("a", ["records", "update"]),
      result("a", "failed"),
      use("refused", ["workspace", "delete"]),
      result("refused", "failed"),
      { ...use("b", ["records", "update"]), name: "web_fetch", runner: "sandbox" },
      result("b"),
      { ...use("c", ["records", "update"]), name: "not_a_tool" },
      result("c"),
    ];
    assert.deepEqual(callsOf(thread, events), [
      "records.update (failed)",
      "workspace.delete (failed)",
    ]);
  });

  test("a stopped call may have written, so it counts as a failed one; a held call ran nothing", () => {
    const thread = randomUUID();
    const events: ThreadEvent[] = [
      use("a", ["workspace", "leave"]),
      { id: "a_result", kind: "toolResult", outcome: "stopped", toolUseId: "a" },
      use("held", ["workspace", "delete"]),
      {
        approvalId: "ap1",
        id: "held_result",
        kind: "toolResult",
        outcome: "held",
        toolUseId: "held",
      },
    ];
    assert.deepEqual(callsOf(thread, events), ["workspace.leave (failed)"]);
  });
});
