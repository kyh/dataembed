import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { mintAgentToken } from "../agent/agent-token";
import type { CopilotDecision } from "./copilot-auth";
import {
  authorizeCopilotRequest,
  COPILOT_AUTHENTICATOR,
  copilotPrincipal,
  isSessionStop,
} from "./copilot-auth";

/**
 * The eve channel's policy: creation tokens create, and session tokens reach only their own
 * session's routes that the app uses.
 */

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
      ["POST", "/eve/v1/session/wrun_A/"],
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

  test("a session token reaches only the session routes the app uses", () => {
    // compact would summarize the transcript with the session's placeholder model, through the
    // deployment's AI Gateway; the app never compacts or clears.
    for (const [method, pathname] of [
      ["POST", "/eve/v1/session/wrun_A/compact"],
      ["POST", "/eve/v1/session/wrun_A/clear"],
      ["GET", "/eve/v1/session/wrun_A"],
      ["POST", "/eve/v1/session/wrun_A/stream"],
      ["GET", "/eve/v1/session/wrun_A/cancel"],
      ["POST", "/eve/v1/session/wrun_A/cancel/extra"],
      ["GET", "/eve/v1/session/wrun_A/subagents/call_1/wrun_C/stream"],
    ] as const) {
      assert.equal(
        refusal(authorizeCopilotRequest(request({ method, pathname, token: sessionToken }))),
        403,
        `${method} ${pathname}`,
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

  test("cancelling a turn and retiring a session are the routes that only stop work", () => {
    for (const [method, pathname, stops] of [
      ["POST", "/eve/v1/session/wrun_A/cancel", true],
      ["POST", "/eve/v1/session/wrun_A/reset", true],
      ["POST", "/eve/v1/session/wrun_A%2Fx/reset", true],
      ["GET", "/eve/v1/session/wrun_A/reset", false],
      ["POST", "/eve/v1/session/wrun_A", false],
      ["POST", "/eve/v1/session/wrun_A/", false],
      ["GET", "/eve/v1/session/wrun_A/stream", false],
      ["POST", "/eve/v1/session/wrun_A/cancel/extra", false],
      ["POST", "/eve/v1/session", false],
      ["POST", "/eve/v1/reset", false],
    ] as const) {
      assert.equal(isSessionStop(method, pathname), stops, `${method} ${pathname}`);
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

  test("tools act in the caller's workspace, for the caller's person", () => {
    const decision = authorizeCopilotRequest(
      request({ pathname: "/eve/v1/session/wrun_A", token: sessionToken }),
    );
    assert.ok(decision.ok);
    assert.deepEqual(copilotPrincipal(decision.principal), {
      kind: "copilot",
      organizationId: "org-1",
      userId: "user-1",
    });
  });

  test("a caller the copilot channel didn't verify gets no principal", () => {
    assert.throws(() => copilotPrincipal(null), /no verified dataembed user/u);
    const verified = {
      attributes: { organizationId: "org-1", threadId },
      authenticator: COPILOT_AUTHENTICATOR,
      principalId: "user-1",
      principalType: "user",
    };
    assert.throws(() => copilotPrincipal({ ...verified, authenticator: "other" }));
    assert.throws(() => copilotPrincipal({ ...verified, principalType: "service" }));
    assert.throws(() => copilotPrincipal({ ...verified, attributes: { threadId } }));
  });
});
