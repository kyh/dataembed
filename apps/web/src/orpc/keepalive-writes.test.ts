import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { orpc } from "./client";
import { createCallFetch, KEEPALIVE_QUOTA_BYTES } from "./keepalive-writes";
import { MUTATION_EFFECTS, READ_PROCEDURES } from "./mutation-effects";

const URL_OF_CALL = "http://localhost/api/orpc/call";
const WRITE = ["records", "update"];
const READ = ["records", "list"];
const KIB = 1024;

interface Sent {
  /** Ends the call's answer, whose headers came at once. */
  finish: () => void;
  init: RequestInit;
}

const carriedBy = ({ body, keepalive }: RequestInit) =>
  keepalive === true ? new Blob([String(body)]).size : 0;

/**
 * Chromium as measured: a keepalive fetch past the quota is refused with the TypeError of a failed
 * network, and one counts until its whole answer is in, a moment after its headers. `stalled`
 * leaves each answer open for its `finish`.
 */
const browser = ({ stalled = false } = {}) => {
  const sent: Sent[] = [];
  let carried = 0;
  const send = (_url: string, init: RequestInit) => {
    const bytes = carriedBy(init);
    if (carried + bytes > KEEPALIVE_QUOTA_BYTES) {
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    carried += bytes;
    let answer: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        answer = controller;
        controller.enqueue(new TextEncoder().encode("answer"));
      },
    });
    const finish = () => {
      carried -= bytes;
      answer?.close();
    };
    sent.push({ finish, init });
    if (!stalled) {
      setImmediate(finish);
    }
    return Promise.resolve(new Response(body));
  };
  return { send, sent };
};

const call = (bytes: number) => ({ body: "x".repeat(bytes), method: "POST" });

const keptAlive = ({ sent }: { sent: readonly Sent[] }) =>
  sent.map(({ init }) => init.keepalive === true);

/** Whether each of `procedures` went with keepalive, called at once. */
const keptAliveOf = async (procedures: readonly string[]) => {
  const page = browser();
  const callFetch = createCallFetch(page.send);
  await Promise.all(
    procedures.map((procedure) => callFetch(URL_OF_CALL, call(10), procedure.split("."))),
  );
  return keptAlive(page);
};

