import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settled } from "node:timers/promises";

import type { Failure } from "@repo/contract/failure";
import type { ThreadEvent, ThreadStopReason } from "@repo/contract/thread/thread-event-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { MutationObserver, QueryClient } from "@tanstack/react-query";

import {
  EMPTY_THREAD,
  sendLifecycle,
  threadPhase,
  threadReducer,
  threadStartedWith,
} from "./thread-state.ts";
import type { ThreadAction, ThreadState } from "./thread-state.ts";

const fold = (actions: readonly ThreadAction[], from: ThreadState = EMPTY_THREAD) => {
  let state = from;

  for (const action of actions) {
    state = threadReducer(state, action);
  }

  return state;
};

const start: ThreadEvent = { kind: "textStart", messageId: "m1" };

const delta = (text: string) =>
  ({ kind: "textDelta", messageId: "m1", text }) satisfies ThreadEvent;

const ask: ThreadEvent = {
  id: "t1",
  input: { command: "ls" },
  kind: "toolUse",
  name: "bash",
  runner: "sandbox",
};

const listed: ThreadEvent = {
  id: "r1",
  kind: "toolResult",
  outcome: "done",
  summary: "a.txt",
  toolUseId: "t1",
};

const use: ThreadEvent = {
  ...ask,
  name: "records_delete",
  runner: "dataembed",
};

const held: ThreadEvent = {
  approvalId: "a1",
  id: "p1",
  kind: "toolResult",
  outcome: "held",
  toolUseId: "t1",
};

const stopped: ThreadEvent = { id: "r3", kind: "toolResult", outcome: "stopped", toolUseId: "t1" };

const stepOf = (state: ThreadState) => {
  const [item] = state.items;

  return item?.kind === "tool" ? item.call.step : assert.fail("no call");
};

const running: ThreadEvent = { id: "s1", kind: "status", status: "running" };

const idle = (stopReason: ThreadStopReason) =>
  ({
    id: `s-${stopReason}`,
    kind: "status",
    status: "idle",
    stopReason,
  }) satisfies ThreadEvent;

const failure = (message: string, retrying: boolean) =>
  ({
    id: `e-${message}`,
    kind: "error",
    message,
    retrying,
  }) satisfies ThreadEvent;

const caughtUp: ThreadAction = { kind: "caughtUp" };
const dropped: ThreadAction = { kind: "streamDropped" };
const gone = { kind: "missing", message: "No such thread." } satisfies Failure;
const ended: ThreadAction = { failure: gone, kind: "streamEnded" };

const said = (id: string, text: string) =>
  ({
    id,
    kind: "message",
    role: "user",
    text,
  }) satisfies ThreadEvent;

const unread = (messageId: string) =>
  ({ id: "u1", kind: "messageUnread", messageId }) satisfies ThreadEvent;

const PAGE = { currentPage: { page: "home" } };

const send = (key: string, text = "Hi") =>
  ({
    context: PAGE,
    key,
    kind: "send",
    text,
  }) satisfies ThreadAction;

const sent = (key: string, messageId: string) =>
  ({ key, kind: "sent", messageId }) satisfies ThreadAction;

const sendFailed = (key: string) =>
  ({ key, kind: "sendFailed", message: "Offline" }) satisfies ThreadAction;

const phaseOf = (actions: readonly ThreadAction[], spent = false) =>
  threadPhase(fold(actions), spent);

const isStreaming = (state: ThreadState) =>
  state.items.some((item) => item.kind === "message" && item.streaming);

