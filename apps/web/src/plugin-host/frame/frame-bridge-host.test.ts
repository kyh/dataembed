import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate, setTimeout } from "node:timers/promises";

import { ORPCError } from "@orpc/client";
import type { FrameNavigateTarget, FrameToastTone } from "@repo/contract/plugin/frame-bridge";
import { FRAME_CONNECT } from "@repo/contract/plugin/frame-bridge";
import type { RecordPage } from "@repo/contract/record/record-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import { environmentManager, QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { orpc, procedureUtilsOver } from "#/orpc/client.ts";

import type { FrameBridgeOptions, FrameContextMessage } from "./frame-bridge-host.ts";
import { frameConnection, hearFrameConnects, MAX_READS_OBSERVED } from "./frame-bridge-host.ts";

// WARNING: Query counts a runtime without `window` as a server and collects no unused reads; the bridge's release of them is under test.
environmentManager.setIsServer(() => false);

const appWindow = new EventTarget();

hearFrameConnects(appWindow);

const WORKSPACE = "acme-k3x9q0";
const OTHER_WORKSPACE = "other-q1w2e3";
const HOUR_MS = 60 * 60 * 1000;

const PAGE: RecordPage = {
  nextCursor: null,
  referenceLabels: {},
  records: [],
  total: { count: 0, kind: "exact" },
};

const CONTEXT: FrameContextMessage = {
  context: { object: "companies", recordId: "7" },
  themeTokens: { primary: "oklch(0.2 0 0)" },
  type: "context",
};

const OUT_OF_VIEW = {
  code: "FORBIDDEN",
  message: "The page went out of view before the viewer answered",
};

interface Sent {
  body: JsonObject;
  route: string;
}

type Answer = (route: string) => Response | Promise<Response>;

const servers = new WeakMap<TestContext, { answer: Answer; sent: Sent[] }>();

const fakeServer = (t: TestContext, answer: Answer) => {
  const sent: Sent[] = [];
  servers.set(t, { answer, sent });

  return sent;
};

const rpcAnswerSchema = z.object({ json: jsonValueSchema });
const rpcRefusalSchema = z.object({ code: z.string(), message: z.string() });

const proceduresFor = (t: TestContext) =>
  procedureUtilsOver(async (path, input) => {
    const server = servers.get(t);
    assert.ok(server, "the test answers the calls it lets through");
    const route = path.join(".");
    server.sent.push({ body: input, route });
    const response = await server.answer(route);
    const { json } = rpcAnswerSchema.parse(await response.json());

    if (!response.ok) {
      const { code, message } = rpcRefusalSchema.parse(json);

      throw new ORPCError(code, { message });
    }

    return json;
  });

const answering =
  (json: JsonValue, status = 200) =>
  () =>
    Response.json({ json }, { status });

interface Heard {
  asked: [string, JsonObject][];
  navigated: FrameNavigateTarget[];
  resized: number[];
  toasts: [string, FrameToastTone][];
}

interface Viewer {
  acting: boolean;
  answer: (signal: AbortSignal) => Promise<boolean>;
}

const AGREEING: Viewer = { acting: true, answer: async () => await Promise.resolve(true) };

const queryClientForTest = () =>
  new QueryClient({
    defaultOptions: {
      mutations: { gcTime: 0, retry: false },
      queries: { retry: false, staleTime: 30 * 1000 },
    },
  });

const frameWindow = (t: TestContext) => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => {
    port1.close();
  });

  return port2;
};

const optionsFor = (t: TestContext, calls: readonly string[], viewer = AGREEING) => {
  const heard: Heard = { asked: [], navigated: [], resized: [], toasts: [] };
  const queryClient = queryClientForTest();
  t.after(() => {
    queryClient.clear();
  });
  const iframe = { window: frameWindow(t) };

  const options: FrameBridgeOptions = {
    calls,
    confirm: async (call, input, signal) => {
      heard.asked.push([call, input]);

      return await viewer.answer(signal);
    },
    context: () => CONTEXT,
    frame: () => iframe.window,
    navigate: (to) => {
      heard.navigated.push(to);
    },
    procedures: proceduresFor(t),
    queryClient,
    resize: (height) => {
      heard.resized.push(height);
    },
    toast: (message, tone) => {
      heard.toasts.push([message, tone]);
    },
    viewerActing: () => viewer.acting,
    workspace: WORKSPACE,
  };

  return { heard, iframe, options, queryClient };
};

