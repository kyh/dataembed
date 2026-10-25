import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mintAgentToken } from "../agent/agent-token";
import type { CopilotDecision } from "./copilot-auth";
import { authorizeCopilotRequest, COPILOT_AUTHENTICATOR, copilotWorkspace } from "./copilot-auth";

/** The eve channel's policy: creation tokens create, session tokens open only their session. */

const threadId = "6f1c1a6e-7f0e-4c1e-9a43-1b2f0d6c9e11";
const claims = { organizationId: "org-1", threadId, userId: "user-1" };
const sessionToken = mintAgentToken({ ...claims, eveSessionId: "wrun_A" }).token;
const creationToken = mintAgentToken({ ...claims, eveSessionId: null }).token;

const request = (overrides: {
  method?: string;
  operationId?: string | null;
  pathname: string;
  token: string | null;
}) => ({ method: "POST", operationId: null, ...overrides });

const refusal = (decision: CopilotDecision) => (decision.ok ? null : decision.status);

describe("copilot route auth", () => {
  test("a creation token creates the session for its own thread", () => {
    const decision = authorizeCopilotRequest(
      request({ operationId: threadId, pathname: "/eve/v1/session", token: creationToken }),
    );
    assert.deepEqual(decision, {
      ok: true,
      principal: {
        attributes: { organizationId: "org-1", threadId },
        authenticator: COPILOT_AUTHENTICATOR,
        issuer: "dataembed",
        principalId: "user-1",
        principalType: "user",
      },
    });
  });

  test("a creation token can't create another thread's session or open one", () => {
    const otherThread = "0b6c5a52-2a3c-4b8e-9a3e-5b0d4f6a7c81";
    for (const operationId of [otherThread, null]) {
      assert.equal(
        refusal(
          authorizeCopilotRequest(
            request({ operationId, pathname: "/eve/v1/session", token: creationToken }),
          ),
        ),
        403,
      );
    }
    assert.equal(
      refusal(
        authorizeCopilotRequest(
          request({ pathname: "/eve/v1/session/wrun_A", token: creationToken }),
        ),
      ),
      403,
    );
  });

  test("a session token opens exactly its session's routes", () => {
    for (const [method, pathname] of [
      ["POST", "/eve/v1/session/wrun_A"],
      ["POST", "/eve/v1/session/wrun_A/cancel"],
      ["POST", "/eve/v1/session/wrun_A/reset"],
      ["GET", "/eve/v1/session/wrun_A/stream"],
    ] as const) {
      const decision = authorizeCopilotRequest(request({ method, pathname, token: sessionToken }));
      assert.ok(decision.ok, `${method} ${pathname}`);
      assert.equal(decision.principal.attributes.sessionId, "wrun_A");
    }
    for (const pathname of [
      "/eve/v1/session/wrun_B",
      "/eve/v1/session/wrun_B/stream",
      "/eve/v1/session/wrun_A%2F..%2Fwrun_B",
    ]) {
      assert.equal(
        refusal(authorizeCopilotRequest(request({ pathname, token: sessionToken }))),
        403,
        pathname,
      );
    }
  });

  test("a session token can't start a new session or reach other routes", () => {
    assert.equal(
      refusal(
        authorizeCopilotRequest(
          request({ operationId: threadId, pathname: "/eve/v1/session", token: sessionToken }),
        ),
      ),
      403,
    );
    for (const pathname of ["/eve/v1/info", "/eve/v1/session", "/eve/v1"]) {
      assert.equal(
        refusal(authorizeCopilotRequest(request({ method: "GET", pathname, token: sessionToken }))),
        403,
        pathname,
      );
    }
  });

  test("missing, forged and expired tokens are unauthenticated", () => {
    const [payload = ""] = sessionToken.split(".");
    const expired = mintAgentToken(
      { ...claims, eveSessionId: "wrun_A" },
      { now: new Date(Date.now() - 3_600_000), ttlSeconds: 60 },
    ).token;
    for (const token of [null, "", `${payload}.forged`, expired]) {
      assert.equal(
        refusal(authorizeCopilotRequest(request({ pathname: "/eve/v1/session/wrun_A", token }))),
        401,
      );
    }
  });

  test("tools act in the caller's workspace as the copilot", () => {
    const decision = authorizeCopilotRequest(
      request({ pathname: "/eve/v1/session/wrun_A", token: sessionToken }),
    );
    assert.ok(decision.ok);
    const workspace = copilotWorkspace(decision.principal);
    assert.deepEqual(workspace, {
      actor: { id: "user-1", name: "Copilot", type: "agent" },
      organizationId: "org-1",
      role: null,
      scopes: "all",
      userId: "user-1",
    });
  });
});
