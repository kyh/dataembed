import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { after, describe, test } from "node:test";
import type { TestContext } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { Fact } from "eve/events";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { verifyEveToken } from "./eve-token.ts";
import type { AgentCaller, AgentPlatformFailure, EveStreamEvent } from "./platform.ts";
import {
  agentPlatformClientError,
  AgentPlatformError,
  deploymentAgentPlatform,
} from "./platform.ts";

interface SentRequest {
  body: JsonObject | null;
  headers: Headers;
  method: string;
  path: string;
  query: Record<string, string>;
}

const caller: AgentCaller = {
  agentSessionId: randomUUID(),
  eveSessionNumber: 1,
  userId: randomUUID(),
  workspaceId: randomUUID(),
};

const receipt = (sessionId: string) => Response.json({ deliveryId: "dlv_1", ok: true, sessionId });

const stubEve = (t: TestContext, answer: (request: SentRequest) => Response) => {
  const requests: SentRequest[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const sent = new Request(input, init);
      const raw = await sent.text();
      const url = new URL(sent.url);

      const request: SentRequest = {
        body: raw === "" ? null : jsonObjectSchema.parse(JSON.parse(raw)),
        headers: sent.headers,
        method: sent.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
      };

      requests.push(request);

      return answer(request);
    },
  );

  return requests;
};

const subjectOf = async ({ headers }: SentRequest) => {
  const token = headers.get("authorization")?.replace(/^Bearer /u, "") ?? "";
  const verified = await verifyEveToken(token);
  assert.ok(verified.ok, "the request carried no valid token");

  return verified.subject;
};

const lineOf = (...facts: Fact[]) => ({ at: "2026-01-01T00:00:00.000Z", facts });

const streamResponse = (lines: readonly object[], ending: "stream.ended" | "stream.lease-ended") =>
  new Response(
    [{ $eve: "heartbeat" }, ...lines, { $eve: ending }]
      .map((record) => `${JSON.stringify(record)}\n`)
      .join(""),
    {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "x-eve-stream-format": "ndjson",
        "x-eve-stream-version": "27",
      },
    },
  );

const started: Fact = { data: {}, type: "session.started" };
const settled: Fact = { data: { outcome: "completed", turnId: "turn_1" }, type: "turn.settled" };

const read = async (events: AsyncIterable<EveStreamEvent>) => {
  const seen: string[] = [];

  for await (const event of events) {
    seen.push(`${event.meta.position.line}.${event.meta.position.index} ${event.type}`);
  }

  return seen;
};

const failureOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof AgentPlatformError, String(error));

    return { failure: error.failure, message: error.message };
  }

  throw new assert.AssertionError({ message: "the call didn't fail" });
};

const platform = deploymentAgentPlatform();

