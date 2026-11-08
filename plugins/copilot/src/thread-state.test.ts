import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";

import { EMPTY_THREAD, threadReducer } from "./thread-state";
import type { ThreadAction } from "./thread-state";

const fold = (actions: readonly ThreadAction[]) => {
  let state = EMPTY_THREAD;
  for (const action of actions) {
    state = threadReducer(state, action);
  }
  return state;
};

const delta = (index: number, text: string): ThreadEvent => ({
  index,
  kind: "textDelta",
  messageId: "m1",
  text,
});

const ask: ThreadEvent = {
  awaitingConfirmation: true,
  id: "t1",
  input: { command: "ls" },
  kind: "toolUse",
  name: "bash",
  runner: "sandbox",
};

describe("a thread as the panel shows it", () => {
  test("deltas build the agent's message block by block; the message replaces them", () => {
    const streaming = fold([delta(0, "Ber"), delta(1, "!"), delta(0, "lin")]);
    assert.deepEqual(streaming.items, [
      { id: "m1", kind: "message", role: "agent", streaming: ["Berlin", "!"], text: "Berlin!" },
    ]);
    const final = fold([
      delta(0, "Ber"),
      { id: "m1", kind: "message", role: "agent", text: "Berlin." },
      delta(0, "lin"),
    ]);
    assert.deepEqual(final.items, [
      { id: "m1", kind: "message", role: "agent", streaming: null, text: "Berlin." },
    ]);
  });

  test("an event folded again changes nothing", () => {
    const events: ThreadEvent[] = [
      { id: "m0", kind: "message", role: "person", text: "List files" },
      ask,
      { id: "c1", kind: "toolConfirmation", result: "allow", toolUseId: "t1" },
      { id: "r1", isError: false, kind: "toolResult", summary: "a.txt", toolUseId: "t1" },
    ];
    assert.deepEqual(fold([...events, ...events]), fold(events));
  });

  test("a call goes from asking to running to done; a denied one stays denied", () => {
    const asked = fold([ask]);
    assert.equal(
      asked.items[0]?.kind === "tool" && asked.items[0].call.state,
      "awaitingConfirmation",
    );
    const allowed = fold([
      ask,
      { id: "c1", kind: "toolConfirmation", result: "allow", toolUseId: "t1" },
    ]);
    assert.equal(allowed.items[0]?.kind === "tool" && allowed.items[0].call.state, "running");
    const done = threadReducer(allowed, {
      id: "r1",
      isError: false,
      kind: "toolResult",
      summary: "a.txt",
      toolUseId: "t1",
    });
    assert.deepEqual(
      done.items[0]?.kind === "tool" && [done.items[0].call.state, done.items[0].call.result],
      ["done", "a.txt"],
    );
    const denied = fold([
      ask,
      { id: "c1", kind: "toolConfirmation", result: "deny", toolUseId: "t1" },
      { id: "c2", kind: "toolConfirmation", result: "allow", toolUseId: "t1" },
    ]);
    assert.equal(denied.items[0]?.kind === "tool" && denied.items[0].call.state, "denied");
  });

  test("a held call waits for its approval", () => {
    const held = fold([
      { ...ask, awaitingConfirmation: false, name: "records_delete", runner: "dataembed" },
      { approvalId: "a1", id: "p1", kind: "approvalPending", toolUseId: "t1" },
    ]);
    const [item] = held.items;
    assert.deepEqual(item?.kind === "tool" && [item.call.state, item.call.approvalId], [
      "awaitingApproval",
      "a1",
    ]);
  });

  test("statuses say where it stands; a failure shows until it works again", () => {
    const failed = fold([
      { id: "s1", kind: "status", status: "running", stopReason: null },
      { id: "e0", kind: "error", message: "Overloaded", retrying: true },
      { id: "e1", kind: "error", message: "Gave up", retrying: false },
      { id: "s2", kind: "status", status: "idle", stopReason: "retriesExhausted" },
    ]);
    assert.deepEqual(
      [failed.status, failed.stopReason, failed.error],
      ["idle", "retriesExhausted", "Gave up"],
    );
    const again = threadReducer(failed, {
      id: "s3",
      kind: "status",
      status: "running",
      stopReason: null,
    });
    assert.deepEqual([again.status, again.error], ["running", null]);
  });

  test("a reconnect drops what was streaming and keeps what was said", () => {
    const state = fold([
      { id: "m0", kind: "message", role: "person", text: "Hi" },
      delta(0, "Hel"),
      { kind: "reconnecting" },
    ]);
    assert.deepEqual(
      state.items.map((item) => item.id),
      ["m0"],
    );
  });
});
