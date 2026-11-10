import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";

import { EMPTY_THREAD, threadReducer } from "./thread-state";
import type { ThreadAction, ThreadState } from "./thread-state";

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

const allow: ThreadEvent = { id: "c1", kind: "toolConfirmation", result: "allow", toolUseId: "t1" };
const listed: ThreadEvent = {
  id: "r1",
  isError: false,
  kind: "toolResult",
  summary: "a.txt",
  toolUseId: "t1",
};
const use: ThreadEvent = {
  ...ask,
  awaitingConfirmation: false,
  name: "records_delete",
  runner: "dataembed",
};
const held: ThreadEvent = { approvalId: "a1", id: "p1", kind: "approvalPending", toolUseId: "t1" };

const stepOf = (state: ThreadState) => {
  const [item] = state.items;
  return item?.kind === "tool" ? item.call.step : assert.fail("no call");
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
      allow,
      listed,
    ];
    assert.deepEqual(fold([...events, ...events]), fold(events));
  });

  test("a call goes from asking to running to done; a denied one stays denied", () => {
    assert.deepEqual(stepOf(fold([ask])), { kind: "asking" });
    const allowed = fold([ask, allow]);
    assert.deepEqual(stepOf(allowed), { kind: "running" });
    assert.deepEqual(stepOf(threadReducer(allowed, listed)), { kind: "done", result: "a.txt" });
    const denied = fold([
      ask,
      { id: "c1", kind: "toolConfirmation", result: "deny", toolUseId: "t1" },
      { id: "c2", kind: "toolConfirmation", result: "allow", toolUseId: "t1" },
    ]);
    assert.deepEqual(stepOf(denied), { kind: "denied" });
  });

  test("a held call waits for its approval", () => {
    assert.deepEqual(stepOf(fold([use, held])), { approvalId: "a1", kind: "held" });
  });

  test("a settled call takes no later event", () => {
    const failed: ThreadEvent = { ...listed, id: "r2", isError: true, summary: "Boom" };
    assert.deepEqual(
      stepOf(
        fold([
          ask,
          { id: "c1", kind: "toolConfirmation", result: "deny", toolUseId: "t1" },
          failed,
        ]),
      ),
      { kind: "denied" },
    );
    assert.deepEqual(stepOf(fold([use, held, listed])), { approvalId: "a1", kind: "held" });
    assert.deepEqual(stepOf(fold([use, listed, failed])), { kind: "done", result: "a.txt" });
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