describe("the eve platform", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await closeTestPools();
  });

  test("creates its numbered session as its caller, with the page as client context", async (t) => {
    const requests = stubEve(t, () => receipt("sess_1"));
    const pageContext = { currentPage: { object: "companies", page: "object" } };
    assert.deepEqual(await platform.createEveSession(caller, { pageContext, text: "Hi" }), {
      deliveryId: "dlv_1",
      eveSessionId: "sess_1",
    });
    await platform.createEveSession(
      { ...caller, eveSessionNumber: 2 },
      { pageContext: {}, text: "Hi" },
    );
    const [first, second] = requests;
    assert.ok(first && second);
    assert.deepEqual([first.method, first.path], ["POST", "/eve/v1/session"]);
    assert.deepEqual(first.body, {
      clientContext: pageContext,
      message: "Hi",
      operationId: `${caller.agentSessionId}.1`,
    });
    assert.deepEqual(await subjectOf(first), { ...caller, eveSessionId: null });
    assert.deepEqual(second.body, { message: "Hi", operationId: `${caller.agentSessionId}.2` });
  });

  test("sends, compacts, cancels and ends only its own session, with that session's token", async (t) => {
    const requests = stubEve(t, () => receipt("sess_1"));
    const pageContext = { currentPage: { page: "home" } };
    assert.equal(
      await platform.send(caller, "sess_1", { pageContext, text: "And next month?" }),
      "dlv_1",
      "a message is answered with its delivery's id",
    );
    await platform.compact(caller, "sess_1");
    await platform.cancel(caller, "sess_1");
    assert.equal(await platform.end(caller, "sess_1"), "ended");
    const asked = requests.filter(({ method }) => method === "POST");
    assert.deepEqual(
      asked.map(({ path }) => path),
      [
        "/eve/v1/session/sess_1",
        "/eve/v1/session/sess_1/compact",
        "/eve/v1/session/sess_1/cancel",
        "/eve/v1/session/sess_1/end",
      ],
    );
    assert.deepEqual(
      requests
        .filter(({ method }) => method !== "POST")
        .map(({ method, path }) => `${method} ${path}`),
      ["GET /eve/v1/session/sess_1/stream"],
      "eve's client opens the session's stream beside a send, and nothing else is asked",
    );
    assert.deepEqual(asked[0]?.body, { clientContext: pageContext, message: "And next month?" });

    await runInOrder(requests, async (request) => {
      assert.deepEqual(await subjectOf(request), { ...caller, eveSessionId: "sess_1" });
    });
  });

  test("a failure is ours, by its status or eve's code", async (t) => {
    const cases: [Response, AgentPlatformFailure][] = [
      [Response.json({ error: "Bad input" }, { status: 400 }), "rejected"],
      [Response.json({ error: "Too big" }, { status: 413 }), "rejected"],
      [Response.json({ error: "No such session" }, { status: 404 }), "ended"],
      [Response.json({ error: "Gone" }, { status: 410 }), "ended"],
      [Response.json({ code: "session_not_active" }, { status: 409 }), "ended"],
      [Response.json({ code: "session_stranded" }, { status: 409 }), "ended"],
      [Response.json({ error: "Down" }, { status: 503 }), "unavailable"],
      [new Response("<html>Bad gateway</html>", { status: 502 }), "unavailable"],
    ];

    await runInOrder(cases, async ([response, failure]) => {
      stubEve(t, () => response.clone());
      const failed = await failureOf(platform.send(caller, "sess_1", { text: "Hi" }));
      assert.equal(failed.failure, failure, `${response.status}`);
      t.mock.restoreAll();
    });

    stubEve(t, () => {
      throw new TypeError("fetch failed");
    });
    const offline = await failureOf(platform.cancel(caller, "sess_1"));
    assert.equal(offline.failure, "unavailable", "a network failure");
    t.mock.restoreAll();
    stubEve(t, () => Response.json({ code: "session_not_ready" }, { status: 409 }));
    const settling = await failureOf(platform.cancel(caller, "sess_1"));
    assert.equal(settling.failure, "unavailable", "a session still taking its address");
  });

  test("our channel's refusal keeps its words; a page that isn't ours gets a plain one", async (t) => {
    stubEve(t, () => Response.json({ error: "This thread was deleted." }, { status: 403 }));
    assert.deepEqual(await failureOf(platform.send(caller, "sess_1", { text: "Hi" })), {
      failure: "refused",
      message: "This thread was deleted.",
    });
    t.mock.restoreAll();
    stubEve(t, () => new Response("<html>Forbidden</html>", { status: 401 }));
    assert.deepEqual(await failureOf(platform.send(caller, "sess_1", { text: "Hi" })), {
      failure: "refused",
      message: "The agent refused this session's call.",
    });
  });

  test("ending a session that already ended is gone, and a stream that can't open fails as ours", async (t) => {
    stubEve(t, () => Response.json({ error: "No such session" }, { status: 404 }));
    assert.equal(await platform.end(caller, "sess_1"), "gone");
    t.mock.restoreAll();
    stubEve(t, () => Response.json({ error: "Not yours." }, { status: 403 }));

    const reading = (async () => {
      for await (const _event of platform.stream(caller, "sess_1")) {
        assert.fail("a refused stream yielded an event");
      }
    })();

    assert.deepEqual(await failureOf(reading), { failure: "refused", message: "Not yours." });
  });

  test("a stream follows its session past a lease's end, from where it read to", async (t) => {
    const requests = stubEve(t, ({ query }) =>
      query.startIndex === undefined
        ? streamResponse([lineOf(started)], "stream.lease-ended")
        : streamResponse([lineOf(settled)], "stream.ended"),
    );

    assert.deepEqual(await read(platform.stream(caller, "sess_1")), [
      "0.0 session.started",
      "1.0 turn.settled",
    ]);
    assert.deepEqual(
      requests.map(({ path, query }) => [path, query]),
      [
        ["/eve/v1/session/sess_1/stream", {}],
        ["/eve/v1/session/sess_1/stream", { startIndex: "1" }],
      ],
    );

    await runInOrder(requests, async (request) => {
      assert.deepEqual(await subjectOf(request), { ...caller, eveSessionId: "sess_1" });
    });
  });

  test("an open eve's deployment fails is tried again; one of an ended session fails at once", async (t) => {
    const faltering = stubEve(t, () =>
      faltering.length === 1
        ? Response.json({ error: "Session stream unavailable." }, { status: 503 })
        : streamResponse([lineOf(started)], "stream.ended"),
    );

    assert.deepEqual(await read(platform.stream(caller, "sess_1")), ["0.0 session.started"]);
    assert.equal(faltering.length, 2);
    t.mock.restoreAll();

    const gone = [
      Response.json({ error: "Session not found." }, { status: 404 }),
      Response.json({ code: "session_not_active" }, { status: 409 }),
    ];

    await runInOrder(gone, async (response) => {
      const requests = stubEve(t, () => response.clone());
      const failed = await failureOf(read(platform.stream(caller, "sess_1")));
      assert.equal(failed.failure, "ended", `${response.status}`);
      assert.equal(requests.length, 1, `${response.status} was asked again`);
      t.mock.restoreAll();
    });
  });

  test("a preview's protection is bypassed with its secret, when the deployment has one", async (t) => {
    const requests = stubEve(t, () => receipt("sess_1"));
    const preview = deploymentAgentPlatform({ VERCEL_AUTOMATION_BYPASS_SECRET: "bypass-secret" });
    await preview.cancel(caller, "sess_1");
    await platform.cancel(caller, "sess_1");
    assert.deepEqual(
      requests.map(({ headers }) => headers.get("x-vercel-protection-bypass")),
      ["bypass-secret", null],
    );
  });
});