const frameEnd = (port: MessagePort) => {
  const inbox: JsonValue[] = [];
  port.addEventListener("message", (event: MessageEvent<JsonValue>) => {
    inbox.push(event.data);
  });
  port.start();

  const next = async (deadline = Date.now() + 2000) => {
    const [message] = inbox.splice(0, 1);

    if (message !== undefined) {
      return message;
    }

    assert.ok(Date.now() < deadline, "the host never answered");
    await setImmediate();

    return await next(deadline);
  };

  return {
    inbox,
    next,
    post: (message: JsonObject) => {
      port.postMessage(message);
    },
  };
};

const connectFrom = (t: TestContext, source: MessageEventSource, nonce: string) => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => {
    port1.close();
  });
  appWindow.dispatchEvent(
    new MessageEvent("message", { data: { nonce, type: FRAME_CONNECT }, ports: [port2], source }),
  );

  return frameEnd(port1);
};

const bridged = async (t: TestContext, calls: readonly string[], viewer = AGREEING) => {
  const { heard, iframe, options, queryClient } = optionsFor(t, calls, viewer);
  const connection = frameConnection();
  const hide = connection.serve(options);
  t.after(hide);
  const frame = connectFrom(t, iframe.window, connection.nonce);
  assert.deepEqual(await frame.next(), CONTEXT, "told the context as it connects");

  return { connection, frame, heard, hide, iframe, options, queryClient };
};

