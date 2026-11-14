import "@/testing/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate, setTimeout } from "node:timers/promises";
import { QueryClient } from "@tanstack/react-query";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { FrameNavigateTarget, FrameToastTone } from "@repo/contract/plugin/frame-bridge";
import type { RecordPage } from "@repo/contract/record/record-schema";
import { orpc } from "@/orpc/client";

import type { FrameBridgeOptions, FrameContextMessage, FrameWindow } from "./frame-bridge-host";
import { frameConnection, MAX_READS_OBSERVED, openFrameBridge } from "./frame-bridge-host";

const WORKSPACE = "acme-k3x9q0";
const OTHER_WORKSPACE = "other-q1w2e3";
/** Long past the five minutes the cache keeps a query nothing observes. */
const HOUR_MS = 60 * 60 * 1000;
const PAGE: RecordPage = {
  nextCursor: null,
  referenceLabels: {},
  rows: [],
  total: { count: 0, kind: "exact" },
};
const CONTEXT: FrameContextMessage = {
  context: { object: "companies", recordId: "7" },
  themeTokens: { primary: "oklch(0.2 0 0)" },
  type: "context",
};

interface Sent {
  body: JsonObject;
  url: string;
}

/** Answers every call the app's client makes with `answer`, and keeps what each sent. */
const fakeServer = (t: TestContext, answer: (url: string) => Response) => {
  const sent: Sent[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    sent.push({ body: JSON.parse(String(init.body)).json, url });
    return Promise.resolve(answer(url));
  });
  return sent;
};

const answering =
  (json: JsonValue, status = 200) =>
  () =>
    Response.json({ json }, { status });

interface Heard {
  /** The writes the viewer was asked about, with their input. */
  asked: [string, JsonObject][];
  navigated: FrameNavigateTarget[];
  opened: [string, string][];
  resized: number[];
  toasts: [string, FrameToastTone][];
}

/** How the viewer behaves: whether they're using the panel, and what they answer when asked. */
interface Viewer {
  acting: boolean;
  answer: (signal: AbortSignal) => Promise<boolean>;
}

const AGREEING: Viewer = { acting: true, answer: () => Promise.resolve(true) };

/**
 * A mutation leaves the cache as soon as nothing holds it: one still there was never let go. A
 * query's answer is fresh a while, as in the app.
 */
const queryClientForTest = () =>
  new QueryClient({
    defaultOptions: {
      mutations: { gcTime: 0, retry: false },
      queries: { retry: false, staleTime: 30 * 1000 },
    },
  });

const optionsFor = (t: TestContext, calls: readonly string[], viewer = AGREEING) => {
  const heard: Heard = { asked: [], navigated: [], opened: [], resized: [], toasts: [] };
  const queryClient = queryClientForTest();
  t.after(() => queryClient.clear());
  const options: FrameBridgeOptions = {
    calls,
    confirm: (call, input, signal) => {
      heard.asked.push([call, input]);
      return viewer.answer(signal);
    },
    navigate: (to) => heard.navigated.push(to),
    openRecord: (object, recordId) => heard.opened.push([object, recordId]),
    queryClient,
    resize: (height) => heard.resized.push(height),
    toast: (message, tone) => heard.toasts.push([message, tone]),
    viewerActing: () => viewer.acting,
    workspace: WORKSPACE,
  };
  return { heard, options, queryClient };
};

/** The frame's end of a bridge: what it posts, and what the host answers, in order. */
const frameEnd = (port: MessagePort) => {
  const inbox: JsonValue[] = [];
  port.addEventListener("message", (event: MessageEvent<JsonValue>) => inbox.push(event.data));
  port.start();
  // By the event loop's turns, not a timer: it answers too in a test whose timers are mocked.
  const next = async (deadline = Date.now() + 2000): Promise<JsonValue> => {
    const [message] = inbox.splice(0, 1);
    if (message !== undefined) {
      return message;
    }
    assert.ok(Date.now() < deadline, "the host never answered");
    await setImmediate();
    return next(deadline);
  };
  return {
    inbox,
    next,
    post: (message: JsonObject) => port.postMessage(message),
  };
};

