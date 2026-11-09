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
  awaitingConfirmation: false,
  id,
  input: {},
  kind: "toolUse",
  name: toolNameOf(path),
  runner: "dataembed",
});

const result = (toolUseId: string, isError = false): ThreadEvent => ({
  id: `${toolUseId}_result`,
  isError,
  kind: "toolResult",
  summary: "{}",
  toolUseId,
});

/** The paths a look at `events` counts, catching up before the event at `caughtUpAt` (null: never). */
const pathsOf = (
  threadId: string,
  events: readonly ThreadEvent[],
  caughtUpAt: number | null = 0,
) => {
  const finished = followFinishedCalls(threadId);
  const paths: string[] = [];
  for (const [index, event] of [...events, null].entries()) {
    if (index === caughtUpAt) {
      finished.caughtUp();
    }
    const path = event === null ? null : finished.next(event);
    if (path !== null) {
      paths.push(path.join("."));
    }
  }
  return paths;
};

describe("the copilot's writes reach the page", () => {
  test("a call that finishes live counts once; the history a first look replays doesn't", () => {
    const thread = randomUUID();
    const history = [use("a", ["records", "update"]), result("a")];
    const live = [use("b", ["views", "update"]), result("b"), result("b")];
    assert.deepEqual(pathsOf(thread, [...history, ...live], history.length), ["views.update"]);
  });

  test("looking again counts what finished since, and nothing twice", () => {
    const thread = randomUUID();
    const first = [use("a", ["records", "update"]), result("a")];
    assert.deepEqual(pathsOf(thread, first, first.length), []);
    const since = [...first, use("b", ["records", "delete"]), result("b")];
    assert.deepEqual(pathsOf(thread, since, since.length), ["records.delete"]);
    assert.deepEqual(pathsOf(thread, since, since.length), []);
  });

  test("a look closed before it caught up counts nothing", () => {
    const thread = randomUUID();
    const history = [use("a", ["records", "update"]), result("a")];
    pathsOf(thread, history, null);
    assert.deepEqual(pathsOf(thread, history, history.length), []);
  });

  test("a failed call counts, as a failed mutation does; the sandbox's calls and tools it doesn't know count for nothing", () => {
    const thread = randomUUID();
    const events: ThreadEvent[] = [
      use("a", ["records", "update"]),
      result("a", true),
      { ...use("b", ["records", "update"]), name: "web_fetch", runner: "sandbox" },
      result("b"),
      { ...use("c", ["records", "update"]), name: "not_a_tool" },
      result("c"),
    ];
    assert.deepEqual(pathsOf(thread, events), ["records.update"]);
  });
});