describe("a frame's bridge", () => {
  test("runs a declared read as the viewer, in the panel's workspace whatever the frame names", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { frame } = await bridged(t, ["records.list"]);
    frame.post({
      id: 0,
      input: { object: "deals", workspace: OTHER_WORKSPACE },
      path: "records.list",
      type: "call",
    });
    assert.deepEqual(await frame.next(), { data: PAGE, id: 0, ok: true, type: "result" });
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.route, "records.list");
    assert.deepEqual(sent[0]?.body, { object: "deals", workspace: WORKSPACE });
  });

  test("refuses what the panel didn't declare, what can't be undone and what's for people, calling nothing", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { frame } = await bridged(t, ["records.delete", "workspaces.list", "records.list"]);

    const refusals = {
      "records.delete": "records.delete can't be undone, so a panel may not call it",
      "records.update": "records.update isn't among the calls this panel declares",
      "workspaces.list": "workspaces.list is for people only, in the app",
    };

    await runInOrder(Object.entries(refusals).entries(), async ([index, [path, message]]) => {
      frame.post({ id: index, input: { object: "deals" }, path, type: "call" });
      assert.deepEqual(await frame.next(), {
        error: { code: "FORBIDDEN", message },
        id: index,
        ok: false,
        type: "result",
      });
    });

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
    const { frame } = await bridged(t, ["records.list"]);
    frame.post({ id: 3, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), {
      error: { code: "NOT_FOUND", message: "No object deals" },
      id: 3,
      ok: false,
      type: "result",
    });
  });

  test("writes as the app's mutations do, and tells the frame when what it read changed", async (t) => {
    const updated = { activityIds: [], records: [{ id: "7", values: {} }] };
    fakeServer(t, (route) => Response.json({ json: route === "records.list" ? PAGE : updated }));
    const { frame, heard, queryClient } = await bridged(t, ["records.list", "records.update"]);
    const written: unknown[] = [];
    t.after(
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type === "added") {
          written.push(event.mutation.options.mutationKey);
        }
      }),
    );

    await runInOrder(["deals", "people"].entries(), async ([id, object]) => {
      frame.post({ id, input: { object }, path: "records.list", type: "call" });
      assert.deepEqual(await frame.next(), { data: PAGE, id, ok: true, type: "result" });
    });

    const unread = orpc.records.list.queryKey({
      input: { object: "companies", workspace: WORKSPACE },
    });

    queryClient.setQueryData(unread, PAGE);
    frame.post({
      id: 2,
      input: { object: "companies", records: [{ recordId: "7", values: { tier: "key" } }] },
      path: "records.update",
      type: "call",
    });
    assert.deepEqual(await frame.next(), { data: updated, id: 2, ok: true, type: "result" });
    assert.deepEqual(written, [orpc.records.update.mutationKey()]);
    assert.deepEqual(
      heard.asked,
      [
        [
          "records.update",
          { object: "companies", records: [{ recordId: "7", values: { tier: "key" } }] },
        ],
      ],
      "it may overwrite: the viewer agreed first",
    );

    await queryClient.invalidateQueries({ queryKey: unread });
    await queryClient.invalidateQueries({ queryKey: orpc.workspaces.key() });
    await setTimeout(20);
    assert.deepEqual(frame.inbox, [], "nothing it read changed");

    await queryClient.invalidateQueries({ queryKey: orpc.records.key() });
    await setTimeout(20);
    assert.deepEqual(frame.inbox, [{ type: "invalidate" }], "once, however many changed");
  });

  test("lets go of a write's mutation once it answers, refused or not", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });

    const answers = [
      answering({ activityIds: [], records: [{ id: "8", values: {} }] }),
      answering({ code: "CONFLICT", defined: false, message: "Changed since" }, 409),
    ];

    fakeServer(t, () => answers.shift()?.() ?? assert.fail("a call too many"));
    const { frame, queryClient } = await bridged(t, ["records.create"]);

    await runInOrder([true, false].entries(), async ([id, ok]) => {
      frame.post({
        id,
        input: { object: "deals", records: [{ values: {} }] },
        path: "records.create",
        type: "call",
      });
      assert.partialDeepStrictEqual(await frame.next(), { id, ok });
    });

    t.mock.timers.tick(0);
    assert.equal(queryClient.getMutationCache().getAll().length, 0);
  });

  test("tells the frame of a change to what it read however long ago", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    fakeServer(t, answering(PAGE));
    const { frame, queryClient } = await bridged(t, ["records.list"]);
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), { data: PAGE, id: 0, ok: true, type: "result" });

    t.mock.timers.tick(HOUR_MS);
    await queryClient.invalidateQueries({ queryKey: orpc.records.key() });
    assert.deepEqual(await frame.next(), { type: "invalidate" });
  });

  test("tells the frame when the app drops what it read, and holds its next read of it", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    fakeServer(t, answering(PAGE));
    const { frame, queryClient } = await bridged(t, ["records.list"]);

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
    const { frame, queryClient } = await bridged(t, ["records.list"]);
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

    const answers = [
      async () => await before,
      async () => await Promise.resolve(Response.json({ json: written })),
    ];

    fakeServer(t, async () => await (answers.shift()?.() ?? assert.fail("a call too many")));
    const { frame, queryClient } = await bridged(t, ["records.list"]);
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });

    const cached = async () => {
      if (queryClient.getQueryCache().getAll().length === 0) {
        await setImmediate();
        await cached();
      }
    };

    await cached();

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
    const { frame, queryClient } = await bridged(t, ["records.list"]);

    const read = async (id: number, object: string) => {
      frame.post({ id, input: { object }, path: "records.list", type: "call" });
      assert.deepEqual(await frame.next(), { data: PAGE, id, ok: true, type: "result" });
    };

    const objects = Array.from({ length: MAX_READS_OBSERVED + 1 }, (_, index) => `o${index}`);

    await runInOrder(objects.slice(0, -1).entries(), async ([id, object]) => {
      await read(id, object);
    });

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
    await read(MAX_READS_OBSERVED + 2, "o0");
  });

  test("hands what else the frame asks to the panel, and drops what doesn't parse", async (t) => {
    const { frame, heard } = await bridged(t, []);
    frame.post({ height: 240.5, type: "resize" });
    frame.post({ to: { object: "deals", view: "Pipeline" }, type: "navigate" });
    frame.post({ to: { object: "people", recordId: "7" }, type: "navigate" });
    frame.post({ message: "Saved", tone: "success", type: "toast" });
    frame.post({ type: "fetch", url: "https://example.com" });
    frame.post({ id: -1, path: "records.list", type: "call" });
    await setTimeout(20);
    assert.deepEqual(heard, {
      asked: [],
      navigated: [
        { object: "deals", view: "Pipeline" },
        { object: "people", recordId: "7" },
      ],
      resized: [240.5],
      toasts: [["Saved", "success"]],
    });
    assert.deepEqual(frame.inbox, []);
  });

  test("writes and takes the viewer elsewhere only while they're using the panel", async (t) => {
    const sent = fakeServer(t, answering({ activityIds: [], records: [{ id: "8", values: {} }] }));
    const viewer: Viewer = { ...AGREEING, acting: false };
    const { frame, heard } = await bridged(t, ["records.create"], viewer);
    frame.post({ to: { object: "deals" }, type: "navigate" });
    frame.post({ to: { object: "people", recordId: "7" }, type: "navigate" });
    frame.post({
      id: 1,
      input: { object: "deals", records: [{ values: {} }] },
      path: "records.create",
      type: "call",
    });
    assert.deepEqual(await frame.next(), {
      error: { code: "FORBIDDEN", message: "A panel writes only while the viewer is using it" },
      id: 1,
      ok: false,
      type: "result",
    });
    assert.deepEqual([heard.navigated, sent.length], [[], 0]);

    viewer.acting = true;
    frame.post({ to: { object: "people", recordId: "7" }, type: "navigate" });
    frame.post({
      id: 2,
      input: { object: "deals", records: [{ values: {} }] },
      path: "records.create",
      type: "call",
    });
    assert.deepEqual(await frame.next(), {
      data: { activityIds: [], records: [{ id: "8", values: {} }] },
      id: 2,
      ok: true,
      type: "result",
    });
    assert.deepEqual(heard.navigated, [{ object: "people", recordId: "7" }]);
    assert.deepEqual(heard.asked, [], "a write that only adds doesn't ask");
  });

  test("asks before a write that may overwrite, one question at a time, and writes nothing on a no", async (t) => {
    const sent = fakeServer(t, answering({ activityIds: [], records: [{ id: "7", values: {} }] }));
    const answer = Promise.withResolvers<boolean>();
    const asking = Promise.withResolvers<null>();

    const { frame, heard } = await bridged(t, ["records.update"], {
      acting: true,
      answer: async () => {
        asking.resolve(null);

        return await answer.promise;
      },
    });

    const update = (id: number) => {
      frame.post({
        id,
        input: { object: "companies", records: [{ recordId: "7", values: { tier: "key" } }] },
        path: "records.update",
        type: "call",
      });
    };

    update(1);
    await asking.promise;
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

  test("withdraws its question as the page hides, and writes nothing whatever the answer", async (t) => {
    const sent = fakeServer(t, answering({ activityIds: [], records: [{ id: "7", values: {} }] }));
    const answer = Promise.withResolvers<boolean>();
    const asked = Promise.withResolvers<AbortSignal>();

    const { frame, hide } = await bridged(t, ["records.update"], {
      acting: true,
      answer: async (signal) => {
        asked.resolve(signal);

        return await answer.promise;
      },
    });

    frame.post({
      id: 1,
      input: { object: "companies", records: [{ recordId: "7", values: { tier: "key" } }] },
      path: "records.update",
      type: "call",
    });
    const signal = await asked.promise;
    assert.equal(signal.aborted, false);
    hide();
    assert.equal(signal.aborted, true, "the question goes away with the page");
    answer.resolve(true);
    assert.deepEqual(await frame.next(), { error: OUT_OF_VIEW, id: 1, ok: false, type: "result" });
    assert.equal(sent.length, 0);
  });

  test("hidden, holds the frame's calls until it shows, dropping the rest but its latest height", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { connection, frame, heard, hide, options } = await bridged(t, ["records.list"]);
    hide();
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    frame.post({ height: 120, type: "resize" });
    frame.post({ height: 240, type: "resize" });
    frame.post({ message: "Hello", type: "toast" });
    await setTimeout(20);
    assert.deepEqual(frame.inbox, []);
    assert.equal(sent.length, 0);
    assert.deepEqual(heard.resized, []);

    t.after(connection.serve(options));
    assert.deepEqual(heard.resized, [240]);
    assert.deepEqual(heard.toasts, [], "a toast from a page out of view never shows");
    assert.deepEqual(await frame.next(), { type: "invalidate" }, "what it read may have changed");
    assert.deepEqual(await frame.next(), { data: PAGE, id: 0, ok: true, type: "result" });
  });

  test("answers a call that started before the page hid: it ran", async (t) => {
    const server = Promise.withResolvers<Response>();
    const fetching = Promise.withResolvers<null>();
    fakeServer(t, async () => {
      fetching.resolve(null);

      return await server.promise;
    });
    const { frame, hide } = await bridged(t, ["records.create"]);
    frame.post({
      id: 0,
      input: { object: "companies", records: [{ values: { name: "Initech" } }] },
      path: "records.create",
      type: "call",
    });
    await fetching.promise;
    hide();
    const created = { activityIds: [], records: [{ id: "8", values: {} }] };
    server.resolve(Response.json({ json: created }));
    assert.deepEqual(await frame.next(), { data: created, id: 0, ok: true, type: "result" });
  });

  test("hidden, hears nothing of the cache, holding none of what the frame read", async (t) => {
    fakeServer(t, answering(PAGE));
    const { frame, hide, queryClient } = await bridged(t, ["records.list"]);
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    await frame.next();
    const [query] = queryClient.getQueryCache().getAll();
    assert.ok(query);
    assert.equal(query.getObserversCount(), 1);
    hide();
    assert.equal(query.getObserversCount(), 0);
    await queryClient.invalidateQueries();
    await setTimeout(20);
    assert.deepEqual(frame.inbox, []);
  });
});