describe("createCallFetch", () => {
  test("sends a write with keepalive, and a read without", async () => {
    const page = browser();
    const callFetch = createCallFetch(page.send);
    await callFetch(URL_OF_CALL, call(10), WRITE);
    await callFetch(URL_OF_CALL, call(10), READ);
    assert.deepEqual(keptAlive(page), [true, false]);
  });

  test("goes by the contract: every write has keepalive, no read does", async () => {
    const writes = await keptAliveOf(Object.keys(MUTATION_EFFECTS));
    assert.ok(writes.length > 0);
    assert.ok(writes.every(Boolean), "every write has keepalive");
    const reads = await keptAliveOf(READ_PROCEDURES);
    assert.ok(reads.length > 0);
    assert.ok(!reads.some(Boolean), "no read has it");
  });

  test("sends a call of no procedure without it", async () => {
    const page = browser();
    await createCallFetch(page.send)(URL_OF_CALL, call(10), ["records", "nothing"]);
    assert.deepEqual(keptAlive(page), [false]);
  });

  test("takes a write of exactly the quota, and sends one byte more without it", async () => {
    const page = browser();
    const callFetch = createCallFetch(page.send);
    await callFetch(URL_OF_CALL, call(KEEPALIVE_QUOTA_BYTES), WRITE);
    await callFetch(URL_OF_CALL, call(KEEPALIVE_QUOTA_BYTES + 1), WRITE);
    assert.deepEqual(keptAlive(page), [true, false]);
  });

  test("weighs a body in bytes, not characters", async () => {
    const page = browser();
    const body = "é".repeat(KEEPALIVE_QUOTA_BYTES / 2 + 1);
    assert.ok(body.length < KEEPALIVE_QUOTA_BYTES);
    await createCallFetch(page.send)(URL_OF_CALL, { body, method: "POST" }, WRITE);
    assert.deepEqual(keptAlive(page), [false]);
  });

  test("sends a body with no size to tell without it", async () => {
    const page = browser();
    const callFetch = createCallFetch(page.send);
    await callFetch(URL_OF_CALL, { body: new FormData(), method: "POST" }, WRITE);
    await callFetch(URL_OF_CALL, { body: new ReadableStream(), method: "POST" }, WRITE);
    assert.deepEqual(keptAlive(page), [false, false]);
  });

  test("adds up the calls in flight: what wouldn't fit goes without it", async () => {
    const page = browser({ stalled: true });
    const callFetch = createCallFetch(page.send);
    void callFetch(URL_OF_CALL, call(40 * KIB), WRITE);
    void callFetch(URL_OF_CALL, call(24 * KIB), WRITE);
    void callFetch(URL_OF_CALL, call(1), WRITE);
    await settle();
    assert.deepEqual(keptAlive(page), [true, true, false]);
    for (const { finish } of page.sent) {
      finish();
    }
  });

  test("counts a call until its whole answer is in, not its headers", async () => {
    const page = browser({ stalled: true });
    const callFetch = createCallFetch(page.send);
    const first = callFetch(URL_OF_CALL, call(40 * KIB), WRITE);
    await settle();
    void callFetch(URL_OF_CALL, call(40 * KIB), WRITE);
    await settle();
    assert.deepEqual(keptAlive(page), [true, false], "headers alone give nothing back");

    for (const { finish } of page.sent) {
      finish();
    }
    await first;
    void callFetch(URL_OF_CALL, call(40 * KIB), WRITE);
    await settle();
    assert.deepEqual(keptAlive(page), [true, false, true], "the whole answer does");
    page.sent.at(-1)?.finish();
  });

  test("never meets the browser's refusal in a burst of writes", async () => {
    const page = browser();
    const callFetch = createCallFetch(page.send);
    const sizes = Array.from({ length: 40 }, (_, index) => ((index % 5) + 1) * 9 * KIB);
    await Promise.all(sizes.map((bytes) => callFetch(URL_OF_CALL, call(bytes), WRITE)));
    for (const bytes of sizes) {
      await callFetch(URL_OF_CALL, call(bytes), WRITE);
    }
    assert.equal(page.sent.length, sizes.length * 2);
    assert.ok(keptAlive(page).slice(sizes.length).every(Boolean), "one at a time, each fits");
  });

  test("gives its share back when a call fails, and sends nothing twice", async () => {
    const failure = new TypeError("Failed to fetch");
    const attempts: RequestInit[] = [];
    const callFetch = createCallFetch((_url, init) => {
      attempts.push(init);
      return attempts.length === 1
        ? Promise.reject(failure)
        : Promise.resolve(new Response("answer"));
    });
    await assert.rejects(callFetch(URL_OF_CALL, call(KEEPALIVE_QUOTA_BYTES), WRITE), failure);
    assert.equal(attempts.length, 1, "a failed network may have delivered it");

    await callFetch(URL_OF_CALL, call(KEEPALIVE_QUOTA_BYTES), WRITE);
    assert.equal(attempts.at(-1)?.keepalive, true);
  });

  test("gives its share back when an answer breaks off, and tells the caller", async () => {
    const failure = new TypeError("network error");
    const attempts: RequestInit[] = [];
    const broken = new ReadableStream({ start: (controller) => controller.error(failure) });
    const callFetch = createCallFetch((_url, init) => {
      attempts.push(init);
      return Promise.resolve(new Response(attempts.length === 1 ? broken : "answer"));
    });
    await assert.rejects(callFetch(URL_OF_CALL, call(KEEPALIVE_QUOTA_BYTES), WRITE), failure);

    await callFetch(URL_OF_CALL, call(KEEPALIVE_QUOTA_BYTES), WRITE);
    assert.equal(attempts.at(-1)?.keepalive, true);
  });

  test("leaves the answer for the link to read, status and headers with it", async () => {
    const callFetch = createCallFetch(() =>
      Promise.resolve(Response.json({ code: "CONFLICT" }, { status: 409 })),
    );
    const response = await callFetch(URL_OF_CALL, call(10), WRITE);
    assert.equal(response.status, 409);
    assert.equal(response.headers.get("content-type"), "application/json");
    assert.deepEqual(await response.json(), { code: "CONFLICT" });
  });

  test("hands back an empty answer as it came: a new response can't take its status", async () => {
    // `Response.error()` is as a redirect the link doesn't follow reaches it: empty, and status 0.
    for (const empty of [Response.error(), new Response(null, { status: 204 })]) {
      const callFetch = createCallFetch(() => Promise.resolve(empty));
      assert.equal(await callFetch(URL_OF_CALL, call(10), WRITE), empty);
    }
  });

  test("keeps the rest of what the link asked for", async () => {
    const page = browser();
    const { signal } = new AbortController();
    await createCallFetch(page.send)(
      URL_OF_CALL,
      { ...call(10), headers: { "x-call": "1" }, redirect: "manual", signal },
      WRITE,
    );
    const [sent] = page.sent;
    assert.deepEqual(sent?.init.headers, { "x-call": "1" });
    assert.equal(sent?.init.redirect, "manual");
    assert.equal(sent?.init.signal, signal);
  });
});

describe("the app's link", () => {
  test("sends its mutations with keepalive and its queries without", async (t) => {
    const keepalive = new Map<string, boolean | undefined>();
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      keepalive.set(new URL(url).pathname, init.keepalive);
      return Promise.resolve(Response.json({ json: { rows: [] } }));
    });
    // `client.ts` reads its origin from the window, so its link refuses to run on a server.
    Reflect.set(globalThis, "window", { location: { origin: "http://localhost" } });
    t.after(() => Reflect.deleteProperty(globalThis, "window"));

    const queryClient = new QueryClient();
    await queryClient.fetchQuery(
      orpc.records.list.queryOptions({ input: { limit: 1, object: "companies" } }),
    );
    await new MutationObserver(queryClient, orpc.records.update.mutationOptions()).mutate({
      object: "companies",
      recordId: "record",
      values: {},
    });

    assert.deepEqual(
      [...keepalive],
      [
        ["/api/orpc/records/list", undefined],
        ["/api/orpc/records/update", true],
      ],
    );
  });
});
