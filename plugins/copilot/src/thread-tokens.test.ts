import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { AgentToken } from "@repo/contract/ai/ai-schema";

import { createThreadTokens } from "./thread-tokens";

const NOW = Date.parse("2026-10-25T12:00:00.000Z");

const tokenFor = (threadId: string, token: string, expiresInMs: number): AgentToken => ({
  expiresAt: new Date(NOW + expiresInMs).toISOString(),
  thread: {
    createdAt: new Date(NOW).toISOString(),
    eveSessionId: "session-1",
    id: threadId,
    title: "Thread",
    updatedAt: new Date(NOW).toISOString(),
  },
  token,
});

describe("createThreadTokens", () => {
  test("reuses a seeded token while it has more than a minute left", async () => {
    const fetched: string[] = [];
    const tokens = createThreadTokens(
      (threadId) => {
        fetched.push(threadId);
        return Promise.resolve(tokenFor(threadId, "fresh", 900_000));
      },
      () => NOW,
    );
    tokens.seed(tokenFor("t1", "seeded", 300_000));
    assert.equal(await tokens.get("t1"), "seeded");
    assert.deepEqual(fetched, []);
  });

  test("refreshes a token that is about to expire, once for concurrent callers", async () => {
    let calls = 0;
    const tokens = createThreadTokens(
      (threadId) => {
        calls += 1;
        return Promise.resolve(tokenFor(threadId, `fresh-${calls}`, 900_000));
      },
      () => NOW,
    );
    tokens.seed(tokenFor("t1", "stale", 30_000));
    const [first, second] = await Promise.all([tokens.get("t1"), tokens.get("t1")]);
    assert.equal(first, "fresh-1");
    assert.equal(second, "fresh-1");
    assert.equal(calls, 1);
    assert.equal(await tokens.get("t1"), "fresh-1");
  });

  test("fetches on first use and after forget", async () => {
    let calls = 0;
    const tokens = createThreadTokens(
      (threadId) => {
        calls += 1;
        return Promise.resolve(tokenFor(threadId, `fresh-${calls}`, 900_000));
      },
      () => NOW,
    );
    assert.equal(await tokens.get("t2"), "fresh-1");
    tokens.forget("t2");
    assert.equal(await tokens.get("t2"), "fresh-2");
  });

  test("lets a failed refresh be retried", async () => {
    let fail = true;
    const tokens = createThreadTokens(
      (threadId) =>
        fail
          ? Promise.reject(new Error("offline"))
          : Promise.resolve(tokenFor(threadId, "ok", 900_000)),
      () => NOW,
    );
    await assert.rejects(tokens.get("t3"), /offline/u);
    fail = false;
    assert.equal(await tokens.get("t3"), "ok");
  });
});