describe("a frame's connection", () => {
  test("takes only its window's first connect, made before any author code ran", async (t) => {
    fakeServer(t, answering(PAGE));
    const { connection, frame, iframe } = await bridged(t, ["records.list"]);
    const later = connectFrom(t, iframe.window, connection.nonce);
    later.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    frame.post({ id: 1, input: { object: "deals" }, path: "records.list", type: "call" });
    assert.deepEqual(await frame.next(), { data: PAGE, id: 1, ok: true, type: "result" });
    assert.deepEqual(later.inbox, [], "a page the frame navigated to gets nothing");
  });

  test("takes no connect without the nonce it wrote, as from a page Safari restores into the iframe", async (t) => {
    const { iframe, options } = optionsFor(t, []);
    const connection = frameConnection();
    t.after(connection.serve(options));
    const restored = connectFrom(t, iframe.window, "11111111-1111-4111-8111-111111111111");
    restored.post({ id: 0, path: "records.list", type: "call" });
    await setTimeout(20);
    assert.deepEqual(restored.inbox, []);
    assert.equal(connection.loaded(iframe.window), "first");
  });

  test("a second load in the window closes it for good, answering nothing", async (t) => {
    const sent = fakeServer(t, answering(PAGE));
    const { connection, frame, iframe, options } = await bridged(t, ["records.list"]);
    assert.equal(connection.loaded(iframe.window), "first");
    assert.equal(connection.loaded(iframe.window), "navigated");
    connection.post(CONTEXT);
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    t.after(connection.serve(options));
    await setTimeout(20);
    assert.deepEqual(frame.inbox, []);
    assert.equal(sent.length, 0);
  });

  test("a document in a new window, as React moves the iframe, connects anew; the old one hears nothing", async (t) => {
    const server = Promise.withResolvers<Response>();
    const fetching = Promise.withResolvers<null>();
    fakeServer(t, async () => {
      fetching.resolve(null);

      return await server.promise;
    });
    const { connection, frame, hide, iframe, options } = await bridged(t, ["records.list"]);
    assert.equal(connection.loaded(iframe.window), "first");
    frame.post({ id: 0, input: { object: "deals" }, path: "records.list", type: "call" });
    await fetching.promise;
    hide();

    iframe.window = frameWindow(t);
    assert.equal(connection.loaded(iframe.window), "first", "its own document, not a navigation");
    const moved = connectFrom(t, iframe.window, connection.nonce);
    t.after(connection.serve(options));
    assert.deepEqual(await moved.next(), CONTEXT);
    server.resolve(Response.json({ json: PAGE }));
    await setTimeout(20);
    assert.deepEqual(frame.inbox, []);
    assert.deepEqual(moved.inbox, [], "an answer goes only to the document that asked");
  });

  test("sends nothing before it connects, and takes a connect heard while hidden once shown", async (t) => {
    const { iframe, options } = optionsFor(t, []);
    const connection = frameConnection();
    connection.post(CONTEXT);
    const frame = connectFrom(t, iframe.window, connection.nonce);
    await setTimeout(20);
    assert.deepEqual(frame.inbox, []);
    t.after(connection.serve(options));
    assert.deepEqual(await frame.next(), CONTEXT);
    await setTimeout(20);
    assert.deepEqual(frame.inbox, [], "a document it just connected to has read nothing");
  });
});
