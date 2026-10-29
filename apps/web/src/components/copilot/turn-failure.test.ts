import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MODEL_ERROR_MESSAGES } from "@repo/plugin-sdk/model-error";

import { describeFailure, isAuthFailure, latestFailure } from "./turn-failure";

const GATEWAY_TEXT = "AI Gateway received no credentials.";

describe("latestFailure", () => {
  test("is the last turn or session failure", () => {
    const events = [
      { data: { code: "A", message: "first" }, type: "turn.failed" },
      { data: {}, type: "turn.started" },
      { data: { code: "B", details: { x: 1 }, message: "second" }, type: "session.failed" },
      { data: {}, type: "session.waiting" },
    ];
    assert.deepEqual(latestFailure(events), { code: "B", details: { x: 1 }, message: "second" });
    assert.equal(latestFailure([{ type: "turn.completed" }]), null);
  });

  test("forgets a failure a later turn got past", () => {
    const events = [
      { data: { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT }, type: "turn.failed" },
      { data: {}, type: "turn.started" },
      { data: {}, type: "message.delta" },
      { data: {}, type: "turn.completed" },
      { data: {}, type: "session.completed" },
    ];
    assert.equal(latestFailure(events), null);
    assert.equal(latestFailure(events.slice(0, 2)), null);
  });

  test("still reports a failure the session parked after", () => {
    const events = [
      { data: { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT }, type: "turn.failed" },
      { data: {}, type: "session.waiting" },
    ];
    assert.deepEqual(latestFailure(events), { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT });
  });

  test("ignores events that aren't about turns or sessions", () => {
    const events = [
      { data: { code: "A", message: "failed" }, type: "turn.failed" },
      { data: {}, type: "message.delta" },
    ];
    assert.deepEqual(latestFailure(events), { code: "A", message: "failed" });
  });
});

describe("isAuthFailure", () => {
  test("recognises a rejected key however eve reports it", () => {
    for (const failure of [
      { code: "MODEL_CALL_FAILED", details: { upstreamStatusCode: 401 }, message: "x" },
      { code: "MODEL_CALL_FAILED", details: { statusCode: 403 }, message: "x" },
      {
        code: "MODEL_CALL_FAILED",
        details: { upstreamType: "authentication_error" },
        message: "x",
      },
      { code: "MODEL_CALL_FAILED", message: GATEWAY_TEXT },
    ]) {
      assert.equal(isAuthFailure(failure), true, JSON.stringify(failure));
    }
  });

  test("leaves other failures alone", () => {
    assert.equal(
      isAuthFailure({
        code: "MODEL_CALL_FAILED",
        details: { upstreamStatusCode: 429 },
        message: "x",
      }),
      false,
    );
    assert.equal(isAuthFailure({ code: "TOOL_FAILED", message: GATEWAY_TEXT }), false);
  });
});

describe("describeFailure", () => {
  const rejected = {
    code: "MODEL_CALL_FAILED",
    details: { upstreamMessage: "invalid x-api-key", upstreamStatusCode: 401 },
    message: GATEWAY_TEXT,
  };

  test("names the workspace's own provider when its key is rejected", () => {
    assert.deepEqual(describeFailure(rejected, "anthropic"), {
      linkToSettings: true,
      message:
        "Your Anthropic key was rejected. Update it in Settings → AI & agents, then start a new conversation.",
    });
    assert.match(describeFailure(rejected, "openai").message, /^Your OpenAI key was rejected\./u);
    // A workspace key's owner never sees the gateway's wording.
    assert.doesNotMatch(describeFailure(rejected, "anthropic").message, /Gateway/u);
  });

  test("points a rejected gateway credential at the deployment, or at a key of one's own", () => {
    assert.deepEqual(describeFailure(rejected, "gateway"), {
      linkToSettings: true,
      message: MODEL_ERROR_MESSAGES.rejectedGatewayKey,
    });
    assert.match(MODEL_ERROR_MESSAGES.rejectedGatewayKey, /AI_GATEWAY_API_KEY/u);
  });

  test("words a rejection neutrally while the provider isn't known", () => {
    assert.deepEqual(describeFailure(rejected, null), {
      linkToSettings: true,
      message: MODEL_ERROR_MESSAGES.rejectedKey,
    });
    assert.doesNotMatch(MODEL_ERROR_MESSAGES.rejectedKey, /Gateway/u);
  });

  test("prefers the provider's own message over eve's for other failures", () => {
    const overloaded = {
      code: "MODEL_CALL_FAILED",
      details: { upstreamMessage: "Overloaded", upstreamStatusCode: 529 },
      message: "The model call failed.",
    };
    assert.deepEqual(describeFailure(overloaded, "anthropic"), {
      linkToSettings: false,
      message: "Overloaded",
    });
  });

  test("keeps eve's text for other failures on the AI Gateway", () => {
    const limited = {
      code: "MODEL_CALL_FAILED",
      details: { upstreamStatusCode: 429 },
      message: "Rate limited.",
    };
    assert.deepEqual(describeFailure(limited, "gateway"), {
      linkToSettings: false,
      message: "Rate limited.",
    });
    assert.deepEqual(describeFailure(limited, null), {
      linkToSettings: false,
      message: "Rate limited.",
    });
  });
});