const bridged = (t: TestContext, calls: readonly string[], viewer = AGREEING) => {
  const channel = new MessageChannel();
  const { heard, options, queryClient } = optionsFor(t, calls, viewer);
  const bridge = openFrameBridge(channel.port1, options);
  t.after(() => {
    bridge.close();
    channel.port2.close();
  });
  return { bridge, frame: frameEnd(channel.port2), heard, queryClient };
};

describe("a frame's bridge", () => {
  test("runs a declared read as the viewer, in the panel's workspace whatever the frame names", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { frame } = bridged(t, ["records.list"]);
    frame.post({
      id: 0,
      input: { object: "deals", workspace: OTHER_WORKSPACE },
      path: "records.list",
      type: "call",
    });
    assert.deepEqual(await frame.next(), { data: PAGE, id: 0, ok: true, type: "result" });
    assert.equal(sent.length, 1);
    assert.match(sent[0]?.url ?? "", /\/api\/orpc\/records\/list$/u);
    assert.deepEqual(sent[0]?.body, { object: "deals", workspace: WORKSPACE });
  });

  test("refuses what the panel didn't declare, what can't be undone and what's for people, calling nothing", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { frame } = bridged(t, ["records.delete", "workspace.list", "records.list"]);
    const refusals = {
      "records.delete": "records.delete can't be undone, so a panel may not call it",
      "records.update": "records.update isn't among the calls this panel declares",
      "workspace.list": "workspace.list is for people only, in the app",
    };
    for (const [index, [path, message]] of Object.entries(refusals).entries()) {
      frame.post({ id: index, input: { object: "deals" }, path, type: "call" });
      assert.deepEqual(await frame.next(), {
        error: { code: "FORBIDDEN", message },
        id: index,
        ok: false,
        type: "result",
      });
    }
    frame.post({ id: 9, input: ["deals"], path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), {
      error: { code: "BAD_REQUEST", message: "A call's input is an object" },
      id: 9,
      ok: false,
      type: "result",
    });
    assert.equal(sent.length, 0);
  });

  test("hands the frame the server's refusal", async (t) => {
    fakeServer(
      t,
      answering({ code: "NOT_FOUND", defined: false, message: "No object deals" }, 404),
    );
    const { frame } = bridged(t, ["records.list"]);
    frame.post({ id: 3, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), {
      error: { code: "NOT_FOUND", message: "No object deals" },
      id: 3,
      ok: false,
      type: "result",
    });
  });

  test("writes as the app's mutations do, and tells the frame when what it read changed", async (t) => {
    const updated = { record: { id: "7", values: {} } };
    fakeServer(t, (url) => Response.json({ json: url.endsWith("/list") ? PAGE : updated }));
    const { frame, heard, queryClient } = bridged(t, ["records.list", "records.update"]);
    const written: unknown[] = [];
    t.after(
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type === "added") {
          written.push(event.mutation.options.mutationKey);
        }
      }),
    );
    for (const [id, object] of ["deals", "people"].entries()) {
      frame.post({ id, input: { object }, path: "records.list", type: "call" });
      assert.deepEqual(await frame.next(), { data: PAGE, id, ok: true, type: "result" });
    }
    // A read the page made, not the frame.
    const unread = orpc.records.list.queryKey({
      input: { object: "companies", workspace: WORKSPACE },
    });
    queryClient.setQueryData(unread, PAGE);
    frame.post({
      id: 2,
      input: { object: "companies", recordId: "7", values: { tier: "key" } },
      path: "records.update",
      type: "call",
    });
    assert.deepEqual(await frame.next(), { data: updated, id: 2, ok: true, type: "result" });
    assert.deepEqual(written, [orpc.records.update.mutationKey()]);
    assert.deepEqual(
      heard.asked,
      [["records.update", { object: "companies", recordId: "7", values: { tier: "key" } }]],
      "it may overwrite: the viewer agreed first",
    );

    await queryClient.invalidateQueries({ queryKey: unread });
    await queryClient.invalidateQueries({ queryKey: orpc.workspace.key() });
    await setTimeout(20);
    assert.deepEqual(frame.inbox, [], "nothing it read changed");

    await queryClient.invalidateQueries({ queryKey: orpc.records.key() });
    await setTimeout(20);
    assert.deepEqual(frame.inbox, [{ type: "invalidate" }], "once, however many changed");
  });

  test("lets go of a write's mutation once it answers, refused or not", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const answers = [
      answering({ record: { id: "8", values: {} } }),
      answering({ code: "CONFLICT", defined: false, message: "Changed since" }, 409),
    ];
    fakeServer(t, () => answers.shift()?.() ?? assert.fail("a call too many"));
    const { frame, queryClient } = bridged(t, ["records.create"]);
    for (const [id, ok] of [true, false].entries()) {
      frame.post({
        id,
        input: { object: "deals", values: {} },
        path: "records.create",
        type: "call",
      });
      assert.partialDeepStrictEqual(await frame.next(), { id, ok });
    }
    t.mock.timers.tick(0);
    assert.equal(queryClient.getMutationCache().getAll().length, 0);
  });

  test("tells the frame of a change to what it read however long ago", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    fakeServer(t, answering(PAGE));
    const { frame, queryClient } = bridged(t, ["records.list"]);
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), { data: PAGE, id: 0, ok: true, type: "result" });

    t.mock.timers.tick(HOUR_MS);
    await queryClient.invalidateQueries({ queryKey: orpc.records.key() });
    assert.deepEqual(await frame.next(), { type: "invalidate" });
  });

  test("tells the frame when the app drops what it read, and holds its next read of it", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    fakeServer(t, answering(PAGE));
    const { frame, queryClient } = bridged(t, ["records.list"]);
    const read = async (id: number) => {
      frame.post({ id, input: { object: "deals" }, path: "records.list", type: "call" });
      assert.deepEqual(await frame.next(), { data: PAGE, id, ok: true, type: "result" });
    };
    await read(0);
    queryClient.removeQueries({ queryKey: orpc.records.key() });
    assert.deepEqual(await frame.next(), { type: "invalidate" });

    await read(1);
    t.mock.timers.tick(HOUR_MS);
    await read(2);
    await queryClient.invalidateQueries({ queryKey: orpc.records.key() });
    assert.deepEqual(await frame.next(), { type: "invalidate" });
  });

  test("tells the frame of a change to what it failed to read, so it tries again", async (t) => {
    const answers = [
      answering({ code: "INTERNAL_SERVER_ERROR", defined: false, message: "Down" }, 500),
      answering(PAGE),
    ];
    fakeServer(t, () => answers.shift()?.() ?? assert.fail("a call too many"));
    const { frame, queryClient } = bridged(t, ["records.list"]);
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.partialDeepStrictEqual(await frame.next(), { id: 0, ok: false });

    await queryClient.invalidateQueries({ queryKey: orpc.records.key() });
    assert.deepEqual(await frame.next(), { type: "invalidate" });
    frame.post({ id: 1, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), { data: PAGE, id: 1, ok: true, type: "result" });
  });

  test("reads again from the server when cued, though its read in flight answered since", async (t) => {
    const written: RecordPage = { ...PAGE, total: { count: 1, kind: "exact" } };
    const { promise: before, resolve: answerBefore } = Promise.withResolvers<Response>();
    const answers = [() => before, () => Promise.resolve(Response.json({ json: written }))];
    t.mock.method(globalThis, "fetch", () => answers.shift()?.() ?? assert.fail("a call too many"));
    const { frame, queryClient } = bridged(t, ["records.list"]);
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    while (queryClient.getQueryCache().getAll().length === 0) {
      await setImmediate();
    }
    await queryClient.invalidateQueries({ queryKey: orpc.records.key() });
    answerBefore(Response.json({ json: PAGE }));
    assert.deepEqual(await frame.next(), { type: "invalidate" });
    assert.deepEqual(await frame.next(), { data: PAGE, id: 0, ok: true, type: "result" });

    frame.post({ id: 1, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), { data: written, id: 1, ok: true, type: "result" });
  });

  test("keeps only the reads the frame made most recently, and hears nothing of one it let go", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    fakeServer(t, answering(PAGE));
    const { frame, queryClient } = bridged(t, ["records.list"]);
    const read = async (id: number, object: string) => {
      frame.post({ id, input: { object }, path: "records.list", type: "call" });
      assert.deepEqual(await frame.next(), { data: PAGE, id, ok: true, type: "result" });
    };
    const objects = Array.from({ length: MAX_READS_OBSERVED + 1 }, (_, index) => `o${index}`);
    for (const [id, object] of objects.slice(0, -1).entries()) {
      await read(id, object);
    }
    // Read again, the first is among the most recent: the second is the oldest.
    await read(MAX_READS_OBSERVED, "o0");
    await read(MAX_READS_OBSERVED + 1, objects.at(-1) ?? "");
    t.mock.timers.tick(HOUR_MS);
    const cached = (object: string) =>
      queryClient.getQueryData(
        orpc.records.list.queryKey({ input: { object, workspace: WORKSPACE } }),
      ) !== undefined;
    assert.deepEqual(
      objects.filter((object) => !cached(object)),
      ["o1"],
    );
    // A cue for the read it let go would reach the frame ahead of this answer.
    await read(MAX_READS_OBSERVED + 2, "o0");
  });

  test("hands what else the frame asks to the panel, and drops what doesn't parse", async (t) => {
    const { frame, heard } = bridged(t, []);
    frame.post({ height: 240.5, type: "resize" });
    frame.post({ to: { object: "deals", view: "Pipeline" }, type: "navigate" });
    frame.post({ object: "people", recordId: "7", type: "openRecord" });
    frame.post({ message: "Saved", tone: "success", type: "toast" });
    frame.post({ type: "fetch", url: "https://example.com" });
    frame.post({ id: -1, path: "records.list", type: "call" });
    await setTimeout(20);
    assert.deepEqual(heard, {
      asked: [],
      navigated: [{ object: "deals", view: "Pipeline" }],
      opened: [["people", "7"]],
      resized: [240.5],
      toasts: [["Saved", "success"]],
    });
    assert.deepEqual(frame.inbox, []);
  });

  test("writes and takes the viewer elsewhere only while they're using the panel", async (t) => {
    const sent = fakeServer(t, answering({ record: { id: "8", values: {} } }));
    const viewer: Viewer = { ...AGREEING, acting: false };
    const { frame, heard } = bridged(t, ["records.create"], viewer);
    frame.post({ to: { object: "deals" }, type: "navigate" });
    frame.post({ object: "people", recordId: "7", type: "openRecord" });
    frame.post({
      id: 1,
      input: { object: "deals", values: {} },
      path: "records.create",
      type: "call",
    });
    assert.deepEqual(await frame.next(), {
      error: { code: "FORBIDDEN", message: "A panel writes only while the viewer is using it" },
      id: 1,
      ok: false,
      type: "result",
    });
    assert.deepEqual([heard.navigated, heard.opened, sent.length], [[], [], 0]);

    viewer.acting = true;
    frame.post({ object: "people", recordId: "7", type: "openRecord" });
    frame.post({
      id: 2,
      input: { object: "deals", values: {} },
      path: "records.create",
      type: "call",
    });
    assert.deepEqual(await frame.next(), {
      data: { record: { id: "8", values: {} } },
      id: 2,
      ok: true,
      type: "result",
    });
    assert.deepEqual(heard.opened, [["people", "7"]]);
    assert.deepEqual(heard.asked, [], "a write that only adds doesn't ask");
  });

  test("asks before a write that may overwrite, one question at a time, and writes nothing on a no", async (t) => {
    const sent = fakeServer(t, answering({ record: { id: "7", values: {} } }));
    const answer = Promise.withResolvers<boolean>();
    const { frame, heard } = bridged(t, ["records.update"], {
      acting: true,
      answer: () => answer.promise,
    });
    const update = (id: number) =>
      frame.post({
        id,
        input: { object: "companies", recordId: "7", values: { tier: "key" } },
        path: "records.update",
        type: "call",
      });
    update(1);
    await setTimeout(20);
    update(2);
    assert.deepEqual(await frame.next(), {
      error: {
        code: "TOO_MANY_REQUESTS",
        message: "The viewer is being asked about another write: wait for it",
      },
      id: 2,
      ok: false,
      type: "result",
    });
    answer.resolve(false);
    assert.deepEqual(await frame.next(), {
      error: { code: "FORBIDDEN", message: "The viewer declined" },
      id: 1,
      ok: false,
      type: "result",
    });
    assert.deepEqual(
      heard.asked.map(([call]) => call),
      ["records.update"],
    );
    assert.equal(sent.length, 0);
  });

  test("withdraws its question when it closes, and writes nothing whatever the answer", async (t) => {
    const sent = fakeServer(t, answering({ record: { id: "7", values: {} } }));
    const answer = Promise.withResolvers<boolean>();
    const asked = Promise.withResolvers<AbortSignal>();
    const { bridge, frame } = bridged(t, ["records.update"], {
      acting: true,
      answer: (signal) => {
        asked.resolve(signal);
        return answer.promise;
      },
    });
    frame.post({
      id: 1,
      input: { object: "companies", recordId: "7", values: { tier: "key" } },
      path: "records.update",
      type: "call",
    });
    const signal = await asked.promise;
    assert.equal(signal.aborted, false);
    bridge.close();
    assert.equal(signal.aborted, true, "the question goes away with the panel");
    answer.resolve(true);
    await setTimeout(20);
    assert.equal(sent.length, 0);
  });

  test("answers nothing once closed", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { bridge, frame } = bridged(t, ["records.list"]);
    bridge.close();
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    await setTimeout(20);
    assert.deepEqual(frame.inbox, []);
    assert.equal(sent.length, 0);
  });
});

