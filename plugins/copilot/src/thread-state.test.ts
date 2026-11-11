import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ThreadEvent, ThreadStopReason } from "@repo/contract/agent/thread-event-schema";

import { EMPTY_THREAD, threadPhase, threadReducer } from "./thread-state";
import type { ThreadAction, ThreadState } from "./thread-state";

const fold = (actions: readonly ThreadAction[]) => {
  let state = EMPTY_THREAD;
  for (const action of actions) {
    state = threadReducer(state, action);
  }
  return state;
};

const start: ThreadEvent = { kind: "textStart", messageId: "m1" };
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

const running: ThreadEvent = { id: "s1", kind: "status", status: "running" };
const ended: ThreadEvent = { id: "s9", kind: "status", status: "ended" };
const idle = (stopReason: ThreadStopReason): ThreadEvent => ({
  id: `s-${stopReason}`,
  kind: "status",
  status: "idle",
  stopReason,
});
const failure = (message: string, retrying: boolean): ThreadEvent => ({
  id: `e-${message}`,
  kind: "error",
  message,
  retrying,
});
const caughtUp: ThreadAction = { kind: "caughtUp" };
const dropped: ThreadAction = { kind: "streamError", retrying: true };
const lost: ThreadAction = { kind: "streamError", retrying: false };
const said = (id: string, text: string): ThreadEvent => ({
  id,
  kind: "message",
  role: "person",
  text,
});
const send: ThreadAction = { kind: "send", text: "Hi" };
const sendFailed: ThreadAction = { kind: "sendFailed", message: "Offline" };

const phaseOf = (actions: readonly ThreadAction[]) => threadPhase(fold(actions));

const isStreaming = (state: ThreadState) =>
  state.items.some((item) => item.kind === "message" && item.streaming !== null);