test("a refusal is a precondition, an outage is unavailable, the rest a conflict", (t) => {
  t.mock.method(console, "error", () => null);
  const failures = ["refused", "unavailable", "rejected", "ended"] as const;
  assert.deepEqual(
    failures.map(
      (failure) => agentPlatformClientError(new AgentPlatformError(failure, "refused")).code,
    ),
    ["PRECONDITION_FAILED", "SERVICE_UNAVAILABLE", "CONFLICT", "CONFLICT"],
  );
});

const REPO = new URL("../../../../", import.meta.url);

const workspaceSources = () =>
  ["apps", "packages", "plugins"].flatMap((group) =>
    readdirSync(new URL(`${group}/`, REPO), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => new URL(`${group}/${entry.name}/src/`, REPO))
      .filter((src) => existsSync(src))
      .flatMap((src) =>
        readdirSync(src, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name))
          .map((entry) => `${entry.parentPath}/${entry.name}`),
      ),
  );

test("the platform is the only module that imports eve's client", () => {
  const importers = workspaceSources()
    .filter((path) => !path.endsWith(".test.ts"))
    .filter((path) => /["']eve\/client["']/u.test(readFileSync(path, "utf-8")))
    .map((path) => path.slice(new URL(REPO).pathname.length));

  assert.deepEqual(importers, ["packages/service/src/agent/platform.ts"]);
});