describe("a thread as the panel shows it", () => {
  test("deltas build the agent's message; the message replaces them", () => {
    const streaming = fold([start, delta("Ber"), delta("lin"), delta("!")]);
    assert.deepEqual(streaming.items, [
      { id: "m1", kind: "message", role: "agent", streaming: true, text: "Berlin!" },
    ]);

    const final = fold([
      start,
      delta("Ber"),
      { id: "m1", kind: "message", role: "agent", text: "Berlin." },
      start,
      delta("lin"),
    ]);

    assert.deepEqual(final.items, [
      { id: "m1", kind: "message", role: "agent", streaming: false, text: "Berlin." },
    ]);
  });

  test("an event folded again changes nothing", () => {
    const events: ThreadAction[] = [
      caughtUp,
      running,
      { id: "m0", kind: "message", role: "user", text: "List files" },
      ask,
      listed,
      failure("Overloaded", true),
      failure("Gave up", false),
      idle("retriesExhausted"),
    ];

    assert.deepEqual(fold([...events, ...events]), fold(events));
  });

  test("a call runs until its result", () => {
    assert.deepEqual(stepOf(fold([ask])), { kind: "running" });
    assert.deepEqual(stepOf(fold([ask, listed])), { kind: "done", result: "a.txt" });
  });

  test("a held call waits for its approval", () => {
    assert.deepEqual(stepOf(fold([use, held])), { approvalId: "a1", kind: "held" });
  });

  test("a call its turn stopped is stopped, not failed", () => {
    assert.deepEqual(stepOf(fold([ask, stopped])), { kind: "stopped" });
  });

  test("a settled call takes no later event", () => {
    const failed: ThreadEvent = { ...listed, id: "r2", outcome: "failed", summary: "Boom" };
    assert.deepEqual(stepOf(fold([ask, failed, listed])), { kind: "failed", result: "Boom" });
    assert.deepEqual(stepOf(fold([use, held, listed])), { approvalId: "a1", kind: "held" });
    assert.deepEqual(stepOf(fold([use, listed, failed])), { kind: "done", result: "a.txt" });
    assert.deepEqual(stepOf(fold([ask, stopped, listed])), { kind: "stopped" });
  });

  test("it opens until the history is replayed, whatever that history says", () => {
    assert.deepEqual(phaseOf([running, idle("endTurn")]), { kind: "opening" });
    assert.deepEqual(phaseOf([running, idle("endTurn"), caughtUp]), { kind: "ready" });
    assert.deepEqual(phaseOf([dropped, running]), { kind: "opening" });
  });

  test("a stream the server refused mid-reply says why, with nothing left streaming", () => {
    const state = fold([caughtUp, running, said("m0", "Hi"), start, delta("Hel"), ended]);
    assert.deepEqual(threadPhase(state, false), { failure: gone, kind: "ended" });
    assert.equal(isStreaming(state), false);
    assert.deepEqual(state.items.at(-1), {
      id: "m1",
      kind: "message",
      role: "agent",
      streaming: false,
      text: "",
    });
  });

  test("a refused stream opens again on a new attempt", () => {
    assert.deepEqual(phaseOf([caughtUp, ended, { kind: "reopen" }]), { kind: "opening" });
  });

  test("a reply cut by a dropped stream shows none of it until its message comes", () => {
    const resumed = fold([
      caughtUp,
      running,
      start,
      delta("Berlin has 3 "),
      dropped,
      caughtUp,
      start,
      delta("open deals."),
    ]);

    assert.deepEqual(threadPhase(resumed, false), { kind: "working", showing: "thinking" });
    assert.deepEqual(resumed.items, [
      { id: "m1", kind: "message", role: "agent", streaming: false, text: "" },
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
        streaming: false,
        text: "Berlin has 3 open deals.",
      },
    ]);
  });

  test("a reply begun before this connection shows none of it until its message comes", () => {
    const message: ThreadEvent = { id: "m1", kind: "message", role: "agent", text: "All of it." };

    const begunUnseen = {
      "before the thread opened": [running, caughtUp],
      "between a drop and its reconnect": [caughtUp, running, dropped, caughtUp],
      "after the server refused the stream": [
        caughtUp,
        running,
        ended,
        { kind: "reopen" },
        caughtUp,
      ],
    } satisfies Record<string, ThreadAction[]>;

    for (const [when, actions] of Object.entries(begunUnseen)) {
      const midReply = fold([...actions, delta("the middle of it")]);
      assert.deepEqual(midReply.items, [], when);
      assert.deepEqual(
        threadPhase(midReply, false),
        { kind: "working", showing: "thinking" },
        when,
      );
      assert.deepEqual(
        threadReducer(midReply, message).items,
        [{ id: "m1", kind: "message", role: "agent", streaming: false, text: "All of it." }],
        when,
      );
    }
  });

  test("a working turn shows its reply, or whether the stream is reconnecting", () => {
    assert.deepEqual(phaseOf([caughtUp, running, dropped]), {
      kind: "working",
      showing: "reconnecting",
    });
    assert.deepEqual(phaseOf([caughtUp, idle("endTurn"), dropped]), { kind: "ready" });
    assert.deepEqual(phaseOf([caughtUp, running, start]), { kind: "working", showing: "thinking" });
    assert.deepEqual(phaseOf([caughtUp, running, start, delta("Hel")]), {
      kind: "working",
      showing: "reply",
    });
    assert.deepEqual(phaseOf([caughtUp, running]), { kind: "working", showing: "thinking" });
  });

  test("a thread that spent its budget takes no message once its turn settles", () => {
    assert.deepEqual(phaseOf([caughtUp, running, idle("endTurn")], true), { kind: "outOfBudget" });
    assert.deepEqual(phaseOf([caughtUp], true), { kind: "outOfBudget" });
    assert.deepEqual(phaseOf([caughtUp, running, idle("retriesExhausted")], true), {
      kind: "outOfBudget",
    });
    assert.deepEqual(phaseOf([caughtUp, running], true), { kind: "working", showing: "thinking" });
    assert.deepEqual(phaseOf([idle("endTurn")], true), { kind: "opening" });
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
    assert.deepEqual(threadPhase(again, false), { kind: "working", showing: "thinking" });
    assert.equal(again.error, null);
    assert.deepEqual(phaseOf([caughtUp, running, idle("other")]), {
      kind: "failed",
      message: "The copilot stopped. Send a message to go on.",
    });
    assert.deepEqual(phaseOf([caughtUp, running, failure("Boom", false), idle("endTurn")]), {
      kind: "failed",
      message: "Boom",
    });
  });

  test("a stop shows at once, until the turn settles or the stop is refused", () => {
    const stop: ThreadAction = { kind: "stopRequested" };
    const stopping = [caughtUp, running, start, delta("Hel"), stop];

    assert.deepEqual(phaseOf(stopping), { kind: "stopping", showing: "reply" });
    assert.deepEqual(phaseOf([...stopping, idle("endTurn")]), { kind: "ready" });
    assert.deepEqual(phaseOf([...stopping, { kind: "stopFailed" }]), {
      kind: "working",
      showing: "reply",
    });
    assert.deepEqual(phaseOf([caughtUp, idle("endTurn"), stop]), { kind: "ready" });
    assert.deepEqual(phaseOf([caughtUp, idle("endTurn"), { kind: "stopFailed" }]), {
      kind: "ready",
    });
  });

  test("a turn that stops drops what was still streaming", () => {
    assert.equal(
      isStreaming(fold([caughtUp, running, start, delta("Hel"), idle("endTurn")])),
      false,
    );
  });

  test("the outbox keeps every message sent until the stream shows it, by its id", () => {
    const two = fold([send("a", "One"), send("b", "Two")]);
    assert.deepEqual(
      two.outbox.map(({ kind, text }) => `${kind}: ${text}`),
      ["sending: One", "sending: Two"],
      "a second steer doesn't hide the first",
    );

    const firstShown = fold([
      send("a", "One"),
      send("b", "Two"),
      sent("a", "m1"),
      said("m1", "One"),
    ]);

    assert.deepEqual(firstShown.outbox, [
      { context: PAGE, key: "b", kind: "sending", text: "Two" },
    ]);
    assert.deepEqual(fold([send("a"), sent("a", "m1")]).outbox, [
      { context: PAGE, key: "a", kind: "accepted", messageId: "m1", text: "Hi" },
    ]);
  });

  test("a person's message the stream shows while a send is on its way may be that send's: it waits for the answer, and what follows behind it", () => {
    const early = fold([caughtUp, send("a"), said("p1", "Hi"), running, start, delta("Hel")]);
    assert.deepEqual(early.items, [], "shown now, it could show twice");
    assert.equal(early.outbox.length, 1);

    const ours = threadReducer(early, sent("a", "p1"));
    assert.deepEqual(ours.outbox, []);
    assert.deepEqual(
      ours.items.map((item) => item.id),
      ["p1", "m1"],
    );
    assert.deepEqual(threadPhase(ours, false), { kind: "working", showing: "reply" });

    const anothers = threadReducer(early, sent("a", "p2"));
    assert.deepEqual(
      anothers.items.map((item) => item.id),
      ["p1", "m1"],
    );
    assert.deepEqual(anothers.outbox, [
      { context: PAGE, key: "a", kind: "accepted", messageId: "p2", text: "Hi" },
    ]);

    const failed = threadReducer(early, sendFailed("a"));
    assert.deepEqual(
      failed.items.map((item) => item.id),
      ["p1", "m1"],
    );
    assert.deepEqual(
      failed.outbox.map(({ kind }) => kind),
      ["failed"],
    );
  });

  test("a reply that waited on a send's answer when the stream dropped shows none of it either", () => {
    const waiting = [caughtUp, send("a"), said("p1", "Hi"), running, start, delta("Hel"), dropped];
    const cut = fold([...waiting, caughtUp, sent("a", "p1")]);
    assert.equal(isStreaming(cut), false);
    assert.deepEqual(threadPhase(cut, false), { kind: "working", showing: "thinking" });

    const again = fold([...waiting, caughtUp, start, delta("Hel"), delta("lo"), sent("a", "p1")]);
    assert.deepEqual(again.items.at(-1), {
      id: "m1",
      kind: "message",
      role: "agent",
      streaming: true,
      text: "Hello",
    });
  });

  test("with two sends on their way, what waits goes on only as far as the answers tell", () => {
    const two = fold([send("a", "One"), send("b", "Two"), said("p1", "One"), said("p2", "Two")]);
    const one = threadReducer(two, sent("b", "p2"));
    assert.deepEqual(one.items, [], "the first message may still be the other send's");
    const both = threadReducer(one, sent("a", "p1"));
    assert.deepEqual(
      both.items.map((item) => item.id),
      ["p1", "p2"],
    );
    assert.deepEqual(both.outbox, []);
  });

  test("the same words are another message unless the id says otherwise", () => {
    assert.deepEqual(fold([send("a"), sent("a", "m1"), said("m2", "Hi")]).outbox, [
      { context: PAGE, key: "a", kind: "accepted", messageId: "m1", text: "Hi" },
    ]);
    const replayed = fold([said("m0", "Hi"), send("a"), { kind: "reopen" }, said("m0", "Hi")]);
    assert.deepEqual(replayed.outbox, [{ context: PAGE, key: "a", kind: "sending", text: "Hi" }]);
  });

  test("a failed send keeps its words and its page until it is sent again, or given up for a new message", () => {
    const failed = fold([send("a"), sendFailed("a"), said("m1", "Hi")]);
    assert.deepEqual(failed.outbox, [
      { context: PAGE, key: "a", kind: "failed", message: "Offline", text: "Hi" },
    ]);
    assert.deepEqual(threadReducer(failed, { key: "a", kind: "discard" }).outbox, []);
    assert.deepEqual(threadReducer(failed, { kind: "giveUpFailed" }).outbox, []);
    const two = fold([send("a", "One"), send("b", "Two"), sendFailed("a"), sendFailed("b")]);
    const resent = fold([{ key: "a", kind: "discard" }, send("c", "One")], two);
    assert.deepEqual(
      resent.outbox.map(({ kind, text }) => `${kind}: ${text}`),
      ["failed: Two", "sending: One"],
    );
    assert.deepEqual(
      fold([send("a"), sent("a", "m1"), sendFailed("a")]).outbox,
      [{ context: PAGE, key: "a", kind: "accepted", messageId: "m1", text: "Hi" }],
      "only a message on its way can fail",
    );
  });

  test("a message the agent never read fails, to be sent again; any other is left", () => {
    const stoppedFirst = fold([caughtUp, running, send("a"), sent("a", "m1"), unread("m1")]);
    assert.deepEqual(stoppedFirst.outbox, [
      {
        context: PAGE,
        key: "a",
        kind: "failed",
        message: "The copilot stopped before it read this.",
        messageId: "m1",
        text: "Hi",
      },
    ]);
    assert.deepEqual(
      fold([send("a"), sent("a", "m1"), unread("m9")]).outbox.map(({ kind }) => kind),
      ["accepted"],
      "another message's",
    );
    const shown = fold([send("a"), sent("a", "m1"), said("m1", "Hi"), unread("m1")]);
    assert.deepEqual([shown.outbox, shown.items.length], [[], 1], "one the stream showed");
    const early = fold([caughtUp, running, send("a"), unread("m1"), sent("a", "m1")]);
    assert.deepEqual(
      early.outbox.map(({ kind }) => kind),
      ["failed"],
    );
  });

  test("each send's answer finds its own message, however many are on their way", async () => {
    let state = EMPTY_THREAD;
    const answers: PromiseWithResolvers<{ messageId: string }>[] = [];

    const sending = new MutationObserver(new QueryClient(), {
      ...sendLifecycle((action) => {
        state = threadReducer(state, action);
      }),
      mutationFn: async (_sent: { context: JsonObject; message: string }) => {
        const answer = Promise.withResolvers<{ messageId: string }>();
        answers.push(answer);

        return await answer.promise;
      },
    });

    const shown = () => state.outbox.map(({ kind, text }) => `${kind}: ${text}`);

    const outcomes = Promise.allSettled([
      sending.mutate({ context: PAGE, message: "One" }),
      sending.mutate({ context: PAGE, message: "Two" }),
    ]);

    await settled();
    assert.deepEqual(shown(), ["sending: One", "sending: Two"]);
    const [first, second] = answers;
    assert.ok(first && second);
    second.resolve({ messageId: "m2" });
    first.reject(new Error("Offline"));
    await outcomes;
    assert.deepEqual(shown(), ["failed: One", "accepted: Two"]);
    assert.deepEqual(state.outbox[0], {
      context: PAGE,
      key: state.outbox[0]?.key,
      kind: "failed",
      message: "Offline",
      text: "One",
    });
  });

  test("a thread just started shows its first message until its history brings it", () => {
    const opened = threadStartedWith({ context: PAGE, messageId: "1:dlv_1", text: "Hi" });
    assert.deepEqual(threadPhase(opened, false), { kind: "opening" });
    assert.deepEqual(opened.outbox, [
      { context: PAGE, key: "1:dlv_1", kind: "accepted", messageId: "1:dlv_1", text: "Hi" },
    ]);
    const replayed = threadReducer(opened, said("1:dlv_1", "Hi"));
    assert.deepEqual(replayed.outbox, []);
    assert.equal(replayed.items.length, 1);
    assert.deepEqual(threadStartedWith(null), EMPTY_THREAD);
  });
});
