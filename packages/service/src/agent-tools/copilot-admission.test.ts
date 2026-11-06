// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { mintAgentToken } from "../agent/agent-token";
import { setPluginEnabled } from "../plugins/runtime";
import { COPILOT_OFF_MESSAGE } from "../routers/agent-router";
import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { NO_LONGER_A_MEMBER_MESSAGE } from "../workspace/resolve-workspace";
import { admitCopilotRequest } from "./copilot-admission";
import type { CopilotDecision } from "./copilot-auth";

/**
 * The eve channel's admission: while the copilot is off, nothing starts or continues work, but
 * a session can still be cancelled and retired (deleting a thread does that); someone no longer
 * a member reaches nothing.
 */

const SESSION = "wrun_A";
const WORK_ROUTES = [
  ["POST", `/eve/v1/session/${SESSION}`],
  ["GET", `/eve/v1/session/${SESSION}/stream`],
] as const;
const STOP_ROUTES = [
  ["POST", `/eve/v1/session/${SESSION}/cancel`],
  ["POST", `/eve/v1/session/${SESSION}/reset`],
] as const;

const refusalOf = (decision: CopilotDecision) => (decision.ok ? null : decision.message);

/** A session route's request (only session creation reads an `operationId`). */
const admit = (method: string, pathname: string, token: string) =>
  admitCopilotRequest({ method, operationId: null, pathname, token });

describe("copilot admission", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  const threadId = randomUUID();

  const tokens = (userId: string) => {
    const claims = { organizationId: fixture.organizationId, threadId, userId };
    return {
      creation: mintAgentToken({ ...claims, eveSessionId: null }).token,
      session: mintAgentToken({ ...claims, eveSessionId: SESSION }).token,
    };
  };

  const create = (token: string) =>
    admitCopilotRequest({
      method: "POST",
      operationId: threadId,
      pathname: "/eve/v1/session",
      token,
    });

  before(async () => {
    fixture = await createTestWorkspace("Copilot Admission");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("on: a member's token opens every route it is for", async () => {
    const { creation, session } = tokens(fixture.userId);
    assert.equal(refusalOf(await create(creation)), null);
    for (const [method, pathname] of [...WORK_ROUTES, ...STOP_ROUTES]) {
      const decision = await admit(method, pathname, session);
      assert.equal(refusalOf(decision), null, `${method} ${pathname}`);
    }
  });

  test("off: nothing starts or continues work, but a session can still be stopped", async () => {
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "copilot" });
    const { creation, session } = tokens(fixture.userId);
    assert.equal(refusalOf(await create(creation)), COPILOT_OFF_MESSAGE);
    for (const [method, pathname] of WORK_ROUTES) {
      const decision = await admit(method, pathname, session);
      assert.equal(refusalOf(decision), COPILOT_OFF_MESSAGE, `${method} ${pathname}`);
    }
    for (const [method, pathname] of STOP_ROUTES) {
      const decision = await admit(method, pathname, session);
      assert.equal(refusalOf(decision), null, `${method} ${pathname}`);
      assert.equal(decision.ok && decision.principal.attributes.sessionId, SESSION);
    }
  });

  test("someone who isn't a member can't even stop a session", async () => {
    const { session } = tokens(randomUUID());
    for (const [method, pathname] of [...WORK_ROUTES, ...STOP_ROUTES]) {
      const decision = await admit(method, pathname, session);
      assert.equal(refusalOf(decision), NO_LONGER_A_MEMBER_MESSAGE, `${method} ${pathname}`);
    }
  });

  test("a token that doesn't open the route is refused before anything is read", async () => {
    const { creation, session } = tokens(fixture.userId);
    assert.deepEqual(await admit("POST", "/eve/v1/session/wrun_B/reset", session), {
      message: "This token is for a different conversation.",
      ok: false,
      status: 403,
    });
    assert.equal(
      refusalOf(await admit("POST", `/eve/v1/session/${SESSION}/reset`, creation)),
      "This token can only start a conversation.",
    );
    const missing = await admitCopilotRequest({
      method: "POST",
      operationId: null,
      pathname: `/eve/v1/session/${SESSION}/reset`,
      token: null,
    });
    assert.equal(!missing.ok && missing.status, 401);
  });
});
