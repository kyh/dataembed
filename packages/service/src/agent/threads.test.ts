import "../testing/test-env";

import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { after, before, describe, test } from "node:test";

import { COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentThread } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { setAiApiKey } from "../ai/ai-settings";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { FakeAnthropic } from "../testing/fake-anthropic";
import { startFakeAnthropic } from "../testing/fake-anthropic";
import { waitFor } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { apiKeyWorkspace, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { verifyAgentToken } from "./agent-token";
import {
  deleteThread,
  listThreads,
  touchCopilotThread,
  renameThread,
  startThread,
  threadToken,
} from "./threads";

const BYPASS = "protection-bypass-secret";

/**
 * Copilot threads against a stand-in for eve's HTTP channel: the server creates the eve session
 * with a creation token (no session yet) and create-once semantics, binds it to the thread and
 * hands the browser a token pinned to it. Failures leave no thread behind.
 */
const createBody = z.object({
  clientContext: z.record(z.string(), z.string()).optional(),
  message: z.string(),
  operationId: z.string(),
});

interface EveCall {
  authorization: string;
  body: string;
  bypass: string | string[] | undefined;
  path: string;
}

describe("copilot threads", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let server: Server;
  let origin = "";
  let failCreates = false;
  let anthropic: FakeAnthropic;
  const calls: EveCall[] = [];

  before(async () => {
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET = BYPASS;
    fixture = await createTestWorkspace("Thread Owner");
    anthropic = await startFakeAnthropic("sk-ant-test");
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks).toString("utf-8");
      calls.push({
        authorization: request.headers.authorization ?? "",
        body,
        bypass: request.headers["x-vercel-protection-bypass"],
        path: request.url ?? "",
      });
      if (request.url === "/eve/v1/session" && !failCreates) {
        response.writeHead(202, { "content-type": "application/json" });
        response.end(
          JSON.stringify({ ok: true, sessionId: `wrun_${calls.length}`, status: "accepted" }),
        );
        return;
      }
      response.writeHead(request.url?.endsWith("/reset") ? 200 : 503);
      response.end("{}");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    origin = `http://127.0.0.1:${z.object({ port: z.number() }).parse(server.address()).port}`;
  });

  after(async () => {
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET = "";
    await anthropic.stop();
    server.closeAllConnections();
    server.close();
    await fixture.remove();
    await closeTestPools();
  });

  test("refuses to start while AI isn't configured, leaving nothing behind", async () => {
    await assert.rejects(
      startThread(fixture.workspace, { message: "Hello" }, origin),
      (error: Error) =>
        hasCode("PRECONDITION_FAILED")(error) && /AI is not configured/u.test(error.message),
    );
    assert.equal(calls.length, 0);
    assert.deepEqual(await listThreads(fixture.workspace), []);
  });

  test("starts a thread: creates the eve session server-side and returns a pinned token", async () => {
    await setAiApiKey(fixture.workspace, {
      apiKey: "sk-ant-test",
      model: "claude-sonnet-5",
      provider: "anthropic",
    });
    const message = `  Which   deals\nclose this quarter? ${"x".repeat(100)}`;
    const started = await startThread(
      fixture.workspace,
      { clientContext: { object: "deals" }, message },
      origin,
    );
    const [call] = calls;
    assert.equal(call?.path, "/eve/v1/session");
    assert.equal(call.bypass, BYPASS);
    const body = createBody.parse(JSON.parse(call?.body ?? "{}"));
    assert.deepEqual(body, {
      clientContext: { object: "deals" },
      message,
      operationId: started.thread.id,
    });
    const creation = verifyAgentToken(call?.authorization.replace("Bearer ", "") ?? "");
    assert.equal(creation?.sid, null);
    assert.equal(creation?.thread, started.thread.id);
    assert.equal(creation?.sub, fixture.userId);
    assert.equal(creation?.org, fixture.organizationId);

    assert.equal(started.thread.eveSessionId, "wrun_1");
    // The first message on one line, cut to 80 characters.
    assert.equal(started.thread.title, `Which deals close this quarter? ${"x".repeat(47)}…`);
    const browser = verifyAgentToken(started.token);
    assert.equal(browser?.sid, "wrun_1");
    assert.equal(browser?.thread, started.thread.id);
    assert.equal(new Date(started.expiresAt).getTime(), (browser?.exp ?? 0) * 1000);
  });

  test("mints fresh tokens, renames and lists only your own threads", async () => {
    const [thread] = await listThreads(fixture.workspace);
    assert.ok(thread);
    const minted = await threadToken(fixture.workspace, thread.id);
    assert.equal(verifyAgentToken(minted.token)?.sid, thread.eveSessionId);
    const renamed = await renameThread(fixture.workspace, {
      threadId: thread.id,
      title: "Q3 deals",
    });
    assert.equal(renamed.title, "Q3 deals");

    const stranger = await createTestWorkspace("Stranger");
    try {
      const sameOrg = { ...stranger.workspace, organizationId: fixture.organizationId };
      assert.deepEqual(await listThreads(sameOrg), []);
      await assert.rejects(threadToken(sameOrg, thread.id), hasCode("NOT_FOUND"));
      await assert.rejects(
        renameThread(sameOrg, { threadId: thread.id, title: "Mine now" }),
        hasCode("NOT_FOUND"),
      );
      assert.equal(await deleteThread(sameOrg, thread.id, origin), false);
    } finally {
      await stranger.remove();
    }
    await assert.rejects(
      listThreads(apiKeyWorkspace(fixture.organizationId, ["records:read"])),
      hasCode("FORBIDDEN"),
    );
  });

  test("a follow-up message moves its thread to the top", async () => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    const [older, newer] = await db
      .insert(agentThread)
      .values(
        [hourAgo, new Date(Date.now() - 60_000)].map((updatedAt, index) => ({
          organizationId: fixture.organizationId,
          title: `Thread ${index}`,
          updatedAt,
          userId: fixture.userId,
        })),
      )
      .returning();
    assert.ok(older && newer);
    const principal = (threadId: string, userId = fixture.userId) => ({
      attributes: { organizationId: fixture.organizationId, threadId },
      principalId: userId,
    });
    // Someone else's principal can't touch the thread.
    await touchCopilotThread(principal(older.id, "someone-else"));
    const untouched = await listThreads(fixture.workspace);
    assert.notEqual(untouched[0]?.id, older.id);
    await touchCopilotThread(principal(older.id));
    const [first] = await listThreads(fixture.workspace);
    assert.equal(first?.id, older.id);
    // Malformed principals are ignored, never thrown.
    await touchCopilotThread({ attributes: {}, principalId: fixture.userId });
    await touchCopilotThread(principal("not-a-uuid"));
    await db.delete(agentThread).where(inArray(agentThread.id, [older.id, newer.id]));
  });

  test("fails cleanly when eve can't start the session", async () => {
    failCreates = true;
    const before_ = await listThreads(fixture.workspace);
    await assert.rejects(startThread(fixture.workspace, { message: "Hello again" }, origin), {
      code: "BAD_GATEWAY",
      message: COPILOT_UNREACHABLE_MESSAGE,
    });
    await assert.rejects(
      startThread(fixture.workspace, { message: "Anyone there?" }, "http://127.0.0.1:9"),
      hasCode("BAD_GATEWAY"),
    );
    const afterFailures = await listThreads(fixture.workspace);
    assert.equal(afterFailures.length, before_.length);
    failCreates = false;
  });

  test("deletes a thread and retires its eve session", async () => {
    const [thread] = await listThreads(fixture.workspace);
    assert.ok(thread);
    assert.equal(await deleteThread(fixture.workspace, thread.id, origin), true);
    const reset = await waitFor(() =>
      Promise.resolve(
        calls.find((call) => call.path === `/eve/v1/session/${thread.eveSessionId}/reset`),
      ),
    );
    assert.equal(
      verifyAgentToken(reset.authorization.replace("Bearer ", ""))?.sid,
      thread.eveSessionId,
    );
    assert.equal(reset.bypass, BYPASS);
    assert.equal(await db.query.agentThread.findFirst({ where: { id: thread.id } }), undefined);
    assert.equal(await deleteThread(fixture.workspace, thread.id, origin), false);
  });
});