/** An iframe's window as the host sees it: what it was posted, with the port it was handed. */
const fakeWindow = () => {
  const connects: { message: JsonObject; port: MessagePort | undefined; targetOrigin: string }[] =
    [];
  const frame: FrameWindow = {
    postMessage: (message, targetOrigin, transfer) => {
      const [port] = transfer;
      connects.push({ message, port, targetOrigin });
    },
  };
  return { connects, frame };
};

describe("a frame's connection", () => {
  test("closes for good when the frame loads another document: it navigated itself away", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { options } = optionsFor(t, ["records.list"]);
    let navigatedAway = 0;
    const connection = frameConnection(
      options,
      () => CONTEXT,
      () => {
        navigatedAway += 1;
      },
    );
    t.after(connection.close);
    const { connects, frame } = fakeWindow();
    connection.loaded(frame);
    const port = connects[0]?.port;
    assert.ok(port);
    t.after(() => port.close());
    const end = frameEnd(port);
    assert.deepEqual(await end.next(), CONTEXT);

    connection.loaded(frame);
    connection.loaded(frame);
    connection.post(CONTEXT);
    end.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    await setTimeout(20);
    assert.equal(connects.length, 1, "no other document gets a port");
    assert.equal(navigatedAway, 1, "the panel hears of it once");
    assert.deepEqual(end.inbox, []);
    assert.equal(sent.length, 0);
  });

  test("sends nothing before the frame loads, nor once closed", (t) => {
    const { options } = optionsFor(t, []);
    const connection = frameConnection(
      options,
      () => CONTEXT,
      () => {},
    );
    connection.post(CONTEXT);
    connection.close();
    const { connects, frame } = fakeWindow();
    connection.loaded(frame);
    assert.deepEqual(connects, []);
  });
});
