import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import { toolNameOf } from "@repo/contract/agent-catalog";
import type { ThreadEvent } from "@repo/contract/thread/thread-event-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { followFinishedCalls } from "./copilot-writes.ts";

const use = (id: string, path: readonly [string, string]) =>
  ({
    id,
    input: {},
    kind: "toolUse",
    name: toolNameOf(path),
    runner: "dataembed",
  }) satisfies Extract<ThreadEvent, { kind: "toolUse" }>;

const result = (toolUseId: string, outcome: "done" | "failed" = "done") =>
  ({
    id: `${toolUseId}_result`,
    kind: "toolResult",
    outcome,
    summary: "{}",
    toolUseId,
  }) satisfies ThreadEvent;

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

    const finishedCall = event === null ? null : finished.next(event);

    if (finishedCall?.kind === "call") {
      const { call } = finishedCall;
      calls.push(`${call.path.join(".")}${call.failed ? " (failed)" : ""}`);
    }

    if (finishedCall?.kind === "screen") {
      calls.push(`screen ${finishedCall.show.kind}`);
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
      use("refused", ["workspaces", "delete"]),
      result("refused", "failed"),
      { ...use("b", ["records", "update"]), name: "web_fetch", runner: "sandbox" },
      result("b"),
      { ...use("c", ["records", "update"]), name: "not_a_tool" },
      result("c"),
    ];

    assert.deepEqual(callsOf(thread, events), [
      "records.update (failed)",
      "workspaces.delete (failed)",
    ]);
  });

  test("a stopped call may have written, so it counts as a failed one; a held call ran nothing", () => {
    const thread = randomUUID();

    const events: ThreadEvent[] = [
      use("a", ["workspaces", "leave"]),
      { id: "a_result", kind: "toolResult", outcome: "stopped", toolUseId: "a" },
      use("held", ["workspaces", "delete"]),
      {
        approvalId: "ap1",
        id: "held_result",
        kind: "toolResult",
        outcome: "held",
        toolUseId: "held",
      },
    ];

    assert.deepEqual(callsOf(thread, events), ["workspaces.leave (failed)"]);
  });
});

const show = (id: string, input: JsonObject) =>
  ({ id, input, kind: "toolUse", name: "screen_show", runner: "other" }) satisfies ThreadEvent;

describe("what the copilot shows reaches the page", () => {
  test("a screen_show that answers live shows once; a failed one, a replayed one or one that doesn't parse shows nothing", () => {
    const thread = randomUUID();
    const open = { object: "deals" };
    const history = [show("old", open), result("old")];

    const live = [
      show("a", open),
      result("a"),
      result("a"),
      show("b", open),
      result("b", "failed"),
      show("c", { object: "deals", page: "ws-sales/review" }),
      result("c"),
    ];

    assert.deepEqual(callsOf(thread, [...history, ...live], history.length), ["screen object"]);
  });
});
