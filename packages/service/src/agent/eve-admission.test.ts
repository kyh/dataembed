import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";
import { members } from "@repo/db/drizzle-schema-auth";

import { createAgentSession } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import type { EveRequest } from "./eve-admission.ts";
import { admitEveRequest } from "./eve-admission.ts";
import type { EveTokenSubject } from "./eve-token.ts";
import { EVE_TOKEN_TTL_SECONDS, eveOperationId, mintEveToken } from "./eve-token.ts";

const EVE_SESSION = "wrun_A";

const request = (method: string, pathname: string, token: string | null, operationId = null) =>
  ({ method, operationId, pathname, token }) satisfies EveRequest;

const session = (action = "") => `/eve/v1/session/${EVE_SESSION}${action}`;

const admitted = async (eveRequest: EveRequest) => {
  const admission = await admitEveRequest(eveRequest);
  assert.ok(admission.ok, `${eveRequest.method} ${eveRequest.pathname} was refused`);
};

const refusal = async (eveRequest: EveRequest) => {
  const admission = await admitEveRequest(eveRequest);
  assert.ok(!admission.ok, `${eveRequest.method} ${eveRequest.pathname} was admitted`);

  return admission.status;
};

describe("admitting requests to eve", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let creating: EveTokenSubject;
  let acting: EveTokenSubject;

  before(async () => {
    fixture = await createTestWorkspace();
    creating = {
      agentSessionId: await createAgentSession(fixture.workspaceId, fixture.userId),
      eveSessionId: null,
      eveSessionNumber: 1,
      userId: fixture.userId,
      workspaceId: fixture.workspaceId,
    };
    acting = { ...creating, eveSessionId: EVE_SESSION };
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a creation token starts its own session, as its person", async () => {
    const admission = await admitEveRequest({
      method: "POST",
      operationId: eveOperationId(creating.agentSessionId, 1),
      pathname: "/eve/v1/session",
      token: await mintEveToken(creating),
    });

    assert.deepEqual(admission, {
      ok: true,
      principal: {
        attributes: {
          agentSessionId: creating.agentSessionId,
          eveSessionNumber: "1",
          workspaceId: fixture.workspaceId,
        },
        authenticator: "dataembed",
        issuer: "dataembed",
        principalId: fixture.userId,
        principalType: "user",
        subject: fixture.userId,
      },
    });
  });

  test("a session token sends to, streams, compacts, cancels and ends only its session", async () => {
    const sessionToken = await mintEveToken(acting);

    await runInOrder(
      [
        ["POST", session()],
        ["POST", session("/")],
        ["GET", session("/stream")],
        ["POST", session("/compact")],
        ["POST", session("/cancel")],
        ["POST", session("/end")],
      ] as const,
      async ([method, pathname]) => {
        await admitted(request(method, pathname, sessionToken));
      },
    );

    await runInOrder(
      [
        ["POST", "/eve/v1/session/wrun_B"],
        ["GET", session()],
        ["POST", session("/stream")],
        ["POST", session("/clear")],
        ["GET", "/eve/v1/info"],
        ["POST", "/eve/v1/session"],
      ] as const,
      async ([method, pathname]) => {
        assert.equal(await refusal(request(method, pathname, sessionToken)), 403, pathname);
      },
    );
  });

  test("without a valid token, a request is unauthenticated", async (context) => {
    const longAgo = Date.now() - (EVE_TOKEN_TTL_SECONDS + 60) * 1000;
    context.mock.timers.enable({ apis: ["Date"], now: longAgo });
    const expired = await mintEveToken(acting);
    context.mock.timers.reset();

    await runInOrder([null, "", "not-a-token", expired], async (presented) => {
      assert.equal(await refusal(request("POST", session(), presented)), 401);
    });
  });

  test("a creation token opens no session, and creates only its own numbered one", async () => {
    const creationToken = await mintEveToken(creating);
    assert.equal(await refusal(request("POST", session(), creationToken)), 403);

    await runInOrder(
      [null, randomUUID(), creating.agentSessionId, eveOperationId(creating.agentSessionId, 2)],
      async (operationId) => {
        assert.equal(
          await refusal({
            method: "POST",
            operationId,
            pathname: "/eve/v1/session",
            token: creationToken,
          }),
          403,
        );
      },
    );
  });

  test("another person's agent session is refused", async () => {
    const other = await addMember(fixture.workspaceId, "member", "Other");
    const borrowed = await mintEveToken({ ...acting, userId: other });
    assert.equal(await refusal(request("POST", session(), borrowed)), 403);
  });

  test("a removed member's session can't act but still stops", async () => {
    const removed = await addMember(fixture.workspaceId, "member", "Removed");

    const subject = {
      ...acting,
      agentSessionId: await createAgentSession(fixture.workspaceId, removed),
      userId: removed,
    };

    await db
      .delete(members)
      .where(and(eq(members.workspaceId, fixture.workspaceId), eq(members.userId, removed)));
    const removedToken = await mintEveToken(subject);
    assert.equal(await refusal(request("POST", session(), removedToken)), 403);
    assert.equal(await refusal(request("GET", session("/stream"), removedToken)), 403);

    await runInOrder(["/cancel", "/end"], async (action) => {
      await admitted(request("POST", session(action), removedToken));
    });
  });

  test("a deleted thread's session can't act but still ends", async () => {
    const subject = {
      ...acting,
      agentSessionId: await createAgentSession(fixture.workspaceId, fixture.userId),
    };

    await db
      .update(agentSessions)
      .set({ deletedAt: new Date() })
      .where(eq(agentSessions.id, subject.agentSessionId));
    const deletedToken = await mintEveToken(subject);
    assert.equal(await refusal(request("POST", session(), deletedToken)), 403);
    await admitted(request("POST", session("/end"), deletedToken));
  });
});