describe("a thread as the panel shows it", () => {
  test("deltas build the agent's message block by block; the message replaces them", () => {
    const streaming = fold([start, delta(0, "Ber"), delta(1, "!"), delta(0, "lin")]);
    assert.deepEqual(streaming.items, [
      { id: "m1", kind: "message", role: "agent", streaming: ["Berlin", "!"], text: "Berlin!" },
    ]);
    const final = fold([
      start,
      delta(0, "Ber"),
      { id: "m1", kind: "message", role: "agent", text: "Berlin." },
      start,
      delta(0, "lin"),
    ]);
    assert.deepEqual(final.items, [
      { id: "m1", kind: "message", role: "agent", streaming: null, text: "Berlin." },
    ]);
  });

  test("an event folded again changes nothing", () => {
    const events: ThreadAction[] = [
      caughtUp,
      running,
      { id: "m0", kind: "message", role: "person", text: "List files" },
      ask,
      idle("requiresAction"),
      allow,
      running,
      listed,
      failure("Overloaded", true),
      failure("Gave up", false),
      idle("retriesExhausted"),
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

  test("it opens until the history is replayed, whatever that history says", () => {
    assert.deepEqual(phaseOf([running, idle("endTurn")]), { kind: "opening" });
    assert.deepEqual(phaseOf([running, idle("endTurn"), caughtUp]), { kind: "ready" });
    assert.deepEqual(phaseOf([dropped, running]), { kind: "opening" });
  });

  test("a stream lost mid-reply shows lost, with nothing left streaming", () => {
    const state = fold([caughtUp, running, said("m0", "Hi"), start, delta(0, "Hel"), lost]);
    assert.deepEqual(threadPhase(state), { kind: "lost" });
    assert.equal(isStreaming(state), false);
    assert.deepEqual(state.items.at(-1), {
      id: "m1",
      kind: "message",
      role: "agent",
      streaming: null,
      text: "",
    });
  });

  test("a reply cut by a dropped stream shows none of it until its message comes", () => {
    const resumed = fold([
      caughtUp,
      running,
      start,
      delta(0, "Berlin has 3 "),
      dropped,
      caughtUp,
      start,
      delta(0, "open deals."),
    ]);
    assert.deepEqual(threadPhase(resumed), { kind: "working", showing: "thinking" });
    assert.deepEqual(resumed.items, [
      { id: "m1", kind: "message", role: "agent", streaming: null, text: "" },
    ]);
    const final = threadReducer(resumed, {
      id: "m1",
      kind: "message",
      role: "agent",
      text: "Berlin has 3 open deals.",
    });
    assert.deepEqual(final.items, [
      {
        id: "m1",
        kind: "message",
        role: "agent",
        streaming: null,
        text: "Berlin has 3 open deals.",
      },
    ]);
  });

  test("a reply begun before this connection shows none of it until its message comes", () => {
    const message: ThreadEvent = { id: "m1", kind: "message", role: "agent", text: "All of it." };
    const begunUnseen = {
      "before the thread opened": [running, caughtUp],
      "between a drop and its reconnect": [caughtUp, running, dropped, caughtUp],
      "while the stream was lost": [caughtUp, running, lost, { kind: "reopen" }, caughtUp],
    } satisfies Record<string, ThreadAction[]>;
    for (const [when, actions] of Object.entries(begunUnseen)) {
      const midReply = fold([...actions, delta(0, "the middle of it")]);
      assert.deepEqual(midReply.items, [], when);
      assert.deepEqual(threadPhase(midReply), { kind: "working", showing: "thinking" }, when);
      assert.deepEqual(
        threadReducer(midReply, message).items,
        [{ id: "m1", kind: "message", role: "agent", streaming: null, text: "All of it." }],
        when,
      );
    }
  });

  test("an ended thread stays ended, with the error that ended it", () => {
    assert.deepEqual(phaseOf([caughtUp, ended, lost]), { error: null, kind: "ended" });
    assert.deepEqual(phaseOf([caughtUp, ended, running]), { error: null, kind: "ended" });
    assert.deepEqual(phaseOf([caughtUp, running, failure("Boom", false), ended]), {
      error: "Boom",
      kind: "ended",
    });
  });

  test("a working turn shows its reply, or whether the stream is reconnecting", () => {
    assert.deepEqual(phaseOf([caughtUp, running, dropped]), {
      kind: "working",
      showing: "reconnecting",
    });
    assert.deepEqual(phaseOf([caughtUp, idle("endTurn"), dropped]), { kind: "ready" });
    assert.deepEqual(phaseOf([caughtUp, running, start]), { kind: "working", showing: "thinking" });
    assert.deepEqual(phaseOf([caughtUp, running, start, delta(0, "Hel")]), {
      kind: "working",
      showing: "reply",
    });
    assert.deepEqual(phaseOf([caughtUp, running]), { kind: "working", showing: "thinking" });
  });

  test("only a turn that waits on an ask waits for the person", () => {
    const waiting = [caughtUp, running, ask, idle("requiresAction")];
    assert.deepEqual(phaseOf(waiting), { kind: "waitingForPerson" });
    assert.deepEqual(phaseOf([...waiting, allow]), { kind: "working", showing: "thinking" });
    assert.deepEqual(phaseOf([caughtUp, running, ask, idle("endTurn")]), { kind: "ready" });
  });

  test("a stopped turn says why; a failure shows until it works again", () => {
    assert.deepEqual(phaseOf([caughtUp, running, idle("budgetReached")]), {
      kind: "outOfBudget",
    });
    const gaveUp = [
      caughtUp,
      running,
      failure("Overloaded", true),
      failure("Gave up", false),
      idle("retriesExhausted"),
    ];
    assert.deepEqual(phaseOf(gaveUp), { kind: "failed", message: "Gave up" });
    const again = fold([...gaveUp, { ...running, id: "s2" }]);
    assert.deepEqual(threadPhase(again), { kind: "working", showing: "thinking" });
    assert.equal(again.error, null);
    assert.deepEqual(phaseOf([caughtUp, running, idle("refusal")]), {
      kind: "failed",
      message: "The copilot declined to go on. Send a message to try something else.",
    });
    assert.deepEqual(phaseOf([caughtUp, running, failure("Boom", false), idle("endTurn")]), {
      kind: "failed",
      message: "Boom",
    });
  });

  test("a turn that stops drops what was still streaming", () => {
    assert.equal(
      isStreaming(fold([caughtUp, running, start, delta(0, "Hel"), idle("endTurn")])),
      false,
    );
  });

  test("the outbox keeps a message until the stream echoes it", () => {
    assert.deepEqual(fold([send, sendFailed]).outbox, {
      kind: "failed",
      message: "Offline",
      text: "Hi",
    });
    assert.deepEqual(fold([send, said("m1", "Hi")]).outbox, { kind: "empty" });
    assert.deepEqual(fold([send, said("m1", "Hi"), sendFailed]).outbox, { kind: "empty" });
    assert.deepEqual(fold([send, sendFailed, said("m1", "Hello")]).outbox, {
      kind: "failed",
      message: "Offline",
      text: "Hi",
    });
    assert.deepEqual(fold([said("m0", "Hi"), send, { kind: "reopen" }, said("m0", "Hi")]).outbox, {
      kind: "sending",
      text: "Hi",
    });
  });
});
